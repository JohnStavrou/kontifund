const $ = id => document.getElementById(id);
const el = (tag, className, ...children) => { const e = document.createElement(tag); if (className) e.className = className; e.append(...children.filter(c => c != null)); return e; };
const minus = s => String(s).replace("-", "−");
const pct = (v, digits = 1) => v == null ? "–" : minus((Math.abs(v) < 0.5 * 10 ** -digits ? 0 : v).toFixed(digits)) + "%";
const signed = (v, digits = 2) => (v >= 0.5 * 10 ** -digits ? "+" : "") + pct(v, digits);
const money = (currency, digits) => v => new Intl.NumberFormat("en-GB", { style: "currency", currency, currencyDisplay: "narrowSymbol", minimumFractionDigits: digits, maximumFractionDigits: digits }).format(v).replace("-", "−");
const gained = currency => v => new Intl.NumberFormat("en-GB", { style: "currency", currency, currencyDisplay: "narrowSymbol", signDisplay: "exceptZero" }).format(v).replace("-", "−");
const date = (d, options) => new Date(d + "T12:00").toLocaleDateString("en-GB", options);
const dayName = d => date(d, { weekday: "long", day: "numeric", month: "long" });
const shortDate = d => date(d, { day: "numeric", month: "short" });
const fullDate = d => date(d, { day: "numeric", month: "short", year: "numeric" });
const list = a => a.length < 2 ? a.join("") : a.slice(0, -1).join(", ") + " and " + a.at(-1);
// Market times arrive in UTC and are shown on the reader's own clock.
const moment = t => new Date(t).toLocaleString("en-GB", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
const tone = v => v > 0.004 ? "up" : v < -0.004 ? "down" : "";

// Small accounts need cents; on large ones they are just clutter.
const accountMoney = (currency, start) => money(currency, start < 1000 ? 2 : 0);

let live, test, company, offline = false;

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
    "fees": ["Fees", `What the broker charges. Here it's ${money(live.stock.currency, 2)(live.account.fee_per_trade)} for every buy and every sell, plus ${live.account.cost_pct_per_trade}% for the small gap between buying and selling prices.`],
    "average": ["Recent average", `The average closing price over the last ${r.trend_days} trading days${r.trend_days === 20 ? ", or about a month" : ""}. It smooths out daily noise to show the general direction.`],
    "buy line": ["Buy line", `${r.buffer_pct}% above the recent average. When the price closes above it, the bot wants to own the stock.`],
    "sell line": ["Sell line", `${r.buffer_pct}% below the recent average. When the price closes below it, the bot sells and waits in cash.`],
    "buffer": ["Buffer", "The gap between the sell line and the buy line. Inside it, the bot sticks with whatever it was already doing."],
    "buy and hold": ["Buy and hold", "Buying once and then leaving it alone, whatever happens. It's the simplest way to invest, and surprisingly hard to beat."],
    "worst drop": ["Worst drop", "The biggest fall from a high point to the following low. A 50% drop means every 100 shrank to 50 before recovering."],
    "kill switch": ["Kill switch", `An emergency stop. If the account falls ${r.kill_switch_pct}% from its highest value, the bot sells and stops for good.`],
    ...(r.stop_loss_pct ? { "stop-loss": ["Stop-loss", `If the price falls ${r.stop_loss_pct}% below what the bot paid, it sells straight away.`] } : {}),
    "cash": ["In cash", "The bot owns nothing right now. Its money is waiting on the side, so it can't lose or gain."],
    "open and close": ["Open and close", "The first and last prices of a trading day. The US market opens at 9:30 and closes at 16:00 New York time. The bot decides after the close and trades at the next open."],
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
  const zone = (name, text, width) => { const z = el("span", name + (width < 15 ? " thin" : ""), text); z.style.width = width + "%"; return z; };
  const place = (e, left) => { e.style.left = left + "%"; return e; };
  const now = place(el("span", "now", "Now " + format(price)), x);
  now.style.transform = `translateX(${x < 18 ? 0 : x > 82 ? -100 : -50}%)`;
  const line = (text, v, side) => place(el("span", "line " + side, text, el("br"), format(v)), at(v));
  const box = el("span", "ruler", now, el("span", "zones", zone("out", "Bot stays out", at(sell)), zone("mid", "Buffer", at(buy) - at(sell)), zone("in", "Bot owns it", 100 - at(buy))),
    place(el("span", "pin"), x), line("Sell line", sell, "left"), line("Buy line", buy, "right"));
  box.style.display = "block";
  return box;
}

