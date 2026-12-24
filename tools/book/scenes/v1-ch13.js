/* one small dictionary, scores that can be added by hand; every node keeps its best 3 (the real one keeps 10) */
const TOP = { "h": ["hà nội 90", "huế 70", "hạ long 60"], "ha": ["hà nội 90", "hạ long 60", "hà giang 40"], "ha n": ["hà nội 90", "hà nội bản đồ 30", ""], "ha g": ["hà giang 40", "", ""], "ha l": ["hạ long 60", "", ""], "hu": ["huế 70", "huế ăn gì 20", ""] };
const tops = (known, tone) => ({ rows: Object.keys(TOP).map((k) => [k.replace(" ", "\u00a0"), known.includes(k) ? TOP[k].filter(Boolean).join(", ") : "?"]), hl: Object.fromEntries(Object.keys(TOP).map((k, i) => [i, tone[k]]).filter((x) => x[1])) });
const trie = (tone) => ({ nodes: [["r", null, "gốc"], ["h", "r", "h"], ["g", "r", "g"], ["ha", "h", "ha"], ["hu", "h", "hu"], ["ha n", "ha", "ha n"], ["ha g", "ha", "ha g"], ["ha l", "ha", "ha l"]].map(([id, p, t]) => ({ id, ...(p ? { p } : {}), t, c: tone[id] || "off" })) });
const ALL = Object.keys(TOP);
const SCENE = {
  id: "v1-ch13", vol: 1, ch: 13, title: "Search autocomplete", vi: "Gợi ý tìm kiếm", folder: "vol1/ch13-search-autocomplete",
  one: "Mỗi nút của cây tiền tố giữ **sẵn top 10**, gõ tới đâu thì đi xuống tới đó rồi trả luôn. Việc đếm và dựng lại cây chạy riêng, theo lô.",
  search: "Step-by-step animation in Vietnamese of search autocomplete: a trie that stores the top results in every node, sharded by first letter. Shows why scanning fails, how search counts flow in batches, and how a new tree is swapped in with no downtime.",
  comps: [
    { n: "Gateway", k: "lb", on: ["gw"], role: "Bỏ dấu chữ vừa gõ, xem cache, rồi chọn đúng một shard theo chữ cái đầu.", miss: "Thiếu nó: trình duyệt phải biết chữ nào nằm ở máy nào." },
    { n: "Shard", k: "search", on: ["s0", "s1", "sh", "sv"], role: "Giữ một phần cây trong RAM và trả lời gợi ý. Tự tải bản mới rồi tráo cây.", miss: "Một shard chết: các chữ cái của nó tạm không có gợi ý." },
    { n: "Collector", k: "api", on: ["col"], role: "Ghi lượt tìm vào hàng đợi rồi trả lời ngay. Cũng là nơi shard tới tải bản dựng mới.", miss: "Thiếu nó: gợi ý vẫn chạy, nhưng không học thêm gì." },
    { n: "Redis Stream", k: "queue", on: ["q"], role: "Đệm các lượt tìm chưa đếm.", miss: "Thiếu nó: mỗi lượt tìm phải đợi cơ sở dữ liệu đếm xong." },
    { n: "Aggregator", k: "worker", on: ["ag"], role: "Gom lượt tìm theo lô, cộng vào bảng đếm theo giờ, rồi định kỳ tính điểm và dựng bản mới.", miss: "Thiếu nó: gợi ý đứng yên ở bản cũ, nhưng vẫn trả lời." },
    { n: "PostgreSQL", k: "db", on: ["pg", "db"], role: "Giữ bảng đếm theo giờ, danh sách chặn và 3 bản dựng gần nhất.", miss: "Thiếu nó: không dựng được cây mới." },
  ],
  boards: {
    intro: { cols: 3, items: {
      u: { k: "client", at: [1, 1], n: "Ô tìm kiếm", v: "đang gõ: h" }, sv: { k: "search", at: [2, 1], n: "Dịch vụ gợi ý" },
      tb: { w: "table", at: [3, 1], title: "Gợi ý hiện ra", cols: ["Gợi ý", "Điểm"], rows: [["hà nội", "90"], ["huế", "70"], ["hạ long", "60"]] },
    } },
    load: { cols: 2, items: {
      l: { w: "bars", at: [1, 1], title: "Lượt gọi mỗi giây", rows: [["Người dùng bấm tìm", 2, "~1.200", "ok"], ["Gợi ý, gọi ở mỗi phím", 34, "~17.000", "warn"], ["Gợi ý, giờ cao điểm", 100, "~50.000", "bad"]] },
      n: { w: "note", at: [2, 1], t: "Đọc thì rất nhiều, dữ liệu thì nhỏ: 5 triệu truy vấn chỉ khoảng **200 MB**.", c: "go" },
    } },
    scan: { cols: 4, items: {
      u: { k: "client", at: [1, 1, 1, 2], n: "Ô tìm kiếm", v: "gõ: ha" }, db: { k: "db", at: [2, 1, 1, 2], n: "Bảng truy vấn", sub: "LIKE 'ha%' ORDER BY điểm", v: "20.000 dòng", load: 10 },
      ls: { w: "cells", at: [3, 1, 2, 1], title: "Phải xem từng dòng", rows: [{ l: "một phần của bảng", c: ["golang", "hà nội", "git", "huế", "hạ long", "java"] }] },
      br: { w: "bars", at: [3, 2, 2, 1], title: "Thời gian mỗi lần gõ, đo thật", rows: [["20.000 truy vấn", 10, "4,2 ms", "go"], ["200.000 truy vấn", 1, "?", "off"]] },
    } },
    hot: { cols: 4, items: {
      a: { k: "user", at: [1, 1], n: "3.000 người", sub: "cùng tìm một tin nóng" }, b: { k: "user", at: [1, 2], n: "Người đang gõ" },
      db: { k: "db", at: [2, 1, 1, 2], n: "Bảng truy vấn", sub: "vừa đếm vừa trả lời", v: "rảnh", load: 5 },
      row: { w: "cells", at: [3, 1, 2, 1], title: "Hàng đợi trước dòng “tin nóng”", rows: [{ l: "UPDATE đang chờ nhau", c: ["", "", "", "", "", ""] }] },
      say: { w: "note", at: [3, 2, 2, 1], t: "Đếm và trả lời giành nhau **cùng một chỗ**.", c: "bad", hide: true },
    } },
    tree: { cols: 5, items: {
      tr: { w: "tree", at: [1, 1, 3, 1], title: "Cây tiền tố (trie), vẽ gọn", ...trie({}) },
      tb: { w: "table", at: [4, 1, 2, 1], title: "Top 3 lưu sẵn ở từng nút", cols: ["Nút", "Gợi ý tốt nhất"], ...tops([], {}) },
    } },
    bench: { cols: 2, items: {
      l: { w: "table", at: [1, 1], title: "Một lần tra, đo thật", cols: ["Số truy vấn", "Duyệt hết", "Trie có top sẵn"], rows: [["20.000", "4,2 ms", "0,23 µs"], ["200.000", "44 ms", "0,69 µs"]], hl: {} },
      n: { w: "note", at: [2, 1], t: "Dữ liệu tăng 10 lần: duyệt chậm đi 10 lần, trie **gần như đứng yên**. Giá phải trả là RAM, và cây không sửa từng chỗ được.", c: "ok" },
    } },
    read: { cols: 4, items: {
      u: { k: "client", at: [1, 1, 1, 2], n: "Ô tìm kiếm", v: "gõ: Kub" }, gw: { k: "lb", at: [2, 1, 1, 2], n: "Gateway", sub: "bỏ dấu, cache, chọn shard", v: "cache trống" },
      s0: { k: "search", at: [3, 1], n: "suggest-0", sub: "chữ đầu trước j", v: "8.560 truy vấn" }, s1: { k: "search", at: [3, 2], n: "suggest-1", sub: "chữ đầu từ j trở đi", v: "9.248 truy vấn" },
      ca: { w: "table", at: [4, 1, 1, 2], title: "Cache của gateway", cols: ["Khóa", "Sống"], rows: [["trống", ""]] },
    } },
    deb: { cols: 1, items: {
      tl: { w: "time", at: [1, 1], title: "Gõ nhanh “kub”", label: "Trục thời gian", from: 0, to: 400, ticks: ["0", "100", "200", "300", "400 ms"], lanes: ["Phím gõ", "Chờ 120 ms, phím mới thì chờ lại", "Lượt gọi thật"], marks: [], spans: [] },
      say: { w: "note", at: [1, 2], t: "Gõ nhanh thì bỏ được **một nửa tới hai phần ba** số lượt gọi.", c: "ok", hide: true },
    } },
    write: { cols: 5, items: {
      u: { k: "client", at: [1, 1], n: "Trình duyệt", sub: "bấm tìm: Phở bò" }, col: { k: "api", at: [2, 1], n: "Collector" },
      q: { k: "queue", at: [3, 1], n: "Stream queries", v: "0 lượt chờ" }, ag: { k: "worker", at: [4, 1], n: "Aggregator" }, pg: { k: "db", at: [5, 1], n: "PostgreSQL" },
      tb: { w: "cells", at: [5, 2], title: "Lượt tìm lúc 9 giờ", rows: [{ l: "phở bò", c: ["12"] }, { l: "tin nóng", c: ["0"] }] },
    } },
    decay: { cols: 2, items: {
      ln: { w: "line", at: [1, 1], title: "100 lượt tìm còn đáng bao nhiêu điểm, sau 0 tới 7 ngày", max: 100, series: [{ pts: [100, 50, 25, 12.5, 6.25, 3.125, 1.5625, 0.78125], c: "go", t: "mỗi ngày còn một nửa" }] },
      br: { w: "bars", at: [2, 1], title: "Cùng 100 lượt tìm", rows: [["cách đây 1 giờ", 97, "~97 điểm", "ok"], ["cách đây 3 ngày", 12, "~12 điểm", "off"]] },
    } },
    build: { cols: 4, items: {
      ag: { k: "worker", at: [1, 1, 1, 2], n: "Aggregator", sub: "mỗi 15 giây" }, pg: { k: "db", at: [4, 2], n: "PostgreSQL", v: "bản hiện hành: v17" },
      tb: { w: "table", at: [2, 1, 2, 2], title: "Truy vấn và điểm", cols: ["Truy vấn", "Tổng lượt", "Kết quả"], rows: [["hà nội", "900", ""], ["kubernetes", "410", ""], ["zxqv", "1", ""], ["từ bị chặn", "300", ""]] },
      sp: { w: "cells", at: [4, 1], title: "Bản v18", rows: [{ l: "shard 0", c: [""] }, { l: "shard 1", c: [""] }] },
    } },
    swap: { cols: 4, items: {
      u: { k: "client", at: [1, 1], n: "Người đang gõ" }, gw: { k: "lb", at: [2, 1], n: "Gateway", v: "cache theo v17" }, sh: { k: "search", at: [3, 1], n: "suggest-1", v: "trả lời bằng v17" }, col: { k: "api", at: [4, 1], n: "Collector", v: "có bản v18" },
      tr: { w: "cells", at: [4, 2], title: "Trong RAM của shard", rows: [{ l: "đang dùng", c: [["cây v17", "ok"]] }, { l: "đang dựng", c: [""] }] },
    } },
    end: { cols: 2, items: {
      n1: { w: "note", at: [1, 1], t: "**Lúc đọc không tính gì cả.** Mọi thứ khó đã làm xong khi dựng cây.", c: "ok" },
      n2: { w: "note", at: [2, 1], t: "**Đường ghi được phép chậm.** Đếm theo lô, dựng cây mới bên cạnh rồi tráo trong một nhịp.", c: "go" },
    } },
  },
  steps: [
    { p: 0, b: "intro", h: "Gõ tới đâu, gợi ý hiện tới đó", t: "Mỗi chữ gõ thêm là một câu hỏi mới: những truy vấn phổ biến nhất **bắt đầu bằng** đoạn này là gì?", flows: [
      { f: "u", to: "sv", m: "h" }, { f: "sv", to: "tb", m: "top của h", c: "ok" },
      { f: "u", to: "sv", m: "ha", note: "Gõ không dấu vẫn phải ra “hà nội”.", set: { u: { v: "đang gõ: ha" } } }, { f: "sv", to: "tb", m: "top của ha", c: "ok", set: { tb: { rows: [["hà nội", "90"], ["hạ long", "60"], ["hà giang", "40"]] } } }] },
    { p: 0, b: "load", h: "Một lượt tìm thành mười mấy lượt gọi", t: "10 triệu người, mỗi người tìm 10 lần, mỗi lần gõ khoảng 15 ký tự. Phải trả lời trong vài chục mili giây." },

    { p: 1, b: "scan", h: "Ý đầu tiên: hỏi thẳng cơ sở dữ liệu", t: "Lọc các dòng bắt đầu bằng “ha”, xếp theo điểm, lấy 10 dòng đầu. Với 20.000 truy vấn thì mọi thứ trông ổn.", flows: [
      { f: "u", to: "db", m: "ha" }, { f: "db", to: "ls", m: "xem từng dòng", c: "warn", n: 4, set: { ls: { rows: [{ l: "một phần của bảng", c: [["golang", "off"], ["hà nội", "ok"], ["git", "off"], ["huế", "off"], ["hạ long", "ok"], ["java", "off"]] }] } } }, { f: "db", to: "u", m: "4,2 ms", c: "ok" }] },
    { p: 1, b: "scan", h: "Dữ liệu lớn 10 lần thì chậm đi 10 lần", t: "44 ms cho **mỗi phím gõ**, nhân với hàng chục nghìn lượt mỗi giây. Mà mỗi lần hỏi lại duyệt và xếp hạng từ đầu.", flows: [
      { f: "u", to: "db", m: "h, ha, ha n...", n: 9, c: "bad", set: { db: { v: "200.000 dòng", load: 100, s: "hot" } } }, { f: "db", to: "u", m: "44 ms", c: "bad", set: { br: { rows: [["20.000 truy vấn", 10, "4,2 ms", "go"], ["200.000 truy vấn", 100, "44 ms", "bad"]] } } }] },
    { p: 1, b: "hot", h: "Vừa trả lời vừa đếm trên cùng một bảng", t: "Mỗi lượt tìm cộng 1 vào dòng của nó. Có tin nóng, hàng nghìn lệnh cùng sửa **một dòng** và phải chờ nhau.", flows: [
      { f: "a", to: "db", m: "UPDATE n = n + 1", n: 9, c: "bad", set: { db: { v: "3.000 lệnh sửa một dòng", load: 100, s: "hot" }, row: { rows: [{ l: "UPDATE đang chờ nhau", c: Array(6).fill(["+1", "bad"]) }] } } },
      { f: "b", to: "db", m: "ha", x: true, c: "bad", note: "Người đang gõ phải chờ lây.", set: { say: { hide: false } } }] },

    { p: 2, b: "tree", h: "Cây tiền tố: mỗi bước xuống là thêm một chữ", t: "Mọi truy vấn bắt đầu bằng “ha” đều nằm dưới nút `ha`. Nhưng nếu tới nút rồi mới đi tìm cả cây con thì vẫn chậm.", set: { tr: trie({ r: "go", h: "go", ha: "go", "ha n": "warn", "ha g": "warn", "ha l": "warn" }) } },
    { p: 2, b: "tree", h: "Dựng cây: tính sẵn từ lá lên", t: "Mỗi nút ở dưới cùng ghi lại các truy vấn tốt nhất của mình.", set: { tr: trie({ "ha n": "ok", "ha g": "ok", "ha l": "ok", hu: "ok" }), tb: tops(["ha n", "ha g", "ha l", "hu"], { "ha n": "ok", "ha g": "ok", "ha l": "ok", hu: "ok" }) } },
    { p: 2, b: "tree", h: "Nút cha chỉ gộp top của các con", t: "`ha` chọn 3 cái tốt nhất từ ba nút con, `h` chọn từ `ha` và `hu`. Làm **một lần** khi dựng. Bản thật giữ 10 mục ở mỗi nút.", set: { tr: trie({ h: "ok", ha: "ok", "ha n": "go", "ha g": "go", "ha l": "go", hu: "go" }), tb: tops(ALL, { h: "ok", ha: "ok" }) } },
    { p: 2, b: "tree", h: "Tra “HÀ”: hai bước xuống, rồi đọc sẵn", t: "Chữ gõ vào được viết thường, bỏ dấu thành `ha`. Đi gốc, `h`, `ha` là tới. **Không** nhìn xuống cây con.", set: { tr: trie({ r: "go", h: "go", ha: "ok" }), tb: tops(ALL, { ha: "ok" }) } },
    { p: 2, b: "bench", h: "Nhanh hơn hàng chục nghìn lần", t: "Số bước đi bằng độ dài đoạn đã gõ, không phụ thuộc có bao nhiêu truy vấn.", set: { l: { hl: { 1: "ok" } } } },
    { p: 2, b: "read", h: "Chia máy theo chữ cái đầu", t: "Mọi gợi ý cho “kub” đều bắt đầu bằng k, nên **một** shard trả lời đủ. Điểm cắt được chọn để hai bên có số truy vấn gần bằng nhau.", flows: [
      { f: "u", to: "gw", m: "Kub" }, { f: "gw", to: "gw", m: "kub, k ≥ j", note: "Chữ đầu từ j trở đi thì thuộc suggest-1." }, { f: "gw", to: "s1", m: "kub" }, { f: "s1", to: "gw", m: "top 10", c: "ok" },
      { f: "gw", to: "ca", m: "giữ 10 giây", c: "alt", set: { ca: { rows: [["v17, kub", "10 giây"]], hl: { 0: "ok" } }, gw: { v: "đã nhớ kub" } } }, { f: "gw", to: "u", m: "top 10", c: "ok" }] },
    { p: 2, b: "read", h: "Người thứ hai gõ “kub” không chạm tới shard", t: "Đoạn phổ biến như “h” hay “ha” chỉ hỏi shard vài lần trong 10 giây. Trình duyệt cũng tự nhớ 10 giây.", set: { u: { n: "Người khác" } }, flows: [
      { f: "u", to: "gw", m: "kub" }, { f: "ca", to: "gw", m: "có sẵn", c: "ok", set: { gw: { v: "trả từ cache", s: "good" } } }, { f: "gw", to: "u", m: "top 10", c: "ok" }] },
    { p: 2, b: "deb", h: "Cách rẻ nhất: đừng gọi khi người ta còn đang gõ", t: "Trình duyệt chờ 120 ms sau phím cuối mới gọi. Câu trả lời cũ về muộn thì bị hủy, không đè lên câu mới.", set: { say: { hide: false }, tl: { marks: [{ at: 20, t: "k" }, { at: 100, t: "u" }, { at: 180, t: "b" }, { at: 300, t: "1", c: "ok", lane: 2 }], spans: [{ a: 20, b: 100, t: "bỏ", c: "off", lane: 1 }, { a: 100, b: 180, t: "bỏ", c: "off", lane: 1 }, { a: 180, b: 300, t: "đủ 120 ms", c: "ok", lane: 1 }] } } },
    { p: 2, b: "write", h: "Đường ghi: ghi lại lượt tìm rồi trả lời ngay", t: "Collector chỉ thêm một dòng vào hàng đợi. Người dùng không phải chờ ai đếm.", flows: [
      { f: "u", to: "col", m: "Phở bò" }, { f: "col", to: "q", m: "XADD phở bò", set: { q: { v: "1 lượt chờ" } } }, { f: "col", to: "u", m: "200", c: "ok" }] },
    { p: 2, b: "write", h: "Gom cả lô thành một lần cộng", t: "Aggregator đọc tối đa 2.000 lượt một lần. Ba nghìn người tìm cùng một tin chỉ còn vài lệnh cộng.", set: { u: { n: "3.000 người", sub: "cùng tìm một tin nóng" }, q: { v: "3.000 lượt chờ", s: "hot" } }, flows: [
      { f: "q", to: "ag", m: "lô 2.000 lượt", n: 6, set: { ag: { v: "tin nóng: +2.000" } } }, { f: "ag", to: "pg", m: "cộng dồn 1 dòng", c: "ok", set: { tb: { rows: [{ l: "phở bò", c: ["12"] }, { l: "tin nóng", c: [["2.000", "ok"]] }] } } },
      { f: "ag", to: "q", m: "XACK", c: "ok", note: "Chỉ báo xong sau khi đã lưu. Lô sau làm nốt 1.000 lượt còn lại.", set: { q: { v: "1.000 lượt chờ", s: "" } } }], keep: ["tb"] },
    { p: 2, b: "decay", h: "Lượt tìm cũ nhẹ dần theo thời gian", t: "Chỉ cộng tổng thì tin nóng tuần trước đứng mãi trên đầu. Cho điểm giảm một nửa mỗi 24 giờ, tin mới leo nhanh rồi tự hạ." },
    { p: 2, b: "build", h: "Định kỳ dựng một bản hoàn toàn mới", t: "Tính điểm, bỏ truy vấn dưới 2 lượt và từ bị chặn, chia cho các shard. Lưu thành **phiên bản mới**, không sửa bản đang dùng.", flows: [
      { f: "ag", to: "tb", m: "tính điểm, lọc", c: "alt", set: { tb: { rows: [["hà nội", "900", "giữ"], ["kubernetes", "410", "giữ"], ["zxqv", "1", "bỏ, dưới 2 lượt"], ["từ bị chặn", "300", "bỏ"]], hl: { 0: "ok", 1: "ok", 2: "off", 3: "bad" } } } },
      { f: "tb", to: "sp", m: "chia theo chữ đầu", set: { sp: { rows: [{ l: "shard 0", c: [["hà nội", "ok"]] }, { l: "shard 1", c: [["kubernetes", "ok"]] }] } } },
      { f: "sp", to: "pg", m: "v18 là hiện hành", c: "ok", set: { pg: { v: "bản hiện hành: v18", s: "good" } } }] },
    { p: 2, b: "swap", h: "Dựng cây mới bên cạnh cây cũ", t: "Shard hỏi 3 giây một lần xem có bản mới không. Trong khoảng 90 ms dựng cây, **cây cũ vẫn trả lời**.", flows: [
      { f: "sh", to: "col", m: "bản mới nhất?" }, { f: "col", to: "sh", m: "phần của shard 1, v18", c: "alt", note: "Bản mẫu có 9.248 truy vấn.", set: { tr: { rows: [{ l: "đang dùng", c: [["cây v17", "ok"]] }, { l: "đang dựng", c: [["cây v18", "warn"]] }] } } },
      { f: "u", to: "gw", m: "kub" }, { f: "gw", to: "sh", m: "kub" }, { f: "sh", to: "gw", m: "đáp án từ v17", c: "ok" }, { f: "gw", to: "u", m: "đáp án từ v17", c: "ok" }] },
    { p: 2, b: "swap", h: "Tráo con trỏ trong một nhịp", t: "Yêu cầu đang chạy dùng nốt cây cũ, yêu cầu mới thấy ngay cây mới. Đo thật: 24.376 lượt gọi trong lúc tráo, **0 lỗi**.", flows: [
      { f: "sh", to: "tr", m: "trỏ sang v18", c: "ok", set: { tr: { rows: [{ l: "đang dùng", c: [["cây v18", "ok"]] }, { l: "dùng nốt rồi bỏ", c: [["cây v17", "off"]] }] }, sh: { v: "trả lời bằng v18", s: "good" } } },
      { f: "gw", to: "col", m: "bản mới nhất?", note: "Gateway hỏi 2 giây một lần. Khóa cache có số phiên bản nên cache cũ tự hết dùng.", set: { gw: { v: "cache theo v18" } } }] },

    { p: 3, b: "write", reset: true, h: "Aggregator chết ngay sau khi lưu", t: "Đã cộng vào bảng nhưng chưa kịp báo xong. Khi khởi động lại, nó đọc lại lô đó và **đếm hai lần**. Với độ phổ biến, lệch một chút không sao.", set: { q: { v: "1 lô 40 lượt" } }, flows: [
      { f: "q", to: "ag", m: "phở bò × 40" }, { f: "ag", to: "pg", m: "+40", c: "ok", set: { tb: { rows: [{ l: "phở bò", c: [["52", "ok"]] }, { l: "tin nóng", c: ["0"] }] } } },
      { f: "ag", to: "q", m: "XACK", x: true, c: "bad", set: { ag: { s: "down", v: "chết" } } },
      { f: "q", to: "ag", m: "đọc lại lô đó", c: "warn", set: { ag: { s: "", v: "đã sống lại" } } }, { f: "ag", to: "pg", m: "+40 lần nữa", c: "warn", note: "Đổi lại không cần khóa hay bảng chống trùng.", set: { tb: { rows: [{ l: "phở bò, đúng ra là 52", c: [["92", "warn"]] }, { l: "tin nóng", c: ["0"] }] } } }], keep: ["tb"] },
    { p: 3, b: "read", reset: true, h: "Một shard chết: mất một phần bảng chữ cái", t: "Mỗi chữ cái chỉ có một shard. “ha” vẫn chạy, “kub” thì không. Muốn chịu được thì mỗi shard cần thêm bản sao.", set: { s1: { s: "down", v: "không trả lời" }, u: { v: "gõ: kub, rồi ha" } }, flows: [
      { f: "u", to: "gw", m: "kub" }, { f: "gw", to: "s1", m: "kub", x: true, c: "bad" }, { f: "gw", to: "u", m: "502, không có gợi ý", c: "bad", note: "Người dùng vẫn gõ hết câu và bấm tìm được." },
      { f: "u", to: "gw", m: "ha" }, { f: "gw", to: "s0", m: "ha", c: "ok" }, { f: "s0", to: "gw", m: "hà nội, hạ long...", c: "ok" }, { f: "gw", to: "u", m: "hà nội, hạ long...", c: "ok" }] },
    { p: 3, b: "swap", reset: true, h: "Đường ghi hỏng, gợi ý vẫn trả lời", t: "Collector ngừng thì shard không lấy được bản mới. Nó cứ giữ cây đang có: gợi ý cũ dần đi, nhưng **không ai thấy lỗi**.", set: { col: { s: "down", v: "không trả lời" } }, flows: [
      { f: "sh", to: "col", m: "bản mới nhất?", x: true, c: "bad" }, { f: "u", to: "gw", m: "kub" }, { f: "gw", to: "sh", m: "kub" }, { f: "sh", to: "gw", m: "đáp án từ v17", c: "ok", set: { sh: { s: "good" } } }, { f: "gw", to: "u", m: "đáp án từ v17", c: "ok" }] },

    { p: 4, b: "end", h: "Điều cần giữ lại", t: "Tách hẳn **đọc** và **ghi**. Bên đọc chỉ việc nhìn vào thứ đã làm sẵn, bên ghi cứ thong thả." },
  ],
  book: {
    nums: [["Top 10", "số gợi ý lưu sẵn ở mỗi nút"], ["120 ms", "chờ sau phím cuối rồi mới gọi"], ["10 giây", "gợi ý được giữ trong cache trình duyệt và gateway"], ["24 giờ", "điểm của một lượt tìm giảm còn một nửa"], ["~90 ms", "dựng cây mới, trong lúc cây cũ vẫn trả lời"]],
    ask: ["Hiện khoảng 10 gợi ý phổ biến nhất ở mỗi phím gõ, trong vài chục mili giây.", "Tin nóng mới nổi phải lọt vào trong vài phút tới vài giờ.", "Gõ không dấu vẫn ra chữ có dấu.", "Chặn được từ nhạy cảm, không lộ truy vấn quá hiếm."],
    naive: [
      ["`LIKE 'ha%'` rồi xếp hạng mỗi lần gõ", "Dữ liệu gấp 10 thì chậm gấp 10: 4,2 ms thành 44 ms", "Trie, mỗi nút lưu sẵn top 10"],
      ["Tới nút rồi mới duyệt cây con", "Đoạn ngắn như “h” có cây con khổng lồ", "Gộp top từ con lên cha khi dựng"],
      ["Cộng 1 vào bảng ngay lúc tìm", "Tin nóng làm hàng nghìn lệnh chờ nhau trên một dòng", "Hàng đợi, gom theo lô rồi cộng một lần"],
      ["Xếp theo tổng số lượt", "Tin nóng tuần trước đứng mãi trên đầu", "Điểm giảm một nửa mỗi 24 giờ"],
      ["Sửa cây ngay khi đang phục vụ", "Người đọc thấy cây dở dang, hoặc phải khóa", "Dựng cây mới rồi tráo con trỏ"],
    ],
    flow: [
      ["Đọc: gõ một đoạn", ["Trình duyệt chờ 120 ms sau phím cuối, xem cache của mình", "Gateway bỏ dấu, viết thường, xem cache 10 giây", "Chọn shard theo chữ cái đầu", "Shard đi xuống cây tới đúng nút, trả danh sách có sẵn"]],
      ["Ghi: từ lượt tìm tới bản mới", ["Collector thêm lượt tìm vào Redis Stream, trả lời ngay", "Aggregator gom tối đa 2.000 lượt, cộng vào bảng đếm theo giờ, rồi mới báo xong", "Định kỳ tính điểm, lọc, chia shard, lưu phiên bản mới"]],
      ["Đổi bản", ["Shard hỏi phiên bản mới 3 giây một lần, tải phần của mình", "Dựng cây mới bên cạnh cây cũ", "Tráo con trỏ; khóa cache có số phiên bản nên cache cũ tự bỏ"]],
    ],
    why: [
      ["Lưu sẵn top 10 ở mỗi nút", "Tra chỉ tốn vài bước, không duyệt cây con", "Tốn RAM hơn, không sửa từng chỗ được"],
      ["Chia shard theo chữ cái đầu", "Một shard trả lời đủ, không phải gộp", "Chữ quá phổ biến không chia nhỏ hơn được"],
      ["Đếm ít nhất một lần", "Không cần khóa hay bảng chống trùng", "Thỉnh thoảng đếm dư vài lượt"],
      ["Bỏ truy vấn dưới 2 lượt", "Loại lỗi gõ, không lộ thứ một người tìm riêng", "Truy vấn mới tinh chưa hiện ngay"],
      ["Dựng lại cả cây thay vì sửa", "Người đọc luôn thấy một cây trọn vẹn", "Gợi ý chậm hơn thực tế một nhịp dựng"],
    ],
    fail: [["Aggregator chết trước khi báo xong", "Lô đó được đếm lại; sai vài lượt, chấp nhận được"], ["Một shard chết", "Các chữ cái của nó không có gợi ý; phần còn lại vẫn chạy"], ["Collector hoặc aggregator ngừng", "Shard giữ cây đang có, gợi ý chỉ cũ dần"], ["Shard mới khởi động, chưa có cây", "`/healthz` chưa báo sẵn sàng nên chưa nhận yêu cầu"], ["Câu trả lời cũ về muộn", "Trình duyệt đã hủy yêu cầu cũ, không đè lên kết quả mới"]],
    terms: [["Trie", "cây tiền tố: đi từ gốc xuống, mỗi bước thêm một ký tự"], ["Debounce", "chờ người ta ngừng gõ một chút rồi mới gọi"], ["Snapshot", "bản dựng trọn vẹn tại một thời điểm, có số phiên bản"], ["LRU", "cache đầy thì bỏ mục lâu nhất không ai dùng"], ["Shard", "một phần dữ liệu nằm riêng trên một máy"]],
    remember: ["Tính sẵn lúc dựng, **không tính lúc đọc**.", "Số bước tra bằng độ dài đoạn đã gõ, không phụ thuộc lượng dữ liệu.", "Đường đọc và đường ghi tách hẳn nhau.", "Gom theo lô: hàng nghìn lượt thành một lệnh cộng.", "Lượt tìm cũ phải nhẹ dần.", "Dựng bản mới bên cạnh, xong thì tráo trong một nhịp."],
    qa: [
      ["Vì sao không chia shard theo hash của cả truy vấn?", "Gợi ý cho một đoạn sẽ nằm rải ở mọi shard. Mỗi phím gõ phải hỏi hết các shard rồi gộp lại."],
      ["Một từ vừa bị chặn còn hiện tối đa bao lâu?", "Chặn thì dựng lại ngay. Còn phải chờ shard hỏi bản mới (3 giây), rồi cache gateway và trình duyệt hết hạn (mỗi nơi tối đa 10 giây). Muốn nhanh hơn thì rút ngắn cache hoặc lọc ngay ở gateway."],
      ["50.000 lượt mỗi giây thì tầng nào hứng nhiều nhất?", "Debounce và cache trình duyệt chặn nhiều lượt trước khi ra mạng, rồi tới cache gateway. Thêm máy ở gateway trước vì nó không giữ trạng thái, sau đó thêm bản sao cho shard."],
      ["Vì sao truy vấn chỉ có một lượt không nên thành gợi ý?", "Ngoài lỗi gõ, nó có thể là chuyện riêng của một người: tên, số điện thoại, địa chỉ. Đưa lên gợi ý là làm lộ."],
    ],
  },
};
