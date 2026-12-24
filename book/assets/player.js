/* The player. SCENE (tools/book/scenes/*.js) is plain data: boards say where things stand, steps say what
   changes and which messages travel. State is cumulative while consecutive steps stay on one board. */
{
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const md = (s) => esc(s).replace(/`([^`]+)`/g, "<code>$1</code>").replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>");
const PARTS = [["Bài toán", "ink"], ["Cách nghĩ thông thường", "bad"], ["Thiết kế", "go"], ["Khi có sự cố", "warn"], ["Cần nhớ", "ok"]];
const ICON = {
  client: ["ink", "M4 5h16v11H4zM2 19h20"], phone: ["ink", "M7 2h10v20H7zM11 18.5h2"], user: ["ink", "M12 4a4 4 0 1 1 0 8 4 4 0 0 1 0-8zM4 21c0-5 4-6.500 8-6.500s8 1.500 8 6.500"],
  lb: ["run", "M12 6v4M12 10L5 16M12 10l7 6M12 10v6M10 2h4v4h-4zM3 16h4v5H3zM10 16h4v5h-4zM17 16h4v5h-4z"], api: ["run", "M4 4h16v7H4zM4 13h16v7H4zM8 7.500h.01M8 16.500h.01M12 7.500h5M12 16.500h5"],
  worker: ["run", "M12 8a4 4 0 1 1 0 8 4 4 0 0 1 0-8zM12 2v4M12 18v4M2 12h4M18 12h4M5 5l3 3M16 16l3 3M19 5l-3 3M8 16l-3 3"], search: ["run", "M10 4a6 6 0 1 1 0 12 6 6 0 0 1 0-12zM15 15l6 6"],
  lock: ["run", "M6 11h12v9H6zM8 11V8a4 4 0 0 1 8 0v3"], clock: ["run", "M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18zM12 7v5l3 3"], chart: ["run", "M4 20V10M10 20V4M16 20v-8M3 20h18"],
  db: ["data", "M4 6c0-4 16-4 16 0v12c0 4-16 4-16 0zM4 6c0 4 16 4 16 0M4 12c0 4 16 4 16 0"], cache: ["data", "M13 2L5 14h6l-1 8 8-12h-6z"], store: ["data", "M4 6h16l-2 14H6zM4 6c0-3 16-3 16 0"], file: ["data", "M6 3h8l4 4v14H6zM14 3v4h4"],
  queue: ["queue", "M3 7h18v10H3zM9 7v10M15 7v10"], bell: ["queue", "M6 17V11a6 6 0 0 1 12 0v6zM4 17h16M10 20h4"], mail: ["queue", "M3 6h18v12H3zM3 6l9 7 9-7"],
  cdn: ["out", "M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18zM3 12h18M12 3c5 5 5 13 0 18M12 3c-5 5-5 13 0 18"], ext: ["out", "M7 18h10a4 4 0 0 0 1-8 6 6 0 0 0-11-1 4.500 4.500 0 0 0 0 9z"], pin: ["out", "M12 21s7-7 7-12a7 7 0 0 0-14 0c0 5 7 12 7 12zM12 7a2 2 0 1 1 0 4 2 2 0 0 1 0-4z"], money: ["out", "M3 6h18v12H3zM12 9a3 3 0 1 1 0 6 3 3 0 0 1 0-6zM6 9v.01M18 15v.01"],
};
const icon = (k) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICON[k][1]}"/></svg>`;
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;

