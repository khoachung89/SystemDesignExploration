#!/usr/bin/env node
/* Checks the scenes and builds the book:  node tools/book/build.js [v1-ch04 ...]
   scenes/vN-chNN.js   one design: animation (boards, steps), roles (comps) and the condensed chapter (book)
   -> book/anim/vN-chNN.html   the animation alone, one self-contained page
   -> book/vN-chNN.html        the chapter: the animation on top, then what to understand and remember
   With names, only those scenes are checked and built (animation page only). */
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..", ".."), OUT = path.join(ROOT, "book"), DIR = path.join(__dirname, "scenes");
const read = (f) => fs.readFileSync(path.join(__dirname, f), "utf8").replace(/\r\n/g, "\n");
const only = process.argv.slice(2);
const TONES = ["go", "ok", "bad", "warn", "alt", "ink", "off"], STATES = ["", "hot", "good", "warn", "down", "off"];
const WIDGETS = { node: ["n", "k"], table: ["rows"], bars: ["rows"], cells: ["rows"], code: ["t"], note: ["t"], time: ["from", "to"], ring: ["nodes"], map: [], tree: ["nodes"], line: ["series", "max"] };
const KINDS = [...read("player.js").matchAll(/(\w+): \["(?:ink|run|data|queue|out)"/g)].map((m) => m[1]);

function check(S, file) {
  const bad = [], no = (m) => bad.push(`${file}: ${m}`);
  const strings = (x, at) => { if (typeof x === "string") { if (/undefined|NaN|—|–|"\s*$/.test(x) || /[^:]\/\/ /.test(x)) no(`${at}: odd characters in "${x.slice(0, 60)}"`); } else if (x && typeof x === "object") for (const [k, v] of Object.entries(x)) strings(v, `${at}.${k}`); };
  strings(S, "SCENE");
  if (S.id !== file) no("id must equal the file name");
  if (!fs.existsSync(path.join(ROOT, S.folder, "README.md"))) no(`folder ${S.folder} not found`);
  const widget = (id, s, at) => {
    const w = s.w || "node";
    if (!WIDGETS[w]) return no(`${at}: unknown widget ${w}`);
    for (const k of WIDGETS[w]) if (s[k] === undefined) no(`${at}: ${id} (${w}) needs ${k}`);
    if (w === "node") { if (!KINDS.includes(s.k)) no(`${at}: ${id} unknown icon ${s.k}`); if (!STATES.includes(s.s || "")) no(`${at}: ${id} unknown state ${s.s}`); if ((s.n || "").length > 24) no(`${at}: ${id} name longer than 24`); if ((s.sub || "").length > 34) no(`${at}: ${id} sub longer than 34`); if ((s.v || "").length > 34) no(`${at}: ${id} v longer than 34`); }
    if (s.c && !TONES.includes(s.c)) no(`${at}: ${id} unknown tone ${s.c}`);
    if (w === "table") s.rows.forEach((r) => { if (s.cols && r.length !== s.cols.length) no(`${at}: ${id} row width differs from cols`); });
  };
  for (const [b, B] of Object.entries(S.boards)) {
    if (!S.steps.some((s) => s.b === b)) no(`board ${b} never used`);
    const seen = {};
    for (const [id, s] of Object.entries(B.items)) {
      if (!s.at) { no(`${b}.${id} has no at`); continue; }
      const [c, r, cs = 1, rs = 1] = s.at;
      if (c + cs - 1 > B.cols) no(`${b}.${id} leaves the grid`);
      for (let x = c; x < c + cs; x++) for (let y = r; y < r + rs; y++) { if (seen[[x, y]]) no(`${b}: ${id} and ${seen[[x, y]]} share cell ${x},${y}`); seen[[x, y]] = id; }
      if (s.w && !s.title && !s.label && s.w !== "note") no(`${b}.${id} needs a title (or label) to be named in the flow list`);
      if (!s.w && !S.comps.some((k) => k.on.includes(id)) && !["ink", "out"].includes({ client: "ink", phone: "ink", user: "ink", ext: "out", cdn: "out", pin: "out", money: "out" }[s.k])) S.loose = [...(S.loose || []), id];
    }
  }
  let part = 0;
  const parts = new Set();
  S.steps.forEach((s, i) => {
    const at = `step ${i + 1}`;
    parts.add(s.p);
    if (s.p < part) no(`${at}: parts out of order`);
    part = s.p;
    const B = S.boards[s.b];
    if (!B) return no(`${at}: no board ${s.b}`);
    if (!s.h || s.h.length > 72) no(`${at}: heading missing or longer than 72`);
    if (!s.t || s.t.length > 260) no(`${at}: text missing or longer than 260 (${(s.t || "").length})`);
    const set = (o, w) => { for (const [id, p] of Object.entries(o || {})) { if (!B.items[id]) no(`${w}: no item ${id} on ${s.b}`); else widget(id, { ...B.items[id], ...p }, w); } };
    set(s.set, at);
    if ((s.flows || []).length > 7) no(`${at}: more than 7 messages, split the step`);
    (s.flows || []).forEach((f, k) => {
      const w = `${at} flow ${k + 1}`;
      for (const id of [f.f, f.to]) if (!B.items[id]) no(`${w}: no item ${id} on ${s.b}`);
      if (f.c && !TONES.includes(f.c)) no(`${w}: unknown tone ${f.c}`);
      if ((f.m || "").length > 26) no(`${w}: label longer than 26: ${f.m}`);
      if ((f.note || "").length > 110) no(`${w}: note longer than 110 (${f.note.length})`);
      for (const key of Object.keys(f)) if (!["f", "to", "m", "note", "c", "n", "x", "w", "set"].includes(key)) no(`${w}: unknown key ${key}`);
      set(f.set, w);
    });
  });
  if ([...parts].join() !== "0,1,2,3,4") no("needs parts 0,1,2,3,4");
  if (S.steps.length < 12 || S.steps.length > 26) no(`${S.steps.length} steps, wanted 12 to 26`);
  for (const [b, B] of Object.entries(S.boards)) for (const [id, s] of Object.entries(B.items)) widget(id, s, `board ${b}`);
  const ids = new Set(Object.values(S.boards).flatMap((b) => Object.keys(b.items)));
  S.comps.forEach((c) => { if (!KINDS.includes(c.k)) no(`comp ${c.n}: unknown icon`); if (!c.role || !c.miss) no(`comp ${c.n}: needs role and miss`); c.on.forEach((id) => { if (!ids.has(id)) no(`comp ${c.n}: no item ${id}`); }); });
  const B = S.book;
  for (const [k, lo, hi, w] of [["nums", 3, 5, 2], ["ask", 3, 6, 0], ["naive", 3, 6, 3], ["flow", 1, 4, 2], ["why", 3, 7, 3], ["fail", 3, 7, 2], ["terms", 2, 8, 2], ["remember", 4, 7, 0], ["qa", 3, 6, 2]]) {
    if (!B[k] || B[k].length < lo || B[k].length > hi) no(`book.${k}: wanted ${lo} to ${hi} entries`);
    else if (w && B[k].some((r) => r.length !== w)) no(`book.${k}: every entry needs ${w} fields`);
  }
  if (!S.one || S.one.length > 220) no("one: missing or longer than 220");
  return bad;
}

const load = (f) => new Function(read(`scenes/${f}.js`) + "\nreturn SCENE;")();
const FONT = `<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Be+Vietnam+Pro:wght@400;600;700;800&display=swap">`;
const ORDER = (a, b) => a.vol - b.vol || a.ch - b.ch;
const files = fs.readdirSync(DIR).filter((f) => f.endsWith(".js")).map((f) => f.slice(0, -3)).filter((f) => !only.length || only.includes(f));
let failed = false;
const scenes = [];
for (const f of files) {
  try { const S = load(f), bad = check(S, f); if (bad.length) { failed = true; console.error(bad.join("\n")); } if (S.loose) console.log(`${f}: note, no role written for ${[...new Set(S.loose)].join(", ")}`); scenes.push(S); }
  catch (e) { failed = true; console.error(`${f}: ${e.stack.split("\n").slice(0, 3).join(" ")}`); }
}
if (failed) process.exit(1);

fs.mkdirSync(path.join(OUT, "anim"), { recursive: true });
const css = read("player.css"), js = read("player.js"), html = read("player.html"), esc = (s) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
for (const S of scenes) {
  const src = read(`scenes/${S.id}.js`).trim();
  fs.writeFileSync(path.join(OUT, "anim", `${S.id}.html`), `<!DOCTYPE html>
<html lang="vi">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(S.title)}: hoạt hình</title>
<meta name="claude:search" content="${esc(S.search)}">
${FONT}
<style>
${css}</style>
</head>
<body class="solo">
<header class="wrap top"><a href="../${S.id}.html">← Chương trong sách</a><a href="../index.html">Mục lục</a><h1>${esc(S.vi)}</h1></header>
${html}<script>
${src}
${js}</script>
</body>
</html>
`);
}
console.log(`${scenes.length} animations built`);
if (!only.length && fs.existsSync(path.join(__dirname, "pages.js"))) require("./pages.js")({ scenes: scenes.sort(ORDER), ROOT, OUT, FONT, css, js, html, read });
