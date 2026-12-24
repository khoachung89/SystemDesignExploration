const SCENE = (() => {
  /* Thành phố minh họa 10 × 10 ngã tư, cách nhau 1 km, ô 2 km (5 × 5 ô), sông đi dọc ở giữa, hai cầu.
     Mọi đường đi, số nút duyệt và số ô trên hình đều do A* dưới đây tính ra. */
  const N = 10, X = (i) => i * 10 + 5, BR = [3, 7], A = [1, 6], B = [8, 5], id = (x, y) => y * N + x;
  const limit = (x, y, u, v) => (y === v && BR.includes(y) ? 50 : 30);
  const jam = (x, y, u, v) => (y === 7 && v === 7 && Math.min(x, u) >= 3 && Math.max(x, u) <= 6 ? 0.2 : 1);
  const tile = (x, y) => (x >> 1) + "," + (y >> 1);
  const around = ([x, y]) => { const s = []; for (let j = -1; j < 2; j++) for (let i = -1; i < 2; i++) { const a = (x >> 1) + i, b = (y >> 1) + j; if (a >= 0 && b >= 0 && a < 5 && b < 5) s.push(a + "," + b); } return s; };
  const astar = (live) => {
    const g = { [id(...A)]: 0 }, came = {}, done = [], open = [[0, A]], tiles = new Set([...around(A), ...around(B)]), snaps = [];
    const h = ([x, y]) => Math.hypot(x - B[0], y - B[1]) * 3600 / 70;
    while (open.length) {
      open.sort((a, b) => a[0] - b[0]);
      const [, [x, y]] = open.shift();
      if (done.some((d) => d[0] === x && d[1] === y)) continue;
      done.push([x, y]);
      if (x === B[0] && y === B[1]) break;
      for (const [u, v] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
        if (u < 0 || v < 0 || u >= N || v >= N || (y === v && Math.min(x, u) === 4 && !BR.includes(y))) continue;
        const c = g[id(x, y)] + 3600 / (limit(x, y, u, v) * (live ? jam(x, y, u, v) : 1));
        if (g[id(u, v)] !== undefined && g[id(u, v)] <= c) continue;
        g[id(u, v)] = c; came[id(u, v)] = [x, y]; tiles.add(tile(u, v)); open.push([c + h([u, v]), [u, v]]);
      }
      snaps.push({ done: done.slice(), edge: open.map((o) => o[1]).filter(([u, v]) => !done.some((d) => d[0] === u && d[1] === v)), tiles: [...tiles] });
    }
    const path = [B]; while (path[0] !== A && id(...path[0]) !== id(...A)) path.unshift(came[id(...path[0])]);
    return { path, snaps, n: done.length, tiles: [...tiles], sec: Math.round(g[id(...B)]) };
  };
  const cost = (path, live) => Math.round(path.slice(1).reduce((s, [u, v], i) => s + 3600 / (limit(...path[i], u, v) * (live ? jam(...path[i], u, v) : 1)), 0));
  const calm = astar(false), busy = astar(true);
  const roads = [...Array(N)].flatMap((_, k) => [{ p: [[X(k), 5], [X(k), 95]], c: "off", w: .5 }, ...(BR.includes(k) ? [] : [{ p: [[5, X(k)], [45, X(k)]], c: "off", w: .5 }, { p: [[55, X(k)], [95, X(k)]], c: "off", w: .5 }])]);
  const river = { p: [[50, 0], [50, 100]], c: "alt", w: 3 };
  const base = [river, ...roads, ...BR.map((k) => ({ p: [[5, X(k)], [95, X(k)]], c: "ink", w: 1 }))];
  const line = (path, c, o = {}) => ({ p: path.map(([x, y]) => [X(x), X(y)]), c, w: 2.4, ...o });
  const ends = [{ x: X(A[0]), y: X(A[1]), t: "A", c: "bad", r: 2.6 }, { x: X(B[0]), y: X(B[1]), t: "B", c: "bad", r: 2.6 }];
  const dot = (c, r = 1.5) => ([x, y]) => ({ x: X(x), y: X(y), c, r });
  const tl = (list, c = "go") => list.map((s) => { const [i, j] = s.split(",").map(Number); return [i * 20, j * 20, 20, 20, c]; });
  const grid = [20, 40, 60, 80].flatMap((k) => [{ p: [[k, 0], [k, 100]], c: "go", w: .7, dash: true }, { p: [[0, k], [100, k]], c: "go", w: .7, dash: true }]);
  const sec = (n) => String(n).replace(/\B(?=(\d{3})+$)/g, ".");
  const at = (s, k) => ({ rects: tl(s.snaps[k].tiles), pts: [...s.snaps[k].done.map(dot("go")), ...s.snaps[k].edge.map(dot("warn")), ...ends] });
  const snap = [...new Set([...around(A), ...around(B)])];
  const K1 = 9, K2 = Math.floor(calm.snaps.length * 0.6), K3 = calm.snaps.length - 1;
  const jamBox = [[31, 67, 38, 16, "bad"]];

  return {
    id: "v2-ch03", vol: 2, ch: 3, title: "Google Maps", vi: "Bản đồ và tìm đường", folder: "vol2/ch03-maps-navigation",
    one: "Cắt bản đồ thành ô, chỉ tải ô nào thuật toán A* chạm tới, và tính chi phí bằng **giây** theo tốc độ thật mà GPS của xe đang chạy gửi về.",
    search: "Step-by-step animation in Vietnamese of a maps and navigation system: routing tiles, A* search costed by travel time, cached map images, and a GPS pipeline that turns car positions into live road speeds. Shows why shortest distance and loading the whole map fail, and what happens when Redis or the traffic worker dies.",
    comps: [
      { n: "nginx", k: "cdn", on: ["cdn"], role: "Cổng vào, và đóng vai CDN: giữ ảnh bản đồ đã vẽ để trả cho người sau.", miss: "Thiếu nó: 100 người mở cùng một ô là 100 lần vẽ." },
      { n: "Router", k: "search", on: ["rt", "rt2", "rt3"], role: "Chạy A*, giữ các ô vừa dùng trong RAM (LRU) và đọc tốc độ thật.", miss: "Thiếu nó: có bản đồ mà không ai tính được đường." },
      { n: "Kho ô", k: "store", on: ["os"], role: "Giữ 52 file ô dữ liệu đường, thay cho S3. Chỉ đổi khi dựng lại thành phố.", miss: "Thiếu nó: mỗi router phải ôm cả bản đồ." },
      { n: "Builder", k: "worker", on: ["bd"], role: "Chạy một lần: cắt bản đồ thành ô, nạp tên phố vào PostgreSQL.", miss: "Thiếu nó: router phải tự cắt bản đồ lúc đang có người đợi." },
      { n: "Máy vẽ ô", k: "worker", on: ["tw"], role: "Vẽ ảnh PNG 256 px cho nền và lớp giao thông.", miss: "Thiếu nó: điện thoại phải tự vẽ bản đồ từ dữ liệu thô." },
      { n: "API GPS", k: "api", on: ["api"], role: "Nhận lô điểm GPS, bỏ điểm quá cũ, đẩy vào hàng đợi rồi trả 202.", miss: "Thiếu nó: xe phải chờ xử lý xong mới được đi tiếp." },
      { n: "Stream gps", k: "queue", on: ["st"], role: "Hàng đợi trong Redis, giữ khoảng 200.000 mục mới nhất.", miss: "Thiếu nó: worker nghỉ một phút là mất một phút dữ liệu." },
      { n: "Traffic worker", k: "worker", on: ["wk", "w1", "w2"], role: "Khớp điểm GPS vào đoạn đường, tính tốc độ trung bình trượt.", miss: "Thiếu nó: có tọa độ xe mà không biết đường nào đang kẹt." },
      { n: "Tốc độ thật", k: "cache", on: ["sp", "sp3"], role: "Hash `traffic:{ô}` trong Redis: đoạn nào, chạy bao nhiêu km/h, lúc nào.", miss: "Thiếu nó: router chỉ biết tốc độ giới hạn trên biển báo." },
    ],
    boards: {
      ask: { cols: 4, items: {
        u: { k: "phone", at: [1, 1], n: "Người lái", sub: "đi từ A tới B" }, app: { k: "api", at: [2, 1], n: "Lối Đi", v: "chờ câu hỏi" },
        mp: { w: "map", at: [3, 1, 2, 1], title: "Bản đồ", lines: base, pts: ends },
      } },
      naive: { cols: 4, items: {
        rt: { k: "search", at: [1, 1], n: "Máy tìm đường", sub: "chọn đường ít mét nhất", v: "chưa tính" },
        mp: { w: "map", at: [2, 1, 2, 1], title: "Bản đồ", lines: base, pts: ends },
        tb: { w: "bars", at: [4, 1], title: "Thời gian đi", rows: [["Qua cầu gần", 1, "?", "off"], ["Qua cầu xa", 1, "?", "off"]] },
      } },
      load: { cols: 4, items: {
        u1: { k: "phone", at: [1, 1], n: "100 người", sub: "mở cùng một góc phố" }, c1: { k: "phone", at: [1, 2], n: "250 xe", sub: "4 giây đo một lần" },
        srv: { k: "api", at: [2, 1, 1, 2], n: "Một máy làm hết", sub: "vẽ, tìm đường, ghi GPS", v: "rảnh", load: 5 },
        db: { k: "db", at: [3, 1, 1, 2], n: "Database", v: "chờ" },
        say: { w: "note", at: [4, 1, 1, 2], t: "Một việc nặng lên là **ba việc kia chậm theo**.", c: "bad", hide: true },
      } },
      cut: { cols: 4, items: {
        bd: { k: "worker", at: [1, 1], n: "Builder", sub: "chạy một lần" },
        mp: { w: "map", at: [2, 1, 2, 2], title: "Bản đồ", lines: base },
        os: { k: "store", at: [4, 1], n: "Kho ô", v: "trống" },
        cd: { w: "code", at: [4, 2], title: "Một đoạn đường", t: "..." },
      } },
      find: { cols: 5, items: {
        os: { k: "store", at: [1, 1, 1, 2], n: "Kho ô", sub: "25 file ô trong hình" },
        rt: { k: "search", at: [2, 1, 1, 2], n: "Router", sub: "tìm từ A tới B", v: "RAM chưa có ô nào" },
        mp: { w: "map", at: [3, 1, 2, 2], title: "Bản đồ", lines: [...base, ...grid], pts: ends },
        ct: { w: "cells", at: [5, 1], title: "Đếm", rows: [{ l: "ô đã tải", c: ["0"] }, { l: "ngã tư đã duyệt", c: ["0"] }] },
        lg: { w: "cells", at: [5, 2], title: "Màu trên bản đồ", rows: [{ c: [["đã duyệt", "go"], ["đang chờ", "warn"], ["đường chọn", "ok"], ["sông", "alt"]] }] },
      } },
      img: { cols: 5, items: {
        u1: { k: "phone", at: [1, 1], n: "Người đầu tiên" }, u2: { k: "phone", at: [1, 2], n: "99 người sau" },
        cdn: { k: "cdn", at: [2, 1, 1, 2], n: "nginx", sub: "giữ ảnh đã vẽ", v: "chưa có ảnh này" },
        tw: { k: "worker", at: [3, 1], n: "Máy vẽ ô", sub: "ảnh PNG 256 px", v: "đã vẽ 0 lần" },
        os: { k: "store", at: [4, 1, 2, 1], n: "Kho ô", sub: "dữ liệu đường" },
        tb: { w: "table", at: [4, 2, 2, 1], title: "Hai loại ảnh, hai thời hạn", cols: ["Ảnh", "Đổi khi", "Giữ"], rows: [["Bản đồ nền", "dựng lại thành phố", "1 ngày"], ["Lớp giao thông", "xe chạy, liên tục", "15 giây"]] },
      } },
      gps: { cols: 5, items: {
        car: { k: "phone", at: [1, 1], n: "Xe", sub: "gom 3 điểm, 12 giây" }, api: { k: "api", at: [2, 1], n: "API GPS" },
        st: { k: "queue", at: [3, 1], n: "Stream gps", v: "chờ 0 lô" }, wk: { k: "worker", at: [4, 1], n: "Traffic worker", v: "sẵn sàng" }, sp: { k: "cache", at: [5, 1], n: "Tốc độ thật", sub: "traffic:{ô}", v: "đoạn 7: 30 km/h" },
        ex: { w: "cells", at: [5, 2], title: "Từ hai điểm ra tốc độ", rows: [{ l: "cách nhau, sau", c: ["", ""] }, { l: "tốc độ", c: [""] }] },
      } },
      batch: { cols: 4, items: {
        car: { k: "phone", at: [1, 1, 1, 2], n: "Xe", sub: "250 xe như thế này" }, api: { k: "api", at: [2, 1, 1, 2], n: "API GPS" }, st: { k: "queue", at: [3, 1, 2, 1], n: "Stream gps", v: "chờ 0 lô" },
        tm: { w: "time", at: [3, 2, 2, 1], title: "Một xe trong 24 giây", label: "Trục thời gian", from: 0, to: 24, ticks: ["0 s", "6 s", "12 s", "18 s", "24 s"], lanes: ["Đo GPS", "Gửi lên"], marks: [] },
      } },
      match: { cols: 4, items: {
        wk: { k: "worker", at: [1, 1, 1, 2], n: "Traffic worker", v: "có 2 điểm của xe 12" },
        mp: { w: "map", at: [2, 1, 2, 2], title: "Hai chiều đường", lines: [{ p: [[0, 38], [100, 38]], c: "off", w: 5 }, { p: [[0, 60], [100, 60]], c: "off", w: 5 }], pts: [{ x: 76, y: 36, r: .1, t: "← đoạn 8, chiều về" }, { x: 76, y: 72, r: .1, t: "đoạn 7, chiều đi →" }, { x: 25, y: 49, c: "alt", r: 2.4, t: "trước" }, { x: 60, y: 48, c: "alt", r: 2.4, t: "sau" }] },
        ew: { w: "line", at: [4, 1], title: "Tốc độ đoạn 7", max: 36, series: [{ pts: [30, 30], c: "go", t: "30 km/h" }] },
        no: { w: "note", at: [4, 2], t: "Điểm GPS lệch về làn kia. Chỉ nhìn khoảng cách là **gán nhầm chiều**.", c: "warn" },
      } },
      live: { cols: 5, items: {
        rt3: { k: "search", at: [2, 1, 1, 2], n: "Router", v: "dùng tốc độ biển báo" }, sp3: { k: "cache", at: [1, 1, 1, 2], n: "Tốc độ thật", sub: "traffic:{ô}", v: "đường gần: 50 km/h" },
        mp: { w: "map", at: [3, 1, 2, 2], title: "Bản đồ", lines: [...base, line(calm.path, "ok")], pts: ends },
        tb: { w: "bars", at: [5, 1], title: "Thời gian đi", rows: [["Đường đang đi", cost(calm.path, false) / cost(calm.path, true) * 100, sec(cost(calm.path, false)) + " s", "ok"]] },
        no: { w: "note", at: [5, 2], t: "Không ai báo kẹt. Hệ thống **tự nhận ra** từ tốc độ xe.", c: "ok", hide: true },
      } },
      trip: { cols: 4, items: {
        u: { k: "phone", at: [1, 1, 1, 2], n: "Người lái", sub: "hỏi lại mỗi 10 giây", v: "theo đường cũ" }, rt2: { k: "search", at: [2, 1, 1, 2], n: "Router" },
        ln: { w: "table", at: [3, 1, 2, 1], title: "Đo thật: đường đang đi cứ chậm dần", cols: ["Sau khi kẹt", "Thời gian đi"], rows: [["trước đó", "1.165 s"], ["30 giây", "1.171 s"], ["1 phút", "1.193 s"], ["2 phút", "1.249 s"]] },
        tm: { w: "table", at: [3, 2, 2, 1], title: "Có nên đổi đường?", cols: ["Đường cũ", "Đường mới", "Lợi", "Gợi ý"], rows: [["chưa có số", "chưa có số", "", ""]] },
      } },
      split: { cols: 3, items: {
        l: { w: "cells", at: [1, 1], title: "Điểm GPS của xe 12", label: "Xe 12", rows: [{ l: "theo thứ tự thời gian", c: ["1", "2", "3", "4"] }] },
        w1: { k: "worker", at: [2, 1], n: "Worker 1", v: "chưa có điểm" }, w2: { k: "worker", at: [2, 2], n: "Worker 2", v: "chưa có điểm" },
        no: { w: "note", at: [3, 1, 1, 2], t: "Muốn thêm worker thì chia stream **theo xe**: mọi điểm của một xe về cùng một worker.", c: "warn", hide: true },
      } },
      end: { cols: 2, items: {
        l: { w: "table", at: [1, 1], title: "Dữ liệu nào ở đâu", cols: ["Dữ liệu", "Tính chất", "Để ở"], rows: [["Ô đường", "ít đổi, đọc nhiều", "file tĩnh"], ["Ảnh nền", "ai xem cũng như nhau", "CDN, 1 ngày"], ["Tốc độ thật", "đổi liên tục, mất được", "bộ nhớ"]] },
        n: { w: "note", at: [2, 1], t: "**Chỉ tải phần cần**, tính bằng **giây**, và để xe đang chạy tự kể đường nào kẹt.", c: "ok" },
      } },
    },
    steps: [
      { p: 0, b: "ask", h: "Từ A tới B, đi đường nào nhanh nhất lúc này?", t: "Chữ **lúc này** làm bài toán khó. Đường hôm qua nhanh, hôm nay có thể đang kẹt. Còn con sông thì chỉ qua được ở vài cây cầu.", flows: [
        { f: "u", to: "app", m: "từ A tới B" },
        { f: "app", to: "mp", m: "tìm đường", c: "alt", set: { mp: { lines: [...base, line(calm.path, "ok")] }, app: { v: `${cost(calm.path, false)} giây nếu đường trống` } } },
        { f: "app", to: "u", m: "đường đi, thời gian", c: "ok" }] },

      { p: 1, b: "naive", h: "Ý đầu tiên: chọn đường ngắn nhất", t: "Đo bằng **mét** thì cây cầu gần luôn thắng. Bản đồ không đổi nên câu trả lời cũng không bao giờ đổi.", flows: [
        { f: "rt", to: "mp", m: "ít mét nhất", set: { mp: { lines: [...base, line(calm.path, "go")] }, rt: { v: `${calm.path.length - 1} km, qua cầu gần` } } }] },
      { p: 1, b: "naive", h: "Cầu gần kẹt, máy vẫn chỉ vào đó", t: "Xe trong vùng đỏ chỉ còn chạy 20% tốc độ. Vòng qua cầu xa dài hơn mà tới sớm hơn, nhưng cách tính bằng mét không thấy được điều đó.", flows: [
        { f: "rt", to: "mp", m: "vẫn đường cũ", c: "bad", set: { mp: { rects: jamBox, lines: [...base, line(calm.path, "bad"), line(busy.path, "ok", { dash: true })] }, rt: { s: "warn" }, tb: { rows: [["Qua cầu gần", 100, sec(cost(calm.path, true)) + " s", "bad"], ["Qua cầu xa", Math.round(busy.sec / cost(calm.path, true) * 100), sec(busy.sec) + " s", "ok"]] } } }] },
      { p: 1, b: "load", h: "Một máy làm hết mọi việc", t: "Vẽ ảnh theo từng người xem, ghi từng điểm GPS thẳng vào database, ôm cả bản đồ trong RAM. Với bản đồ hàng trăm triệu ngã tư thì không máy nào ôm nổi.", flows: [
        { f: "u1", to: "srv", m: "xem cùng một ô", n: 9, c: "bad", note: "Mỗi lần vẽ mất 17 tới 44 ms, và 100 lần cho cùng một bức ảnh.", set: { srv: { v: "vẽ lại 100 lần", load: 90, s: "hot" } } },
        { f: "c1", to: "srv", m: "63 điểm mỗi giây", n: 6, c: "warn", note: "250 xe, mỗi xe 4 giây một điểm, mới chỉ là một thành phố nhỏ." },
        { f: "srv", to: "db", m: "ghi từng điểm", n: 6, c: "bad", set: { db: { v: "ghi liên tục", s: "hot" }, say: { hide: false }, srv: { v: "tìm đường phải chờ", load: 100, s: "hot" } } }] },

      { p: 2, b: "cut", h: "Cắt dữ liệu đường thành ô", t: "Lưới 0,02 độ, mỗi ô khoảng 2,2 × 2,1 km là một file JSON. Cả thành phố của chương thành **52 ô**, tổng 832 KB. Từ giờ máy nào cần vùng nào thì tải vùng đó.", flows: [
        { f: "bd", to: "mp", m: "chia lưới", c: "alt", set: { mp: { lines: [...base, ...grid] } } }, { f: "mp", to: "os", m: "52 file ô", c: "alt", n: 6, set: { os: { v: "52 ô, 832 KB" } } }] },
      { p: 2, b: "cut", h: "Mỗi đoạn đường nhớ luôn ô của điểm cuối", t: "Đoạn đường có thể bắc sang ô khác. Vì ghi sẵn **ô đích**, thuật toán đi tới mép là biết tải file nào tiếp, khỏi cần mục lục chung.", flows: [
        { f: "os", to: "cd", m: "mở một file ô", set: { cd: { t: "đoạn:   301\ntừ nút: 65\ntới nút: 66\nô đích: 3,3\ndài:    1000 m\ntối đa: 30 km/h" } } },
        { f: "cd", to: "mp", m: "ô đích: 3,3", c: "ok", note: "Số liệu trong hình là ví dụ.", set: { mp: { rects: [...tl(["2,3"]), ...tl(["3,3"], "ok")], lines: [...base, ...grid, { p: [[55, 65], [65, 65]], c: "bad", w: 2.6 }], pts: [{ x: 55, y: 65, t: "65", c: "ink", r: 2.2 }, { x: 65, y: 65, t: "66", c: "ink", r: 2.2 }] } } }] },
      { p: 2, b: "find", h: "Bám A và B vào ngã tư gần nhất", t: "Người dùng chạm bừa trên bản đồ. Router tải ô chứa điểm đó và 8 ô quanh nó, rồi lấy ngã tư gần nhất. Xa đường quá 1.500 m thì báo không có đường.", flows: [
        { f: "rt", to: "os", m: "ô quanh A, quanh B" },
        { f: "os", to: "rt", m: `${snap.length} ô`, c: "alt", n: 5, set: { mp: { rects: tl(snap) }, rt: { v: `RAM có ${snap.length} ô` }, ct: { rows: [{ l: "ô đã tải", c: [String(snap.length)] }, { l: "ngã tư đã duyệt", c: ["0"] }] } } }] },
      { p: 2, b: "find", h: "A* lan ra, ưu tiên hướng về đích", t: "Mỗi lần lấy ngã tư có **tổng nhỏ nhất**: số giây đã đi, cộng số giây ít nhất còn lại nếu bay thẳng tới B với tốc độ 70 km/h.", flows: [
        { f: "rt", to: "mp", m: `duyệt ${calm.snaps[K1].done.length} ngã tư`, set: { mp: at(calm, K1), rt: { v: `RAM có ${calm.snaps[K1].tiles.length} ô` }, ct: { rows: [{ l: "ô đã tải", c: [String(calm.snaps[K1].tiles.length)] }, { l: "ngã tư đã duyệt", c: [String(calm.snaps[K1].done.length)] }] } } }] },
      { p: 2, b: "find", h: "Chạm ô nào mới tải ô đó", t: "Sóng tìm kiếm tràn sang vùng chưa có dữ liệu. Router tải thêm đúng ô ấy rồi đi tiếp. Ô đã tải nằm lại trong RAM cho chuyến sau.", flows: [
        { f: "rt", to: "os", m: "thêm ô ở giữa", note: "Nhiều chuyến cùng cần một ô thì chỉ tải chung một lần." }, { f: "os", to: "rt", m: "dữ liệu ô", c: "alt" },
        { f: "rt", to: "mp", m: `duyệt ${calm.snaps[K2].done.length} ngã tư`, set: { mp: at(calm, K2), rt: { v: `RAM có ${calm.snaps[K2].tiles.length} ô` }, ct: { rows: [{ l: "ô đã tải", c: [String(calm.snaps[K2].tiles.length)] }, { l: "ngã tư đã duyệt", c: [String(calm.snaps[K2].done.length)] }] } } }] },
      { p: 2, b: "find", h: "Tới B thì dừng, lần ngược ra đường đi", t: `Lấy được B khỏi hàng đợi nghĩa là không còn đường nào nhanh hơn. Trong hình này: ${calm.sec} giây, chỉ cần ${calm.tiles.length} trong 25 ô.`, flows: [
        { f: "rt", to: "mp", m: "lần ngược từ B về A", c: "ok", note: "Số giây còn lại luôn được đoán thiếu, không bao giờ thừa, nên kết quả vẫn tối ưu.", set: { mp: { ...at(calm, K3), lines: [...base, ...grid, line(calm.path, "ok", { w: 3 })] }, ct: { rows: [{ l: "ô đã tải", c: [[String(calm.tiles.length), "ok"]] }, { l: "ngã tư đã duyệt", c: [[String(calm.n), "ok"]] }] }, rt: { v: `xong, ${calm.sec} giây`, s: "good" } } }] },
      { p: 2, b: "img", h: "Ảnh bản đồ: vẽ một lần, trăm người xem", t: "100 người mở cùng một ô mới. nginx chỉ cho **một** yêu cầu đi xuống máy vẽ, 99 người kia đợi đúng bức ảnh đó.", flows: [
        { f: "u1", to: "cdn", m: "ô 14/13010/7213" }, { f: "u2", to: "cdn", m: "cùng ô đó", n: 9, w: true, c: "warn" },
        { f: "cdn", to: "tw", m: "vẽ giúp một lần", note: "Vẽ mất 17 tới 44 ms.", set: { tw: { v: "đã vẽ 1 lần" } } }, { f: "tw", to: "os", m: "tải ô nếu chưa có" },
        { f: "tw", to: "cdn", m: "ảnh PNG", c: "alt", set: { cdn: { v: "đã cất ảnh", s: "good" } } },
        { f: "cdn", to: "u1", m: "ảnh", c: "ok" }, { f: "cdn", to: "u2", m: "ảnh, mỗi lần 0,34 ms", c: "ok", w: true, n: 9 }] },
      { p: 2, b: "img", h: "Cất bao lâu tùy ảnh đổi nhanh hay chậm", t: "Nền bản đồ chỉ đổi khi dựng lại, nên giữ một ngày. Màu giao thông đổi liên tục, nên tách thành lớp ảnh trong suốt riêng và chỉ giữ 15 giây.", set: { tb: { hl: { 0: "ok", 1: "warn" } }, cdn: { v: "hai kho, hai thời hạn" } } },
      { p: 2, b: "batch", h: "Xe gom điểm rồi mới gửi", t: "Mỗi xe đo 4 giây một lần, gom 3 điểm, 12 giây gửi một lô. 250 xe chỉ còn khoảng **21** yêu cầu mỗi giây thay vì 63.", set: { tm: { marks: [2, 6, 10, 14, 18, 22].map((x) => ({ at: x, t: "", c: "alt", lane: 0 })) } }, flows: [
        { f: "car", to: "api", m: "lô 3 điểm", c: "alt", set: { tm: { marks: [...[2, 6, 10, 14, 18, 22].map((x) => ({ at: x, t: "", c: "alt", lane: 0 })), ...[11.2, 23.2].map((x) => ({ at: x, t: "3", c: "go", lane: 1 }))] } } },
        { f: "api", to: "st", m: "XADD gps", note: "Bỏ điểm cũ hơn 5 phút hoặc ghi giờ tương lai quá 30 giây.", set: { st: { v: "chờ 1 lô" } } },
        { f: "api", to: "car", m: "202 đã nhận", c: "ok", note: "Chỉ hứa đã vào hàng đợi, chưa hứa đã xử lý." }] },
      { p: 2, b: "gps", h: "Worker biến điểm thành tốc độ", t: "Hai điểm liên tiếp của cùng một xe cho ra quãng đường và thời gian, tức là tốc độ. Cứ 2 giây worker ghi một mẻ vào `traffic:{ô}` cho router đọc.", set: { st: { v: "chờ 1 lô" } }, flows: [
        { f: "wk", to: "st", m: "XREADGROUP" }, { f: "st", to: "wk", m: "tối đa 2.000 mục", c: "alt", set: { wk: { v: "đang tính" }, ex: { rows: [{ l: "cách nhau, sau", c: ["20 m", "4 s"] }, { l: "tốc độ", c: ["18 km/h"] }] } } },
        { f: "wk", to: "st", m: "XACK", c: "ok", note: "Xong mới xác nhận, xác nhận rồi mới coi là hết việc.", set: { st: { v: "chờ 0 lô" } } },
        { f: "wk", to: "sp", m: "HSET đoạn 7", c: "ok", note: "Trộn với số cũ: 0,7 × 30 + 0,3 × 18 = 26,4.", set: { sp: { v: "đoạn 7: 26,4 km/h" }, wk: { v: "sẵn sàng" } } }] },
      { p: 2, b: "match", h: "Điểm GPS nằm trên đoạn nào?", t: "GPS lệch vài mét, còn hai chiều đường nằm sát nhau. Worker tìm đoạn gần nhất trong 35 m mà **cùng hướng xe đang chạy**.", flows: [
        { f: "wk", to: "mp", m: "gần nhất: đoạn 8?", c: "bad", note: "Đoạn 8 gần hơn, nhưng ngược chiều xe chạy.", set: { mp: { lines: [{ p: [[0, 38], [100, 38]], c: "bad", w: 5 }, { p: [[0, 60], [100, 60]], c: "off", w: 5 }, { p: [[25, 49], [60, 48]], c: "alt", w: 1.4 }] } } },
        { f: "wk", to: "mp", m: "cùng hướng: đoạn 7", c: "ok", set: { mp: { lines: [{ p: [[0, 38], [100, 38]], c: "off", w: 5 }, { p: [[0, 60], [100, 60]], c: "ok", w: 5 }, { p: [[25, 49], [60, 48]], c: "alt", w: 1.4 }] }, no: { t: "Hướng đi quyết định chiều. Trong lần chạy đo, 99,2% số điểm khớp được.", c: "ok" } } }] },
      { p: 2, b: "match", h: "Một xe chạy chậm chưa phải là kẹt", t: "Tốc độ mới = 0,7 × số cũ + 0,3 × số vừa đo. Nhiều xe cùng báo 6 km/h thì đường tốc độ mới tụt hẳn: 30, 22,8, 17,8, 14,2, 11,8.", flows: [
        { f: "mp", to: "ew", m: "một xe: 6 km/h", c: "warn", set: { ew: { series: [{ pts: [30, 22.8], c: "warn", t: "22,8 km/h" }] } } },
        { f: "mp", to: "ew", m: "ba xe nữa: 6 km/h", c: "bad", n: 3, set: { ew: { series: [{ pts: [30, 22.8, 17.76, 14.23, 11.76], c: "bad", t: "11,8 km/h" }] } } }] },
      { p: 2, b: "live", h: "Chi phí theo tốc độ thật, đường tự đổi", t: `Đoạn nào có số liệu dưới 5 phút thì dùng tốc độ thật, không thì dùng tốc độ giới hạn. Đường cũ giờ tốn ${sec(cost(calm.path, true))} giây, A* tự chọn cầu kia: ${sec(busy.sec)} giây.`, flows: [
        { f: "sp3", to: "rt3", m: "vùng đỏ: còn 20%", c: "bad", note: "Mỗi ô đọc một lần rồi nhớ 5 giây.", set: { sp3: { v: "đường gần: 10 km/h", s: "warn" }, mp: { rects: jamBox, lines: [...base, line(calm.path, "bad")] }, tb: { rows: [["Đường đang đi", 100, sec(cost(calm.path, true)) + " s", "bad"]] } } },
        { f: "rt3", to: "mp", m: "chạy lại A*", c: "ok", set: { mp: { rects: jamBox, lines: [...base, line(calm.path, "bad", { dash: true, w: 1.4 }), line(busy.path, "ok", { w: 3 })] }, rt3: { v: `chọn cầu kia, ${sec(busy.sec)} giây`, s: "good" }, tb: { rows: [["Đường cũ", 100, sec(cost(calm.path, true)) + " s", "bad"], ["Đường mới", Math.round(busy.sec / cost(calm.path, true) * 100), sec(busy.sec) + " s", "ok"]] }, no: { hide: false } } }] },
      { p: 2, b: "trip", h: "Đang đi thì tính lại, nhưng đừng đổi đường liên tục", t: "Mỗi 10 giây, điện thoại hỏi giá đường đang đi và đường tốt nhất. Chỉ gợi ý đổi khi nhanh hơn **ít nhất 60 giây**, để không nhảy qua nhảy lại.", flows: [
        { f: "u", to: "rt2", m: "POST /v1/eta", note: "Chỉ cộng lại các đoạn đang đi, không tìm đường, nên rất nhẹ." }, { f: "rt2", to: "u", m: "còn 1.249 giây", c: "warn", set: { ln: { hl: { 3: "bad" } } } },
        { f: "u", to: "rt2", m: "GET /v1/route" }, { f: "rt2", to: "u", m: "đường khác: 1.181 giây", c: "ok", set: { tm: { rows: [["1.249 s", "1.181 s", "68 s", "có, vì từ 60 s trở lên"]], hl: { 0: "ok" } }, u: { v: "gợi ý đổi đường", s: "good" } } }] },

      { p: 3, b: "live", h: "Redis chết: mất giao thông, không mất đường", t: "Không đọc được tốc độ thật thì router dùng tốc độ giới hạn. Người lái vẫn có đường đi, chỉ là không tránh được chỗ kẹt.", set: { sp3: { s: "down", v: "không trả lời" } }, flows: [
        { f: "rt3", to: "sp3", m: "đọc", x: true, c: "bad", note: "Hash `traffic:{ô}` không trả lời." },
        { f: "rt3", to: "mp", m: "tính theo biển báo", c: "warn", set: { rt3: { v: "đường vẫn có, kém chính xác", s: "warn" }, tb: { rows: [["Ước tính", cost(calm.path, false) / cost(calm.path, true) * 100, sec(cost(calm.path, false)) + " s", "warn"]] } } }] },
      { p: 3, b: "gps", h: "Worker chết giữa chừng, điểm GPS vẫn còn", t: "Xe cứ gửi, hàng đợi cứ dài ra. Mục đã lấy mà chưa XACK vẫn thuộc về worker, lên lại là nó đọc phần dở dang trước rồi mới tới phần mới.", set: { wk: { s: "down", v: "đã chết" }, st: { v: "chờ 1 lô" } }, flows: [
        { f: "car", to: "api", m: "lô 3 điểm", n: 5, c: "alt" }, { f: "api", to: "st", m: "XADD", n: 5, c: "warn", set: { st: { v: "chờ 6 lô", s: "warn" } } },
        { f: "st", to: "wk", m: "phần dở, rồi phần mới", c: "ok", n: 6, note: "Worker vừa khởi động lại.", set: { wk: { s: "good", v: "đang đuổi kịp" }, st: { v: "chờ 0 lô", s: "" } } }, { f: "wk", to: "sp", m: "HSET", c: "ok" }] },
      { p: 3, b: "split", h: "Thêm worker bừa thì tính sai tốc độ", t: "Worker cần hai điểm **liền nhau** của cùng một xe. Hai worker chia nhau một stream thì mỗi bên chỉ thấy một nửa số điểm.", flows: [
        { f: "l", to: "w1", m: "điểm 1, 3", c: "warn", set: { w1: { v: "có 1, 3", s: "warn" }, l: { rows: [{ l: "xanh về worker 1, tím về worker 2", c: [["1", "go"], ["2", "alt"], ["3", "go"], ["4", "alt"]] }] } } },
        { f: "l", to: "w2", m: "điểm 2, 4", c: "warn", w: true, set: { w2: { v: "có 2, 4", s: "warn" } } },
        { f: "l", to: "w1", m: "cả 1, 2, 3, 4", c: "ok", note: "Chia thành `gps:0..N` theo xe, xe 12 luôn về worker 1.", set: { w1: { v: "có 1, 2, 3, 4", s: "good" }, w2: { v: "lo những xe khác", s: "good" }, no: { hide: false, c: "ok" }, l: { rows: [{ l: "tất cả về worker 1", c: [["1", "ok"], ["2", "ok"], ["3", "ok"], ["4", "ok"]] }] } } }] },

      { p: 4, b: "end", h: "Điều cần giữ lại", t: "Mỗi loại dữ liệu có nhịp thay đổi riêng. Để riêng từng loại thì mỗi phần đều đơn giản." },
    ],
    book: {
      nums: [["52 ô, 832 KB", "dữ liệu đường của cả thành phố sau khi cắt"], ["19 tới 28 ms", "tìm lại chuyến 14,8 km khi ô đã nằm trong RAM"], ["0,34 ms", "lấy ảnh từ cache, so với 17 tới 44 ms để vẽ"], ["0,3", "trọng số của số đo mới trong tốc độ trung bình trượt"], ["60 giây", "phải nhanh hơn chừng này mới gợi ý đổi đường"]],
      ask: ["Đường nhanh nhất từ A tới B, có tính kẹt xe.", "Bản đồ hiện nhanh khi kéo và phóng.", "Nhận GPS từ rất nhiều xe mà không làm chậm việc khác.", "Tính lại thời gian khi đang đi.", "Gõ tên phố không dấu vẫn tìm ra."],
      naive: [
        ["Chọn đường ngắn nhất theo mét", "Dẫn xe vào đúng chỗ kẹt", "Chi phí tính bằng giây, theo tốc độ thật"],
        ["Nạp cả bản đồ vào RAM", "Bản đồ thật có hàng trăm triệu ngã tư", "Cắt ô, chạm tới mới tải, giữ bằng LRU"],
        ["Vẽ ảnh cho từng người xem", "100 người là 100 lần vẽ một ảnh giống nhau", "Ảnh theo ô, vẽ một lần, để ở CDN"],
        ["Ghi từng điểm GPS vào database", "Việc ghi chen vào việc tìm đường", "Gom lô, hàng đợi, worker xử lý riêng"],
      ],
      flow: [
        ["Tìm đường", ["Bám A và B vào ngã tư gần nhất trong 3 × 3 ô", "A* lấy ngã tư có tổng giây nhỏ nhất", "Ô chưa có thì tải từ kho, tốc độ đọc từ `traffic:{ô}`", "Tới B thì lần ngược, gộp các đoạn cùng tên phố"]],
        ["GPS thành tốc độ", ["Xe gửi lô 3 điểm mỗi 12 giây, API trả 202", "Điểm vào stream `gps`", "Worker so hai điểm liền nhau, khớp vào đoạn cùng hướng trong 35 m", "Trung bình trượt, ghi Redis mỗi 2 giây"]],
        ["Ảnh bản đồ", ["Hỏi nginx theo mức phóng và số ô", "Có sẵn thì trả ngay", "Chưa có thì một yêu cầu đi vẽ, người khác đợi chung"]],
      ],
      why: [
        ["Mỗi đoạn ghi sẵn ô đích", "Tới mép là biết tải ô nào, không cần mục lục chung", "Sửa cách chia ô thì phải dựng lại hết"],
        ["Đoán phần còn lại ở 70 km/h", "Không bao giờ đoán thừa nên đường luôn tối ưu", "Đa số đường 30 km/h nên đoán yếu, duyệt gần hết các ngã tư"],
        ["Tách nền và lớp giao thông", "Nền giữ một ngày, giao thông 15 giây", "Điện thoại phải tải hai lớp ảnh"],
        ["Trả 202 cho GPS", "Xe không phải chờ xử lý", "Tốc độ hiện chậm hơn thực tế một chút"],
        ["Ngưỡng 60 giây khi đổi đường", "Gợi ý không nhảy qua lại", "Bỏ qua lợi ích nhỏ"],
      ],
      fail: [["Redis chết", "Router tính theo tốc độ giới hạn, vẫn có đường; gửi GPS thì lỗi"], ["Traffic worker chết", "Điểm nằm lại trong stream, lên lại thì đọc phần chưa XACK trước"], ["RAM không chứa hết ô", "LRU bỏ ô lâu không dùng; đo với 40 chỗ cho 52 ô vẫn trúng trên 99,6%"], ["Không xe nào chạy qua một đoạn", "Số liệu quá 5 phút bị bỏ, dùng tốc độ giới hạn"], ["Điểm chạm xa mọi con đường", "Quá 1.500 m thì trả 404"]],
      terms: [["Routing tile", "file dữ liệu đường của một ô, dùng để tính đường"], ["A*", "tìm đường ngắn nhất có thêm phần đoán quãng còn lại để ưu tiên hướng về đích"], ["Map matching", "gán điểm GPS vào đúng đoạn đường"], ["EWMA", "trung bình trượt, số mới nặng hơn số cũ dần"], ["LRU", "đầy chỗ thì bỏ thứ lâu không dùng nhất"], ["Contraction Hierarchies", "cách tính sẵn đường tắt để hệ thống lớn trả lời trong vài ms"]],
      remember: ["Chi phí của đường là **giây**, không phải mét.", "Ô chạm tới mới tải.", "Đoán phần còn lại phải **không bao giờ thừa** thì A* mới tối ưu.", "Ảnh ít đổi giữ lâu, ảnh hay đổi giữ ngắn, tách làm hai lớp.", "Khớp GPS phải xét cả hướng đi.", "Mất Redis chỉ mất giao thông, không mất chỉ đường."],
      qa: [
        ["Khi nào tính bằng giây và bằng mét cho cùng kết quả?", "Khi mọi đoạn đường có cùng tốc độ. Lúc đó số giây chỉ là số mét nhân một hằng số."],
        ["Hạ tốc độ dùng để đoán từ 70 xuống 40 km/h thì sao?", "A* duyệt ít ngã tư hơn nhiều vì đoán sát hơn. Nhưng đường 50 và 70 km/h bị đoán thừa thời gian, nên có lúc bỏ lỡ đường tốt nhất."],
        ["Vì sao API GPS trả 202 thay vì 200?", "Nó chỉ mới cất điểm vào hàng đợi. Worker chết thì điểm vẫn nằm trong stream, lên lại sẽ xử lý tiếp."],
        ["Muốn chạy 3 worker giao thông thì đổi gì?", "Chia stream theo xe, ví dụ `gps:0..2`, mỗi worker một phần. Có vậy hai điểm liền nhau của một xe mới về cùng một nơi."],
        ["Bỏ qua hướng khi khớp đường thì sai thế nào?", "Xe chạy thoáng chiều về bị tính cho chiều đi đang kẹt, làm tốc độ cả hai chiều đều sai."],
      ],
    },
  };
})();
