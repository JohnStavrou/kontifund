# Paper trading monitor

A bot that trades SPY, VT and VWCE with fake money and real prices, plus a dashboard to watch it.
It has no broker connection, so it can't place real trades.

## How it works

GitHub Actions runs `run.py` about once an hour on weekdays and once a day at weekends:

1. `prices.py` downloads daily prices from Yahoo Finance.
2. `backtest.py` refreshes the full-history test.
3. `bot.py` updates the paper accounts and adds each day's decision to `state/decisions.csv`.
4. The `site` folder is published on GitHub Pages.

Decisions are made after each market's close and carried out at the next open. Between runs the
dashboard shows the last published numbers, and an open page checks for new ones every five minutes.

## Put it online (free)

1. Create a **public** GitHub repository. Pages is free for public repositories, and anyone can see
   the code, the paper trades and the dashboard.
2. In the repository, open Settings > Pages and set Source to **GitHub Actions**.
3. Push these files to the `main` branch. If you upload them in the browser instead, make sure the
   `.github` folder is included.
4. Open the Actions tab to watch the first run. The dashboard's address appears on the finished run.

If a run fails, the dashboard keeps the last good numbers and warns you once they are over 30 hours old.

## Change the rules

Edit `settings.toml`. Set `start_date` to the next trading day at the same time, or the live account
will be recalculated as if the new rules had always applied.

## Run it on your own computer

```
pip install -r requirements.txt
python run.py
python -m http.server 8321 -d site
```

Then open http://localhost:8321.
