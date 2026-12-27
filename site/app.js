const $ = id => document.getElementById(id);
const el = (tag, className, ...children) => { const e = document.createElement(tag); if (className) e.className = className; e.append(...children.filter(c => c != null)); return e; };
const minus = s => String(s).replace("-", "−");
const pct = (v, digits = 1) => v == null ? "–" : minus((Math.abs(v) < 0.5 * 10 ** -digits ? 0 : v).toFixed(digits)) + "%";
const signed = (v, digits = 2) => (v >= 0.5 * 10 ** -digits ? "+" : "") + pct(v, digits);
const money = (currency, digits) => v => new Intl.NumberFormat("en-GB", { style: "currency", currency, currencyDisplay: "narrowSymbol", minimumFractionDigits: digits, maximumFractionDigits: digits }).format(v).replace("-", "−");
const date = (d, options) => new Date(d + "T12:00").toLocaleDateString("en-GB", options);
const dayName = d => date(d, { weekday: "long", day: "numeric", month: "long" });
const shortDate = d => date(d, { day: "numeric", month: "short" });
const fullDate = d => date(d, { day: "numeric", month: "short", year: "numeric" });
const list = a => a.length < 2 ? a.join("") : a.slice(0, -1).join(", ") + " and " + a.at(-1);
const tone = v => v > 0.004 ? "up" : v < -0.004 ? "down" : "";

// Small accounts need cents; on large ones they are just clutter.
const accountMoney = (currency, start) => money(currency, start < 1000 ? 2 : 0);

let live, test, contest, fund, offline = false;

function table(id, head, rows, empty) {
  const t = $(id);
  t.replaceChildren();
  if (!rows.length) { t.insertRow().insertCell().textContent = empty; return; }
  const top = t.createTHead().insertRow(), body = t.createTBody();
  head.forEach(h => top.append(el("th", "", h)));
  rows.forEach(r => { const tr = body.insertRow(); r.forEach(c => tr.insertCell().append(c)); });
}

/* ---------- Plain-English definitions ---------- */

function definitions() {
  const r = live.rules;
  return {
    "fund": ["Fund", "A basket of many companies that you can buy a slice of in one go."],
    "average": ["Long-term average", `The average closing price over the last ${r.trend_days} trading days${r.trend_days === 200 ? ", or roughly the last ten months" : ""}. It smooths out daily noise to show the general direction.`],
    "buy line": ["Buy line", `${r.buffer_pct}% above the long-term average. When a fund closes above it, the bot wants to own it.`],
    "sell line": ["Sell line", `${r.buffer_pct}% below the long-term average. When a fund closes below it, the bot sells and waits in cash.`],
    "buffer": ["Buffer", "The gap between the sell line and the buy line. Inside it, the bot sticks with whatever it was already doing."],
    "buy and hold": ["Buy and hold", "Buying once and then leaving it alone, whatever happens. It's the simplest way to invest, and surprisingly hard to beat."],
    "worst drop": ["Worst drop", "The biggest fall from a high point to the following low. A 50% drop means every 100 shrank to 50 before recovering."],
    "kill switch": ["Kill switch", `An emergency stop. If the account falls ${r.kill_switch_pct}% from its highest value, the bot sells and stops for good.`],
    ...(r.stop_loss_pct ? { "stop-loss": ["Stop-loss", `If the price falls ${r.stop_loss_pct}% below what the bot paid, it sells straight away.`] } : {}),
    "cash": ["In cash", "The bot owns nothing right now. Its money is waiting on the side, so it can't lose or gain."],
    "open and close": ["Open and close", "The first and last prices of a trading day. The bot decides after the close and trades at the next open."],
    "return for risk": ["Return for risk", "How much an approach earned compared with how bumpy the ride was. Higher is better. Professionals call it the Sharpe ratio."],
    "backtest": ["Backtest", "Running a rule on old prices to see how it would have done. Useful, but no promise about the future."],
  };
}
const term = (text, key) => { const b = el("button", "term", text); b.type = "button"; b.dataset.term = key; return b; };
document.addEventListener("click", e => {
  const b = e.target.closest(".term");
  if (!b || !live) return;
  const [title, text] = definitions()[b.dataset.term], box = $("definition"), r = b.getBoundingClientRect();
  box.replaceChildren(el("strong", "", title), text);
  box.showPopover();
  box.style.left = Math.max(12, Math.min(innerWidth - box.offsetWidth - 12, r.left)) + "px";
  box.style.top = (r.bottom + 8 + box.offsetHeight > innerHeight ? Math.max(8, r.top - box.offsetHeight - 8) : r.bottom + 8) + "px";
});
addEventListener("scroll", () => $("definition").matches(":popover-open") && $("definition").hidePopover(), { passive: true });

