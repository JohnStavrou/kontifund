"""Run the rule in settings.toml on other companies, from their own first weeks on the market.

ANT has too little history to test on, so this is the nearest thing to evidence about the rule.
Writes site/data/backtest.json, which the dashboard's Past results page shows.
"""
import json
import tomllib
from dataclasses import asdict

import pandas as pd

from engine import Account, Rules, buy_and_hold, simulate, stats
from prices import DATA, HERE, PAST_LISTINGS, load

YEAR = 252  # trading days


def run_company(prices, rules, account):
    """The rule against buy and hold, both starting as soon as the rule has enough prices."""
    start = rules.trend_days
    runs = {"rules": simulate(prices, rules, account, start),
            "hold": buy_and_hold(prices, account, start)}
    weekly = pd.DataFrame({k: r.equity for k, r in runs.items()}).resample("W-FRI").last().dropna()
    weekly.index = weekly.index.where(weekly.index <= prices.index[-1], prices.index[-1])
    return {
        "listed": prices.index[0], "from": prices.index[start], "to": prices.index[-1],
        "full": {k: stats(r) for k, r in runs.items()},
        "first_year_pct": {k: (r.equity.iloc[:YEAR].iloc[-1] / account.start_cash - 1) * 100
                           for k, r in runs.items()},
        "chart": {"dates": [d.strftime("%Y-%m-%d") for d in weekly.index],
                  **{k: weekly[k].round(4).tolist() for k in weekly}},
        "trades": runs["rules"].trades,
    }


def main():
    cfg = tomllib.loads((HERE / "settings.toml").read_text(encoding="utf-8"))
    rules, account = Rules(**cfg["rules"]), Account(**cfg["account"])
    out = {"rules": asdict(rules), "account": asdict(account), "companies": {
        name: run_company(load(name), rules, account)
        for name in PAST_LISTINGS if (DATA / f"{name}.csv").exists()}}

    path = HERE / "site" / "data" / "backtest.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(out, allow_nan=False, default=lambda o: (
        o.strftime("%Y-%m-%d") if hasattr(o, "strftime") else o.item())), encoding="utf-8")

    for name, c in out["companies"].items():
        print(f"{name} from {c['from'].date()}: " + "; ".join(
            f"{k} first year {c['first_year_pct'][k]:.0f}%, {s['yearly_pct']:.1f}%/yr, "
            f"worst drop {s['worst_drop_pct']:.0f}%, trades {s['trades']}, kill switch "
            f"{s['halted_on'] and s['halted_on'].date()}" for k, s in c["full"].items()))


if __name__ == "__main__":
    main()
