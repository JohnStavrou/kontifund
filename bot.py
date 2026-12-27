"""The paper trading bot: fake money, real ANT prices.

Each run replays the rule from the start date with the same engine as the backtest.
That means a missed run catches up by itself, and live and backtest logic can't differ.
Every final decision is also added once to state/decisions.csv and never rewritten,
so there is a record of what the bot said before it knew what happened next.
"""
import csv
import json
import tomllib
from datetime import datetime, timezone

import pandas as pd

from engine import Account, Rules, buy_and_hold, lines, signal, simulate
from prices import HERE, STOCK, TRADING_DAY, final_close, load, next_open, still_trading

LOG = HERE / "state" / "decisions.csv"
OUT = HERE / "site" / "data" / "live.json"
# "fund" holds the ticker. The name dates from when the bot traded funds, and the log is never rewritten.
LOG_FIELDS = ["recorded_at", "fund", "decided_after", "close", "average", "buy_line", "sell_line",
              "action", "why", "rules"]


def day(d):
    return None if d is None else d.strftime("%Y-%m-%d")


def moment(t):
    return t.strftime("%Y-%m-%dT%H:%M:%SZ")


def rounded(values):
    """For the chart: the lines have no value until there are enough prices for an average."""
    return [None if pd.isna(v) else round(v, 2) for v in values]


def run_stock(prices, rules, account, start_date, now):
    """Returns (what the dashboard shows, final decisions for the log)."""
    if len(prices) < rules.trend_days:
        raise SystemExit(f"{STOCK['name']} has only {len(prices)} days of prices, so trend_days "
                         f"in settings.toml can't be {rules.trend_days} yet")
    start = max(rules.trend_days, int(prices.index.searchsorted(pd.Timestamp(start_date))))
    last_day = prices.index[-1]
    provisional = still_trading(last_day, now)
    run = simulate(prices, rules, account, start)
    at, close = lines(prices, rules), prices["Close"]

    # The accounts start level on the day before the first trade.
    dates = [prices.index[start - 1], *run.equity.index]
    values = [account.start_cash, *run.equity]
    hold = [account.start_cash]
    if start < len(prices):
        hold += buy_and_hold(prices, account, start).equity.tolist()

    decisions = [{"fund": STOCK["name"], "decided_after": day(d), "close": round(close[d], 4),
                  **{k: round(at[k][d], 4) for k in at}, "action": action, "why": why,
                  "rules": rules.label}
                 for d, action, why in run.decisions]
    final = decisions[:-1] if provisional else decisions

    recent = prices.index[-260:]
    pos = run.position
    view = {
        **STOCK, "listed": day(prices.index[0]), "days_listed": len(prices),
        "price": close.iloc[-1], "previous_close": close.iloc[-2],
        "price_date": day(last_day), "market_open": provisional,
        "started": start < len(prices),
        "value": values[-1], "hold_value": hold[-1],
        "drop_from_peak_pct": (1 - values[-1] / max(values)) * 100,
        "halted_on": day(run.halted_on),
        "next": {**decisions[-1], "provisional": provisional},
        "next_open": moment(next_open(last_day)),
        "next_decision": moment(final_close(last_day if provisional else last_day + TRADING_DAY)),
        "position": pos and {"entry_date": day(pos["entry_date"]), "entry_price": pos["entry_price"],
                             "stop_price": pos["stop_price"], "value": pos["value"], "spent": pos["spent"]},
        "equity": {"dates": [day(d) for d in dates], "rules": [round(v, 4) for v in values],
                   "hold": [round(v, 4) for v in hold]},
        "trades": [{**t, "entry_date": day(t["entry_date"]), "exit_date": day(t["exit_date"])}
                   for t in run.trades],
        "chart": {"dates": [day(d) for d in recent],
                  "on": [bool(x) for x in signal(prices, rules)[-260:]],
                  "price": rounded(close[recent]),
                  "buy_line": rounded(at["buy_line"][recent]),
                  "sell_line": rounded(at["sell_line"][recent])},
    }
    return view, final


def update_log(final, now, path):
    """Append decisions that aren't logged yet. Returns (log rows, decisions that differ).

    Changing the rules starts a new set of entries; the old ones stay as they are.
    """
    path.parent.mkdir(exist_ok=True)
    logged = []
    if path.exists():
        with open(path, newline="", encoding="utf-8") as f:
            logged = list(csv.DictReader(f))
    key = lambda d: (d["fund"], d["decided_after"], d["rules"])
    known = {key(r): r for r in logged}
    changed = [d for d in final if key(d) in known and known[key(d)]["action"] != d["action"]]
    new = [{"recorded_at": moment(now), **d} for d in final if key(d) not in known]
    if new:
        first = not path.exists()
        with open(path, "a", newline="", encoding="utf-8") as f:
            writer = csv.DictWriter(f, LOG_FIELDS, lineterminator="\n")
            if first:
                writer.writeheader()
            writer.writerows(new)
    return logged + new, changed


def main(now=None):
    now = now or datetime.now(timezone.utc)
    cfg = tomllib.loads((HERE / "settings.toml").read_text(encoding="utf-8"))
    rules, account = Rules(**cfg["rules"]), Account(**cfg["account"])
    start_date = cfg["live"]["start_date"]
    view, final = run_stock(load(STOCK["name"]), rules, account, start_date, now)
    log, changed = update_log(final, now, LOG)
    view["log"] = sorted((r for r in log if r["fund"] == STOCK["name"] and r["rules"] == rules.label
                          and r["decided_after"] >= view["equity"]["dates"][0]),
                         key=lambda r: r["decided_after"], reverse=True)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps({
        "generated_at": moment(now), "start_date": day(start_date),
        "rules": cfg["rules"], "account": cfg["account"], "stock": view,
        "changed": [d["decided_after"] for d in changed]}, allow_nan=False), encoding="utf-8")
    n = view["next"]
    print(f"{STOCK['name']}: {n['action']} ({n['why']}){' so far today' if n['provisional'] else ''}, "
          f"account {view['value']:,.2f} {view['currency']}")


if __name__ == "__main__":
    main()
