/* Writes the book's pages from the scenes (called by build.js). */
const fs = require("fs"), path = require("path");
module.exports = ({ scenes, ROOT, OUT, FONT, css, js, html, read }) => {
  const { LINES, INTERVIEW, SYMPTOMS } = new Function(read("extra.js") + "\nreturn { LINES, INTERVIEW, SYMPTOMS };")();
  const REPO = "https://github.com/khoachung89/SystemDesignExploration/tree/main/";
  const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const byId = Object.fromEntries(scenes.map((s) => [s.id, s]));
  // `code`, **bold**, and [[v1-ch05]] or [[v1-ch05|words]] as a link to a chapter
  const md = (s) => esc(s).replace(/`([^`]+)`/g, "<code>$1</code>").replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>").replace(/\[\[([\w-]+)(?:\|([^\]]+))?\]\]/g, (_, id, w) => { if (!byId[id]) throw new Error("no chapter " + id); return `<a href="${id}.html">${w || esc(byId[id].vi)}</a>`; });
  const table = (cols, rows, cls = []) => `<table class="stack"><thead><tr>${cols.map((c) => `<th>${c}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c, i) => `<td${cls[i] ? ` class="${cls[i]}"` : ""}${i ? ` data-l="${cols[i]}"` : ""}>${md(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
  const sec = (h, body, id = "") => `<section class="wrap sec"${id && ` id="${id}"`}><h2>${h}</h2>${body}</section>`;
  const qa = (list) => list.map(([q, a]) => `<details class="qa"><summary>${md(q)}</summary><p>${md(a)}</p></details>`).join("");

  const extra = [{ id: "v1-ch03", vol: 1, ch: 3, vi: "Khung trả lời phỏng vấn", one: INTERVIEW.one }, { id: "v1-ch16", vol: 1, ch: 16, vi: "Tra theo triệu chứng", one: SYMPTOMS.one }];
  const all = [...scenes, ...extra].sort((a, b) => a.vol - b.vol || a.ch - b.ch);
  const place = (s) => `Tập ${s.vol} · Chương ${s.ch}`;
  const page = (title, search, body, tail = "") => `<!DOCTYPE html>
<html lang="vi">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="claude:search" content="${esc(search)}">
${FONT}
<link rel="stylesheet" href="assets/book.css">
</head>
<body>
${body}
${tail}</body>
</html>
`;
  const chapter = (s, body, tail) => {
    const i = all.indexOf(s), a = all[i - 1], b = all[i + 1];
    return page(`${s.vi} · Sổ tay thiết kế hệ thống`, s.search || `A chapter of a Vietnamese system design study book: ${s.vi}.`, `<header class="bar"><div class="wrap"><a class="home" href="index.html">Sổ tay thiết kế hệ thống</a>${a ? `<a class="go" href="${a.id}.html" aria-label="Chương trước">‹ Trước</a>` : `<span class="go"></span>`}${b ? `<a href="${b.id}.html" aria-label="Chương sau">Sau ›</a>` : ""}</div></header>
<div class="wrap lead"><small>${place(s)}</small><h1>${esc(s.vi)}</h1><p>${md(s.one)}</p></div>
${body}
<div class="wrap"><button class="mark" id="mark" aria-pressed="false">Đánh dấu đã nắm</button>
<nav class="pager" aria-label="Chương khác">${a ? `<a href="${a.id}.html"><small>${place(a)}</small>${esc(a.vi)}</a>` : ""}${b ? `<a href="${b.id}.html"><small>${place(b)}</small>${esc(b.vi)}</a>` : ""}</nav></div>`,
    `${tail || ""}<script>
{
const b = document.getElementById("mark"), key = "sdbook-done";
let done = [];
try { done = JSON.parse(localStorage.getItem(key)) || []; } catch {}
const draw = () => { const on = done.includes("${s.id}"); b.setAttribute("aria-pressed", on); b.textContent = on ? "Đã nắm chương này" : "Đánh dấu đã nắm"; };
b.onclick = () => { done = done.includes("${s.id}") ? done.filter((x) => x !== "${s.id}") : [...done, "${s.id}"]; try { localStorage.setItem(key, JSON.stringify(done)); } catch {} draw(); };
draw();
}
</script>
`);
  };

  fs.mkdirSync(path.join(OUT, "assets"), { recursive: true });
  fs.writeFileSync(path.join(OUT, "assets", "book.css"), css + read("book.css"));
  fs.writeFileSync(path.join(OUT, "assets", "player.js"), js);

  for (const S of scenes) {
    const B = S.book;
    const seen = LINES.filter((l) => l.at.some(([id]) => id === S.id));
    fs.writeFileSync(path.join(OUT, `${S.id}.html`), chapter(S, `${html}
<section class="keep"><div class="wrap"><div class="nums"><h2>Con số đáng nhớ</h2>${B.nums.map(([n, t]) => `<div><b>${md(n)}</b>${md(t)}</div>`).join("")}</div>
<div><h2>Gấp sách lại vẫn phải nhớ</h2><ol>${B.remember.map((r) => `<li>${md(r)}</li>`).join("")}</ol></div></div></section>
${sec("Đề bài cần gì", `<ul class="plain">${B.ask.map((x) => `<li>${md(x)}</li>`).join("")}</ul>`)}
${sec("Nghĩ thông thường thì gãy ở đâu", table(["Cách nghĩ thông thường", "Gãy ở đâu", "Thiết kế chữa bằng gì"], B.naive, ["", "c2", "c3"]))}
${sec("Dữ liệu đi thế nào", `<div class="runs">${B.flow.map(([h, l]) => `<div><h3>${md(h)}</h3><ol>${l.map((x) => `<li>${md(x)}</li>`).join("")}</ol></div>`).join("")}</div>`)}
${sec("Quyết định và cái giá", table(["Quyết định", "Được gì", "Trả giá gì"], B.why))}
${sec("Khi có thứ hỏng", table(["Hỏng gì", "Hệ thống phản ứng"], B.fail))}
${B.fixed ? sec("Chỗ đã sửa trong code của chương", table(["Mục", "Nội dung"], ["Trước đây", "Đã sửa", "Đã thử tới đâu", "Bài học"].map((k, i) => [k, B.fixed[i]])), "da-sua") : ""}
${sec("Tự hỏi, tự trả lời", qa(B.qa))}
${sec("Từ cần biết", `<dl class="terms">${B.terms.map(([t, d]) => `<div><dt>${md(t)}</dt><dd>${md(d)}</dd></div>`).join("")}</dl>`)}
${seen.length ? sec("Gặp lại ở chương khác", `<ul class="plain">${seen.map((l) => `<li><b>${esc(l.n)}</b>: ${l.at.filter(([id]) => id !== S.id).map(([id]) => `<a href="${id}.html">${esc(byId[id].vi)}</a>`).join(", ")}</li>`).join("")}</ul>`) : ""}
<div class="wrap"><p><a class="solo-link" href="anim/${S.id}.html">Mở riêng hoạt hình</a><br><a href="${REPO}${S.folder}">Mã nguồn chạy được và lời giải thích đầy đủ của chương</a></p></div>`,
    `<script>\n${read(`scenes/${S.id}.js`).trim()}\n</script>\n<script src="assets/player.js"></script>\n`));
  }

  fs.writeFileSync(path.join(OUT, "v1-ch03.html"), chapter(extra[0], `
${sec("Bốn chặng trong một buổi 45 phút", table(["Chặng", "Làm gì", "Dừng khi", "Thời gian gợi ý"], INTERVIEW.stages))}
${sec("Hỏi gì ở chặng đầu", table(["Câu hỏi", "Câu trả lời đổi thiết kế ra sao"], INTERVIEW.ask))}
${sec("Khung nói cho mỗi quyết định", `<div class="runs"><div><ol>${INTERVIEW.say.map((x) => `<li>${md(x)}</li>`).join("")}</ol></div></div>`)}
${sec("Nên và không nên", table(["Nên", "Không nên"], INTERVIEW.dos))}`));
  fs.writeFileSync(path.join(OUT, "v1-ch16.html"), chapter(extra[1], `
${sec("Triệu chứng, thuốc, và cái giá", table(["Gặp chuyện này", "Nghĩ tới", "Cái giá", "Xem lại"], SYMPTOMS.rows))}
${sec("Thứ tự nên làm khi hệ thống lớn dần", `<div class="runs"><div><ol>${SYMPTOMS.order.map((x) => `<li>${md(x)}</li>`).join("")}</ol></div></div>`)}
${sec("Trước khi nói “xong thiết kế”", `<ul class="plain">${SYMPTOMS.check.map((x) => `<li>${md(x)}</li>`).join("")}</ul>`)}`));

  const TONE = ["go", "bad", "ok", "warn", "alt"];
  const list = (v) => `<ol class="toc">${all.filter((s) => s.vol === v).map((s) => `<li data-id="${s.id}"><span class="n">${s.ch}</span><div><a class="t" href="${s.id}.html">${esc(s.vi)}</a><p>${md(s.one)}</p></div>${byId[s.id] ? `<a class="an" href="anim/${s.id}.html">▶ Hoạt hình</a>` : ""}</li>`).join("")}</ol>`;
  fs.writeFileSync(path.join(OUT, "index.html"), page("Sổ tay thiết kế hệ thống", "A Vietnamese study book of system design in two volumes, 27 designs with a step-by-step animation each: rate limiter, consistent hashing, chat, payment, stock exchange and more. Readers watch how data flows, see where the naive approach breaks, then read condensed notes to remember, and follow recurring patterns drawn as metro lines.", `<div class="wrap lead"><h1>Sổ tay thiết kế hệ thống</h1><p>${scenes.length} thiết kế, mỗi cái một hoạt hình: cách nghĩ thông thường gãy ở đâu, thiết kế chữa thế nào, dữ liệu đi qua ai. Xem xong thì đọc phần cô đọng, khoảng 5 phút mỗi chương.</p></div>
${sec("Mỗi mẫu là một tuyến, mỗi chương là một ga", `<p>Các design khác nhau nhưng dùng lại chừng này ý. Nắm được tuyến thì gặp bài lạ vẫn biết lên xe từ đâu.</p><div class="lines">${LINES.map((l, i) => `<div class="ln t-${TONE[i % 5]}"><div><h3>${esc(l.n)}</h3><p>${md(l.t)}</p></div><ul>${l.at.map(([id, w]) => { if (!byId[id]) throw new Error("no chapter " + id); return `<li><a href="${id}.html">${esc(byId[id].vi)}</a><small>${md(w)}</small></li>`; }).join("")}</ul></div>`).join("")}</div>`)}
${sec("Tập 1", list(1), "tap-1")}
${sec("Tập 2", list(2), "tap-2")}
${sec("Nhật ký sửa code", `<p>Khi làm sách, tôi so README với code và thấy những chỗ này không khớp. Mỗi chương ghi rõ đã sửa gì và đã thử tới đâu.</p>${table(["Chương", "Bài học"], scenes.filter((s) => s.book.fixed).sort((a, b) => a.vol - b.vol || a.ch - b.ch).map((s) => [`[[${s.id}]]`, s.book.fixed[3]]))}`, "nhat-ky-sua")}
<div class="wrap" style="padding-block:40px 60px"><p>Dựa trên các chủ đề của bộ sách System Design Interview (Alex Xu, Sahn Lam). Lời giải thích, hình và mã nguồn ở đây đều tự viết; hãy đọc sách gốc để học bài bản.</p></div>`, `<script>
{
let done = [];
try { done = JSON.parse(localStorage.getItem("sdbook-done")) || []; } catch {}
document.querySelectorAll(".toc li").forEach((e) => e.classList.toggle("done", done.includes(e.dataset.id)));
}
</script>
`));
  console.log(`book: ${all.length} chapters and the index`);
};
