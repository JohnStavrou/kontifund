from datetime import datetime, timezone

import pandas as pd
import pytest

from bot import run_fund, update_log
from engine import Account, Rules, simulate
from prices import clean, still_trading
from test_engine import FREE, TINY, frame, random_prices

RULES = Rules(**TINY, stop_loss_pct=10, position_pct=100, kill_switch_pct=None)
LATER = datetime(2026, 1, 1, tzinfo=timezone.utc)


def utc(*parts):
    return datetime(*parts, tzinfo=timezone.utc)


def test_before_the_first_day_there_is_a_decision_but_no_trade():
    p = frame([10, 10, 10, 11])
    view, final = run_fund("SPY", p, RULES, FREE, "2030-01-01", LATER)
    assert not view["started"] and view["value"] == 1000 and view["position"] is None
    assert [d["action"] for d in final] == ["buy"]


def test_next_day_acts_on_the_earlier_decision():
    p = frame([10, 10, 10, 11, 12], opens=[10, 10, 10, 10, 11.5])
    view, final = run_fund("SPY", p, RULES, FREE, p.index[4], LATER)
    assert view["position"]["entry_price"] == 11.5
    assert view["value"] == pytest.approx(1000 * 12 / 11.5)
    assert [d["action"] for d in final] == ["buy", "hold"]


def test_an_unfinished_day_is_shown_but_never_logged():
    p = frame([10, 10, 10, 11, 12])
    p.index = pd.bdate_range(end="2026-12-28", periods=5)
    during, after = utc(2026, 12, 28, 18, 0), utc(2026, 12, 28, 21, 25)
    view, final = run_fund("SPY", p, RULES, FREE, "2026-12-28", during)
    assert view["next"]["provisional"] and [d["decided_after"] for d in final] == ["2026-12-25"]
    view, final = run_fund("SPY", p, RULES, FREE, "2026-12-28", after)
    assert not view["next"]["provisional"] and final[-1]["decided_after"] == "2026-12-28"


def test_market_close_uses_each_exchanges_own_clock():
    d = pd.Timestamp("2026-07-01")  # summer time in both places
    assert still_trading("SPY", d, utc(2026, 7, 1, 20, 10))
    assert not still_trading("SPY", d, utc(2026, 7, 1, 20, 25))
    assert still_trading("VWCE", d, utc(2026, 7, 1, 15, 50))
    assert not still_trading("VWCE", d, utc(2026, 7, 1, 16, 0))
    assert not still_trading("SPY", pd.Timestamp("2026-06-30"), utc(2026, 7, 1, 15, 0))


def test_decisions_are_logged_once_and_never_rewritten(tmp_path):
    path = tmp_path / "log" / "decisions.csv"
    d = dict(fund="SPY", decided_after="2026-12-24", close=1, average=1, buy_line=1,
             sell_line=1, action="buy", why="above buy line", rules="A")
    update_log([d], utc(2026, 12, 27), path)
    before = path.read_text()
    rows, changed = update_log([{**d, "action": "wait"}], utc(2026, 12, 28), path)
    assert path.read_text() == before and len(changed) == 1 and rows[0]["action"] == "buy"
    rows, changed = update_log([d, {**d, "decided_after": "2026-12-28"}], utc(2026, 12, 29), path)
    assert len(rows) == 2 and not changed


def test_new_rules_start_new_log_entries(tmp_path):
    path = tmp_path / "decisions.csv"
    d = dict(fund="SPY", decided_after="2026-12-24", close=1, average=1, buy_line=1,
             sell_line=1, action="buy", why="above buy line", rules="A")
    update_log([d], utc(2026, 12, 27), path)
    rows, changed = update_log([{**d, "action": "wait", "rules": "B"}], utc(2026, 12, 28), path)
    assert [r["rules"] for r in rows] == ["A", "B"] and not changed
    assert len(path.read_text().splitlines()) == 3


def test_every_trade_follows_the_previous_days_decision():
    p = random_prices(seed=3)
    r = simulate(p, Rules(buffer_pct=0), Account(), 200)
    said = {d: a for d, a, _ in r.decisions}
    yesterday = dict(zip(p.index[1:], p.index))
    assert len(r.trades) > 5
    for t in r.trades:
        assert said[yesterday[t["entry_date"]]] == "buy"
        if t["reason"] == "fell below the sell line":
            assert said[yesterday[t["exit_date"]]] == "sell"


def test_days_without_real_prices_are_dropped():
    p = frame([10, 10, 10])
    p.iloc[1, p.columns.get_loc("Open")] = 0
    p.iloc[2, p.columns.get_loc("Close")] = float("nan")
    assert list(clean(p).index) == [p.index[0]]
