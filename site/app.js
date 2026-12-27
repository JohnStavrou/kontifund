const $ = id => document.getElementById(id);
const el = (tag, className, text) => { const e = document.createElement(tag); if (className) e.className = className; if (text != null) e.textContent = text; return e; };
const minus = s => String(s).replace("-", "−");
const pct = (v, digits = 1) => v == null ? "–" : minus(v.toFixed(digits)) + "%";
const signed = (v, digits = 2) => (v > 0 ? "+" : "") + pct(Math.abs(v) < 0.5 * 10 ** -digits ? 0 : v, digits);
const money = (currency, digits) => v => new Intl.NumberFormat("en-GB", { style: "currency", currency, currencyDisplay: "narrowSymbol", minimumFractionDigits: digits, maximumFractionDigits: digits }).format(v).replace("-", "−");
const niceDate = d => new Date(d + "T12:00").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
const shortDate = d => new Date(d + "T12:00").toLocaleDateString("en-GB", { day: "numeric", month: "short" });
const tone = v => v > 0.004 ? "up" : v < -0.004 ? "down" : "";

let live, test, fund, liveError = false;

function table(id, head, rows, empty) {
  const t = $(id);
  t.replaceChildren();
  if (!rows.length) { t.insertRow().insertCell().textContent = empty; return; }
  const top = t.createTHead().insertRow(), body = t.createTBody();
  head.forEach(h => top.append(el("th", "", h)));
  rows.forEach(r => { const tr = body.insertRow(); r.forEach(c => tr.insertCell().textContent = c); });
}

/* ---------- Live ---------- */

const ACTION = { buy: "Buy", sell: "Sell", hold: "Keep holding", wait: "Stay in cash" };
function why(code) {
  const r = live.rules;
  const trend = `the price is not above its ${r.trend_days}-day average`;
  const averages = `the ${r.fast_days}-day average is not above the ${r.slow_days}-day average`;
  return { "rules met": "both rules are met", trend, averages, both: `${trend} and ${averages}`,
    "waiting after stop": "the stop-loss was hit, so the rules must switch off and on again first",
    "kill switch": "the kill switch has ended trading on this account" }[code] || code;
}
const nextLabel = n => (n.provisional ? "So far today: " : "Next: ") + ACTION[n.action].toLowerCase() + (n.action === "buy" || n.action === "sell" ? " at the next open" : "");
const state = f => f.halted_on ? "Stopped" : f.position ? "Holding" : "In cash";

function renderCards() {
  $("cards").replaceChildren(...Object.entries(live.funds).map(([name, f]) => {
    const card = el("button", "card"), top = el("span", "top"), left = el("span"), right = el("span"), start = live.account.start_cash;
    const change = (f.price / f.previous_close - 1) * 100, gain = (f.value / start - 1) * 100;
    left.append(el("strong", "", name), el("span", "sub", f.about));
    right.style.textAlign = "right";
    right.append(el("span", "", money(f.currency, 2)(f.price)), el("span", "sub " + tone(change), signed(change) + (f.market_open ? " today" : " on " + shortDate(f.price_date))));
    top.append(left, right);
    const act = el("span", "act");
    act.append(el("strong", "", state(f)), el("span", "sub", nextLabel(f.next)));
    card.append(top, el("span", "value", money(f.currency, 2)(f.value)),
      el("span", "sub", f.started ? `${signed(gain)} since start. Buy-and-hold: ${signed((f.hold_value / start - 1) * 100)}` : `Starts ${niceDate(live.start_date)}`), act);
    card.setAttribute("aria-pressed", name === fund);
    card.onclick = () => { fund = name; render(); };
    return card;
  }));
}