function explain(f) {
  const n = f.next, cash = money(f.currency, 2), away = (a, b) => pct(Math.abs(a / b - 1) * 100);
  if (n.why === "kill switch") return "The kill switch has stopped trading on this account for good.";
  const so = { buy: "the bot plans to buy at the next open", sell: "the bot plans to sell at the next open", hold: "the bot keeps holding", wait: "the bot stays in cash" }[n.action];
  const early = n.provisional ? "The market is still open, so this could change by the close. " : "";
  if (n.why === "waiting after stop") return early + "The stop-loss was hit, so the bot waits for the price to fall below the sell line and climb back above the buy line.";
  const closed = `${f.name} ${n.provisional ? "is at" : "closed at"} ${cash(n.close)}`;
  const seen = n.why === "above buy line" ? `${closed}, which is ${away(n.close, n.buy_line)} above the buy line. The recent trend is up, so ${so}.`
    : n.why === "below sell line" ? `${closed}, which is ${away(n.close, n.sell_line)} below the sell line. The recent trend is down, so ${so}.`
    : `${closed}, in the buffer between the two lines, so ${so}.`;
  const owns = n.action === "buy" || n.action === "hold", next = owns ? n.sell_line : n.buy_line;
  return `${early}${seen} It would ${owns ? "sell" : "buy"} after a close ${owns ? "below" : "above"} ${cash(next)}, which is ${away(next, n.close)} ${next < n.close ? "lower" : "higher"} than now. The lines move a little every day.`;
}

function renderHero() {
  const f = live.stock, n = f.next, stopped = f.halted_on && n.action === "wait";
  const does = stopped ? `has stopped trading ${f.name}` : { buy: `plans to buy ${f.name}`, sell: `plans to sell its ${f.name}`, hold: `is holding ${f.name}`, wait: `is staying out of ${f.name}` }[n.action];
  $("headline").textContent = `${n.provisional && !stopped ? "So far today, the" : "The"} bot ${does}.`;
  $("subline").textContent = `This is a practice account that follows one fixed rule, with real prices and fake money. It isn't advice about your own money. ${f.started ? `Trading started on ${dayName(live.start_date)}` : `Trading starts on ${dayName(live.start_date)}`}, with ${money(f.currency, 0)(live.account.start_cash)}.`;

  $("word").textContent = stopped ? "Stopped" : DID[n.action] + (n.provisional ? ", so far" : "");
  $("when").textContent = stopped ? `The kill switch ended trading on ${fullDate(f.halted_on)}.`
    : n.provisional ? `The market is open. The decision is final after the close: ${moment(f.next_decision)}, your time.`
    : n.action === "buy" || n.action === "sell" ? `At the next market open: ${moment(f.next_open)}, your time.`
    : `Nothing to trade. The next decision comes after the close: ${moment(f.next_decision)}, your time.`;
}

