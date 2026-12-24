const SCENE = (() => {
  /* 70 quán minh họa, dày ở giữa; mọi con số đếm trên hình đều đếm từ đây */
  let seed = 11;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const cloud = [...Array(70)].map((_, i) => { const s = i % 2 ? 50 : 17; return { x: Math.round(50 + (rnd() + rnd() - 1) * s * 1.05), y: Math.round(50 + (rnd() + rnd() - 1) * s * 1.05) }; });
  const near = (p, x, y, r) => Math.hypot(p.x - x, p.y - y) <= r;
  const band = (p) => p.y >= 42 && p.y <= 58;
  const inBand = cloud.filter(band).length, inRing = cloud.filter((p) => near(p, 50, 50, 8)).length;
  const paint = (f) => cloud.map((p) => ({ ...p, r: 1.3, c: f(p) }));

  /* 9 ô geohash độ dài 5 quanh w7er8, người tìm đứng sát cạnh tây */
  const CELL = [["w7epz", "w7erb", "w7erc"], ["w7epx", "w7er8", "w7er9"], ["w7epr", "w7er2", "w7er3"]];
  const cells = (f) => CELL.flatMap((r, j) => r.map((t, i) => [i * 100 / 3, j * 100 / 3, 100 / 3, 100 / 3, f(i, j), t]));
  const me = { x: 37, y: 50, c: "alt", r: 2.2, t: "tôi" };
  const shops = [[32, 49.5], [42, 55], [35.5, 56], [55, 38], [60, 60], [61, 42], [8, 60], [20, 8], [45, 8], [88, 8], [80, 40], [90, 60], [10, 72], [44, 74], [60, 92], [85, 92]].map(([x, y]) => ({ x, y, r: 1.6 }));
  const mine = (p) => p.x > 33.4 && p.x < 66.6 && p.y > 33.4 && p.y < 66.6;
  const shopsBy = (f) => [me, ...shops.map((p) => ({ ...p, c: f(p) }))];

  /* quadtree nhỏ: mỗi ô chứa tối đa 4 quán, thay cho 100 của chương */
  const P = [[15, 20], [35, 40], [20, 80], [70, 75], [88, 60], [58, 12], [85, 15], [92, 40], [56, 30], [66, 36], [71, 30], [54, 40], [60, 44], [72, 46]];
  const R1 = [[0, 0, 50, 50], [50, 0, 50, 50], [0, 50, 50, 50], [50, 50, 50, 50]];
  const R2 = [[50, 0, 25, 25], [75, 0, 25, 25], [50, 25, 25, 25], [75, 25, 25, 25]];
  const R3 = [[50, 25, 12.5, 12.5], [62.5, 25, 12.5, 12.5], [50, 37.5, 12.5, 12.5], [62.5, 37.5, 12.5, 12.5]];
  const dots = (c = "ink") => P.map(([x, y]) => ({ x, y, r: 1.4, c }));
  const has = ([x, y, w, h]) => P.filter((p) => p[0] >= x && p[0] < x + w && p[1] >= y && p[1] < y + h).length;
  const kids = (rs, p, pre, hot) => rs.map((r, i) => ({ id: pre + i, p, t: String(has(r)), c: hot === i ? "bad" : "ok" }));
  const T0 = [{ id: "g", t: "14 quán", c: "bad" }];
  const T1 = [{ id: "g", t: "14 quán", c: "go" }, ...kids(R1, "g", "a", 1)];
  const T2 = [{ id: "g", t: "14 quán", c: "go" }, ...kids(R1, "g", "a").map((n, i) => i === 1 ? { ...n, c: "go" } : n), ...kids(R2, "a1", "b", 2)];
  const T3 = [...T2.map((n) => n.id === "b2" ? { ...n, c: "go" } : n), ...kids(R3, "b2", "c")];
  const box = (rs, f = () => "ok") => rs.map((r, i) => [...r, f(i)]);
  const quad = [...box(R1), ...box(R2), ...box(R3)];
  const open = (names) => T3.map((n) => ({ ...n, c: names.includes(n.id) ? "warn" : "off" }));
  const q = { x: 65, y: 40, c: "alt", r: 2.2, t: "tôi" };
  const mark = (on) => [...P.map(([x, y]) => ({ x, y, r: 1.4, c: on.includes(`${x},${y}`) ? "ok" : "ink" })), q];
  const lit = (n) => [...box(R1, () => "off"), ...box(R2, () => "off"), ...[3, 1, 2, 0].slice(0, n).map((i) => [...R3[i], "warn"])];

  const at42 = (a, b, c, d, g = "go", t = "go") => [{ l: "theo geohash", c: [[a, a === "chưa có" ? "off" : g], [b, b === "chưa có" ? "off" : g]] }, { l: "theo quadtree", c: [[c, c === "chưa có" ? "off" : t], [d, d === "chưa có" ? "off" : t]] }];

  return {
    id: "v2-ch01", vol: 2, ch: 1, title: "Proximity service", vi: "Tìm địa điểm gần", folder: "vol2/ch01-proximity-service",
    one: "Chia bản đồ thành ô, giữ chỉ mục **ô → địa điểm** trong RAM của nhiều máy giống hệt nhau, và chỉ tính khoảng cách cho quán trong vài ô quanh người tìm.",
    search: "Step-by-step animation in Vietnamese of a proximity service: finding nearby places with geohash cells and their eight neighbours, and with a quadtree that splits where places are dense. Shows why a plain latitude-longitude SQL index is wasteful, and how writes reach every in-memory index through a transactional outbox.",
    comps: [
      { n: "nginx", k: "lb", on: ["ng"], role: "Đưa lượt tìm `/v1/*` tới LBS, đưa xem chi tiết và ghi `/api/*` tới Place service.", miss: "Thiếu nó: một LBS chết là người đang gọi nó mất dịch vụ." },
      { n: "LBS", k: "search", on: ["l1", "l2", "lbs"], role: "Giữ **toàn bộ** chỉ mục vị trí trong RAM và trả lời lượt tìm. Mọi bản đều giống nhau.", miss: "Thiếu nó: mỗi lượt tìm lại bắt database lọc hàng chục nghìn dòng." },
      { n: "Place service", k: "api", on: ["ps"], role: "Đọc chi tiết, nhận mọi thao tác ghi, và chuyển outbox thành sự kiện.", miss: "Thiếu nó: tải ghi và tải tìm trộn vào nhau, không co giãn riêng được." },
      { n: "PostgreSQL", k: "db", on: ["db", "sq"], role: "Nguồn sự thật: bảng `places` và bảng `outbox`.", miss: "Thiếu nó: LBS khởi động lại không biết nạp chỉ mục từ đâu." },
      { n: "Redis", k: "cache", on: ["rd"], role: "Hai việc: đệm chi tiết quán, và giữ luồng thay đổi `places:events` cho các LBS đọc.", miss: "Thiếu nó: chỉ mục trong RAM đứng yên ở dữ liệu cũ." },
    ],
    boards: {
      ask: { cols: 4, items: {
        u: { k: "phone", at: [1, 1], n: "Người tìm", sub: "bán kính 1 km" }, o: { k: "client", at: [1, 2], n: "Chủ quán", sub: "thêm, dời, xóa quán" },
        app: { k: "api", at: [2, 1, 1, 2], n: "Quanh Đây", v: "chưa có việc" },
        mp: { w: "map", at: [3, 1, 2, 2], title: "Bản đồ", pts: paint(() => "ink") },
      } },
      sql: { cols: 4, items: {
        u: { k: "phone", at: [1, 1, 1, 2], n: "Người tìm", sub: "lat, lng, 1 km" },
        sq: { k: "db", at: [2, 1, 1, 2], n: "PostgreSQL", sub: "B-tree trên (lat, lng)", v: "rảnh" },
        rs: { w: "bars", at: [3, 2, 2, 1], title: "Số dòng phải lọc", rows: [["200 m", 1, "chưa đo"], ["1 km", 1, "chưa đo"], ["5 km", 1, "chưa đo"]] },
        mp: { w: "map", at: [3, 1, 2, 1], title: "Dữ liệu quán", pts: paint(() => "ink") },
      } },
      own: { cols: 4, items: {
        lbs: { k: "search", at: [1, 1], n: "Máy tìm", sub: "chỉ mở ô của tôi", v: "chưa tìm" },
        say: { w: "note", at: [4, 1], t: "Quán gần nhất nằm **ngay bên kia vạch**, và bị bỏ sót.", c: "bad", hide: true },
        mp: { w: "map", at: [2, 1, 2, 1], title: "Bản đồ chia ô", rects: cells(() => "off"), pts: shopsBy(() => "ink") },
      } },
      bits: { cols: 5, items: {
        lbs: { k: "search", at: [1, 1], n: "LBS", sub: "21,03 bắc, 105,85 đông" },
        bt: { w: "cells", at: [4, 1, 2, 1], title: "Bit đã có", rows: [{ l: "phải, trên là 1; trái, dưới là 0", c: ["", "", "", "", ""] }] },
        mp: { w: "map", at: [2, 1, 2, 1], title: "Cả thế giới", rects: [[0, 0, 100, 100, "go"]], pts: [{ x: 79.4, y: 38.3, c: "bad", r: 1.6, t: "Hà Nội" }] },
      } },
      size: { cols: 2, items: {
        tb: { w: "table", at: [1, 1], title: "Chuỗi càng dài, ô càng nhỏ", cols: ["Chuỗi", "Cỡ ô", "Bán kính hợp"], rows: [["w7er", "39 × 20 km", "đến khoảng 20 km"], ["w7er8", "4,9 × 4,9 km", "đến khoảng 2 km"], ["w7er8e", "1,2 × 0,6 km", "đến khoảng 500 m"], ["7 ký tự", "153 × 153 m", "đến khoảng 100 m"]] },
        tr: { w: "tree", at: [2, 1], title: "Chung tiền tố là chung một ô lớn", nodes: [{ id: 1, t: "w7er" }, { id: 2, p: 1, t: "w7er2" }, { id: 3, p: 1, t: "w7er8" }, { id: 4, p: 1, t: "w7er9" }, { id: 5, p: 3, t: "w7er8e" }, { id: 6, p: 3, t: "w7er8s" }] },
      } },
      nine: { cols: 4, items: {
        lbs: { k: "search", at: [1, 1, 1, 2], n: "LBS", sub: "tìm trong 1 km", v: "nhận tọa độ" },
        ix: { w: "table", at: [4, 1], title: "Chỉ mục theo ô", cols: ["Ô", "Số quán"], rows: [["w7epx", "2"], ["w7er8", "5"], ["w7er9", "2"], ["6 ô khác", "7"]] },
        mp: { w: "map", at: [2, 1, 2, 2], title: "Ô độ dài 5", rects: cells(() => "off"), pts: shopsBy(() => "ink") },
        rs: { w: "cells", at: [4, 2], title: "Ứng viên", rows: [{ l: "chưa gom", c: [""] }] },
      } },
      quad: { cols: 4, items: {
        mp: { w: "map", at: [1, 1, 2, 1], title: "Bản đồ, mỗi ô tối đa 4 quán", rects: [[0, 0, 100, 100, "bad"]], pts: dots() },
        tr: { w: "tree", at: [3, 1, 2, 1], title: "Cây, ghi số quán", nodes: T0 },
      } },
      knn: { cols: 4, items: {
        pq: { w: "cells", at: [1, 1, 1, 2], title: "Hàng đợi ưu tiên", rows: [{ l: "khoảng cách từ tôi tới ô", c: [["gốc: 0", "warn"]] }, { l: "lá đã mở: 0 trong 10", c: [] }] },
        rs: { w: "cells", at: [4, 1], title: "3 quán gần nhất", rows: [{ l: "khoảng cách tới quán", c: ["", "", ""] }] },
        mp: { w: "map", at: [2, 1, 2, 2], title: "Các lá đã mở", rects: lit(0), pts: mark([]) },
        no: { w: "note", at: [4, 2], t: "Ô kế cách **10**, xa hơn quán thứ ba (**9,2**). Dừng.", c: "ok", hide: true },
      } },
      cmp: { cols: 2, items: {
        tb: { w: "table", at: [1, 1, 2, 1], title: "Đo thật: 200.000 quán, tâm Hà Nội, lấy 20 quán", cols: ["Bán kính", "Geohash", "Quadtree", "SQL thuần"], rows: [["200 m", "2,9 ms, 10.494 ứng viên", "0,08 ms, ghé 24 ô", "5,6 ms, lọc 5.283 dòng"], ["1 km", "18,9 ms, 48.924 ứng viên", "0,05 ms, ghé 24 ô", "12,9 ms, lọc 18.276 dòng"], ["5 km", "17,7 ms, 67.763 ứng viên", "0,08 ms, ghé 24 ô", "33,5 ms, lọc 49.530 dòng"]] },
        a: { w: "note", at: [1, 2], t: "**Geohash**: ô đều nhau, sửa tức thì. Chỗ đông thì mỗi ô quá nhiều quán.", c: "warn" },
        b: { w: "note", at: [2, 2], t: "**Quadtree**: chỗ đông ô tự nhỏ lại. Đổi lại phải dựng lại cả cây.", c: "ok" },
      } },
      sys: { cols: 5, items: {
        u: { k: "phone", at: [1, 1], n: "Người tìm" }, o: { k: "client", at: [1, 3], n: "Chủ quán", sub: "của quán 42" },
        ng: { k: "lb", at: [2, 2], n: "nginx", sub: "chia theo đường dẫn" },
        l1: { k: "search", at: [3, 1], n: "LBS 1", sub: "chỉ mục trong RAM" }, l2: { k: "search", at: [3, 3], n: "LBS 2", sub: "y hệt LBS 1" }, ps: { k: "api", at: [3, 2], n: "Place service", sub: "chi tiết và ghi" },
        rd: { k: "cache", at: [4, 1], n: "Redis", sub: "đệm, luồng sự kiện" }, db: { k: "db", at: [4, 3], n: "PostgreSQL", sub: "nguồn sự thật" },
        ix: { w: "cells", at: [5, 1, 1, 2], title: "Ô của quán 42 trong LBS 1 và LBS 2", label: "Ô của quán 42", rows: at42("w7er8", "w7er8", "w7er8", "w7er8", "go") },
        ob: { w: "cells", at: [5, 3], title: "Bảng outbox", rows: [{ l: "sự kiện chờ gửi", c: ["", "", ""] }] },
      } },
      end: { cols: 2, items: {
        l: { w: "bars", at: [1, 1], title: "Một lượt tìm, trung bình 60 truy vấn khắp các thành phố", rows: [["SQL thuần", 100, "13,0 ms", "bad"], ["Geohash", 40, "5,2 ms", "warn"], ["Quadtree", 1, "0,07 ms", "ok"]] },
        n: { w: "note", at: [2, 1], t: "**Mở đúng vài ô**, đừng lọc cả thế giới. Nhớ xem cả ô bên cạnh, và luôn tính lại khoảng cách thật.", c: "ok" },
      } },
    },
    steps: [
      { p: 0, b: "ask", h: "Quanh tôi trong 1 km có quán nào?", t: "Người tìm gửi vĩ độ, kinh độ và bán kính. Hệ thống trả về các quán, gần xếp trước.", flows: [
        { f: "u", to: "app", m: "lat, lng, 1 km" },
        { f: "app", to: "mp", m: "tìm trong vòng tròn", c: "alt", set: { mp: { circles: [{ x: 50, y: 50, r: 8, c: "alt" }], pts: paint((p) => near(p, 50, 50, 8) ? "ok" : "off") }, app: { v: `thấy ${inRing} quán` } } },
        { f: "app", to: "u", m: `${inRing} quán gần nhất`, c: "ok" }] },
      { p: 0, b: "ask", h: "Tìm thì rất nhiều, sửa thì rất ít", t: "Với 100 triệu người, mỗi người tìm 5 lần mỗi ngày: đỉnh khoảng **17.000 lượt mỗi giây**. Chủ quán cả ngày chỉ sửa vài nghìn lần, và chậm vài giây mới hiện cũng được.", flows: [
        { f: "u", to: "app", m: "17.000 lượt/giây", n: 9, c: "warn", set: { app: { v: "đọc áp đảo ghi", load: 90 } } }, { f: "o", to: "app", m: "vài nghìn lần/ngày", c: "alt" }] },

      { p: 1, b: "sql", h: "Ý đầu tiên: để database lọc theo tọa độ", t: "Đánh chỉ mục trên (lat, lng) rồi hỏi các quán có vĩ độ và kinh độ nằm trong khoảng. Nghe hợp lý, nhưng B-tree chỉ thu hẹp được **cột đầu**.", flows: [
        { f: "u", to: "sq", m: "tìm trong 1 km" },
        { f: "sq", to: "mp", m: "lấy dải vĩ độ", c: "warn", note: "Cả dải ngang được lấy ra, dù quán ở tận đầu kia bản đồ.", set: { sq: { v: `đụng ${inBand} quán` }, mp: { rects: [[0, 42, 100, 16, "warn"]], pts: paint((p) => band(p) ? "bad" : "off"), circles: [{ x: 50, y: 50, r: 8, c: "alt" }] } } },
        { f: "sq", to: "mp", m: "lọc từng quán", c: "bad", note: "Kinh độ của mọi quán trong dải phải kiểm tra từng cái một.", set: { sq: { v: `đụng ${inBand}, giữ ${inRing}` }, mp: { rects: [[0, 42, 100, 16, "warn"]], pts: paint((p) => near(p, 50, 50, 8) ? "ok" : band(p) ? "bad" : "off"), circles: [{ x: 50, y: 50, r: 8, c: "ok" }] } } }] },
      { p: 1, b: "sql", h: "Bán kính càng lớn, số dòng bỏ đi càng nhiều", t: "Đo trên 200.000 quán ở tâm Hà Nội. Bán kính 1 km mất **12,9 ms**. Ở 17.000 lượt mỗi giây, đó là khoảng 219 giây tính toán cho mỗi giây trôi qua.", set: { rs: { rows: [["200 m", 11, "5.283 dòng, 5,6 ms", "warn"], ["1 km", 37, "18.276 dòng, 12,9 ms", "bad"], ["5 km", 100, "49.530 dòng, 33,5 ms", "bad"]] } }, flows: [
        { f: "u", to: "sq", m: "17.000 lượt/giây", n: 9, c: "bad", set: { sq: { v: "không theo kịp", s: "hot", load: 100 } } }] },
      { p: 1, b: "own", h: "Chia ô rồi chỉ mở ô của mình thì sót", t: "Cách khá hơn: chia bản đồ thành ô, chỉ xem quán cùng ô. Nhưng người tìm đứng sát vạch, còn quán gần nhất lại ở **ô bên cạnh**.", flows: [
        { f: "lbs", to: "mp", m: "mở ô w7er8", c: "warn", set: { mp: { rects: cells((i, j) => i === 1 && j === 1 ? "go" : "off"), pts: shopsBy((p) => mine(p) ? "go" : "off") }, lbs: { v: "thấy 5 quán trong ô" } } },
        { f: "lbs", to: "mp", m: "vẽ vòng 1 km", c: "bad", note: "Vòng tròn tràn sang ô w7epx, nơi máy tìm không hề mở.", set: { mp: { rects: cells((i, j) => i === 1 && j === 1 ? "go" : "off"), circles: [{ ...me, r: 7, c: "alt" }], pts: shopsBy((p) => p.x === 32 ? "bad" : mine(p) ? "go" : "off") }, lbs: { v: "sót quán gần nhất", s: "warn" }, say: { hide: false } } }] },

      { p: 2, b: "bits", h: "Geohash: chia đôi thế giới, mỗi lần ghi một bit", t: "Hỏi lần lượt kinh độ rồi vĩ độ: điểm nằm ở nửa nào? Mỗi câu trả lời là một bit, và ô còn lại nhỏ đi một nửa.", flows: [
        { f: "lbs", to: "mp", m: "kinh độ ≥ 0?", note: "Đúng, ở nửa đông. Ghi 1.", set: { mp: { rects: [[50, 0, 50, 100, "go"]] }, bt: { rows: [{ l: "kinh độ: nửa đông", c: ["1", "", "", "", ""] }] } } },
        { f: "lbs", to: "mp", m: "vĩ độ ≥ 0?", note: "Đúng, ở nửa bắc. Ghi 1.", set: { mp: { rects: [[50, 0, 50, 50, "go"]] }, bt: { rows: [{ l: "vĩ độ: nửa bắc", c: ["1", "1", "", "", ""] }] } } }] },
      { p: 2, b: "bits", h: "Đủ 5 bit thì đổi thành một ký tự", t: "`11100` là ký tự **w** trong bảng 32 chữ. Làm tiếp sẽ được `w7`, `w7e`, `w7er`: mỗi ký tự thêm vào chia ô thành 32 ô con.", flows: [
        { f: "lbs", to: "mp", m: "kinh độ ≥ 90?", note: "Đúng. Ghi 1.", set: { mp: { rects: [[75, 0, 25, 50, "go"]] }, bt: { rows: [{ l: "kinh độ: nửa phải", c: ["1", "1", "1", "", ""] }] } } },
        { f: "lbs", to: "mp", m: "vĩ độ ≥ 45?", note: "Không, 21,03 nhỏ hơn 45. Ghi 0.", set: { mp: { rects: [[75, 25, 25, 25, "go"]] }, bt: { rows: [{ l: "vĩ độ: nửa dưới", c: ["1", "1", "1", "0", ""] }] } } },
        { f: "lbs", to: "mp", m: "kinh độ ≥ 135?", c: "ok", note: "Không. Ghi 0, đủ 5 bit: `11100` là w.", set: { mp: { rects: [[75, 25, 12.5, 25, "ok"]] }, bt: { title: "Ký tự đầu tiên: w", rows: [{ l: "11100", c: ["1", "1", "1", "0", "0"].map((x) => [x, "ok"]) }] } } }] },
      { p: 2, b: "size", h: "Chọn độ dài sao cho ô không nhỏ hơn bán kính", t: "Tìm trong 1 km thì dùng độ dài 5, ô 4,9 km. Nhờ vậy vòng tròn chỉ có thể chạm ô của mình và các ô kề nó. Quán ở gần nhau thường chung tiền tố.", set: { tb: { hl: { 1: "ok" } }, tr: { nodes: [{ id: 1, t: "w7er", c: "go" }, { id: 2, p: 1, t: "w7er2" }, { id: 3, p: 1, t: "w7er8", c: "ok" }, { id: 4, p: 1, t: "w7er9" }, { id: 5, p: 3, t: "w7er8e", c: "ok" }, { id: 6, p: 3, t: "w7er8s", c: "ok" }] } } },
      { p: 2, b: "nine", h: "Mở ô của mình cùng 8 ô xung quanh", t: "Chỉ mục là một bảng băm: tra tên ô là ra ngay danh sách quán. Chín lần tra gom đủ mọi quán có thể nằm trong vòng tròn.", flows: [
        { f: "lbs", to: "mp", m: "mã hóa: w7er8", set: { mp: { rects: cells((i, j) => i === 1 && j === 1 ? "go" : "off") }, lbs: { v: "ô của tôi: w7er8" } } },
        { f: "lbs", to: "mp", m: "thêm 8 ô kề", c: "alt", note: "`w7epx` kề ngay bên trái mà chỉ chung 3 ký tự đầu, nên phải tính ô kề chứ không cắt tiền tố.", set: { mp: { rects: cells((i, j) => i === 1 && j === 1 ? "go" : "alt") } } },
        { f: "mp", to: "ix", m: "tra 9 tên ô", set: { ix: { hl: { 0: "go", 1: "go", 2: "go", 3: "go" } } } },
        { f: "ix", to: "rs", m: "16 quán", c: "alt", set: { rs: { rows: [{ l: "16 quán trong 9 ô", c: [["16", "alt"]] }] }, mp: { rects: cells((i, j) => i === 1 && j === 1 ? "go" : "alt"), pts: shopsBy(() => "alt") } } }] },
      { p: 2, b: "nine", h: "Tính khoảng cách thật rồi lọc", t: "Ô chỉ để loại nhanh. Với từng ứng viên, LBS tính khoảng cách theo mặt cầu (haversine), bỏ quán ngoài 1 km, sắp xếp và cắt lấy số cần.", flows: [
        { f: "lbs", to: "mp", m: "đo 16 ứng viên", c: "alt", set: { mp: { rects: cells(() => "off"), circles: [{ ...me, r: 7.5, c: "ok" }], pts: shopsBy((p) => near(p, 37, 50, 7.5) ? "ok" : "off") }, rs: { rows: [{ l: "giữ 3, bỏ 13", c: [["3", "ok"]] }] } } },
        { f: "mp", to: "lbs", m: "3 quán, gần xếp trước", c: "ok", note: "Có cả quán nằm bên ô `w7epx`.", set: { lbs: { v: "thấy 3 quán", s: "good" } } }] },
      { p: 2, b: "quad", h: "Quadtree: ô nào đông thì chia tiếp ô đó", t: "Geohash chia đều mọi nơi. Quadtree chia theo dữ liệu: ô vượt ngưỡng thì tách làm 4. Chương dùng ngưỡng **100**, hình này dùng 4 cho dễ nhìn.", flows: [
        { f: "tr", to: "mp", m: "14 > 4, tách", c: "bad", set: { mp: { rects: box(R1, (i) => i === 1 ? "bad" : "ok") }, tr: { nodes: T1 } } },
        { f: "tr", to: "mp", m: "9 > 4, tách tiếp", c: "bad", note: "Ba ô còn lại đủ thưa nên giữ nguyên, ô to.", set: { mp: { rects: [...box(R1).filter((_, i) => i !== 1), ...box(R2, (i) => i === 2 ? "bad" : "ok")] }, tr: { nodes: T2 } } },
        { f: "tr", to: "mp", m: "6 > 4, tách tiếp", c: "ok", note: "Không ô nào quá 4 quán nữa. Chỗ đông ô nhỏ, chỗ vắng ô to.", set: { mp: { rects: quad }, tr: { nodes: T3 } } }] },
      { p: 2, b: "knn", h: "Tìm quán gần nhất: luôn mở ô gần nhất trước", t: "Các ô đứng trong hàng đợi, xếp theo khoảng cách từ tôi tới ô. Mở ô trong thì đẩy 4 ô con vào hàng. Mở lá thì đo từng quán.", flows: [
        { f: "pq", to: "mp", m: "mở từ gốc tới lá chứa tôi", c: "warn", set: { mp: { rects: lit(1) }, pq: { rows: [{ l: "khoảng cách từ tôi tới ô", c: ["2,5", "2,5", "3,5", ["10", "off"], ["10", "off"], ["...", "off"]] }, { l: "lá đã mở: 1 trong 10", c: [] }] } } },
        { f: "mp", to: "rs", m: "1 quán", c: "ok", set: { rs: { rows: [{ l: "khoảng cách tới quán", c: [["9,2", "warn"], "", ""] }] }, mp: { rects: lit(1), pts: mark(["72,46"]) } } },
        { f: "pq", to: "mp", m: "mở hai ô cách 2,5", c: "warn", set: { mp: { rects: lit(3), pts: mark(["72,46"]) }, pq: { rows: [{ l: "khoảng cách từ tôi tới ô", c: ["3,5", ["10", "off"], ["10", "off"], ["...", "off"]] }, { l: "lá đã mở: 3 trong 10", c: [] }] } } },
        { f: "mp", to: "rs", m: "đủ 3 quán", c: "ok", set: { rs: { rows: [{ l: "khoảng cách tới quán", c: [["4,1", "ok"], ["6,4", "ok"], ["9,2", "ok"]] }] }, mp: { rects: lit(3), pts: mark(["72,46", "66,36", "60,44"]) } } }] },
      { p: 2, b: "knn", h: "Biết lúc nào được phép dừng", t: "Mọi quán trong một ô đều cách tôi ít nhất bằng khoảng cách tới ô. Ô kế tiếp đã xa hơn quán thứ ba thì không ô nào sau đó thắng được nữa.", flows: [
        { f: "pq", to: "mp", m: "mở ô cách 3,5", c: "warn", note: "Không có quán nào gần hơn 9,2.", set: { mp: { rects: lit(4), pts: mark(["72,46", "66,36", "60,44"]) }, pq: { rows: [{ l: "khoảng cách từ tôi tới ô", c: [["10", "bad"], ["10", "off"], ["...", "off"]] }, { l: "lá đã mở: 4 trong 10", c: [] }] } } },
        { f: "mp", to: "rs", m: "chốt 3 quán này", c: "ok", note: "Ô đứng đầu hàng giờ cách 10, không cần mở nữa.", set: { no: { hide: false } } }] },
      { p: 2, b: "cmp", h: "Ba cách, cùng kết quả, công sức rất khác nhau", t: "Ở phố cổ, 9 ô geohash chứa gần 50.000 quán nên có lúc còn chậm hơn SQL. Quadtree chỉ ghé 24 ô ở mọi bán kính, vì ô tự co và biết dừng sớm.", set: { tb: { hl: { 1: "warn" } } } },
      { p: 2, b: "sys", h: "Mỗi LBS giữ trọn chỉ mục trong RAM", t: "200 triệu quán chỉ tốn khoảng **5 GB**, vừa một máy. Vậy khỏi chia nhỏ: chạy nhiều LBS giống nhau, máy nào cũng tự trả lời được.", flows: [
        { f: "u", to: "ng", m: "GET /v1/nearby" }, { f: "ng", to: "l1", m: "chọn một LBS bất kỳ" },
        { f: "l1", to: "l1", m: "mở ô, đo, sắp xếp", c: "alt", note: "Không hỏi database, không hỏi Redis." },
        { f: "l1", to: "ng", m: "danh sách quán", c: "ok" }, { f: "ng", to: "u", m: "danh sách quán", c: "ok" }] },
      { p: 2, b: "sys", h: "Xem chi tiết đi đường khác, có đệm", t: "Bấm vào một quán thì hỏi Place service. Lần đầu đọc database rồi cất vào Redis 300 giây, lần sau trả ngay từ Redis.", flows: [
        { f: "u", to: "ng", m: "xem quán 42" }, { f: "ng", to: "ps", m: "/api/places/42" },
        { f: "ps", to: "rd", m: "GET: không có", c: "warn" }, { f: "ps", to: "db", m: "SELECT", c: "alt" },
        { f: "ps", to: "rd", m: "SET, sống 300 giây", c: "ok" }, { f: "ps", to: "ng", m: "chi tiết quán", c: "ok" }] },
      { p: 2, b: "sys", h: "Dời quán: ghi dữ liệu và ghi việc phải báo, cùng lúc", t: "Quán 42 chuyển sang ô `w7er9`. Place service sửa bảng `places` và thêm một dòng vào `outbox` trong **cùng một giao dịch**: hoặc có cả hai, hoặc không có gì.", flows: [
        { f: "o", to: "ng", m: "PATCH tọa độ mới" }, { f: "ng", to: "ps", m: "PATCH" },
        { f: "ps", to: "db", m: "UPDATE + INSERT, COMMIT", c: "alt", set: { ob: { rows: [{ l: "1 sự kiện chờ gửi", c: [["quán 42", "warn"], "", ""] }] } } },
        { f: "ps", to: "rd", m: "DEL place:42", note: "Bỏ bản chi tiết cũ trong đệm." }, { f: "ps", to: "ng", m: "200", c: "ok", note: "Trả lời ngay, chưa cần LBS nào biết." }] },
      { p: 2, b: "sys", h: "Sự kiện tới mọi LBS, geohash đổi ngay", t: "Việc chuyển outbox chạy riêng. Sửa geohash chỉ là bỏ số 42 khỏi ô cũ, thêm vào ô mới, nên làm được ngay khi nhận tin.", flows: [
        { f: "ps", to: "db", m: "đọc outbox", note: "`SKIP LOCKED`: hai bản Place service không lấy trùng một dòng." },
        { f: "ps", to: "rd", m: "XADD places:events", c: "alt" },
        { f: "ps", to: "db", m: "xóa dòng đã gửi", set: { ob: { rows: [{ l: "đã gửi hết", c: ["", "", ""] }] } } },
        { f: "rd", to: "l1", m: "42 → w7er9", c: "ok" }, { f: "rd", to: "l2", m: "42 → w7er9", c: "ok", w: true, set: { ix: { rows: at42("w7er9", "w7er9", "w7er8", "w7er8", "ok", "warn") } } }] },
      { p: 2, b: "sys", h: "Quadtree chờ tới lần dựng lại", t: "Cây khó sửa khi nhiều luồng đang đọc. Mỗi LBS dựng hẳn cây mới ở luồng riêng rồi tráo vào, 30 giây một lần trên k8s. Dựng 200.000 quán mất khoảng 30 ms.", flows: [
        { f: "l1", to: "l1", m: "dựng cây mới, tráo", c: "alt" }, { f: "l2", to: "l2", m: "dựng cây mới, tráo", c: "alt", w: true, note: "Trong lúc dựng, cây cũ vẫn trả lời.", set: { ix: { rows: at42("w7er9", "w7er9", "w7er9", "w7er9", "ok", "ok") } } }] },

      { p: 3, b: "sys", reset: true, h: "Redis sập đúng lúc chủ quán đang sửa", t: "Không gửi được sự kiện, nhưng dòng outbox vẫn nằm trong PostgreSQL. Redis lên lại là gửi tiếp, LBS thì nạp lại từ PostgreSQL để không hổng chỗ nào.", set: { rd: { s: "down", v: "không trả lời" } }, flows: [
        { f: "o", to: "ng", m: "PATCH quán 42" }, { f: "ng", to: "ps", m: "PATCH" },
        { f: "ps", to: "db", m: "UPDATE + INSERT, COMMIT", c: "alt", note: "Việc ghi vẫn thành công.", set: { ob: { rows: [{ l: "vẫn còn đây", c: [["quán 42", "warn"], "", ""] }] } } },
        { f: "ps", to: "rd", m: "XADD", x: true, c: "bad", note: "Thử lại sau mỗi giây. Chỉ mục tạm cũ, nhưng tìm vẫn chạy.", set: { ix: { rows: at42("w7er8", "w7er8", "w7er8", "w7er8", "warn", "warn") } } }] },
      { p: 3, b: "sys", reset: true, h: "Chết sau khi gửi, trước khi xóa dòng", t: "Sự kiện sẽ được gửi **hai lần**. Không sao: áp sự kiện là ghi đè theo số quán, làm hai lần vẫn ra một kết quả.", set: { ob: { rows: [{ l: "đã gửi, chưa kịp xóa", c: [["quán 42", "warn"], "", ""] }] } }, flows: [
        { f: "ps", to: "rd", m: "XADD lần 1", c: "alt" }, { f: "rd", to: "l1", m: "42 → w7er9", c: "ok", set: { ix: { rows: at42("w7er9", "w7er8", "w7er8", "w7er8", "ok") }, ps: { s: "down", v: "chết giữa chừng" } } }, { f: "rd", to: "l2", m: "42 → w7er9", c: "ok", w: true, set: { ix: { rows: at42("w7er9", "w7er9", "w7er8", "w7er8", "ok") } } },
        { f: "ps", to: "rd", m: "XADD lần 2", c: "warn", note: "Bản Place service khác thấy dòng còn đó nên gửi lại.", set: { ps: { s: "good", v: "bản khác làm tiếp" }, ob: { rows: [{ l: "đã gửi hết", c: ["", "", ""] }] } } },
        { f: "rd", to: "l1", m: "42 → w7er9 (lặp)", c: "off" }, { f: "rd", to: "l2", m: "42 → w7er9 (lặp)", c: "off", w: true, note: "Ô không đổi gì." }] },
      { p: 3, b: "sys", reset: true, h: "LBS mới vào mà không hụt thay đổi nào", t: "LBS 2 nhớ vị trí cuối của luồng **trước**, rồi mới nạp toàn bộ quán. Thay đổi xảy ra giữa lúc nạp sẽ được đọc lại từ vị trí đó.", set: { l2: { s: "off", v: "đang khởi động" }, ix: { rows: at42("w7er8", "chưa có", "w7er8", "chưa có", "go") } }, flows: [
        { f: "l2", to: "rd", m: "vị trí cuối? 0-900", note: "XREVRANGE lấy mã sự kiện mới nhất (mã 900 là ví dụ)." }, { f: "db", to: "l2", m: "nạp mọi quán", c: "alt", set: { ix: { rows: at42("w7er8", "w7er8", "w7er8", "w7er8", "go") } } },
        { f: "ps", to: "rd", m: "sự kiện 0-901", c: "warn", note: "Chủ quán dời quán 42 đúng lúc LBS 2 đang nạp." },
        { f: "rd", to: "l2", m: "mọi thứ sau 0-900", c: "ok", note: "XREAD trả về 0-901.", set: { ix: { rows: at42("w7er9", "w7er9", "w7er8", "w7er8", "ok") }, l2: { s: "good", v: "sẵn sàng" } } }] },

      { p: 4, b: "end", h: "Điều cần giữ lại", t: "Bài toán gần xa trở nên dễ khi đổi câu hỏi: từ **quán nào gần tôi** thành **ô nào chạm vào vòng tròn của tôi**." },
    ],
    book: {
      nums: [["17.000", "lượt tìm mỗi giây lúc đỉnh (100 triệu người, 5 lần mỗi ngày)"], ["5 GB", "chỉ mục vị trí của 200 triệu quán, vừa RAM một máy"], ["9 ô", "ô của mình và 8 ô kề"], ["100", "số điểm tối đa trong một lá quadtree"], ["30 giây", "chu kỳ dựng lại quadtree trên k8s"]],
      ask: ["Đưa tọa độ và bán kính, nhận danh sách quán xếp theo khoảng cách.", "Đọc nhiều hơn ghi rất nhiều lần.", "Quán mới sửa hiện chậm vài giây cũng được.", "Chủ quán thêm, dời, xóa quán của mình mà không mất thay đổi nào."],
      naive: [
        ["B-tree trên (lat, lng)", "Chỉ thu hẹp theo vĩ độ, 1 km đã phải lọc 18.276 dòng", "Chỉ mục theo ô: geohash hoặc quadtree"],
        ["Chia ô, chỉ mở ô của mình", "Đứng sát vạch thì sót quán ngay bên kia", "Mở thêm 8 ô kề"],
        ["Coi chung tiền tố là gần nhau, khác là xa", "Hai điểm cách 2 mét qua xích đạo có ký tự đầu khác hẳn", "Tính ô kề từ tọa độ, rồi đo khoảng cách thật"],
        ["Ghi database xong mới gửi Redis", "Chết giữa hai việc là LBS không bao giờ biết", "Outbox trong cùng giao dịch"],
      ],
      flow: [
        ["Tìm quanh đây (geohash)", ["Chọn độ dài: ô nhỏ nhất mà mỗi cạnh vẫn không dưới bán kính", "Mã hóa tâm, tính 8 ô kề", "Gom quán trong 9 ô từ bảng băm", "Đo haversine, lọc, sắp xếp, cắt"]],
        ["Tìm k gần nhất (quadtree)", ["Đẩy gốc vào hàng đợi ưu tiên", "Lấy ô gần nhất: ô trong thì đẩy 4 con, lá thì đo từng quán", "Dừng khi ô kế xa hơn quán thứ k hoặc ngoài bán kính"]],
        ["Sửa một quán", ["Giao dịch: sửa `places`, thêm `outbox`", "Xóa đệm `place:{id}`, trả 200", "Chuyển outbox sang `places:events`, rồi xóa dòng", "Mọi LBS đổi ô geohash ngay, quadtree đợi lần dựng kế"]],
      ],
      why: [
        ["Nhân bản cả chỉ mục, không chia nhỏ", "Máy nào cũng trả lời trọn vẹn, thêm máy là thêm sức", "Mỗi máy tốn đủ 5 GB; vài tỉ điểm thì phải chia theo tiền tố"],
        ["Geohash", "Đơn giản, sửa tức thì, dễ chia theo tiền tố", "Chỗ đông phải đo gần 50.000 quán"],
        ["Quadtree", "Ô tự co theo mật độ, ghé khoảng 20 ô", "Dựng lại cả cây, quán mới hiện chậm hơn"],
        ["Tách LBS khỏi Place service", "Tải tìm và tải ghi co giãn riêng", "Chỉ mục trễ hơn database một chút"],
        ["Outbox và luồng sự kiện", "Không mất thay đổi", "Có thể gửi lặp, nên bên nhận phải ghi đè được"],
      ],
      fail: [["Một LBS chết", "nginx chuyển sang bản còn lại, bản nào cũng đủ dữ liệu"], ["Redis chết", "Ghi vẫn thành công, dòng nằm chờ trong outbox; LBS nạp lại từ PostgreSQL"], ["Place service chết sau XADD", "Sự kiện gửi lại lần hai, áp lặp vô hại"], ["LBS đang khởi động", "`/healthz` trả 503 tới khi nạp xong nên chưa nhận lượt tìm"], ["Thay đổi trong lúc LBS nạp", "Đọc lại từ vị trí luồng đã nhớ trước khi nạp"]],
      terms: [["Geohash", "chuỗi ký tự đặt tên cho một ô trên bản đồ, càng dài ô càng nhỏ"], ["Quadtree", "cây mà mỗi ô quá đông thì tách thành 4 ô con"], ["Haversine", "công thức đo khoảng cách theo mặt cầu"], ["Outbox", "bảng ghi việc cần báo, nằm chung giao dịch với dữ liệu"], ["Cache-aside", "đọc đệm trước, không có thì đọc database rồi cất vào"]],
      remember: ["Ô để loại nhanh, khoảng cách thật để quyết định.", "Luôn mở **cả 8 ô kề**.", "Geohash chia đều, quadtree chia theo mật độ.", "Chỉ mục 5 GB: nhân bản, đừng chia nhỏ.", "Quadtree dừng khi ô kế xa hơn kết quả thứ k.", "Ghi dữ liệu và ghi việc cần báo trong **một giao dịch**."],
      qa: [
        ["Cho ví dụ hai điểm gần nhau mà tiền tố khác hẳn.", "Hai điểm cách nhau 2 mét ở hai bên xích đạo, kinh độ 105: một điểm bắt đầu bằng w, điểm kia bằng q. Vì vậy phải tính ô kề từ tọa độ."],
        ["Bán kính nhỏ hơn ô nhiều thì geohash lãng phí ở đâu?", "Chín ô phủ rộng hơn vòng tròn rất nhiều mà quán nào trong đó cũng phải đo. Có thể dùng ô mịn hơn và lấy nhiều vòng ô kề hơn."],
        ["Vì sao số ô quadtree phải ghé gần như không đổi theo bán kính?", "Vì nó dừng ngay khi đủ k quán gần nhất. Ở chỗ đông, vài lá nhỏ quanh tâm đã đủ 20 quán, bán kính lớn hơn cũng không cần mở thêm."],
        ["LBS nạp database trước rồi mới đọc vị trí cuối của luồng thì sao?", "Thay đổi xảy ra giữa hai việc không có trong dữ liệu đã nạp, cũng nằm trước vị trí bắt đầu đọc. Nó mất cho tới lần nạp lại sau."],
        ["Khi nào phải chia nhỏ chỉ mục?", "Khi nó không còn vừa RAM một máy, chẳng hạn vài tỉ điểm. Lúc đó chia theo tiền tố geohash."],
      ],
    },
  };
})();
