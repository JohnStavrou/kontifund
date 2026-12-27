"""One full update: fetch prices, refresh the backtest, run the bot. The hosted job runs this."""
import backtest
import bot
import prices

if __name__ == "__main__":
    prices.download()
    backtest.main()
    bot.main()