/* ---------- Live ---------- */

const DID = { buy: "Buy", sell: "Sell", hold: "Keep holding", wait: "Stay in cash" };
const REASON = { "above buy line": "Above the buy line", "between lines": "Between the lines", "below sell line": "Below the sell line", "waiting after stop": "Waiting after a stop-loss", "kill switch": "Kill switch" };

function ruler({ price, average, buy, sell, format }) {
  const span = Math.max(.12, (buy / average - 1) * 3, Math.abs(price / average - 1) * 1.15);
  const at = v => 50 + (v / average - 1) / span * 50, x = at(price);
  const zone = (name, text, width) => { const z = el("span", name, text); z.style.width = width + "%"; return z; };
  const place = (e, left) => { e.style.left = left + "%"; return e; };
  const now = place(el("span", "now", "Now " + format(price)), x);
  now.style.transform = `translateX(${x < 18 ? 0 : x > 82 ? -100 : -50}%)`;
  const line = (text, v) => place(el("span", "line", text, el("br"), format(v)), at(v));
  const box = el("span", "ruler", now, el("span", "zones", zone("out", "Stay out", at(sell)), zone("mid", "Buffer", at(buy) - at(sell)), zone("in", "Own it", 100 - at(buy))),
    place(el("span", "pin"), x), line("Sell line", sell), line("Buy line", buy));
  box.style.display = "block";
  return box;
}

function explain(name, f, short) {
  const n = f.next, cash = money(f.currency, 2), away = (a, b) => pct(Math.abs(a / b - 1) * 100);
  const so = { buy: "the bot plans to buy at the next open", sell: "the bot plans to sell at the next open", hold: "the bot keeps holding", wait: "the bot stays in cash" }[n.action];
  const early = !n.provisional ? "" : short ? "So far today: " : "The market is still open, so this could change by the close. ";
  const closed = `${name} ${n.provisional ? "is at" : "closed at"} ${cash(n.close)}`;
  if (n.why === "kill switch") return "The kill switch has stopped trading on this account for good.";
  if (n.why === "waiting after stop") return early + "The stop-loss was hit, so the bot waits for the price to fall below the sell line and climb back above the buy line.";
  if (n.why === "above buy line") return early + (short ? `${n.provisional ? "above" : "Above"} the buy line, so ${so}.` : `${closed}, which is ${away(n.close, n.buy_line)} above the buy line. The trend looks upward, so ${so}.`);
  if (n.why === "below sell line") return early + (short ? `${n.provisional ? "below" : "Below"} the sell line, so ${so}.` : `${closed}, which is ${away(n.close, n.sell_line)} below the sell line. The trend looks downward, so ${so}.`);
  const next = f.position ? `It will sell if the price closes below ${cash(n.sell_line)}` : `It will buy if the price closes above ${cash(n.buy_line)}`;
  const distance = f.position ? `, ${away(n.sell_line, n.close)} lower than now.` : `, ${away(n.buy_line, n.close)} higher than now.`;
  return early + (short ? `${n.provisional ? "in" : "In"} the buffer, so ${so}.` : `${closed}, in the buffer between the two lines, so ${so}. ${next}${distance}`);
}