function renderLive() {
  const f = live.stock, n = f.next, r = live.rules, A = live.account, cash = money(f.currency, 2), axisMoney = accountMoney(f.currency, A.start_cash);
  const change = (f.price / f.previous_close - 1) * 100, moved = el("span", tone(change), signed(change));
  $("price").textContent = cash(f.price);
  $("move").replaceChildren(moved, f.market_open ? " today so far" : ` on ${shortDate(f.price_date)}, the last trading day`);
  $("account").textContent = cash(f.value);
  $("gain").textContent = f.started ? `${signed((f.value / A.start_cash - 1) * 100)} since the start` : `Ready for ${shortDate(live.start_date)}`;
  $("ruler").replaceChildren(ruler({ price: f.price, average: n.average, buy: n.buy_line, sell: n.sell_line, format: cash }));
  $("why").textContent = explain(f);

  const c = f.chart;
  lineChart($("priceChart"), {
    dates: c.dates, shaded: c.on, format: cash, label: `${f.name} price with the bot's buy and sell lines.`,
    series: [{ label: "Price", color: "--ink", values: c.price }, { label: "Buy line", color: "--buy", values: c.buy_line, end: "Buy line" }, { label: "Sell line", color: "--sell", values: c.sell_line, end: "Sell line" }],
    markers: f.trades.flatMap(t => [{ date: t.entry_date, price: t.entry_price, side: "buy" }, ...(t.exit_date ? [{ date: t.exit_date, price: t.exit_price, side: "sell" }] : [])]),
  });

  const fact = (name, value, detail) => el("div", "", el("dt", "", name, el("b", "", value)), el("dd", "", detail));
  $("facts").replaceChildren(...[
    fact(term("Buy line", "buy line"), cash(n.buy_line), `${pct(Math.abs(n.buy_line / f.price - 1) * 100)} ${n.buy_line > f.price ? "above" : "below"} the price`),
    fact(term("Recent average", "average"), cash(n.average), `Average of the last ${r.trend_days} trading days`),
    fact(term("Sell line", "sell line"), cash(n.sell_line), `${pct(Math.abs(n.sell_line / f.price - 1) * 100)} ${n.sell_line > f.price ? "above" : "below"} the price`),
    f.position ? fact("Bought at", cash(f.position.entry_price), `On ${fullDate(f.position.entry_date)}. ${signed((f.position.value / f.position.spent - 1) * 100)} so far`) : null,
    f.position?.stop_price ? fact(term("Stop-loss", "stop-loss"), cash(f.position.stop_price), "Sells straight away at this price") : null,
    fact(term("Fees", "fees"), cash(A.fee_per_trade), `For each trade, so ${cash(2 * A.fee_per_trade)} to buy and sell once`),
    fact(term("Kill switch", "kill switch"), f.halted_on ? "Triggered" : "Not triggered", f.halted_on ? `On ${fullDate(f.halted_on)}` : `The account is ${f.drop_from_peak_pct < .05 ? "at its best" : pct(f.drop_from_peak_pct) + " below its best"}. The limit is a ${r.kill_switch_pct}% fall.`),
    fact("Days on the market", String(f.days_listed), `Trading days since ${fullDate(f.listed)}. That's very little history to go on.`),
  ].filter(Boolean));

  const gap = f.value - f.hold_value;
  $("raceText").textContent = !f.started ? `The race starts on ${dayName(live.start_date)}. From then on, this shows whether the bot does better than buying ${f.name} once and leaving it alone.`
    : Math.abs(gap) < .005 ? "They're level so far."
    : `${gap > 0 ? "Yes, so far" : "Not so far"}. The bot is ${cash(Math.abs(gap))} ${gap > 0 ? "ahead of" : "behind"} someone who bought ${f.name} on the first day and did nothing since.`;
  if (f.equity.dates.length > 1) lineChart($("raceChart"), {
    dates: f.equity.dates, format: (v, axis) => (axis ? axisMoney : cash)(v), height: 260, label: `${f.name}: the bot's account against buying and holding.`,
    series: [{ label: "Buy and hold", color: "--hold", values: f.equity.hold }, { label: "The bot", color: "--rules", values: f.equity.rules }],
  });
  else $("raceChart").replaceChildren();

  table("liveTrades", ["Bought", "Price", "Sold", "Price", "Profit", "Return", "Why it sold"],
    [...f.trades].reverse().map(t => [fullDate(t.entry_date), cash(t.entry_price), t.exit_date ? fullDate(t.exit_date) : "Still holding", t.exit_date ? cash(t.exit_price) : "–", cash(t.profit), signed(t.return_pct), t.exit_date ? t.reason[0].toUpperCase() + t.reason.slice(1) : "–"]),
    f.started || n.action !== "buy" ? "No trades yet. The bot is waiting for the price to close above the buy line." : "No trades yet. The first one is planned for the next market open.");
  // Each day's change in the account. The day before trading starts has none.
  const { dates, rules: values } = f.equity, change$ = gained(f.currency);
  const dayChange = d => { const i = dates.indexOf(d), v = i > 0 ? values[i] - values[i - 1] : null; return v == null ? "–" : el("span", tone(v), change$(v)); };
  table("log", ["After the close on", "Decision", "Gained or lost that day", "Why", "Closing price", "Buy line", "Sell line", "Written down"],
    f.log.map(d => [fullDate(d.decided_after), DID[d.action], dayChange(d.decided_after), REASON[d.why] || d.why, cash(+d.close), cash(+d.buy_line), cash(+d.sell_line), `${shortDate(d.recorded_at.slice(0, 10))}, ${d.recorded_at.slice(11, 16)} UTC`]),
    "The first entry comes after the next market close.");
}

/* ---------- Past results ---------- */

// How many of the tested companies pass a check.
const tally = check => Object.values(test.companies).filter(check).length;
const earnedMore = c => c.full.rules.yearly_pct > c.full.hold.yearly_pct;
const fellLess = c => c.full.rules.worst_drop_pct > c.full.hold.worst_drop_pct;

