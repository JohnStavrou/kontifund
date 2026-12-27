"""The contest that chose the bot's rule. Run by hand; the hosted job doesn't need it.

46 rules are ranked on data up to the end of 2016 only. The winner is the one with the best
average Sharpe ratio (return for risk) across markets. It is then checked on 2017 onwards.
Rerunning this after changing the rules here because of the 2017+ results would defeat its purpose.

Trades happen a full day after each decision and cost 0.1% each way. Uninvested cash earns nothing.
Index figures (not the funds) leave out dividends, except the DAX. Writes site/contest.json.
"""
import json

import numpy as np
import pandas as pd

from prices import HERE

COST = 0.001
SPLIT = "2017-01-01"
HOLD, OLD = "Buy and hold", "20-day above 50-day, price above 200-day"
MARKETS = {"SPY": "SPY", "VT": "VT", "VWCE": "VWCE.DE", "US tech (QQQ)": "QQQ",
           "US small companies (IWM)": "IWM", "Developed markets (EFA)": "EFA",
           "Emerging markets (EEM)": "EEM", "Germany (DAX)": "^GDAXI", "UK (FTSE 100)": "^FTSE",
           "Japan (Nikkei)": "^N225", "Hong Kong (Hang Seng)": "^HSI"}


def held(entry, exit_):
    """1 from an entry signal until an exit signal."""
    s = pd.Series(np.nan, index=entry.index)
    s[exit_] = 0.0
    s[entry] = 1.0
    return s.ffill().fillna(0.0)


def monthly(w):
    """Only change on the last trading day of each month."""
    last = w.index.to_series().groupby([w.index.year, w.index.month]).transform("max") == w.index
    return w.where(last).ffill().fillna(0.0)


def steady(target, step=0.1):
    """Follow a changing target, but only trade when it has moved by at least `step`."""
    out, now = np.zeros(len(target)), 0.0
    for i, t in enumerate(target.fillna(0).to_numpy()):
        if abs(t - now) >= step or (t == 0 and now != 0) or (t == 1 and now < 1):
            now = t
        out[i] = now
    return pd.Series(out, index=target.index)


def candidates(c):
    """Every rule's invested share at each close."""
    sma = {n: c.rolling(n).mean() for n in (5, 20, 50, 100, 150, 200, 250)}
    r = c.pct_change()
    w = {HOLD: pd.Series(1.0, index=c.index),
         OLD: ((c > sma[200]) & (sma[20] > sma[50])).astype(float)}
    for n in (100, 150, 200, 250):
        for b in (0, 1, 2, 3):
            w[f"{n}-day average, {b}% buffer"] = held(c > sma[n] * (1 + b / 100), c < sma[n] * (1 - b / 100))
        w[f"{n}-day average, checked monthly"] = monthly((c > sma[n]).astype(float))
    for a, b in ((20, 100), (50, 150), (50, 200), (100, 200)):
        w[f"{a}-day above {b}-day average"] = (sma[a] > sma[b]).astype(float)
    w["Price or 50-day above 200-day"] = ((c > sma[200]) | (sma[50] > sma[200])).astype(float)
    mom = {n: (c > c.shift(n)).astype(float) for n in (63, 126, 189, 252)}
    for n in (126, 189, 252):
        w[f"{n}-day momentum, monthly"] = monthly(mom[n])
    vote = w["3, 6 and 12-month momentum vote"] = monthly((mom[63] + mom[126] + mom[252]) / 3)
    trend = w["200-day average, 2% buffer"]
    vol = {n: r.rolling(n).std() * np.sqrt(252) for n in (20, 60)}
    for n in vol:
        for t in (.10, .12, .15, .20):
            w[f"Calmer-market sizing, {t:.0%} target, {n} days"] = steady((t / vol[n]).clip(upper=1))
    for t in (.12, .15, .20):
        w[f"200-day trend with {t:.0%} sizing"] = steady((t / vol[20]).clip(upper=1) * trend)
    w["Half hold, half 200-day trend"] = 0.5 + 0.5 * trend
    w["Half hold, half momentum vote"] = 0.5 + 0.5 * vote
    up, down = r.clip(lower=0), (-r).clip(lower=0)
    rsi = 100 - 100 / (1 + up.ewm(alpha=.5).mean() / down.ewm(alpha=.5).mean().replace(0, 1e-12))
    for x in (5, 10):
        w[f"Buy dips, RSI below {x}"] = held((rsi < x) & (c > sma[200]), c > sma[5])
    return w


def returns(c, w):
    share = w.shift(1).fillna(0)
    return share.shift(1).fillna(0) * c.pct_change().fillna(0) - COST * share.diff().abs().fillna(0)


def stat(x):
    growth = (1 + x).cumprod()
    return {"yearly_pct": (growth.iloc[-1] ** (252 / len(x)) - 1) * 100,
            "worst_drop_pct": (growth / growth.cummax().clip(lower=1) - 1).min() * 100,
            "sharpe": x.mean() / x.std() * np.sqrt(252)}


def main():
    import yfinance as yf
    raw = yf.download([*MARKETS.values(), "^GSPC"], period="max", auto_adjust=True,
                      group_by="ticker", progress=False, threads=True)
    close = {name: raw[t]["Close"].dropna() for name, t in MARKETS.items()}
    # The S&P 500 index adds 1928-1992, before SPY existed.
    older = {**{k: c[:"2016-12-31"] for k, c in close.items()},
             "S&P 500 before 1993": raw["^GSPC"]["Close"].dropna()[:"1992-12-31"]}
    older = {k: c for k, c in older.items() if len(c) > 1000}

    scores = pd.DataFrame({m: {n: stat(returns(c, w).iloc[260:])["sharpe"]
                               for n, w in candidates(c).items()} for m, c in older.items()})
    ranking = scores.mean(axis=1).sort_values(ascending=False)
    winner = ranking.index[0]

    unseen = {}
    for m, c in close.items():
        w = candidates(c)
        cut = lambda n: stat(returns(c, w[n]).iloc[260:][SPLIT:])
        unseen[m] = {"winner": cut(winner), "hold": cut(HOLD), "old": cut(OLD)}
    out = {"rules_tried": len(ranking), "older_markets": len(older), "winner": winner, "old": OLD,
           "old_rank": int(ranking.index.get_loc(OLD)) + 1, "hold_rank": int(ranking.index.get_loc(HOLD)) + 1,
           "through": max(c.index[-1] for c in close.values()).strftime("%Y-%m-%d"), "unseen": unseen}
    (HERE / "site" / "contest.json").write_text(json.dumps(out, indent=1, allow_nan=False), encoding="utf-8")
    print(ranking.round(3).head(8).to_string())
    print(json.dumps({k: v for k, v in out.items() if k != "unseen"}))
    better = lambda a, b, k: sum(u[a][k] > u[b][k] for u in unseen.values())
    print(f"unseen, of {len(unseen)}: winner earned more than old {better('winner', 'old', 'yearly_pct')}, "
          f"than hold {better('winner', 'hold', 'yearly_pct')}; fell less than hold {better('winner', 'hold', 'worst_drop_pct')}")


if __name__ == "__main__":
    main()