function renderHero() {
  const by = a => Object.entries(live.funds).filter(([, f]) => !f.halted_on && f.next.action === a).map(([n]) => n);
  const parts = [["buy", "plans to buy "], ["sell", "plans to sell "], ["hold", "is holding "], ["wait", "is staying in cash on "]].filter(([a]) => by(a).length).map(([a, text]) => text + list(by(a)));
  const stopped = Object.entries(live.funds).filter(([, f]) => f.halted_on).map(([n]) => n);
  if (stopped.length) parts.push("has stopped trading " + list(stopped));
  $("headline").textContent = `The bot ${list(parts)}.`;
  $("subline").textContent = `This is a practice run with real prices and fake money, so nothing here can cost you anything. Trading ${live.funds[fund].started ? "started" : "starts"} on ${dayName(live.start_date)}, with ${live.account.start_cash.toLocaleString("en-GB")} dollars or euros for each fund.`;
}

function renderLive() {
  const f = live.funds[fund], n = f.next, r = live.rules, start = live.account.start_cash, cash = money(f.currency, 2), axisMoney = accountMoney(f.currency, start);
  $("cards").replaceChildren(...Object.entries(live.funds).map(([name, g]) => {
    const fmt = money(g.currency, 2), change = (g.price / g.previous_close - 1) * 100, gain = (g.value / start - 1) * 100;
    const moved = el("span", "", signed(change)); moved.className = tone(change); moved.style.display = "inline";
    const card = el("button", "card",
      el("span", "top", el("span", "", el("span", "name", name), el("span", "sub", g.about)), el("span", "pill" + (g.position ? " in" : ""), g.halted_on ? "Stopped" : g.position ? "Holding" : "In cash")),
      el("span", "value", fmt(g.value)),
      el("span", "sub", g.started ? `Fake money. ${signed(gain)} since the start` : `Fake money, ready for ${shortDate(live.start_date)}`),
      ruler({ price: g.price, average: g.next.average, buy: g.next.buy_line, sell: g.next.sell_line, format: money(g.currency, 0) }),
      el("span", "sub", moved, g.market_open ? " today so far" : ` on ${shortDate(g.price_date)}, the last trading day`),
      el("span", "plan", explain(name, g, true)));
    card.type = "button";
    card.setAttribute("aria-pressed", name === fund);
    card.onclick = () => { fund = name; render(); [...document.querySelectorAll(".card")].find(c => c.getAttribute("aria-pressed") === "true")?.focus({ preventScroll: true }); };
    return card;
  }));

  $("seesTitle").textContent = `What the bot sees in ${fund}`;
  $("seesText").textContent = explain(fund, f);
  const c = f.chart, price = { label: "Price", color: "--ink", values: c.price };
  lineChart($("priceChart"), {
    dates: c.dates, shaded: c.on, format: cash, label: `${fund} price with its buy and sell lines over the last year.`,
    series: [price, { label: "Buy line", color: "--buy", values: c.buy_line, end: "Buy line" }, { label: "Sell line", color: "--sell", values: c.sell_line, end: "Sell line" }],
    markers: f.trades.flatMap(t => [{ date: t.entry_date, price: t.entry_price, side: "buy" }, ...(t.exit_date ? [{ date: t.exit_date, price: t.exit_price, side: "sell" }] : [])]),
  });

  const fact = (name, value, detail) => el("div", "", el("dt", "", name, el("b", "", value)), el("dd", "", detail));
  $("facts").replaceChildren(...[
    fact("Price", cash(f.price), f.market_open ? "Latest price today" : `Close on ${fullDate(f.price_date)}`),
    fact(term("Buy line", "buy line"), cash(n.buy_line), `${pct(Math.abs(n.buy_line / f.price - 1) * 100)} ${n.buy_line > f.price ? "above" : "below"} the price`),
    fact(term("Long-term average", "average"), cash(n.average), `Average of the last ${r.trend_days} trading days`),
    fact(term("Sell line", "sell line"), cash(n.sell_line), `${pct(Math.abs(n.sell_line / f.price - 1) * 100)} ${n.sell_line > f.price ? "above" : "below"} the price`),
    f.position ? fact("Bought at", cash(f.position.entry_price), `On ${fullDate(f.position.entry_date)}. ${signed((f.position.value / f.position.spent - 1) * 100)} so far`) : null,
    f.position?.stop_price ? fact(term("Stop-loss", "stop-loss"), cash(f.position.stop_price), "Sells straight away at this price") : null,
    fact(term("Kill switch", "kill switch"), f.halted_on ? "Triggered" : "Not triggered", f.halted_on ? `On ${fullDate(f.halted_on)}` : `The account is ${f.drop_from_peak_pct < .05 ? "at its best" : pct(f.drop_from_peak_pct) + " below its best"}. The limit is a ${r.kill_switch_pct}% fall.`),
  ].filter(Boolean));

  const gap = f.value - f.hold_value;
  $("raceText").textContent = !f.started ? `The race starts on ${dayName(live.start_date)}. From then on, this shows whether the bot does better than buying ${fund} once and leaving it alone.`
    : Math.abs(gap) < .005 ? "They're level so far."
    : `${gap > 0 ? "Yes, so far" : "Not so far"}. The bot is ${cash(Math.abs(gap))} ${gap > 0 ? "ahead of" : "behind"} someone who bought ${fund} on the first day and did nothing since.`;
  if (f.equity.dates.length > 1) lineChart($("raceChart"), {
    dates: f.equity.dates, format: (v, axis) => (axis ? axisMoney : cash)(v), height: 260, label: `${fund}: the bot's account against buying and holding.`,
    series: [{ label: "Buy and hold", color: "--hold", values: f.equity.hold }, { label: "The bot", color: "--rules", values: f.equity.rules }],
  });
  else $("raceChart").replaceChildren();

  table("liveTrades", ["Bought", "Price", "Sold", "Price", "Profit", "Return", "Why it sold"],
    [...f.trades].reverse().map(t => [fullDate(t.entry_date), cash(t.entry_price), t.exit_date ? fullDate(t.exit_date) : "Still holding", t.exit_date ? cash(t.exit_price) : "–", cash(t.profit), signed(t.return_pct), t.exit_date ? t.reason[0].toUpperCase() + t.reason.slice(1) : "–"]),
    f.started || n.action !== "buy" ? `No ${fund} trades yet. The bot is waiting for the right moment.` : `No trades yet. The first one is planned for the next market open.`);
  table("log", ["After the close on", "Decision", "Why", "Closing price", "Buy line", "Sell line", "Written down"],
    f.log.map(d => [fullDate(d.decided_after), DID[d.action], REASON[d.why] || d.why, cash(+d.close), cash(+d.buy_line), cash(+d.sell_line), `${shortDate(d.recorded_at.slice(0, 10))}, ${d.recorded_at.slice(11, 16)} UTC`]),
    "The first entry comes after the next market close.");
}

