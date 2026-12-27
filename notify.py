"""Tell the owner by email when the bot has decided to buy or sell.

It opens a GitHub issue that mentions the owner, and GitHub emails that to them. Only the hosted job
sends anything: on any other computer this just prints the message. Each decision has its own title,
so it is never sent twice, and one that failed to send is tried again at the next run.
"""
import json
import os
import subprocess
from datetime import datetime

from bot import OUT
from prices import NEW_YORK

DASHBOARD = "https://johnstavrou.github.io/kontifund/"


def long_date(d):
    return f"{d:%A} {d.day} {d:%B}"


def how_much(live):
    """The size of the trade. Shares are an estimate, because the opening price isn't known yet."""
    stock, account = live["stock"], live["account"]
    if stock["next"]["action"] == "sell":
        worth = stock["position"]["value"]
        return (f"everything it holds, about {worth / stock['price']:,.2f} shares, worth ${worth:,.2f} "
                "at the last closing price, before fees.")
    share = live["rules"]["position_pct"]
    spend = stock["value"] * share / 100  # before a buy, the whole account is cash
    shares = (spend - account["fee_per_trade"]) / (stock["price"] * (1 + account["cost_pct_per_trade"] / 100))
    return (f"${spend:,.2f}, which is {'all' if share == 100 else f'{share}%'} of its fake money. After fees, "
            f"that buys about {shares:,.2f} shares at the last closing price.")


def message(live):
    """Returns (title, body), or None when there is nothing to trade or the decision isn't final."""
    stock = live["stock"]
    n = stock["next"]
    if n["provisional"] or n["action"] not in ("buy", "sell"):
        return None
    name = stock["name"]
    opens = datetime.fromisoformat(stock["next_open"])
    local = opens.astimezone(NEW_YORK)
    does = f"buy {name}" if n["action"] == "buy" else f"sell its {name}"
    closed = f"{name} closed at ${n['close']:,.2f} on {long_date(datetime.fromisoformat(n['decided_after']))}"
    why = {
        "above buy line": f"{closed}, above the buy line of ${n['buy_line']:,.2f}.",
        "below sell line": f"{closed}, below the sell line of ${n['sell_line']:,.2f}.",
        "kill switch": f"{closed}, and the account has fallen far enough from its peak to trigger the "
                       "kill switch. The bot will stop trading for good.",
    }.get(n["why"], f"{closed}. The bot's reason: {n['why']}.")
    # The title is how a decision is recognised as already sent, so nothing that can change goes in it.
    title = f"The bot will {does} at the open on {long_date(local)}"
    body = (f"The bot plans to {does}, with fake money, when the US market opens on {long_date(local)} "
            f"at {local:%H:%M} New York time ({opens:%H:%M} UTC).\n\n"
            f"**How much:** {how_much(live)}\n\n"
            f"**Why:** {why}\n\n"
            f"This describes a practice account. It isn't advice about your own money.\n\n"
            f"[Open the dashboard]({DASHBOARD})")
    return title, body


def gh(*args):
    return subprocess.run(["gh", "issue", *args], check=True, capture_output=True, text=True,
                          encoding="utf-8").stdout


def send(title, body, owner):
    """Opens the issue unless this decision already has one. Returns True if it was sent."""
    sent = json.loads(gh("list", "--state", "all", "--limit", "100", "--json", "title"))
    if any(issue["title"] == title for issue in sent):
        return False
    gh("create", "--title", title, "--body", f"@{owner} {body}")
    return True


def main():
    found = message(json.loads(OUT.read_text(encoding="utf-8")))
    owner = os.environ.get("GITHUB_REPOSITORY_OWNER")  # set only on GitHub
    if not found:
        print("Nothing to trade, so there is no message")
    elif not owner:
        print(f"Not sent, because this isn't the hosted job:\n\n{found[0]}\n\n{found[1]}")
    else:
        print(f"{'Sent' if send(*found, owner) else 'Already sent'}: {found[0]}")


if __name__ == "__main__":
    main()