/* ---- widgets: state object -> HTML ---- */
const tone = (c) => c ? `t-${c}` : "";
const head = (s) => s.title ? `<h4>${md(s.title)}</h4>` : "";
const pair = (x) => Array.isArray(x) ? x : [x, x === "" ? "off" : "go"];
const W = {
  node: (s) => `<div class="node k-${ICON[s.k][0]} ${s.s ? "s-" + s.s : ""}">${icon(s.k)}<b>${esc(s.n)}</b>${s.sub ? `<small>${esc(s.sub)}</small>` : ""}${s.v ? `<span class="v">${esc(s.v)}</span>` : ""}${s.load !== undefined ? `<div class="load"><i style="width:${Math.min(100, s.load)}%"></i></div>` : ""}</div>`,
  table: (s) => `<div class="box">${head(s)}<table>${s.cols ? `<tr>${s.cols.map((c) => `<th>${esc(c)}</th>`).join("")}</tr>` : ""}${s.rows.map((r, i) => `<tr class="${tone((s.hl || {})[i])}">${r.map((c) => `<td>${esc(String(c).length < 6 ? String(c).replace(/ /g, "\u00a0") : c)}</td>`).join("")}</tr>`).join("").replace(/ class=""/g, "")}</table></div>`,
  bars: (s) => `<div class="box">${head(s)}${s.rows.map(([l, v, t, c]) => `<div class="bar ${tone(c || "go")}"><span>${esc(l)}</span><em>${esc(t)}</em><i style="--w:${Math.max(1, Math.min(100, v))}%"></i></div>`).join("")}</div>`,
  cells: (s) => `<div class="box">${head(s)}${s.rows.map((r) => `<div class="cells">${r.l ? `<span>${esc(r.l)}</span>` : ""}${r.c.map(pair).map(([t, c]) => `<b class="${tone(c)}">${esc(t)}</b>`).join("")}</div>`).join("")}</div>`,
  code: (s) => `<div class="box">${head(s)}<pre>${esc(s.t)}</pre></div>`,
  note: (s) => `<div class="note ${tone(s.c || "go")}"><div>${md(s.t)}</div></div>`,
  time: (s) => {
    const at = (x) => (x - s.from) / (s.to - s.from) * 100, lanes = s.lanes || [""];
    return `<div class="box">${head(s)}<div class="time">${lanes.map((l, i) => `<div class="lane ${l ? "named" : ""}">${l ? `<small>${esc(l)}</small>` : ""}${(s.spans || []).filter((x) => (x.lane || 0) === i).map((x) => `<div class="sp ${tone(x.c || "go")}" style="left:${at(x.a)}%;width:${at(x.b) - at(x.a)}%">${esc(x.t)}</div>`).join("")}${(s.marks || []).filter((x) => (x.lane || 0) === i).map((x) => `<div class="mk ${tone(x.c || "go")}" style="left:${at(x.at)}%">${esc(x.t)}</div>`).join("")}</div>`).join("")}<div class="ax">${(s.ticks || [s.from, s.to]).map((x) => `<span>${esc(x)}</span>`).join("")}</div></div></div>`;
  },
  ring: (s) => {
    const p = (a, r) => [150 + r * Math.sin(a * Math.PI / 180), 125 - r * Math.cos(a * Math.PI / 180)];
    const arc = ({ a, b, c }) => { const [x, y] = p(a, 88), [u, v] = p(b, 88); return `<path class="${tone(c || "go")}" d="M${x} ${y}A88 88 0 ${(b - a + 360) % 360 > 180 ? 1 : 0} 1 ${u} ${v}" fill="none" stroke="var(--c)" stroke-width="9" opacity=".45"/>`; };
    return `<div class="box">${head(s)}<svg class="ring" viewBox="0 0 300 250"><circle cx="150" cy="125" r="88" fill="none" stroke="var(--line)" stroke-width="3"/>${(s.arcs || []).map(arc).join("")}${(s.nodes || []).map((n) => { const [x, y] = p(n.a, 88), [u, v] = p(n.a, 113); return `<g class="${tone(n.c || "go")}"><circle style="cx:${x}px;cy:${y}px" r="11" fill="var(--c)"/><text x="${u + 12 * Math.sin(n.a * Math.PI / 180)}" y="${v}" font-size="14">${esc(n.t)}</text></g>`; }).join("")}${(s.keys || []).map((k) => { const [x, y] = p(k.a, 88), [u, v] = p(k.a, 64); return `<g class="${tone(k.c || "ink")}"><rect x="${x - 5}" y="${y - 5}" width="10" height="10" fill="var(--c)" stroke="var(--bg)"/><text x="${u}" y="${v}" font-size="13">${esc(k.t)}</text></g>`; }).join("")}</svg></div>`;
  },
  map: (s) => {
    const n = s.n || 0, g = [...Array(Math.max(0, n - 1))].map((_, i) => (i + 1) * 100 / n);
    return `<div class="box">${head(s)}<svg class="map" viewBox="-1 -1 102 102">${(s.hl || []).map(([c, r, t]) => `<rect class="${tone(t || "go")}" x="${c * 100 / n}" y="${r * 100 / n}" width="${100 / n}" height="${100 / n}" fill="var(--c)" opacity=".22"/>`).join("")}<rect x="0" y="0" width="100" height="100" fill="none" stroke="var(--ink)" stroke-width=".7"/>${g.map((x) => `<path d="M${x} 0V100M0 ${x}H100" stroke="var(--line)" stroke-width=".4"/>`).join("")}${(s.rects || []).map(([x, y, w, h, c, t]) => `<g class="${tone(c || "off")}"><rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${c && c !== "off" ? "color-mix(in srgb, var(--c) 18%, transparent)" : "none"}" stroke="var(--c)" stroke-width=".6"/>${t ? `<text x="${x + w / 2}" y="${y + h / 2}" font-size="5">${esc(t)}</text>` : ""}</g>`).join("")}${(s.lines || []).map((l) => `<path class="${tone(l.c || "go")}" d="M${l.p.map((q) => q.join(" ")).join("L")}" fill="none" stroke="var(--c)" stroke-width="${l.w || 1.3}" stroke-linejoin="round" ${l.dash ? 'stroke-dasharray="3 2"' : ""}/>`).join("")}${(s.circles || []).map((c) => `<circle class="${tone(c.c || "go")}" style="cx:${c.x}px;cy:${c.y}px" r="${c.r}" fill="var(--c)" fill-opacity=".1" stroke="var(--c)" stroke-width=".7"/>`).join("")}${(s.pts || []).map((q) => `<g class="${tone(q.c || "ink")}"><circle style="cx:${q.x}px;cy:${q.y}px" r="${q.r || 2}" fill="var(--c)"/>${q.t ? `<text x="${Math.min(92, Math.max(8, q.x))}" y="${q.y < 8 ? q.y + 6 : q.y - 5}" font-size="5">${esc(q.t)}</text>` : ""}</g>`).join("")}</svg></div>`;
  },
  tree: (s) => {
    const kids = (id) => s.nodes.filter((n) => (n.p ?? null) === id), pos = {}, wide = (n) => Math.max(26, String(n.t).length * 7.4 + 14);
    let x = 0, deep = 0;
    const walk = (n, d) => { deep = Math.max(deep, d); const k = kids(n.id); if (!k.length) { pos[n.id] = [x + wide(n) / 2, d]; x += wide(n) + 10; } else { const from = x; k.forEach((c) => walk(c, d + 1)); const mid = (pos[k[0].id][0] + pos[k[k.length - 1].id][0]) / 2; pos[n.id] = [Math.max(mid, from + wide(n) / 2), d]; x = Math.max(x, pos[n.id][0] + wide(n) / 2 + 10); } };
    kids(null).forEach((n) => walk(n, 0));
    const y = (d) => 16 + d * 48, w = Math.max(200, x);
    return `<div class="box">${head(s)}<svg class="tree" viewBox="0 0 ${w} ${y(deep) + 16}" style="max-width:${w * 1.15}px">${s.nodes.filter((n) => n.p !== undefined && n.p !== null).map((n) => `<path class="${tone(n.c || "off")}" d="M${pos[n.p][0]} ${y(pos[n.p][1]) + 13}L${pos[n.id][0]} ${y(pos[n.id][1]) - 13}" stroke="var(--c)" stroke-width="${n.c && n.c !== "off" ? 2.5 : 1.3}"/>`).join("")}${s.nodes.map((n) => { const [a, d] = pos[n.id], v = wide(n); return `<g class="${tone(n.c || "off")}"><rect x="${a - v / 2}" y="${y(d) - 13}" width="${v}" height="26" rx="7" fill="${n.c && n.c !== "off" ? "color-mix(in srgb, var(--c) 20%, var(--bg))" : "var(--bg)"}" stroke="var(--c)" stroke-width="1.6"/><text x="${a}" y="${y(d)}" font-size="13">${esc(n.t)}</text></g>`; }).join("")}</svg></div>`;
  },
  line: (s) => {
    const px = (i, n) => 4 + i * 192 / (n - 1), py = (v) => 92 - v / s.max * 84;
    return `<div class="box">${head(s)}<svg viewBox="0 0 200 100"><path d="M4 6V92H198" fill="none" stroke="var(--ink)" stroke-width="1"/>${s.mark ? `<path class="t-bad" d="M4 ${py(s.mark.y)}H198" stroke="var(--c)" stroke-dasharray="4 3"/><text x="196" y="${py(s.mark.y) - 6}" font-size="7.5" style="text-anchor:end">${esc(s.mark.t)}</text>` : ""}${s.series.map((l) => `<path class="${tone(l.c || "go")}" d="M${l.pts.map((v, i) => `${px(i, l.pts.length)} ${py(v)}`).join("L")}" fill="none" stroke="var(--c)" stroke-width="2.2" stroke-linejoin="round"/>`).join("")}</svg><div class="cells">${s.series.filter((l) => l.t).map((l) => `<b class="${tone(l.c || "go")}">${esc(l.t)}</b>`).join("")}</div></div>`;
  },
};
const draw = (s) => W[s.w || "node"](s);

