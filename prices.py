"""Daily prices from Yahoo Finance, saved as data/*.csv.

Prices are adjusted for dividends and splits, so returns include dividends.
While a market is open, the last row is today's day so far.
"""
import time as clock
from datetime import datetime, time, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

import pandas as pd

HERE = Path(__file__).parent
DATA = HERE / "data"
FUNDS = {
    "SPY": {"ticker": "SPY", "about": "500 large US companies", "currency": "USD",
            "timezone": "America/New_York", "close": time(16, 0)},
    "VT": {"ticker": "VT", "about": "Companies worldwide, in dollars", "currency": "USD",
           "timezone": "America/New_York", "close": time(16, 0)},
    "VWCE": {"ticker": "VWCE.DE", "about": "Companies worldwide, in euros", "currency": "EUR",
             "timezone": "Europe/Berlin", "close": time(17, 35)},
}
COLUMNS = ["Open", "High", "Low", "Close"]


def clean(raw):
    """Drop days without a full set of real prices (Yahoo sends some before the open)."""
    df = raw[COLUMNS].dropna()
    return df[(df > 0).all(axis=1)]


def download(attempts=3):
    import yfinance as yf
    tickers = [f["ticker"] for f in FUNDS.values()]
    for attempt in range(1, attempts + 1):
        raw = yf.download(tickers, period="max", auto_adjust=True, group_by="ticker",
                          progress=False, threads=True)
        found = {name: clean(raw[f["ticker"]]) if f["ticker"] in raw else pd.DataFrame()
                 for name, f in FUNDS.items()}
        missing = [name for name, df in found.items() if len(df) < 250]
        if not missing:
            break
        if attempt == attempts:
            raise SystemExit(f"Yahoo Finance sent no usable prices for: {', '.join(missing)}")
        clock.sleep(10 * attempt)
    DATA.mkdir(exist_ok=True)
    for name, df in found.items():
        df.to_csv(DATA / f"{name}.csv", index_label="Date")
        print(f"{name}: {len(df)} days, {df.index[0].date()} to {df.index[-1].date()}")


def load(name):
    return pd.read_csv(DATA / f"{name}.csv", index_col=0, parse_dates=True)


def still_trading(name, last_day, now):
    """True if last_day is today at the exchange and its closing price isn't final yet."""
    fund = FUNDS[name]
    local = now.astimezone(ZoneInfo(fund["timezone"]))
    final = datetime.combine(local.date(), fund["close"], local.tzinfo) + timedelta(minutes=20)
    return last_day.date() == local.date() and local < final


if __name__ == "__main__":
    download()
