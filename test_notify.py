import json

import pytest

import notify


def stock(action="buy", why="above buy line", provisional=False):
    return {"name": "ANT", "next_open": "2026-12-28T14:30:00Z", "next": {
        "action": action, "why": why, "provisional": provisional, "decided_after": "2026-12-24",
        "close": 157.05, "buy_line": 130.2646, "sell_line": 122.6764}}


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
    assert notify.message(stock("hold")) is None
    assert notify.message(stock("wait", "between lines")) is None
    assert notify.message(stock("buy", provisional=True)) is None


def test_buy_message_says_when_and_why():
    title, body = notify.message(stock())
    assert title == "The bot will buy ANT at the open on Monday 28 December"
    assert "at 09:30 New York time (14:30 UTC)" in body
    assert "closed at $157.05 on Thursday 24 December, above the buy line of $130.26" in body
    assert "fake money" in body and "isn't advice" in body


def test_sell_message_gives_the_right_reason():
    title, body = notify.message(stock("sell", "below sell line"))
    assert title.startswith("The bot will sell its ANT") and "below the sell line of $122.68" in body
    assert "kill switch" in notify.message(stock("sell", "kill switch"))[1]


def test_each_decision_is_sent_once(github):
    buy, sell = notify.message(stock()), notify.message(stock("sell", "below sell line"))
    assert notify.send(*buy, "someone") and not notify.send(*buy, "someone")
    assert notify.send(*sell, "someone")
    assert [i["title"] for i in github] == [buy[0], sell[0]]
    assert github[0]["body"].startswith("@someone ")


def test_nothing_is_sent_outside_the_hosted_job(github, monkeypatch, tmp_path, capsys):
    live = tmp_path / "live.json"
    live.write_text(json.dumps({"stock": stock()}), encoding="utf-8")
    monkeypatch.setattr(notify, "OUT", live)
    monkeypatch.delenv("GITHUB_REPOSITORY_OWNER", raising=False)
    notify.main()
    assert not github and "Not sent" in capsys.readouterr().out
    monkeypatch.setenv("GITHUB_REPOSITORY_OWNER", "someone")
    notify.main()
    assert len(github) == 1