/* Replace only what differs, so that widths and positions can glide. */
function morph(a, b) {
  if (a.nodeType !== b.nodeType || a.nodeName !== b.nodeName) return a.replaceWith(b.cloneNode(true));
  if (a.nodeType === 3) { if (a.data !== b.data) a.data = b.data; return; }
  for (const { name } of [...a.attributes]) if (!b.hasAttribute(name)) a.removeAttribute(name);
  for (const { name, value } of [...b.attributes]) if (a.getAttribute(name) !== value) a.setAttribute(name, value);
  const x = [...a.childNodes], y = [...b.childNodes];
  y.forEach((n, i) => x[i] ? morph(x[i], n) : a.append(n.cloneNode(true)));
  x.slice(y.length).forEach((n) => n.remove());
}

/* ---- state of every step: before (when it opens) and after (all its messages delivered) ---- */
const steps = SCENE.steps, frames = [];
const patch = (state, set) => { const out = { ...state }; for (const [id, p] of Object.entries(set || {})) out[id] = { ...out[id], ...p }; return out; };
steps.forEach((s, i) => {
  const base = i && steps[i - 1].b === s.b && !s.reset ? frames[i - 1].after : SCENE.boards[s.b].items;
  const before = patch(base, s.set);
  let after = before;
  for (const f of s.flows || []) after = patch(after, f.set);
  frames.push({ before, after });
});