/* ---------- Past results ---------- */

function renderResults() {
  const A = test.account, names = Object.keys(test.funds), f = test.funds[fund], s = f.full, cash = accountMoney(f.currency, A.start_cash), price = money(f.currency, 2);
  const fell = names.filter(n => test.funds[n].full.rules.worst_drop_pct > test.funds[n].full.hold.worst_drop_pct).length;
  const less = names.filter(n => test.funds[n].full.rules.yearly_pct < test.funds[n].full.hold.yearly_pct).length;
  $("headline").textContent = less === names.length ? "In past tests, the bot earned less than doing nothing."
    : less === 0 ? "In past tests, the bot earned more than doing nothing." : `In past tests, the bot earned less than doing nothing on ${less} of ${names.length} funds.`;
  $("subline").textContent = `"Doing nothing" means buying once and holding. The bot's biggest falls were smaller on ${fell} of ${names.length} funds. Here is what each approach would have done with old prices.`;

  $("tabs").replaceChildren(...names.map(n => { const b = el("button", "", n); b.type = "button"; b.setAttribute("aria-pressed", n === fund); b.onclick = () => { fund = n; render(); }; return b; }));
  const side = (title, color, v, last) => { const dot = el("span", "dot"); dot.style.background = `var(${color})`;
    return el("div", "panel", el("h2", "", dot, title), el("p", "sub", `${cash(A.start_cash)} in ${f.from.slice(0, 4)} became`), el("p", "value", cash(v.final)),
      el("p", "", `That's ${pct(v.yearly_pct)} a year on average.`), el("p", "", term("Worst drop", "worst drop"), `: ${pct(Math.abs(v.worst_drop_pct), 0)}. At the low point, every ${cash(A.start_cash)} had shrunk to ${cash(A.start_cash * (1 + v.worst_drop_pct / 100))}.`), el("p", "sub", last)); };
  $("versus").replaceChildren(side("The bot", "--rules", s.rules, `${s.rules.trades} trades. Invested ${pct(s.rules.invested_pct, 0)} of the time.`), side("Buy and hold", "--hold", s.hold, "1 trade. Invested the whole time."));

  $("growthTitle").textContent = `How ${cash(A.start_cash)} in ${fund} would have grown`;
  $("growthNote").textContent = `${fullDate(f.from)} to ${fullDate(f.to)}. Each step up the left side is a bigger amount than the last, so equal heights mean equal percentage gains.`;
  lineChart($("growthChart"), { dates: f.chart.dates, format: cash, log: true, height: 340, label: `${fund} account value over the whole test.`,
    series: [{ label: "Buy and hold", color: "--hold", values: f.chart.hold }, { label: "The bot", color: "--rules", values: f.chart.rules }] });

  $("crashPanel").hidden = !f.crashes.length;
  table("crashes", ["Crash", "The bot", "Buy and hold"], f.crashes.map(c => [c.name, signed(c.rules, 0), signed(c.hold, 0)]), "");

  const C = contest, U = Object.entries(C.unseen), count = (a, b, k) => U.filter(([, u]) => u[a][k] > u[b][k]).length;
  $("contestText").textContent = `${C.rules_tried} well-known rules were ranked on prices up to 2016, across ${C.older_markets} markets. The winner was then tested once on 2017 onwards, which played no part in the choice. There it earned more than this bot's first rule in ${count("winner", "old", "yearly_pct")} of ${U.length} markets, and more than buy and hold in ${count("winner", "hold", "yearly_pct") || "none"}. It did fall less than buy and hold in ${count("winner", "hold", "worst_drop_pct")}.`;
  table("contest", ["Market, 2017 onwards", "Winner, per year", "First rule, per year", "Buy and hold, per year", "Winner, worst drop", "Buy and hold, worst drop"],
    U.map(([m, u]) => [m, pct(u.winner.yearly_pct), pct(u.old.yearly_pct), pct(u.hold.yearly_pct), pct(u.winner.worst_drop_pct, 0), pct(u.hold.worst_drop_pct, 0)]));
  $("contestNote").textContent = `The winner was "${C.winner}". The contest ran on prices to ${fullDate(C.through)}, and uses slightly stricter trading assumptions than the results above. VWCE starts in 2020. The UK, Japan and Hong Kong figures leave out dividends.`;

  const T = f.tuning, b = T.best_rules;
  $("tuningText").textContent = `${T.combos} versions of the rule were tried on ${fund}'s older years, up to ${date(T.unseen_from, { month: "long", year: "numeric" })}. The best was a ${b.trend_days}-day average with a ${b.buffer_pct}% buffer. In the newer years, ${T.earned_more_than_hold || "none"} of the ${T.combos} earned more than buy and hold, and ${T.fell_less_than_hold || "none"} had a smaller worst drop.`;
  table("tuning", ["Approach", "Per year, older years", "Per year, newer years", "Worst drop, older years", "Worst drop, newer years"],
    [["The bot's settings", T.ours], ["Best on older years", T.best], ["Buy and hold", T.hold]].map(([n, v]) => [n, pct(v.tuning.yearly_pct), pct(v.unseen.yearly_pct), pct(v.tuning.worst_drop_pct, 0), pct(v.unseen.worst_drop_pct, 0)]));

  table("stats", ["Approach", "Final value", "Total return", "Per year", "Worst drop", "Return for risk", "Time invested", "Trades", "Winning trades"],
    [["The bot", s.rules], ["Buy and hold", s.hold]].map(([n, v]) => [n, cash(v.final), pct(v.total_pct), pct(v.yearly_pct), pct(v.worst_drop_pct), v.sharpe.toFixed(2), pct(v.invested_pct, 0), v.trades || 1, pct(v.win_pct, 0)]));
  $("testTradesTitle").textContent = `All ${f.trades.length} ${fund} trades`;
  table("testTrades", ["Bought", "Price", "Sold", "Price", "Return", "Profit", "Why it sold"],
    f.trades.map(t => [fullDate(t.entry_date), price(t.entry_price), t.exit_date ? fullDate(t.exit_date) : "Still holding", price(t.exit_price), signed(t.return_pct), price(t.profit), t.exit_date ? t.reason : "–"]), "No trades.");
  const R = test.rules;
  $("method").replaceChildren(...[
    "The bot decides after each day's close and trades at the next day's open, so it never uses prices it couldn't have known.",
    `Each buy and each sell costs ${A.cost_pct_per_trade}% for fees and small price differences. Taxes are not included.`,
    "The bot can buy a fraction of a share, so small accounts work. Many brokers charge a minimum fee per trade, which isn't included here and would take a big bite out of a small account.",
    `Money waiting in cash earns ${A.cash_interest_pct ? A.cash_interest_pct + "% a year" : "nothing"}.`,
    `Each purchase uses ${R.position_pct}% of the account.`,
    R.stop_loss_pct ? `The ${R.stop_loss_pct}% stop-loss sells at that price, or at the open if the price starts the day below it.` : "There is no stop-loss. The sell line does that job.",
    `The kill switch stops the bot for good after a ${R.kill_switch_pct}% fall from its best value. ${names.some(n => test.funds[n].full.rules.halted_on) ? "It was triggered in these tests." : "It was never triggered in these tests."}`,
    "Prices are adjusted for dividends, so old prices look lower than they were at the time.",
  ].map(x => el("li", "", x)));
}

