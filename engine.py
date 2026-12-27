"""Trading rule and simulation.

The rule: buy once the price closes above the buy line, sell once it closes below the sell line.
The lines sit a small buffer above and below the average price of the last trend_days days.

Order of events each day:
  1. At the open, carry out whatever was decided at the previous close.
  2. During the day, sell if the low touches the stop-loss price (if there is one).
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
    buffer_pct: float = 3
    position_pct: float = 100
    stop_loss_pct: float = 0           # 0 means no stop-loss
    kill_switch_pct: float | None = 40

    @property
    def label(self):
        stop = f", {self.stop_loss_pct:g}% stop" if self.stop_loss_pct else ""
        return (f"{self.trend_days}-day average, {self.buffer_pct:g}% buffer, "
                f"{self.position_pct:g}% invested{stop}")


@dataclass(frozen=True)
class Account:
    start_cash: float = 10_000
    cost_pct_per_trade: float = 0.10
    cash_interest_pct: float = 0
    fee_per_trade: float = 0           # a fixed amount, on top of the percentage


@dataclass
class Result:
    equity: pd.Series             # account value at each close
    trades: list[dict]
    halted_on: object             # date the kill switch fired, or None
    days_invested: int
    start_cash: float
    decisions: list[tuple] = ()   # (date, action, why) at each close, from the day before the start
    position: dict | None = None  # what is held after the last day


def lines(prices: pd.DataFrame, rules: Rules) -> pd.DataFrame:
    average = prices["Close"].rolling(rules.trend_days).mean()
    return pd.DataFrame({"average": average, "buy_line": average * (1 + rules.buffer_pct / 100),
                         "sell_line": average * (1 - rules.buffer_pct / 100)})


def signal(prices: pd.DataFrame, rules: Rules) -> np.ndarray:
    """True on days the rule wants to be invested. Between the lines it keeps its last answer."""
    at, close = lines(prices, rules), prices["Close"]
    wants = pd.Series(np.nan, index=prices.index)
    wants[close > at["buy_line"]] = 1.0
    wants[close < at["sell_line"]] = 0.0
    return (wants.ffill() == 1.0).to_numpy()


def simulate(prices, rules, account, start, end=None) -> Result:
    """Run the rule on rows start..end (end excluded). Needs start >= 1.

    start may equal len(prices): nothing has traded yet, but there is a first decision.
    """
    end = len(prices) if end is None else end
    if start < 1:
        raise ValueError("start must be at least 1: the first trade needs a prior close")
    ok, at = signal(prices, rules), lines(prices, rules)
    dates = prices.index
    opens, lows, closes = (prices[c].to_numpy() for c in ("Open", "Low", "Close"))
    above, below = closes > at["buy_line"].to_numpy(), closes < at["sell_line"].to_numpy()
    cost, fee = account.cost_pct_per_trade / 100, account.fee_per_trade
    daily_interest = (1 + account.cash_interest_pct / 100) ** (1 / 252) - 1

    cash, units = float(account.start_cash), 0.0
    peak, halted_on, wait_for_reset = cash, None, False
    entry, stop, trades, equity, invested = None, 0.0, [], [], 0
    decisions = []

    def decide(i):
        """Choose tomorrow's action at the close of day i."""
        blocked = halted_on is not None or wait_for_reset
        if halted_on is not None:
            why = "kill switch"
        elif ok[i] and wait_for_reset:
            why = "waiting after stop"
        else:
            why = "above buy line" if above[i] else "below sell line" if below[i] else "between lines"
        invest = ok[i] and not blocked
        action = ("hold" if invest else "sell") if units else ("buy" if invest else "wait")
        decisions.append((dates[i], action, why))
        return action

    order = decide(start - 1)

    def sell(i, price, reason):
        nonlocal cash, units, entry
        proceeds = units * price * (1 - cost) - fee
        cash += proceeds
        trades.append({**entry, "exit_date": dates[i], "exit_price": price, "reason": reason,
                       "profit": proceeds - entry["spent"],
                       "return_pct": (proceeds / entry["spent"] - 1) * 100})
        units, entry = 0.0, None

    for i in range(start, end):
        cash *= 1 + daily_interest
        if order == "sell":
            sell(i, opens[i], "kill switch" if halted_on is not None else "fell below the sell line")
        elif order == "buy" and cash * rules.position_pct / 100 > fee:
            spent = cash * rules.position_pct / 100
            units = (spent - fee) / (opens[i] * (1 + cost))
            cash -= spent
            entry = {"entry_date": dates[i], "entry_price": opens[i], "spent": spent}
            stop = opens[i] * (1 - rules.stop_loss_pct / 100) if rules.stop_loss_pct else 0.0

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
        position = {**entry, "units": units, "stop_price": stop or None, "value": value}
        trades.append({**entry, "exit_date": None, "exit_price": closes[end - 1],
                       "reason": "still open", "profit": value - entry["spent"],
                       "return_pct": (value / entry["spent"] - 1) * 100})
    return Result(pd.Series(equity, index=dates[start:end]), trades, halted_on,
                  invested, account.start_cash, decisions, position)


def buy_and_hold(prices, account, start, end=None) -> Result:
    """Put everything in at the first open and never sell."""
    end = len(prices) if end is None else end
    price = prices["Open"].iloc[start] * (1 + account.cost_pct_per_trade / 100)
    units = (account.start_cash - account.fee_per_trade) / price
    return Result(units * prices["Close"].iloc[start:end], [], None, end - start, account.start_cash)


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
        "halted_on": result.halted_on,
    }
