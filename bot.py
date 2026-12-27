"""The paper trading bot: fake money, real prices, one account per fund.

Each run replays the rules from the start date with the same engine as the backtest.
That means a missed run catches up by itself, and live and backtest logic can't differ.
Every final decision is also added once to state/decisions.csv and never rewritten,
so there is a record of what the bot said before it knew what happened next.
"""
import csv
import json
import tomllib
from datetime import datetime, timezone

import pandas as pd

from engine import Account, Rules, averages, buy_and_hold, signal, simulate
from prices import FUNDS, HERE, load, still_trading

LOG = HERE / "state" / "decisions.csv"
OUT = HERE / "site" / "data" / "live.json"
LOG_FIELDS = ["recorded_at", "fund", "decided_after", "close", "trend_avg", "fast_avg",
              "slow_avg", "action", "why"]


def day(d):
    return None if d is None else d.strftime("%Y-%m-%d")


def run_fund(name, prices, rules, account, start_date, now):
    """Returns (what the dashboard shows, final decisions for the log)."""
    start = max(1, int(prices.index.searchsorted(pd.Timestamp(start_date))))
    provisional = still_trading(name, prices.index[-1], now)
    run = simulate(prices, rules, account, start)
    avg, close = averages(prices, rules), prices["Close"]

    # The accounts start level on the day before the first trade.
    dates = [prices.index[start - 1], *run.equity.index]
    values = [account.start_cash, *run.equity]
    hold = [account.start_cash]
    if start < len(prices):
        hold += buy_and_hold(prices, account, start).equity.tolist()

    decisions = [{"fund": name, "decided_after": day(d), "close": round(close[d], 4),
                  "trend_avg": round(avg.trend[d], 4), "fast_avg": round(avg.fast[d], 4),
                  "slow_avg": round(avg.slow[d], 4), "action": action, "why": why}
                 for d, action, why in run.decisions]
    final = decisions[:-1] if provisional else decisions

    recent = prices.index[-260:]
    on = signal(prices, rules)[-260:]
    pos = run.position
    view = {
        "about": FUNDS[name]["about"], "currency": FUNDS[name]["currency"],
        "price": close.iloc[-1], "previous_close": close.iloc[-2],
        "price_date": day(prices.index[-1]), "market_open": provisional,
        "started": start < len(prices),
        "value": values[-1], "hold_value": hold[-1], "drop_from_peak_pct": (1 - values[-1] / max(values)) * 100,
        "halted_on": day(run.halted_on),
        "next": {**decisions[-1], "provisional": provisional},
        "position": pos and {"entry_date": day(pos["entry_date"]), "entry_price": pos["entry_price"],
                             "stop_price": pos["stop_price"], "value": pos["value"], "spent": pos["spent"]},
        "equity": {"dates": [day(d) for d in dates], "rules": [round(v, 2) for v in values],
                   "hold": [round(v, 2) for v in hold]},
        "trades": [{**t, "entry_date": day(t["entry_date"]), "exit_date": day(t["exit_date"])}
                   for t in run.trades],
        "chart": {"dates": [day(d) for d in recent], "on": [bool(x) for x in on],
                  "price": close[recent].round(2).tolist(),
                  **{k: avg[k][recent].round(2).tolist() for k in avg}},
    }
    return view, final


def update_log(final, now, path):
    """Append decisions that aren't logged yet. Returns (log rows, decisions that differ)."""
    path.parent.mkdir(exist_ok=True)
    logged = []
    if path.exists():
        with open(path, newline="") as f:
            logged = list(csv.DictReader(f))
    by_key = {(r["fund"], r["decided_after"]): r for r in logged}
    changed = [d for d in final if (d["fund"], d["decided_after"]) in by_key
               and by_key[d["fund"], d["decided_after"]]["action"] != d["action"]]
    new = [{"recorded_at": now.strftime("%Y-%m-%dT%H:%M:%SZ"), **d} for d in final
           if (d["fund"], d["decided_after"]) not in by_key]
    if new or not path.exists():
        with open(path, "a", newline="") as f:
            writer = csv.DictWriter(f, LOG_FIELDS)
            if not logged:
                writer.writeheader()
            writer.writerows(new)
    return logged + new, changed


def main(now=None):
    now = now or datetime.now(timezone.utc)
    cfg = tomllib.loads((HERE / "settings.toml").read_text())
    rules, account = Rules(**cfg["rules"]), Account(**cfg["account"])
    start_date = cfg["live"]["start_date"]
    funds, final = {}, []
    for name in FUNDS:
        funds[name], done = run_fund(name, load(name), rules, account, start_date, now)
        final += done
    log, changed = update_log(final, now, LOG)
    for name, view in funds.items():
        first = view["equity"]["dates"][0]
        view["log"] = sorted((r for r in log if r["fund"] == name and r["decided_after"] >= first),
                             key=lambda r: r["decided_after"], reverse=True)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps({
        "generated_at": now.strftime("%Y-%m-%dT%H:%M:%SZ"), "start_date": day(start_date),
        "rules": cfg["rules"], "account": cfg["account"], "funds": funds,
        "changed": [f"{d['fund']} {d['decided_after']}" for d in changed]}, allow_nan=False))
    for name, v in funds.items():
        n = v["next"]
        print(f"{name}: {n['action']} ({n['why']}){' so far today' if n['provisional'] else ''}, "
              f"account {v['value']:,.2f} {v['currency']}")


if __name__ == "__main__":
    main()
