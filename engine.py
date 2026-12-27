"""Trading simulation.

Order of events each day:
  1. At the open, carry out whatever was decided at the previous close.
  2. During the day, sell if the low touches the stop-loss price.
  3. At the close, value the account, check the kill switch, and decide for tomorrow.

Decisions only use prices up to that day's close and trade at the NEXT open,
so the simulation can't see the future.
"""
from dataclasses import dataclass
from math import sqrt

import numpy as np
import pandas as pd


@dataclass(frozen=True)
class Rules:
    trend_days: int = 200
    fast_days: int = 20
    slow_days: int = 50
    stop_loss_pct: float = 8
    position_pct: float = 25
    kill_switch_pct: float | None = 15


@dataclass(frozen=True)
class Account:
    start_cash: float = 10_000
    cost_pct_per_trade: float = 0.10
    cash_interest_pct: float = 0


@dataclass
class Result:
    equity: pd.Series      # account value at each close
    trades: list[dict]
    halted_on: object      # date the kill switch fired, or None
    days_invested: int
    start_cash: float
    decisions: list[tuple] = ()   # (date, action, why) at each close, from the day before the start
    position: dict | None = None  # what is held after the last day


def averages(prices: pd.DataFrame, rules: Rules) -> pd.DataFrame:
    close = prices["Close"]
    return pd.DataFrame({"trend": close.rolling(rules.trend_days).mean(),
                         "fast": close.rolling(rules.fast_days).mean(),
                         "slow": close.rolling(rules.slow_days).mean()})


def conditions(prices: pd.DataFrame, rules: Rules) -> tuple[np.ndarray, np.ndarray]:
    avg = averages(prices, rules)
    return (prices["Close"] > avg["trend"]).to_numpy(), (avg["fast"] > avg["slow"]).to_numpy()


def signal(prices: pd.DataFrame, rules: Rules) -> np.ndarray:
    above_trend, fast_above_slow = conditions(prices, rules)
    return above_trend & fast_above_slow


def simulate(prices, rules, account, start, end=None) -> Result:
    """Run the rules on rows start..end (end excluded). Needs start >= 1.

    start may equal len(prices): nothing has traded yet, but there is a first decision.
    """
    end = len(prices) if end is None else end
    if start < 1:
        raise ValueError("start must be at least 1: the first trade needs a prior close")
    above_trend, fast_above_slow = conditions(prices, rules)
    ok = above_trend & fast_above_slow
    dates = prices.index
    opens, lows, closes = (prices[c].to_numpy() for c in ("Open", "Low", "Close"))
    cost = account.cost_pct_per_trade / 100
    daily_interest = (1 + account.cash_interest_pct / 100) ** (1 / 252) - 1

    cash, units = float(account.start_cash), 0.0
    peak, halted_on, wait_for_reset = cash, None, False
    entry, stop, trades, equity, invested = None, 0.0, [], [], 0
    decisions = []

    def decide(i):
        """Choose tomorrow's action at the close of day i."""
        if halted_on is not None:
            why = "kill switch"
        elif not ok[i]:
            why = "trend" if fast_above_slow[i] else "averages" if above_trend[i] else "both"
        else:
            why = "waiting after stop" if wait_for_reset else "rules met"
        if units:
            action = "hold" if why == "rules met" else "sell"
        else:
            action = "buy" if why == "rules met" else "wait"
        decisions.append((dates[i], action, why))
        return action

    order = decide(start - 1)

    def sell(i, price, reason):
        nonlocal cash, units, entry
        proceeds = units * price * (1 - cost)
        cash += proceeds
        trades.append({**entry, "exit_date": dates[i], "exit_price": price, "reason": reason,
                       "profit": proceeds - entry["spent"],
                       "return_pct": (proceeds / entry["spent"] - 1) * 100})
        units, entry = 0.0, None

    for i in range(start, end):
        cash *= 1 + daily_interest
        if order == "sell":
            sell(i, opens[i], "kill switch" if halted_on is not None else "rule ended")
        elif order == "buy":
            spent = cash * rules.position_pct / 100
            units = spent / (opens[i] * (1 + cost))
            cash -= spent
            entry = {"entry_date": dates[i], "entry_price": opens[i], "spent": spent}
            stop = opens[i] * (1 - rules.stop_loss_pct / 100)

        if units:
            invested += 1
            if lows[i] <= stop:
                # A gap below the stop fills at the open, which is worse than the stop price.
                sell(i, min(opens[i], stop), "stop-loss")
                wait_for_reset = True

        value = cash + units * closes[i]
        equity.append(value)
        peak = max(peak, value)
        if (halted_on is None and rules.kill_switch_pct is not None
                and value <= peak * (1 - rules.kill_switch_pct / 100)):
            halted_on = dates[i]

        if not ok[i]:
            wait_for_reset = False
        order = decide(i)

    position = None
    if units:
        value = units * closes[end - 1]
        position = {**entry, "units": units, "stop_price": stop, "value": value}
        trades.append({**entry, "exit_date": None, "exit_price": closes[end - 1],
                       "reason": "still open", "profit": value - entry["spent"],
                       "return_pct": (value / entry["spent"] - 1) * 100})
    return Result(pd.Series(equity, index=dates[start:end]), trades, halted_on,
                  invested, account.start_cash, decisions, position)


def buy_and_hold(prices, account, start, end=None, position_pct=100) -> Result:
    """Buy once at the first open and never sell."""
    end = len(prices) if end is None else end
    spent = account.start_cash * position_pct / 100
    units = spent / (prices["Open"].iloc[start] * (1 + account.cost_pct_per_trade / 100))
    days = np.arange(1, end - start + 1)
    cash = (account.start_cash - spent) * (1 + account.cash_interest_pct / 100) ** (days / 252)
    return Result(cash + units * prices["Close"].iloc[start:end], [], None,
                  end - start, account.start_cash)


def stats(result: Result) -> dict:
    values = np.concatenate([[result.start_cash], result.equity.to_numpy()])
    daily = values[1:] / values[:-1] - 1
    index = result.equity.index
    years = (index[-1] - index[0]).days / 365.25
    closed = [t for t in result.trades if t["exit_date"] is not None]
    return {
        "final": values[-1],
        "total_pct": (values[-1] / values[0] - 1) * 100,
        "yearly_pct": ((values[-1] / values[0]) ** (1 / years) - 1) * 100,
        "worst_drop_pct": (values / np.maximum.accumulate(values) - 1).min() * 100,
        "sharpe": daily.mean() / daily.std() * sqrt(252) if daily.std() > 0 else 0.0,
        "invested_pct": result.days_invested / len(result.equity) * 100,
        "trades": len(result.trades),
        "win_pct": 100 * sum(t["profit"] > 0 for t in closed) / len(closed) if closed else None,
        "stops": sum(t["reason"] == "stop-loss" for t in closed),
        "halted_on": result.halted_on,
    }
