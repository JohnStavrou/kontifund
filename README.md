# Kontifund

A bot that trades Anthropic stock (ANT) with fake money and real prices, plus a dashboard that shows
each day's decision: https://johnstavrou.github.io/kontifund/

It has no broker connection, so it can't place real trades. It isn't financial advice.

## The rule

After each US market close, the bot compares ANT's price with its average over the last 20 trading days.
It buys when the close is 3% above that average, and sells when it is 3% below. In between, it keeps
doing what it was already doing. Every trade costs $1, plus 0.1% for small price differences.

ANT joined the market on 19 November 2026, so there is too little history to test any rule on it.
Instead, `backtest.py` runs the rule on 15 other well-known companies from their own first weeks on the
market. The dashboard's Past results page shows how that went, including where it lost money.

Before ANT, the bot traded SPY, VT and VWCE with a 200-day average. `contest.py` picked that rule from
46 candidates, and its results are in `site/contest.json`. The dashboard no longer shows them.

## How it works

GitHub Actions runs `run.py` about once an hour while the US market is open and once a day at weekends:

1. `prices.py` downloads daily prices from Yahoo Finance.
2. `backtest.py` refreshes the test on other companies.
3. `bot.py` updates the paper account and adds each day's decision to `state/decisions.csv`.
4. The `site` folder is published on GitHub Pages.
5. `notify.py` opens a GitHub issue when the bot has decided to buy or sell. It mentions the
   repository's owner, so GitHub emails them. Other days send nothing.

Decisions are made after the market's close and carried out at the next open. If a run fails, the
dashboard keeps the last good numbers and warns you once they are over 30 hours old.

`state/decisions-first-rules.csv` holds decisions made under the bot's first rule, before trading began.

## Change the rule

Edit `settings.toml`. Set `start_date` to the next trading day at the same time, or the live account
will be recalculated as if the new rule had always applied.

## Run it on your own computer

```
pip install -r requirements.txt
python run.py
python -m http.server 8321 -d site
```

Then open http://localhost:8321.