/* ---------- Guide ---------- */

function renderGuide() {
  const r = live.rules, buy = 100 + r.buffer_pct, sell = 100 - r.buffer_pct, e = money("EUR", 0), names = Object.keys(test.funds);
  $("headline").textContent = "How the bot works, in plain English";
  $("subline").textContent = "No finance knowledge needed. Tap any underlined word on this site to see what it means.";
  $("example").replaceChildren(ruler({ price: 106, average: 100, buy, sell, format: e }));
  $("exampleText").textContent = `Say a fund's long-term average price is ${e(100)}. The buy line is ${r.buffer_pct}% higher, at ${e(buy)}, and the sell line is ${r.buffer_pct}% lower, at ${e(sell)}. If the fund closes at ${e(106)}, it's above the buy line, so the bot buys the next morning. It then holds on, through ups and downs, until a day closes below the sell line.`;
  const some = k => names.filter(n => test.funds[n].full.rules[k] > test.funds[n].full.hold[k]).length;
  const more = some("yearly_pct"), safer = some("worst_drop_pct"), spy = test.funds[names[0]];
  $("goodText").replaceChildren(`It depends what you want. In tests on past prices, it earned more than simply `, term("buying and holding", "buy and hold"), ` on ${more || "none"} of the ${names.length} funds, and its `, term("worst drop", "worst drop"), ` was smaller on ${safer}. On ${names[0]}, buying and holding made ${pct(spy.full.hold.yearly_pct)} a year but once fell ${pct(-spy.full.hold.worst_drop_pct, 0)}. The bot made ${pct(spy.full.rules.yearly_pct)} a year and never fell more than ${pct(-spy.full.rules.worst_drop_pct, 0)}. `, Object.assign(el("a", "", "See the past results"), { href: "#results" }));
  $("glossary").replaceChildren(...Object.values(definitions()).flatMap(([t, d]) => [el("dt", "", t), el("dd", "", d)]));
}

