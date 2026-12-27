import json

import pytest

import notify


def live(action="buy", why="above buy line", provisional=False, position_pct=100):
    return {"rules": {"position_pct": position_pct},
            "account": {"fee_per_trade": 1, "cost_pct_per_trade": 0.1},
            "stock": {
                "name": "ANT", "next_open": "2026-12-28T14:30:00Z", "price": 157.05, "value": 500,
                "position": {"value": 314.10} if action in ("sell", "hold") else None,
                "next": {"action": action, "why": why, "provisional": provisional,
                         "decided_after": "2026-12-24", "close": 157.05, "buy_line": 130.2646,
                         "sell_line": 122.6764}}}


@pytest.fixture
def github(monkeypatch):
    """Stands in for GitHub, so tests never open a real issue."""
    issues = []

    def gh(command, *args):
        if command == "list":
            return json.dumps([{"title": i["title"]} for i in issues])
        options = dict(zip(args[::2], args[1::2]))
        issues.append({"title": options["--title"], "body": options["--body"]})
        return ""
    monkeypatch.setattr(notify, "gh", gh)
    return issues


def test_no_message_when_nothing_trades_or_the_day_is_not_over():
    assert notify.message(live("hold")) is None
    assert notify.message(live("wait", "between lines")) is None
    assert notify.message(live("buy", provisional=True)) is None


def test_buy_message_says_when_and_why():
    title, body = notify.message(live())
    assert title == "The bot will buy ANT at the open on Monday 28 December"
    assert "at 09:30 New York time (14:30 UTC)" in body
    assert "closed at $157.05 on Thursday 24 December, above the buy line of $130.26" in body
    assert "fake money" in body and "isn't advice" in body


def test_sell_message_gives_the_right_reason():
    title, body = notify.message(live("sell", "below sell line"))
    assert title.startswith("The bot will sell its ANT") and "below the sell line of $122.68" in body
    assert "kill switch" in notify.message(live("sell", "kill switch"))[1]


def test_message_says_how_much():
    # (500 - 1) / (157.05 * 1.001) shares, and 314.10 / 157.05 when selling
    buy = notify.message(live())[1]
    assert "$500.00, which is all of its fake money" in buy and "about 3.17 shares" in buy
    half = notify.message(live(position_pct=50))[1]
    assert "$250.00, which is 50% of its fake money" in half and "about 1.58 shares" in half
    sell = notify.message(live("sell", "below sell line"))[1]
    assert "everything it holds, about 2.00 shares, worth $314.10" in sell


def test_each_decision_is_sent_once(github):
    buy, sell = notify.message(live()), notify.message(live("sell", "below sell line"))
    assert notify.send(*buy, "someone") and not notify.send(*buy, "someone")
    assert notify.send(*sell, "someone")
    assert [i["title"] for i in github] == [buy[0], sell[0]]
    assert github[0]["body"].startswith("@someone ")


def test_nothing_is_sent_outside_the_hosted_job(github, monkeypatch, tmp_path, capsys):
    out = tmp_path / "live.json"
    out.write_text(json.dumps(live()), encoding="utf-8")
    monkeypatch.setattr(notify, "OUT", out)
    monkeypatch.delenv("GITHUB_REPOSITORY_OWNER", raising=False)
    notify.main()
    assert not github and "Not sent" in capsys.readouterr().out
    monkeypatch.setenv("GITHUB_REPOSITORY_OWNER", "someone")
    notify.main()
    assert len(github) == 1