const standalone = document.body.classList.contains("solo");
let at = 0, playing = false, frozen = false, board = null, els = {}, clock = 0, last = 0, live = null, handle = 0;
const speed = () => Number($("speed").value);

/* ---- layout: a grid as written on wide stages; on narrow ones each column becomes a row ---- */
function place(name) {
  const b = SCENE.boards[name], grid = $("grid"), narrow = $("stage").clientWidth < 620;
  grid.innerHTML = "";
  els = {};
  grid.style.gridTemplateColumns = `repeat(${narrow ? 12 : b.cols}, minmax(0, 1fr))`;
  grid.style.gap = narrow ? "38px 10px" : b.cols > 5 ? "34px 40px" : "";
  const all = Object.entries(b.items);
  for (const [id, s] of all) {
    const e = document.createElement("div");
    e.className = "it";
    e.innerHTML = draw(s);
    if (!narrow) { const [c, r, cs = 1, rs = 1] = s.at; e.style.gridArea = `${r} / ${c} / span ${rs} / span ${cs}`; }
    els[id] = e;
    grid.append(e);
  }
  if (!narrow) return;
  let row = 1;
  for (let c = 1; c <= b.cols; c++) {
    const here = all.filter(([, s]) => s.at[0] === c).sort((x, y) => x[1].at[1] - y[1].at[1]);
    const nodes = here.filter(([, s]) => !s.w);
    // Neighbours that talk to each other need room for the line: two stand apart, three stand in a column.
    const ids = nodes.map(([id]) => id), talk = steps.some((s) => s.b === name && (s.flows || []).some((f) => f.f !== f.to && ids.includes(f.f) && ids.includes(f.to)));
    const per = talk && nodes.length > 2 ? 1 : 3;
    for (let i = 0; i < nodes.length; i += per) {
      const few = nodes.slice(i, i + per), span = few.length === 1 ? 6 : talk ? 5 : 12 / few.length;
      few.forEach(([id], k) => { els[id].style.gridArea = `${row} / ${few.length === 1 ? 4 : talk ? 1 + k * 7 : 1 + k * span} / span 1 / span ${span}`; });
      row++;
    }
    for (const [id] of here.filter(([, s]) => s.w)) els[id].style.gridArea = `${row++} / 1 / span 1 / span 12`;
  }
}
function fill(state) {
  for (const [id, e] of Object.entries(els)) {
    const s = state[id], html = draw(s);
    if (e.dataset.html !== html) { e.dataset.html = html; const t = document.createElement("template"); t.innerHTML = html; morph(e.firstElementChild, t.content.firstElementChild); }
    e.classList.toggle("gone", !!s.hide);
  }
}
/* Give everything the height of its tallest state, so that nothing jumps between steps. */
function measure() {
  const say = $("say"), flow = $("flow");
  say.style.minHeight = flow.style.minHeight = $("stage").style.minHeight = "";
  let hs = 0, hf = 0, hg = 0;
  const need = {};
  for (const [name] of Object.entries(SCENE.boards)) {
    place(name);
    const high = {};
    steps.forEach((s, i) => {
      if (s.b !== name) return;
      for (const st of [frames[i].before, frames[i].after]) { fill(st); for (const id in els) high[id] = Math.max(high[id] || 0, els[id].firstElementChild.offsetHeight); }
    });
    need[name] = high;
    for (const id in els) els[id].style.minHeight = high[id] + "px";
    hg = Math.max(hg, $("grid").scrollHeight);
  }
  steps.forEach((s, i) => { words(i); hs = Math.max(hs, say.offsetHeight); hf = Math.max(hf, flow.offsetHeight); });
  say.style.minHeight = hs + "px";
  flow.style.minHeight = hf + "px";
  if ($("stage").clientWidth >= 620) $("stage").style.minHeight = Math.min(430, hg + 52) + "px";
  measure.need = need;
  board = null;
}

