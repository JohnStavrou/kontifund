"""Run the rules in settings.toml on every fund's full history.

Writes site/data/backtest.json, which the dashboard's Backtest page shows.
"""
import json
import tomllib
from dataclasses import asdict, replace
from itertools import product

import pandas as pd

from engine import Account, Rules, buy_and_hold, simulate, stats
from prices import FUNDS, HERE, load


def full_size(rules):
    """Same rules with the whole account, for a like-for-like test against buy-and-hold."""
    return replace(rules, position_pct=100, kill_switch_pct=None)


def compare(prices, rules, account, start, end=None):
    return {
        "rules": simulate(prices, rules, account, start, end),
        "rules_full": simulate(prices, full_size(rules), account, start, end),
        "hold": buy_and_hold(prices, account, start, end),
        "hold_same_size": buy_and_hold(prices, account, start, end, rules.position_pct),
    }


def luck_check(prices, rules, account, start, grid):
    """Pick the best settings on older data, then see how they do on newer data."""
    split = start + int((len(prices) - start) * grid["tuning_share_pct"] / 100)
    names = ["trend_days", "fast_days", "slow_days", "stop_loss_pct"]
    rows = []
    for combo in product(*(grid[n] for n in names)):
        r = replace(full_size(rules), **dict(zip(names, combo)))
        rows.append((r, stats(simulate(prices, r, account, start, split)),
                     stats(simulate(prices, r, account, split))))
    best = max(rows, key=lambda x: x[1]["sharpe"])
    starter = full_size(rules)
    return {
        "tuning_from": prices.index[start], "unseen_from": prices.index[split],
        "unseen_to": prices.index[-1], "combos": len(rows),
        "best_rules": {n: getattr(best[0], n) for n in names},
        "best": {"tuning": best[1], "unseen": best[2]},
        "best_unseen_rank": 1 + sum(x[2]["sharpe"] > best[2]["sharpe"] for x in rows),
        "starter": {"tuning": stats(simulate(prices, starter, account, start, split)),
                    "unseen": stats(simulate(prices, starter, account, split))},
        "hold": {"tuning": stats(buy_and_hold(prices, account, start, split)),
                 "unseen": stats(buy_and_hold(prices, account, split))},
        "combos_beating_hold_unseen": sum(
            x[2]["total_pct"] > stats(buy_and_hold(prices, account, split))["total_pct"]
            for x in rows),
    }


def main():
    cfg = tomllib.loads((HERE / "settings.toml").read_text())
    rules, account = Rules(**cfg["rules"]), Account(**cfg["account"])
    grid = cfg["luck_check"]
    warmup = max([rules.trend_days, rules.slow_days, *grid["trend_days"], *grid["slow_days"]])
    data = {name: load(name) for name in FUNDS}
    shared_from = max(p.index[warmup] for p in data.values())

    out = {"rules": asdict(rules), "account": asdict(account), "funds": {}}
    for name, prices in data.items():
        runs = compare(prices, rules, account, warmup)
        shared = compare(prices, rules, account, prices.index.searchsorted(shared_from))
        weekly = pd.DataFrame({k: r.equity for k, r in runs.items()}).resample("W-FRI").last().dropna()
        weekly.index = weekly.index.where(weekly.index <= prices.index[-1], prices.index[-1])
        out["funds"][name] = {
            "currency": FUNDS[name]["currency"],
            "from": prices.index[warmup], "to": prices.index[-1],
            "full": {k: stats(r) for k, r in runs.items()},
            "shared_from": shared_from,
            "shared": {k: stats(r) for k, r in shared.items()},
            "luck": luck_check(prices, rules, account, warmup, grid),
            "chart": {"dates": [d.strftime("%Y-%m-%d") for d in weekly.index],
                      **{k: weekly[k].round(0).tolist() for k in weekly}},
            "trades": runs["rules"].trades,
        }

    path = HERE / "site" / "data" / "backtest.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(out, allow_nan=False, default=lambda o: (
        o.strftime("%Y-%m-%d") if hasattr(o, "strftime") else o.item())))

    cols = ["total_pct", "yearly_pct", "worst_drop_pct", "sharpe", "invested_pct", "trades", "win_pct", "stops", "halted_on"]
    for name, f in out["funds"].items():
        print(f"\n=== {name}  {f['from'].date()} to {f['to'].date()}")
        print(pd.DataFrame(f["full"]).T[cols].to_string(float_format="{:.2f}".format))


if __name__ == "__main__":
    main()
