# Kontifund

A bot that trades SPY, VT and VWCE with fake money and real prices, plus a dashboard to watch it:
https://johnstavrou.github.io/kontifund/

It has no broker connection, so it can't place real trades.

## The rule

The bot buys when a fund closes 3% above its 200-day average price, and sells when it closes 3% below.
In between, it keeps doing what it was already doing.

`contest.py` picked this rule from 46 candidates using prices up to 2016, then checked it on 2017
onwards. In those later years it earned less than buying and holding in all 11 markets tested, and had
a smaller worst drop in 9 of them.

## How it works

GitHub Actions runs `run.py` about once an hour on weekdays and once a day at weekends:

1. `prices.py` downloads daily prices from Yahoo Finance.
2. `backtest.py` refreshes the full-history test.
3. `bot.py` updates the paper accounts and adds each day's decision to `state/decisions.csv`.
4. The `site` folder is published on GitHub Pages.

Decisions are made after each market's close and carried out at the next open. If a run fails, the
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
