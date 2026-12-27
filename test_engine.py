import numpy as np
import pandas as pd
import pytest

from engine import Account, Rules, buy_and_hold, signal, simulate, stats

FREE = Account(start_cash=1000, cost_pct_per_trade=0)
# A tiny average and no buffer, so small hand-made examples trigger trades.
TINY = dict(trend_days=3, buffer_pct=0)


def frame(closes, opens=None, lows=None):
    closes = np.array(closes, float)
    opens = closes if opens is None else np.array(opens, float)
    lows = np.minimum(opens, closes) if lows is None else np.array(lows, float)
    return pd.DataFrame({"Open": opens, "High": np.maximum(opens, closes), "Low": lows,
                         "Close": closes}, index=pd.bdate_range("2020-01-01", periods=len(closes)))


def random_prices(n=1500, seed=1):
    rng = np.random.default_rng(seed)
    close = 100 * np.exp(np.cumsum(rng.normal(0.0003, 0.012, n)))
    open_ = np.concatenate([[100], close[:-1]]) * np.exp(rng.normal(0, 0.004, n))
    low = np.minimum(open_, close) * (1 - np.abs(rng.normal(0, 0.004, n)))
    return frame(close, open_, low)


def test_buys_at_next_open_and_sells_at_next_open():
    #               signal true at close of day 3 ->      buy day 4;  false day 5 -> sell day 6
    p = frame([10, 10, 10, 11, 12, 9.5, 9, 9], opens=[10, 10, 10, 10, 11.5, 12, 9.4, 9])
    r = simulate(p, Rules(**TINY, stop_loss_pct=50, position_pct=100, kill_switch_pct=None), FREE, 3)
    assert len(r.trades) == 1
    t = r.trades[0]
    assert (t["entry_date"], t["entry_price"]) == (p.index[4], 11.5)
    assert (t["exit_date"], t["exit_price"]) == (p.index[6], 9.4)
    assert r.equity.iloc[-1] == pytest.approx(1000 * 9.4 / 11.5)


def test_between_the_lines_it_keeps_its_last_answer():
    p = random_prices(seed=2)
    rules, close = Rules(trend_days=50, buffer_pct=3), p["Close"].tolist()
    state, expected = False, []
    for i, price in enumerate(close):  # a plain, separate version of the rule
        if i >= 49:
            average = sum(close[i - 49:i + 1]) / 50
            state = True if price > average * 1.03 else False if price < average * 0.97 else state
        expected.append(state)
    assert signal(p, rules).tolist() == expected
    no_buffer = signal(p, Rules(trend_days=50, buffer_pct=0))
    assert 2 < np.diff(np.array(expected, int)).__abs__().sum() < np.abs(np.diff(no_buffer.astype(int))).sum()


def test_costs_are_charged_on_both_sides():
    p = frame([10, 10, 10, 11, 12, 9.5, 9, 9], opens=[10, 10, 10, 10, 11.5, 12, 9.4, 9])
    r = simulate(p, Rules(**TINY, stop_loss_pct=50, position_pct=100, kill_switch_pct=None),
                 Account(1000, 1.0), 3)
    assert r.equity.iloc[-1] == pytest.approx(1000 / (11.5 * 1.01) * 9.4 * 0.99)


def test_fixed_fee_is_charged_on_both_sides():
    p = frame([10, 10, 10, 11, 12, 9.5, 9, 9], opens=[10, 10, 10, 10, 11.5, 12, 9.4, 9])
    account = Account(500, 0, fee_per_trade=1)
    r = simulate(p, Rules(**TINY, kill_switch_pct=None), account, 3)
    assert r.equity.iloc[-1] == pytest.approx(499 * 9.4 / 11.5 - 1)
    assert r.trades[0]["profit"] == pytest.approx(r.equity.iloc[-1] - 500)
    assert buy_and_hold(p, account, 3).equity.iloc[-1] == pytest.approx(499 * 9 / 10)


def test_an_account_smaller_than_the_fee_does_not_trade():
    r = simulate(frame([10, 10, 10, 11, 12, 13]), Rules(**TINY), Account(1, 0, fee_per_trade=1), 3)
    assert not r.trades and r.equity.iloc[-1] == 1