/* ---- wires ---- */
const box = (id) => { const g = $("stage").getBoundingClientRect(), r = els[id].firstElementChild.getBoundingClientRect(); return { x: r.left - g.left, y: r.top - g.top, w: r.width, h: r.height }; };
const mid = (r) => [r.x + r.w / 2, r.y + r.h / 2];
function clip(r, [tx, ty], gap, [ox, oy]) {
  const [mx, my] = mid(r), cx = mx + ox, cy = my + oy, dx = tx - cx, dy = ty - cy;
  const kx = dx ? ((dx > 0 ? r.x + r.w : r.x) - cx) / dx : Infinity, ky = dy ? ((dy > 0 ? r.y + r.h : r.y) - cy) / dy : Infinity;
  const k = Math.min(kx, ky), len = Math.hypot(dx, dy) || 1;
  return [cx + dx * k + dx / len * gap, cy + dy * k + dy / len * gap];
}
function route(from, to, off, state) {
  const a = box(from), b = box(to), [ax, ay] = mid(a), [bx, by] = mid(b), len = Math.hypot(bx - ax, by - ay) || 1;
  if (from === to) return { d: `M${a.x + 14} ${a.y - 2}Q${ax} ${a.y - 26} ${a.x + a.w - 14} ${a.y - 2}`, self: true };
  const nx = -(by - ay) / len, ny = (bx - ax) / len, S = $("stage");
  const others = Object.keys(els).filter((id) => id !== from && id !== to && !state[id].hide).map(box);
  // Bend around the middle of the gap, not of the centres: a wide panel would otherwise swallow the bend.
  const u = clip(a, [bx, by], 0, [0, 0]), v = clip(b, [ax, ay], 0, [0, 0]), hx = (u[0] + v[0]) / 2, hy = (u[1] + v[1]) / 2;
  let best = null;
  for (const bend of [0, 45, -45, 90, -90, 140, -140, 200, -200]) {
    const c = [hx + nx * (off + bend * 2), hy + ny * (off + bend * 2)], sh = [nx * off, ny * off];
    const p = clip(a, c, 3, sh), q = clip(b, c, 7, sh);
    let cost = Math.abs(bend) / 60;
    for (let i = 1; i < 20; i++) {
      const t = i / 20, x = (1 - t) ** 2 * p[0] + 2 * t * (1 - t) * c[0] + t * t * q[0], y = (1 - t) ** 2 * p[1] + 2 * t * (1 - t) * c[1] + t * t * q[1];
      if (others.some((r) => x > r.x - 5 && x < r.x + r.w + 5 && y > r.y - 5 && y < r.y + r.h + 5)) cost += 3;
      if (x < 4 || y < 4 || x > S.clientWidth - 4 || y > S.clientHeight - 4) cost += 4;
    }
    if (!best || cost < best.cost) best = { cost, d: `M${p}Q${c} ${q}`, c, q };
  }
  const g = Math.atan2(best.q[1] - best.c[1], best.q[0] - best.c[0]), w = (s) => `${best.q[0] - Math.cos(g + s) * 11} ${best.q[1] - Math.sin(g + s) * 11}`;
  best.head = `M${w(.5)}L${best.q}L${w(-.5)}`;
  return best;
}