function renderLive() {
  const f = live.funds[fund], r = live.rules, n = f.next, cash = money(f.currency, 2), whole = money(f.currency, 0);
  renderCards();

  $("nextText").textContent = `${n.provisional ? "If the market closed now, the bot would" : `After ${niceDate(n.decided_after)}'s close, the bot decided to`} ${{ buy: "buy at the next open", sell: "sell at the next open", hold: "keep holding", wait: "stay in cash" }[n.action]} because ${why(n.why)}.`;
  const above = (a, b) => signed((a / b - 1) * 100, 1), checks = $("checks");
  checks.replaceChildren();
  const row = (name, detail, value) => { const tr = checks.insertRow(), c = tr.insertCell(); c.textContent = name; c.append(el("span", "", detail)); tr.insertCell().textContent = value; };
  row(`Price above ${r.trend_days}-day average`, `${cash(n.close)} against ${cash(n.trend_avg)} (${above(n.close, n.trend_avg)})`, n.close > n.trend_avg ? "✓ Yes" : "✕ No");
  row(`${r.fast_days}-day above ${r.slow_days}-day average`, `${cash(n.fast_avg)} against ${cash(n.slow_avg)} (${above(n.fast_avg, n.slow_avg)})`, n.fast_avg > n.slow_avg ? "✓ Yes" : "✕ No");
  row("Stop-loss", f.position ? `Sells at ${cash(f.position.stop_price)}, ${pct((1 - f.position.stop_price / f.price) * 100)} below the price` : `Set ${r.stop_loss_pct}% below each purchase price`, f.position ? "Active" : "Not needed");
  row("Kill switch", `Ends trading if the account falls ${r.kill_switch_pct}% from its peak. Now ${pct(f.drop_from_peak_pct)} below.`, f.halted_on ? "Triggered" : "Not triggered");

  const c = f.chart, priceLine = { label: "Price", color: "--ink", values: c.price };
  $("priceTitle").textContent = `${fund} price, last 12 months`;
  lineChart($("priceChart"), {
    dates: c.dates, shaded: c.on, format: cash, label: `${fund} price and moving averages over the last year.`,
    endLabels: [priceLine], series: [priceLine, { label: `${r.fast_days}-day average`, color: "--fast", values: c.fast },
      { label: `${r.slow_days}-day average`, color: "--slow", values: c.slow }, { label: `${r.trend_days}-day average`, color: "--trend", values: c.trend }],
    markers: f.trades.flatMap(t => [{ date: t.entry_date, price: t.entry_price, side: "buy" }, ...(t.exit_date ? [{ date: t.exit_date, price: t.exit_price, side: "sell" }] : [])]),
  });

  if (f.equity.dates.length > 1) lineChart($("accountChart"), {
    dates: f.equity.dates, format: (v, axis) => (axis ? whole : cash)(v), height: 240, label: `${fund} paper account value since the start.`,
    series: [{ label: "Buy and hold", color: "--hold", values: f.equity.hold }, { label: "The bot", color: "--rules", values: f.equity.rules }],
  });
  else $("accountChart").replaceChildren(el("p", "note", `The chart starts after the first trading day, ${niceDate(live.start_date)}.`));

  table("liveTrades", ["Bought", "Price", "Sold", "Price", "Spent", "Profit", "Return", "Why it sold"],
    [...f.trades].reverse().map(t => [t.entry_date, cash(t.entry_price), t.exit_date || "–", t.exit_date ? cash(t.exit_price) : "–", cash(t.spent), cash(t.profit), signed(t.return_pct), t.reason]),
    "No trades yet.");
  table("log", ["After close on", "Decision", "Close", `${r.trend_days}-day`, `${r.fast_days}-day`, `${r.slow_days}-day`, "Recorded"],
    f.log.map(d => [d.decided_after, ACTION[d.action], cash(+d.close), cash(+d.trend_avg), cash(+d.fast_avg), cash(+d.slow_avg), d.recorded_at.slice(0, 16).replace("T", " ") + " UTC"]),
    "No decisions yet.");
}

/* ---------- Backtest ---------- */

