"""Daily prices from Yahoo Finance, saved as data/*.csv, and the US market's calendar.

Prices are adjusted for dividends and splits, so returns include dividends.
While the market is open, the last row is today's day so far.
"""
import time as clock
from datetime import datetime, time, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

import pandas as pd
from pandas.tseries.holiday import (AbstractHolidayCalendar, GoodFriday, Holiday, USLaborDay,
                                    USMartinLutherKingJr, USMemorialDay, USPresidentsDay,
                                    USThanksgivingDay, nearest_workday, sunday_to_monday)
from pandas.tseries.offsets import CustomBusinessDay

HERE = Path(__file__).parent
DATA = HERE / "data"

# The stock the bot trades.
STOCK = {"name": "ANT", "company": "Anthropic", "currency": "USD"}

# ANT is too new to test a rule on, so backtest.py uses these well-known companies from their own
# first weeks on the US market. The list was fixed before looking at how the rule did on them.
PAST_LISTINGS = {
    "Google": "GOOGL", "Facebook": "META", "Alibaba": "BABA", "Snap": "SNAP", "Spotify": "SPOT",
    "Zoom": "ZM", "Pinterest": "PINS", "Uber": "UBER", "Snowflake": "SNOW", "Palantir": "PLTR",
    "Airbnb": "ABNB", "Coinbase": "COIN", "Rivian": "RIVN", "Arm": "ARM", "Reddit": "RDDT",
}
COLUMNS = ["Open", "High", "Low", "Close"]

NEW_YORK = ZoneInfo("America/New_York")
OPENS, CLOSES = time(9, 30), time(16, 0)
SETTLE = timedelta(minutes=20)  # Yahoo's closing price can still change just after the close


class USMarketHolidays(AbstractHolidayCalendar):
    rules = [
        Holiday("New Year's Day", month=1, day=1, observance=sunday_to_monday),
        USMartinLutherKingJr, USPresidentsDay, GoodFriday, USMemorialDay,
        Holiday("Juneteenth", month=6, day=19, observance=nearest_workday, start_date="2022-06-19"),
        Holiday("Independence Day", month=7, day=4, observance=nearest_workday),
        USLaborDay, USThanksgivingDay,
        Holiday("Christmas Day", month=12, day=25, observance=nearest_workday),
    ]


TRADING_DAY = CustomBusinessDay(calendar=USMarketHolidays())


def at_market(day, when):
    """A New York clock time on the given day, in UTC."""
    return datetime.combine(day.date(), when, NEW_YORK).astimezone(timezone.utc)


def next_open(last_day):
    return at_market(last_day + TRADING_DAY, OPENS)


def final_close(day):
    """When the day's closing price is safe to use."""
    return at_market(day, CLOSES) + SETTLE


def still_trading(last_day, now):
    """True if last_day is today in New York and its closing price isn't final yet."""
    return last_day.date() == now.astimezone(NEW_YORK).date() and now < final_close(last_day)


def clean(raw):
    """Drop days without a full set of real prices (Yahoo sends some before the open)."""
    df = raw[COLUMNS].dropna()
    return df[(df > 0).all(axis=1)]


def download(attempts=3):
    import yfinance as yf
    tickers = {STOCK["name"]: STOCK["name"], **PAST_LISTINGS}
    for attempt in range(1, attempts + 1):
        raw = yf.download(list(tickers.values()), period="max", auto_adjust=True, group_by="ticker",
                          progress=False, threads=True)
        found = {name: clean(raw[t]) if t in raw else pd.DataFrame() for name, t in tickers.items()}
        missing = [name for name, df in found.items() if df.empty]
        if not missing:
            break
        if attempt < attempts:
            clock.sleep(10 * attempt)
    if STOCK["name"] in missing:
        raise SystemExit(f"Yahoo Finance sent no usable prices for {STOCK['name']}")
    if missing:  # only the past results need these, so the daily decision goes ahead
        print(f"Warning: no prices for {', '.join(missing)}, so the past results leave them out")
    DATA.mkdir(exist_ok=True)
    for name, df in found.items():
        path = DATA / f"{name}.csv"
        if df.empty:
            path.unlink(missing_ok=True)
            continue
        df.to_csv(path, index_label="Date")
        print(f"{name}: {len(df)} days, {df.index[0].date()} to {df.index[-1].date()}")


def load(name):
    return pd.read_csv(DATA / f"{name}.csv", index_col=0, parse_dates=True)


if __name__ == "__main__":
    download()
