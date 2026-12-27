// A small line chart: legend, crosshair with one tooltip for all series, optional shading and trade markers.
// A series may contain nulls where it has no value yet.
function lineChart(box, { dates, series, format, log = false, shaded, markers = [], label, height = 300 }) {
  const NS = "http://www.w3.org/2000/svg", n = dates.length;
  const el = (tag, className, text) => { const e = document.createElement(tag); if (className) e.className = className; if (text != null) e.textContent = text; return e; };
  const key = s => { const k = el("i", "key"); k.style.borderColor = `var(${s.color})`; return k; };

  const legend = el("div", "legend");
  series.forEach(s => { const item = el("span"); item.append(key(s), s.label); legend.append(item); });
  const plot = el("div", "chart"), tip = el("div", "tip");
  tip.hidden = true;
  box.replaceChildren(legend, plot);

  const W = Math.max(280, plot.clientWidth), H = height, m = { l: 62, r: 68, t: 10, b: 26 };
  const f = log ? Math.log : v => v, values = series.flatMap(s => s.values).filter(v => v != null);
  let lo = Math.min(...values), hi = Math.max(...values);
  const pad = Math.max((hi - lo) * .06, hi * .004);
  lo = log ? lo * .95 : lo - pad; hi = log ? hi * 1.05 : hi + pad;
  const x = i => m.l + i / (n - 1) * (W - m.l - m.r);
  const y = v => H - m.b - (f(v) - f(lo)) / (f(hi) - f(lo)) * (H - m.t - m.b);

  const svg = document.createElementNS(NS, "svg");
  const add = (tag, attrs, text) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); if (text != null) e.textContent = text; svg.append(e); return e; };
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.setAttribute("tabindex", 0);
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", label + " Use the left and right arrow keys to read values.");

  if (shaded) for (let i = 0; i < n; i++) {
    if (!shaded[i]) continue;
    const from = i;
    while (i + 1 < n && shaded[i + 1]) i++;
    const a = Math.max(m.l, x(from - .5)), b = Math.min(W - m.r, x(i + .5));
    add("rect", { x: a, y: m.t, width: b - a, height: H - m.t - m.b, fill: "var(--band)" });
  }

  let ticks = [];
  if (log) {
    for (let p = 10 ** Math.floor(Math.log10(lo)); p < hi; p *= 10) ticks.push(...[1, 1.5, 2, 3, 5, 7.5].map(k => k * p));
  } else {
    const raw = (hi - lo) / 5, p = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].find(k => k * p >= raw) * p;
    for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) ticks.push(v);
  }
  let last = Infinity;
  ticks.filter(v => v >= lo && v <= hi).forEach(v => {
    if (last - y(v) < 26) return;
    last = y(v);
    add("line", { x1: m.l, x2: W - m.r, y1: last, y2: last, stroke: "var(--grid)" });
    add("text", { x: m.l - 8, y: last + 4, "text-anchor": "end" }, format(v, true));
  });

  // Date labels: years for long charts, months for medium ones, days for short ones.
  const days = (new Date(dates[n - 1]) - new Date(dates[0])) / 864e5;
  const part = days > 1100 ? 4 : days > 70 ? 7 : 10;
  const text = d => part === 4 ? d.slice(0, 4) : new Date(d + "T12:00").toLocaleDateString("en-GB", part === 7 ? { month: "short", year: "2-digit" } : { day: "numeric", month: "short" });
  const starts = dates.map((d, i) => i).filter(i => part === 10 || (i && dates[i].slice(0, part) !== dates[i - 1].slice(0, part)));
  const every = Math.ceil(starts.length / ((W - m.l - m.r) / 78));
  starts.filter((_, k) => k % every === 0).forEach(i => add("text", { x: x(i), y: H - 6, "text-anchor": "middle" }, text(dates[i])));
  add("line", { x1: m.l, x2: W - m.r, y1: H - m.b, y2: H - m.b, stroke: "var(--axis)" });

  series.forEach(s => add("path", { d: s.values.map((v, i) => v == null ? "" : (i && s.values[i - 1] != null ? "L" : "M") + x(i).toFixed(1) + " " + y(v).toFixed(1)).join(""), fill: "none", stroke: `var(${s.color})`, "stroke-width": 2, "stroke-linejoin": "round" }));

  let prev = -Infinity;
  [...series].sort((a, b) => b.values[n - 1] - a.values[n - 1]).forEach(s => {
    const v = s.values[n - 1];
    prev = Math.max(y(v) + 4, prev + 15);
    add("text", { x: W - m.r + 8, y: prev, style: "fill:var(--ink)" }, s.end || format(v, true));
  });

  markers.forEach(({ date, price, side }) => {
    const i = dates.indexOf(date);
    if (i < 0) return;
    const px = x(i), py = y(price), d = side === "buy" ? 1 : -1;
    add("path", { d: `M${px} ${py + 4 * d}l6 ${11 * d}h-12z`, fill: "var(--ink)", stroke: "var(--surface)", "stroke-width": 2 });
    if (W > 480) add("text", { x: px, y: py + (d > 0 ? 30 : -19), "text-anchor": "middle", class: "mark" }, side === "buy" ? "Buy" : "Sell");
  });

  const hair = add("line", { y1: m.t, y2: H - m.b, stroke: "var(--muted)", visibility: "hidden" });
  plot.append(svg, tip);
  let at = n - 1;
  const show = i => {
    at = Math.max(0, Math.min(n - 1, i));
    hair.setAttribute("x1", x(at)); hair.setAttribute("x2", x(at)); hair.setAttribute("visibility", "visible");
    tip.hidden = false;
    tip.replaceChildren(el("div", "", dates[at]), ...series.filter(s => s.values[at] != null).map(s => { const row = el("div"); row.append(key(s), el("b", "", format(s.values[at])), el("span", "", s.label)); return row; }));
    const left = x(at) > W / 2 ? x(at) - tip.offsetWidth - 12 : x(at) + 12;
    tip.style.left = Math.max(0, Math.min(W - tip.offsetWidth, left)) + "px";
  };
  const hide = () => { tip.hidden = true; hair.setAttribute("visibility", "hidden"); };
  svg.onpointermove = e => { const r = svg.getBoundingClientRect(); show(Math.round(((e.clientX - r.left) * W / r.width - m.l) / (W - m.l - m.r) * (n - 1))); };
  svg.onpointerleave = hide;
  svg.onblur = hide;
  svg.onfocus = () => { if (svg.matches(":focus-visible")) show(at); };
  svg.onkeydown = e => { const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (step) { e.preventDefault(); show(at + step * Math.max(1, Math.round(n / 200))); } };
}
