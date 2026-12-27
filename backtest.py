"""Run the rule in settings.toml on every fund's full history.

Writes site/data/backtest.json, which the dashboard's Past results page shows.
"""
import json
import tomllib
from dataclasses import asdict, replace
from itertools import product

import pandas as pd

from engine import Account, Rules, buy_and_hold, simulate, stats
from prices import FUNDS, HERE, load

CRASHES = [
    ("Dot-com crash, 2000–02", "2000-03-24", "2002-10-09"),
    ("Financial crisis, 2007–09", "2007-10-09", "2009-03-09"),
    ("Covid crash, 2020", "2020-02-19", "2020-03-23"),
    ("Inflation slump, 2022", "2022-01-03", "2022-10-12"),
    ("Tariff shock, 2025", "2025-02-19", "2025-04-08"),
]


def change_pct(equity, start, end):
    return (equity[:end].iloc[-1] / equity[:start].iloc[-1] - 1) * 100


def tuning_check(prices, rules, account, start, grid):
    """Pick the best settings on older data, then see how they do on newer data."""
    split = start + int((len(prices) - start) * grid["tuning_share_pct"] / 100)
    names = ["trend_days", "buffer_pct"]
    both = lambda r: {"tuning": stats(simulate(prices, r, account, start, split)),
                      "unseen": stats(simulate(prices, r, account, split))}
    rows = [(r, both(r)) for r in (replace(rules, **dict(zip(names, combo)))
                                   for combo in product(*(grid[n] for n in names)))]
    best, result = max(rows, key=lambda x: x[1]["tuning"]["sharpe"])
    hold = {"tuning": stats(buy_and_hold(prices, account, start, split)),
            "unseen": stats(buy_and_hold(prices, account, split))}
    return {
        "tuning_from": prices.index[start], "unseen_from": prices.index[split],
        "combos": len(rows), "best_rules": {n: getattr(best, n) for n in names},
        "best": result, "ours": both(rules), "hold": hold,
        "earned_more_than_hold": sum(x["unseen"]["total_pct"] > hold["unseen"]["total_pct"] for _, x in rows),
        "fell_less_than_hold": sum(x["unseen"]["worst_drop_pct"] > hold["unseen"]["worst_drop_pct"] for _, x in rows),
    }


def main():
    cfg = tomllib.loads((HERE / "settings.toml").read_text(encoding="utf-8"))
    rules, account, grid = Rules(**cfg["rules"]), Account(**cfg["account"]), cfg["tuning_check"]
    warmup = max(rules.trend_days, *grid["trend_days"])
    out = {"rules": asdict(rules), "account": asdict(account), "funds": {}}
    for name in FUNDS:
        prices = load(name)
        runs = {"rules": simulate(prices, rules, account, warmup),
                "hold": buy_and_hold(prices, account, warmup)}
        weekly = pd.DataFrame({k: r.equity for k, r in runs.items()}).resample("W-FRI").last().dropna()
        weekly.index = weekly.index.where(weekly.index <= prices.index[-1], prices.index[-1])
        out["funds"][name] = {
            "currency": FUNDS[name]["currency"],
            "from": prices.index[warmup], "to": prices.index[-1],
            "full": {k: stats(r) for k, r in runs.items()},
            "crashes": [{"name": label, **{k: change_pct(r.equity, a, b) for k, r in runs.items()}}
                        for label, a, b in CRASHES if pd.Timestamp(a) >= prices.index[warmup]],
            "tuning": tuning_check(prices, rules, account, warmup, grid),
            "chart": {"dates": [d.strftime("%Y-%m-%d") for d in weekly.index],
                      **{k: weekly[k].round(4).tolist() for k in weekly}},
            "trades": runs["rules"].trades,
        }

    path = HERE / "site" / "data" / "backtest.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(out, allow_nan=False, default=lambda o: (
        o.strftime("%Y-%m-%d") if hasattr(o, "strftime") else o.item())), encoding="utf-8")

    for name, f in out["funds"].items():
        print(f"{name} from {f['from'].date()}: " + "; ".join(
            f"{k} {s['yearly_pct']:.2f}%/yr, worst drop {s['worst_drop_pct']:.1f}%, Sharpe {s['sharpe']:.2f}, "
            f"trades {s['trades']}, kill switch {s['halted_on']}" for k, s in f["full"].items()))


if __name__ == "__main__":
    main()