/* ---------- Page ---------- */

function renderStatus() {
  if (!live) return;
  const minutes = (Date.now() - new Date(live.generated_at)) / 6e4, alerts = [];
  const ago = minutes < 1.5 ? "just now" : minutes < 90 ? `${Math.round(minutes)} minutes ago` : minutes < 48 * 60 ? `${Math.round(minutes / 60)} hours ago` : `${Math.round(minutes / 1440)} days ago`;
  $("updated").textContent = "Updated " + ago;
  if (minutes > 30 * 60) alerts.push(["bad", "The bot hasn't run for over a day, so these numbers are out of date. Check the latest run in the project's Actions tab on GitHub."]);
  if (offline) alerts.push(["", "Couldn't check for new data. You're seeing the last version loaded, and the page tries again every five minutes."]);
  if (live.changed.length) alerts.push(["", `Yahoo has corrected some prices, so the bot would now decide differently from its diary for ${live.changed.join(", ")}. The diary keeps the original.`]);
  $("alerts").replaceChildren(...alerts.map(([kind, text]) => el("p", "alert " + kind, text)));
}

const PAGES = { live: () => { renderHero(); renderLive(); }, results: renderResults, guide: renderGuide };
function render() {
  if (!live) return;
  const page = location.hash.slice(1) in PAGES ? location.hash.slice(1) : "live";
  document.querySelectorAll("nav a").forEach(a => a.hash === "#" + page ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current"));
  Object.keys(PAGES).forEach(p => $("page-" + p).hidden = p !== page);
  $("hero").hidden = false;
  renderStatus();
  PAGES[page]();
}

async function load() {
  const get = async path => { const r = await fetch(path, { cache: "no-cache" }); if (!r.ok) throw new Error(`${path}: ${r.status}`); return r.json(); };
  try {
    const [a, b, c] = await Promise.all(["data/live.json", "data/backtest.json", "contest.json"].map(get));
    const fresh = !live || a.generated_at !== live.generated_at;
    offline = false;
    if (fresh) { live = a; test = b; contest = c; fund = fund || Object.keys(live.funds)[0]; render(); } else renderStatus();
  } catch (error) {
    console.error(error);
    offline = true;
    if (live) renderStatus(); else { $("updated").textContent = ""; $("alerts").replaceChildren(el("p", "alert bad", "Couldn't load the bot's data. Reload the page to try again.")); }
  }
}

// The introduction stays closed once a reader has closed it.
try {
  if (localStorage.getItem("intro") === "closed") $("intro").open = false;
  $("intro").addEventListener("toggle", () => localStorage.setItem("intro", $("intro").open ? "open" : "closed"));
} catch { /* Storage is blocked: the introduction simply opens every time. */ }

addEventListener("hashchange", () => { render(); scrollTo(0, 0); });
let width = innerWidth;
addEventListener("resize", () => { if (innerWidth !== width) { width = innerWidth; render(); } });
setInterval(renderStatus, 30_000);
setInterval(load, 300_000);
load();