function renderResults() {
  const A = test.account, R = test.rules, names = Object.keys(test.companies), all = names.length, stock = live.stock;
  if (!(company in test.companies)) company = names[0];
  const f = test.companies[company], s = f.full, cash = accountMoney(stock.currency, A.start_cash), price = money(stock.currency, 2);
  $("headline").textContent = `On other companies, this rule beat simply holding ${tally(earnedMore)} times out of ${all}.`;
  $("subline").textContent = `${stock.name} has only been on the market for ${stock.days_listed} trading days, which is far too short to test a rule on. So this is the same rule on ${all} well-known companies, each starting in its own first weeks on the market.`;

  const stopped = tally(c => c.full.rules.halted_on);
  $("companiesText").replaceChildren(`Each test started with ${cash(A.start_cash)} and paid the same fees as the live bot. In the first year, the bot earned more than `, term("buying and holding", "buy and hold"), ` on ${tally(c => c.first_year_pct.rules > c.first_year_pct.hold)} of ${all} companies, and it lost money on ${tally(c => c.first_year_pct.rules < 0)}. Its `, term("worst drop", "worst drop"), ` was smaller on ${tally(fellLess)} of ${all}.`);
  table("companies", ["Company", "Bot, first year", "Holding, first year", "Bot, per year overall", "Holding, per year overall", "Bot, worst drop", "Holding, worst drop", "Kill switch"],
    names.map(n => { const c = test.companies[n], { rules, hold } = c.full; return [n, signed(c.first_year_pct.rules, 0), signed(c.first_year_pct.hold, 0), signed(rules.yearly_pct, 0), signed(hold.yearly_pct, 0), pct(rules.worst_drop_pct, 0), pct(hold.worst_drop_pct, 0), rules.halted_on ? date(rules.halted_on, { month: "short", year: "numeric" }) : "Never"]; }), "");
  $("companiesNote").replaceChildren("The ", term("kill switch", "kill switch"), ` stopped the bot for good on ${stopped} of ${all} companies. That is a big reason its falls were smaller, and it also means the bot missed whatever happened next. All ${all} companies are still on the market. Ones that failed or were bought, like Twitter, are missing, which makes both approaches look better than they really were.`);

  const pick = $("company");
  pick.replaceChildren(...names.map(n => { const o = el("option", "", n); o.value = n; o.selected = n === company; return o; }));
  pick.onchange = () => { company = pick.value; renderResults(); };
  const side = (title, color, v, last) => { const dot = el("span", "dot"); dot.style.background = `var(${color})`;
    return el("div", "panel", el("h2", "", dot, title), el("p", "sub", `${cash(A.start_cash)} in ${company} in ${f.from.slice(0, 4)} became`), el("p", "value", cash(v.final)),
      el("p", "", `That's ${pct(v.yearly_pct)} a year on average.`), el("p", "", term("Worst drop", "worst drop"), `: ${pct(Math.abs(v.worst_drop_pct), 0)}. At the low point, every ${cash(A.start_cash)} had shrunk to ${cash(A.start_cash * (1 + v.worst_drop_pct / 100))}.`), el("p", "sub", last)); };
  $("versus").replaceChildren(side("The bot", "--rules", s.rules, `${s.rules.trades} trades. ${s.rules.halted_on ? `Stopped for good by the kill switch on ${fullDate(s.rules.halted_on)}.` : `Invested ${pct(s.rules.invested_pct, 0)} of the time.`}`), side("Buy and hold", "--hold", s.hold, "1 trade. Invested the whole time."));

  $("growthTitle").textContent = `How ${cash(A.start_cash)} in ${company} would have grown`;
  $("growthNote").textContent = `${fullDate(f.from)} to ${fullDate(f.to)}. Each step up the left side is a bigger amount than the last, so equal heights mean equal percentage gains.`;
  lineChart($("growthChart"), { dates: f.chart.dates, format: cash, log: true, height: 340, label: `${company} account value over the whole test.`,
    series: [{ label: "Buy and hold", color: "--hold", values: f.chart.hold }, { label: "The bot", color: "--rules", values: f.chart.rules }] });

  table("stats", ["Approach", "Final value", "Total return", "Per year", "Worst drop", "Return for risk", "Time invested", "Trades", "Winning trades"],
    [["The bot", s.rules], ["Buy and hold", s.hold]].map(([n, v]) => [n, cash(v.final), pct(v.total_pct), pct(v.yearly_pct), pct(v.worst_drop_pct), v.sharpe.toFixed(2), pct(v.invested_pct, 0), v.trades || 1, pct(v.win_pct, 0)]));
  $("testTradesTitle").textContent = `All ${f.trades.length} ${company} trades`;
  table("testTrades", ["Bought", "Price", "Sold", "Price", "Return", "Profit", "Why it sold"],
    f.trades.map(t => [fullDate(t.entry_date), price(t.entry_price), t.exit_date ? fullDate(t.exit_date) : "Still holding", price(t.exit_price), signed(t.return_pct), price(t.profit), t.exit_date ? t.reason : "–"]), "No trades.");
  $("method").replaceChildren(...[
    "The list of companies and the rule were both fixed before looking at any results, and neither was changed afterwards.",
    `Each test starts once the company has ${R.trend_days} days of prices, because the rule needs them for its first average.`,
    "The bot decides after each day's close and trades at the next day's open, so it never uses prices it couldn't have known.",
    `Each buy and each sell costs ${price(A.fee_per_trade)}, plus ${A.cost_pct_per_trade}% for small price differences. Taxes and currency conversion are not included.`,
    "The bot can buy a fraction of a share. Some brokers don't allow that.",
    `Money waiting in cash earns ${A.cash_interest_pct ? A.cash_interest_pct + "% a year" : "nothing"}.`,
    `Each purchase uses ${R.position_pct}% of the account.`,
    R.stop_loss_pct ? `The ${R.stop_loss_pct}% stop-loss sells at that price, or at the open if the price starts the day below it.` : "There is no stop-loss. The sell line does that job.",
    `The kill switch stops the bot for good after a ${R.kill_switch_pct}% fall from its best value.`,
    "Prices are adjusted for dividends and share splits, so old prices look lower than they were at the time.",
  ].map(x => el("li", "", x)));
}