function words(i) {
  const s = steps[i], name = (id) => (!frames[i].after[id].w && frames[i].after[id].n) || frames[i].after[id].title || SCENE.boards[s.b].items[id].label || id;
  $("say").children[0].textContent = s.h;
  $("say").children[1].innerHTML = md(s.t);
  $("flow").innerHTML = (s.flows || []).map((f, k) => `<li data-n="${k + 1}" class="t-${f.c || "go"}"><b>${esc(name(f.f))}${f.f === f.to ? "" : ` → ${esc(name(f.to))}`}${f.m ? `: ${esc(f.m)}` : ""}</b>${md(f.note || "")}</li>`).join("") || `<li class="none">Bước này không có dữ liệu di chuyển.</li>`;
}

/* ---- one step ---- */
const DUR = 1250, GAP = 260;
function open(i) {
  const s = steps[i], f = frames[i];
  const fresh = board !== s.b;
  if (fresh) { place(s.b); for (const id in els) els[id].style.minHeight = measure.need[s.b][id] + "px"; board = s.b; }
  fill(f.before);
  words(i);
  const used = new Set((s.flows || []).flatMap((x) => [x.f, x.to, ...Object.keys(x.set || {})]).concat(Object.keys(s.set || {}), s.keep || []));
  for (const id in els) els[id].classList.toggle("dim", !!(s.flows || []).length && !used.has(id));
  const active = new Set((s.flows || []).flatMap((x) => [x.f, x.to]));
  document.querySelectorAll(".comps dl > div").forEach((e, k) => e.classList.toggle("on", SCENE.comps[k].on.some((id) => active.has(id))));
  live = { i, flows: [], end: 0 };
  let t = 200, start = 0;
  (s.flows || []).forEach((x, k) => { if (!(x.w && k)) start = t; live.flows.push({ ...x, start, stop: start + DUR + (x.n > 1 ? 350 : 0), state: 0 }); t = Math.max(t, live.flows[k].stop + GAP); });
  live.end = t;
  wire();
  clock = calm ? live.end + 1 : 0;
  $("stage").setAttribute("aria-label", `${s.h}. ${s.t} ` + (s.flows || []).map((x, k) => `${k + 1}. ${$("flow").children[k].textContent}`).join(" "));
  tick(performance.now(), true);
}
function wire() {
  const svg = document.querySelector(".wires"), over = $("over"), state = frames[live.i].after;
  svg.innerHTML = over.innerHTML = "";
  const groups = {};
  live.flows.forEach((x) => { (groups[[x.f, x.to].sort().join("|")] ||= []).push(x); });
  live.flows.forEach((x, k) => {
    const g = groups[[x.f, x.to].sort().join("|")], j = g.indexOf(x), off = (j - (g.length - 1) / 2) * 25 * (x.f < x.to ? 1 : -1);
    const r = route(x.f, x.to, off, state), e = document.createElementNS("http://www.w3.org/2000/svg", "g");
    e.innerHTML = `<path d="${r.d}"/><path class="head" d="${r.head || ""}"/>`;
    e.setAttribute("class", `t-${x.c || "go"}${x.x ? " cut" : ""}`);
    svg.append(e);
    x.g = e; x.path = e.firstChild; x.len = x.path.getTotalLength(); x.state = 0;
    const m = x.path.getPointAtLength(x.len * (r.self ? .9 : g.length > 1 && !x.x ? .36 + .28 * (j / (g.length - 1)) : .5));
    x.num = Object.assign(document.createElement("div"), { className: `num t-${x.c || "go"}`, textContent: k + 1 });
    x.num.style.transform = `translate(${m.x - 11}px, ${m.y - 11}px)`;
    x.num.style.visibility = "hidden";
    over.append(x.num);
    x.pk = [...Array(Math.min(9, x.n || 1))].map((_, q) => { const p = document.createElement("span"); p.className = `pk t-${x.c || "go"}${q || !x.m ? " dot" : ""}`; if (!q && x.m) p.textContent = x.m; p.style.visibility = "hidden"; over.append(p); return p; });
  });
}
const ease = (t) => t < .5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
function move() {
  const s = $("stage"), W = s.clientWidth;
  let changed = false;
  live.flows.forEach((x, k) => {
    const li = $("flow").children[k];
    if (clock >= x.start && !x.state) { x.state = 1; x.g.classList.add("run"); }
    const running = clock >= x.start && clock < x.stop;
    li.className = `t-${x.c || "go"} ${running ? "on" : clock >= x.stop ? "done" : ""}`;
    x.pk.forEach((p, q) => {
      const t = (clock - x.start - q * 90) / DUR, stopAt = x.x ? .55 : 1;
      const on = x.x ? t > 0 && clock < live.end - GAP + 400 && !(clock >= live.end) : t > 0 && t < 1;
      p.style.visibility = on || (x.x && t > 0 && !q) ? "visible" : "hidden";
      if (p.style.visibility === "hidden") return;
      const e = Math.min(ease(Math.min(1, t)), stopAt), pt = x.path.getPointAtLength(x.len * e);
      if (x.x && e >= stopAt && !q) { p.classList.add("x"); p.classList.remove("dot"); if (!p.dataset.x) { p.dataset.x = 1; p.textContent = `✕ ${x.m || ""}`; } }
      const w = p.offsetWidth, h = p.offsetHeight;
      p.style.transform = `translate(${Math.max(4, Math.min(W - w - 4, pt.x - w / 2))}px, ${pt.y - h / 2}px)`;
    });
    if (clock >= x.stop && x.state < 2) {
      x.state = 2; changed = true;
      if (!x.x) x.num.style.visibility = "visible";
      if (!x.x && clock < x.stop + 200) { const e = els[x.to]; e.classList.remove("hit"); void e.offsetWidth; e.classList.add("hit"); }
    }
  });
  if (changed) { let st = frames[live.i].before; live.flows.forEach((x) => { if (x.state === 2) st = patch(st, x.set); }); fill(st); }
}
function wait() {
  const s = steps[at], n = (s.h + s.t).length * 42 + (s.flows || []).reduce((a, f) => a + (f.note || "").length * 18, 0);
  return Math.max(live.end + 900, 1300 + n);
}
function tick(now, once) {
  cancelAnimationFrame(handle);
  const dt = Math.min(60, now - last);
  last = now;
  if (!frozen && !once) clock += dt * speed();
  move();
  if (playing && clock >= wait()) { if (at < steps.length - 1) return show(at + 1); playing = false; button(); }
  if (!frozen && (playing || clock < live.end + 500)) handle = requestAnimationFrame((t) => tick(t));
}
const GO = { play: ["Phát", "M7 4v16l13-8z"], pause: ["Tạm dừng", "M6 4h4v16H6zM14 4h4v16h-4z"] };
function button() { const [l, d] = GO[playing ? "pause" : "play"]; $("go").innerHTML = `<svg viewBox="0 0 24 24"><path d="${d}"/></svg>`; $("go").setAttribute("aria-label", l); $("say").setAttribute("aria-live", playing ? "off" : "polite"); }
function show(i) {
  at = Math.max(0, Math.min(steps.length - 1, i));
  frozen = false;
  open(at);
  const s = steps[at];
  [...$("parts").children].forEach((b, k) => { if (k === s.p) { b.setAttribute("aria-current", "step"); const n = $("parts"); if (b.offsetLeft < n.scrollLeft || b.offsetLeft + b.offsetWidth > n.scrollLeft + n.clientWidth) n.scrollLeft = b.offsetLeft - 20; } else b.removeAttribute("aria-current"); });
  $("seek").value = at;
  $("seek").setAttribute("aria-valuetext", `Bước ${at + 1}: ${s.h}`);
  $("count").textContent = `${at + 1}/${steps.length}`;
  button();
  last = performance.now();
  handle = requestAnimationFrame((t) => tick(t));
}
const step = (d) => { playing = false; show(at + d); };
function toggle() {
  if (playing) { playing = false; frozen = true; return button(); }
  playing = true;
  if (at === steps.length - 1 && clock >= live.end) return show(0);
  frozen = false; button(); last = performance.now(); tick(last);
}