def test_position_size_leaves_the_rest_in_cash():
    p = frame([10, 10, 10, 11, 12, 13], opens=[10, 10, 10, 10, 10, 12])
    r = simulate(p, Rules(**TINY, position_pct=25, kill_switch_pct=None), FREE, 3)
    assert r.trades[0]["spent"] == 250
    assert r.equity.iloc[-1] == pytest.approx(750 + 250 * 13 / 10)


def test_stop_fills_at_stop_price_or_at_a_worse_open():
    rules = Rules(**TINY, stop_loss_pct=10, position_pct=100, kill_switch_pct=None)
    inside = frame([10, 10, 10, 11, 12, 12], opens=[10, 10, 10, 10, 10, 11],
                   lows=[10, 10, 10, 10, 10, 8.5])
    t = simulate(inside, rules, FREE, 3).trades[0]
    assert t["reason"] == "stop-loss" and t["exit_price"] == pytest.approx(9)
    gap = frame([10, 10, 10, 11, 12, 8], opens=[10, 10, 10, 10, 10, 7.5],
                lows=[10, 10, 10, 10, 10, 7])
    assert simulate(gap, rules, FREE, 3).trades[0]["exit_price"] == 7.5


def test_after_a_stop_it_waits_for_the_rules_to_reset():
    # Signal stays true after the stop on day 5, so no re-buy until it goes false then true.
    closes = [10, 10, 10, 11, 12, 13, 14, 15, 5, 5, 5, 8, 9]
    lows = list(closes)
    lows[5] = 1
    p = frame(closes, lows=lows)
    r = simulate(p, Rules(**TINY, stop_loss_pct=10, position_pct=100, kill_switch_pct=None), FREE, 3)
    assert [t["entry_date"] for t in r.trades] == [p.index[4], p.index[12]]


def test_kill_switch_sells_and_never_trades_again():
    p = frame([10, 10, 10, 11, 12, 13, 10, 10, 10, 11, 12, 13, 14],
              lows=[10, 10, 10, 11, 12, 13, 10, 10, 10, 11, 12, 13, 14])
    r = simulate(p, Rules(**TINY, stop_loss_pct=50, position_pct=100, kill_switch_pct=15), FREE, 3)
    assert r.halted_on == p.index[6]
    assert len(r.trades) == 1 and r.trades[0]["reason"] == "kill switch"
    assert r.equity.iloc[-1] == r.equity.iloc[-2]


def test_future_prices_cannot_change_past_results():
    p = random_prices()
    changed = p.copy()
    changed.iloc[900:] *= 3
    rules, acct = Rules(buffer_pct=1), Account()
    a, b = simulate(p, rules, acct, 200), simulate(changed, rules, acct, 200)
    pd.testing.assert_series_equal(a.equity.iloc[:700], b.equity.iloc[:700])


def test_matches_an_independent_calculation():
    """No costs, stop, or kill switch: compare with a separate vectorised version."""
    p = random_prices()
    rules = Rules(buffer_pct=0, kill_switch_pct=None)
    held = pd.Series(signal(p, rules), index=p.index).shift(1, fill_value=False)  # held during day
    before = held.shift(1, fill_value=False)
    prev = p["Close"].shift(1)
    growth = pd.Series(1.0, index=p.index)
    growth[held & before] = p["Close"] / prev
    growth[held & ~before] = p["Close"] / p["Open"]
    growth[~held & before] = p["Open"] / prev
    expected = 1000 * growth.iloc[200:].cumprod()
    # If already "held" at the start, day one is an entry at the open in the simulation.
    if held.iloc[200] and before.iloc[200]:
        expected *= (p["Close"] / p["Open"]).iloc[200] / growth.iloc[200]
    elif before.iloc[200]:
        expected /= growth.iloc[200]
    got = simulate(p, rules, FREE, 200)
    assert len(got.trades) > 5
    np.testing.assert_allclose(got.equity, expected, rtol=1e-9)


def test_profits_add_up_to_the_account_change():
    p = random_prices(seed=5)
    r = simulate(p, Rules(buffer_pct=1, stop_loss_pct=8), Account(), 200)
    assert len(r.trades) > 3
    assert sum(t["profit"] for t in r.trades) == pytest.approx(r.equity.iloc[-1] - 10_000)


def test_stats_and_buy_and_hold():
    p = frame([10, 10, 20, 10, 30])
    s = stats(buy_and_hold(p, FREE, 1))
    assert s["total_pct"] == pytest.approx(200)
    assert s["worst_drop_pct"] == pytest.approx(-50)