/* ---------- Guide ---------- */

function renderGuide() {
  const f = live.stock, r = live.rules, A = live.account, buy = 100 + r.buffer_pct, sell = 100 - r.buffer_pct, e = money(f.currency, 0), cash = money(f.currency, 2), all = Object.keys(test.companies).length;
  $("headline").textContent = "How the bot works, in plain English";
  $("subline").textContent = "No finance knowledge needed. Tap any underlined word on this site to see what it means.";
  $("example").replaceChildren(ruler({ price: 106, average: 100, buy, sell, format: e }));
  $("exampleText").textContent = `Say the recent average price is ${e(100)}. The buy line is ${r.buffer_pct}% higher, at ${e(buy)}, and the sell line is ${r.buffer_pct}% lower, at ${e(sell)}. If ${f.name} closes at ${e(106)}, it's above the buy line, so the bot buys at the next open. It then holds on, through ups and downs, until a day closes below the sell line.`;
  $("feesText").replaceChildren("Because of ", term("fees", "fees"), `. Buying and selling once costs ${cash(2 * A.fee_per_trade)}. Doing that every trading day would cost about ${e(500 * A.fee_per_trade)} a year, and this account started with ${e(A.start_cash)}. So the bot makes a decision every day, but most days that decision is to do nothing.`);
  $("shortText").textContent = `The bot averages the last ${r.trend_days} trading days because ${f.name} is so new. Longer averages, such as 200 days, are steadier and better tested, but ${f.name} has only ${f.days_listed} days of prices. A short average reacts faster, and it also gets fooled more often by moves that don't last.`;
  $("goodText").replaceChildren(`Nobody knows yet for ${f.name}. On ${all} other companies, it earned more than simply `, term("buying and holding", "buy and hold"), ` on ${tally(earnedMore)}, and its `, term("worst drop", "worst drop"), ` was smaller on ${tally(fellLess)}. In the first year, it lost money on ${tally(c => c.first_year_pct.rules < 0)}. `, Object.assign(el("a", "", "See the past results"), { href: "#results" }));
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
  if (live.changed.length) alerts.push(["", `Yahoo has corrected some prices, so the bot would now decide differently from its diary for ${list(live.changed.map(fullDate))}. The diary keeps the original.`]);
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
    const [a, b] = await Promise.all(["data/live.json", "data/backtest.json"].map(get));
    const fresh = !live || a.generated_at !== live.generated_at;
    offline = false;
    if (fresh) { live = a; test = b; render(); } else renderStatus();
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