$("parts").innerHTML = PARTS.map(([p, c]) => `<button style="--pc:var(--${c})">${p}</button>`).join("");
[...$("parts").children].forEach((b, k) => { b.onclick = () => { playing = false; show(steps.findIndex((s) => s.p === k)); }; });
document.querySelector(".comps dl").innerHTML = SCENE.comps.map((c) => `<div class="k-${ICON[c.k][0]}">${icon(c.k)}<dt>${esc(c.n)}</dt><dd>${md(c.role)}</dd><dd>${md(c.miss)}</dd></div>`).join("");
$("seek").max = steps.length - 1;
$("go").onclick = toggle;
$("first").onclick = () => { playing = false; show(0); };
$("prev").onclick = () => step(-1);
$("next").onclick = () => step(1);
$("redo").onclick = () => step(0);
$("seek").oninput = () => { playing = false; show(Number($("seek").value)); };
document.addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || e.target.matches("select, input") || !(standalone || e.target.closest("#player"))) return;
  if (e.key === "ArrowRight") step(1);
  else if (e.key === "ArrowLeft") step(-1);
  else if (e.key === " " && !e.target.matches("button, a, summary")) { e.preventDefault(); toggle(); }
});
playing = standalone && !calm;
measure();
show(0);
let wide = $("stage").clientWidth;
const again = () => { measure(); const c = clock; show(at); if (c > live.end) clock = live.end + 1; };
const sized = new ResizeObserver(() => { if ($("stage").clientWidth !== wide) { wide = $("stage").clientWidth; again(); } });
sized.observe($("stage"));
document.fonts?.ready.then(again);
window.player = { show(i) { playing = false; show(i); }, finish() { clock = live.end + 1; tick(performance.now(), true); }, get steps() { return steps; } };
}