function renderTest() {
  const R = test.rules, A = test.account, names = Object.keys(test.funds), f = test.funds[fund], s = f.full, L = f.luck;
  const cash = money(f.currency, 0), size = `Rules, ${R.position_pct}% per purchase`;
  const lost = names.filter(n => test.funds[n].full.rules_full.yearly_pct < test.funds[n].full.hold.yearly_pct).length;
  $("headline").textContent = lost === names.length ? "The rules trailed buy-and-hold on every fund" : `The rules trailed buy-and-hold on ${lost} of ${names.length} funds`;
  $("leadText").textContent = `The rules were run twice: with ${R.position_pct}% of the account per purchase, as the live bot does, and with the whole account, which is the fairer comparison with buy-and-hold.`;
  table("overview", ["Fund", "Period", size, "Rules, whole account", "Buy and hold", "Worst drop: rules, whole account", "Worst drop: buy and hold"],
    names.map(n => { const g = test.funds[n], v = g.full; return [n, `${g.from.slice(0, 4)}–${g.to.slice(0, 4)}`, pct(v.rules.yearly_pct), pct(v.rules_full.yearly_pct), pct(v.hold.yearly_pct), pct(v.rules_full.worst_drop_pct), pct(v.hold.worst_drop_pct)]; }));

  $("tabs").replaceChildren(...names.map(n => { const b = el("button", "", n); b.setAttribute("aria-pressed", n === fund); b.onclick = () => { fund = n; render(); }; return b; }));
  $("growthTitle").textContent = `${fund}: how ${cash(A.start_cash)} grew`;
  $("growthNote").textContent = `${f.from} to ${f.to}. The scale is logarithmic, so equal heights mean equal percentage changes.`;
  lineChart($("growthChart"), {
    dates: f.chart.dates, format: cash, log: true, height: 340, label: `${fund} account value over the whole test. Final values are in the table below.`,
    series: [{ label: "Buy and hold", color: "--hold", values: f.chart.hold }, { label: size, color: "--rules", values: f.chart.rules }, { label: "Rules, whole account", color: "--full", values: f.chart.rules_full }],
  });
  table("stats", ["Approach", "Final value", "Total return", "Per year", "Worst drop", "Return for risk (Sharpe)", "Time invested", "Trades", "Winning trades"],
    [[size, s.rules], ["Rules, whole account", s.rules_full], [`Buy and hold, ${R.position_pct}% invested once`, s.hold_same_size], ["Buy and hold", s.hold]]
      .map(([n, v]) => [n, cash(v.final), pct(v.total_pct), pct(v.yearly_pct), pct(v.worst_drop_pct), v.sharpe.toFixed(2), pct(v.invested_pct, 0), v.trades || "–", pct(v.win_pct, 0)]));

  const b = L.best_rules;
  $("luckText").textContent = `${L.combos} combinations of settings were tried on ${L.tuning_from.slice(0, 7)} to ${L.unseen_from.slice(0, 7)}, and the best one was kept (trend ${b.trend_days}, fast ${b.fast_days}, slow ${b.slow_days}, stop ${b.stop_loss_pct}%). On the newer years it hadn't seen, it ranked ${L.best_unseen_rank} of ${L.combos}, and ${L.combos_beating_hold_unseen || "none"} of the ${L.combos} combinations made more than buy-and-hold. These figures all use the whole account.`;
  table("luck", ["Approach", "Per year, tuning years", "Per year, unseen years", "Worst drop, tuning years", "Worst drop, unseen years"],
    [["Starter rules", L.starter], ["Best-tuned rules", L.best], ["Buy and hold", L.hold]].map(([n, v]) => [n, pct(v.tuning.yearly_pct), pct(v.unseen.yearly_pct), pct(v.tuning.worst_drop_pct), pct(v.unseen.worst_drop_pct)]));

  const price = money(f.currency, 2);
  $("testTradesTitle").textContent = `All ${f.trades.length} ${fund} trades (${R.position_pct}% per purchase)`;
  table("testTrades", ["Bought", "Price", "Sold", "Price", "Return", "Profit", "Why it sold"],
    f.trades.map(t => [t.entry_date, price(t.entry_price), t.exit_date || "–", price(t.exit_price), signed(t.return_pct), price(t.profit), t.reason]), "No trades.");
  $("method").replaceChildren(...[
    "Decisions use prices up to each day's close and trade at the next day's open.",
    `Each buy and each sell costs ${A.cost_pct_per_trade}% for fees and slippage. Taxes are not included.`,
    `Uninvested cash earns ${A.cash_interest_pct}% a year.`,
    `The ${R.stop_loss_pct}% stop-loss fills at the stop price, or at the open if the price gaps below it. After a stop, the bot waits for the rules to switch off and on again before buying.`,
    `The ${R.kill_switch_pct}% kill switch applies to the ${R.position_pct}% version only. It is off in the whole-account comparison.`,
    "Prices are adjusted for dividends, so old prices look lower than they were at the time.",
    "Past results don't predict future ones."].map(x => el("li", "", x)));
}

/* ---------- Page ---------- */

function renderStatus() {
  if (!live) return;
  const minutes = (Date.now() - new Date(live.generated_at)) / 6e4, alerts = [];
  const ago = minutes < 1.5 ? "just now" : minutes < 90 ? `${Math.round(minutes)} minutes ago` : minutes < 48 * 60 ? `${Math.round(minutes / 60)} hours ago` : `${Math.round(minutes / 1440)} days ago`;
  $("updated").textContent = "Bot last ran " + ago;
  if (minutes > 30 * 60) alerts.push(["bad", "The bot hasn't run for over a day, so these numbers are out of date. Check the latest run in the hosting account."]);
  if (liveError) alerts.push(["", "Couldn't check for new data. Showing the last version loaded, and trying again every five minutes."]);
  if (live.changed.length) alerts.push(["", `Recalculating gives a different decision from the one recorded for ${live.changed.join(", ")}. Either the rules changed after the start date or Yahoo corrected its prices.`]);
  $("alerts").replaceChildren(...alerts.map(([kind, text]) => el("p", "alert " + kind, text)));
}

function render() {
  const page = location.hash === "#backtest" ? "backtest" : "live";
  document.querySelectorAll("nav a").forEach(a => a.hash === "#" + page ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current"));
  $("live").hidden = page !== "live" || !live;
  $("backtest").hidden = page !== "backtest" || !test;
  renderStatus();
  if (page === "live" && live) renderLive();
  if (page === "backtest" && test) renderTest();
}

async function load() {
  const get = async name => { const r = await fetch(`data/${name}.json`, { cache: "no-cache" }); if (!r.ok) throw new Error(`${name}: ${r.status}`); return r.json(); };
  try {
    const [a, b] = await Promise.all([get("live"), get("backtest")]);
    const fresh = !live || a.generated_at !== live.generated_at;
    liveError = false;
    if (fresh) { live = a; test = b; fund = fund || Object.keys(live.funds)[0]; render(); } else renderStatus();
  } catch (error) {
    console.error(error);
    liveError = true;
    if (live) renderStatus(); else { $("updated").textContent = ""; $("alerts").replaceChildren(el("p", "alert bad", "Couldn't load the bot's data. Reload the page to try again.")); }
  }
}

addEventListener("hashchange", () => { render(); scrollTo(0, 0); });
let width = innerWidth;
addEventListener("resize", () => { if (innerWidth !== width) { width = innerWidth; render(); } });
setInterval(renderStatus, 30_000);
setInterval(load, 300_000);
load();
