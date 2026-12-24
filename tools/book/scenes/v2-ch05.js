const SCENE = (() => {
  const box = (n, c) => [...Array(8)].map((_, i) => i < n ? ["lô", c || "alt"] : "");
  const noise = [2, 3, 6.5, 3, 2, 7, 3, 2, 6, 2, 3, 2, 3, 2];
  const raw = (from, to) => { const out = []; for (let a = from; a < to; a += 2) out.push({ a, b: a + 2, t: "thô", c: "go" }); return out; };
  const small = (from, to) => { const out = []; for (let a = from; a < to; a += 2) out.push({ a, b: a + 2, t: "gộp", c: "alt", lane: 1 }); return out; };
  const alarm = (now) => ({
    spans: [{ a: -20, b: 0, t: "up = 1", c: "ok" }, { a: 0, b: Math.min(now, 50), t: "up = 0", c: "bad" }, ...(now > 50 ? [{ a: 50, b: now, t: "up = 1", c: "ok" }] : []),
      { a: -20, b: 6, t: "bình thường", c: "ok", lane: 1 }, { a: 6, b: Math.min(now, 36), t: "đang chờ", c: "warn", lane: 1 }, ...(now > 36 ? [{ a: 36, b: Math.min(now, 56), t: "đang bật", c: "bad", lane: 1 }] : []), ...(now > 56 ? [{ a: 56, b: now, t: "đã ổn", c: "ok", lane: 1 }] : [])],
    marks: [...(now > 36 ? [{ at: 36, t: "!", c: "bad", lane: 2 }] : []), ...(now > 56 ? [{ at: 56, t: "✓", c: "ok", lane: 2 }] : [])] });
  return {
    id: "v2-ch05", vol: 2, ch: 5, title: "Metrics monitoring", vi: "Giám sát số liệu và cảnh báo", folder: "vol2/ch05-metrics-monitoring",
    one: "Bộ thu thập **kéo** số liệu mỗi 5 giây, hàng đợi giữ hộ khi kho hỏng, kho nén theo chuỗi, và luật chỉ báo khi lỗi **kéo dài đủ lâu**.",
    search: "Step-by-step animation in Vietnamese of a metrics monitoring and alerting system: pull collectors, a queue in front of the time series store, delta-of-delta compression, WAL, blocks and rollups. Shows how alert rules wait before firing and what happens when the store dies.",
    comps: [
      { n: "Dịch vụ", k: "api", on: ["s1", "s2", "reg"], role: "Tự đăng ký địa chỉ mỗi 15 giây và phơi số liệu ở `/metrics`.", miss: "Không đăng ký lại trong 2 phút thì bị xóa khỏi danh sách." },
      { n: "Bộ thu thập", k: "worker", on: ["c0", "c1"], role: "Mỗi 5 giây kéo `/metrics` của phần target thuộc mình và tự sinh `up`.", miss: "Thiếu nó: im lặng có thể là đã chết, có thể là không có gì để gửi." },
      { n: "Redis Stream", k: "queue", on: ["rd"], role: "Giữ các lô số liệu cho tới khi kho ghi xong.", miss: "Thiếu nó: kho tắt bao lâu thì biểu đồ thủng bấy lâu." },
      { n: "Ingester", k: "worker", on: ["ing"], role: "Đọc hàng đợi, ghi vào kho, **chỉ xác nhận sau khi** kho báo thành công.", miss: "Xác nhận trước khi ghi: kho lỗi là mất lô đó." },
      { n: "Kho chuỗi thời gian", k: "db", on: ["ts"], role: "Ghi WAL, nén trong RAM, cắt thành khối trên đĩa, gộp theo phút, xóa theo hạn.", miss: "Dùng bảng thường: mỗi điểm tốn thêm vài chục byte." },
      { n: "Bộ đánh giá luật", k: "clock", on: ["ev", "e1", "e2"], role: "Mỗi 10 giây chạy truy vấn của từng luật, giữ trạng thái chờ và bật.", miss: "Thiếu nó: phải có người ngồi nhìn biểu đồ." },
      { n: "PostgreSQL", k: "db", on: ["pg"], role: "Giữ luật, trạng thái cảnh báo, và khóa để chỉ một bản API đánh giá.", miss: "Thiếu khóa: mỗi sự cố báo hai lần." },
      { n: "Kênh thông báo", k: "bell", on: ["bell"], role: "Nhận một tin cho cả nhóm cảnh báo cùng luật, kèm tin đã ổn khi hết lỗi.", miss: "Báo riêng từng máy: mười máy sập là mười cuộc gọi." },
    ],
    boards: {
      why: { cols: 4, items: {
        us: { k: "client", at: [1, 1], n: "Khách hàng" }, s1: { k: "api", at: [2, 1], n: "checkout", v: "chạy tốt" },
        dev: { k: "user", at: [2, 2], n: "Người trực", v: "không biết gì" },
        ch: { w: "line", at: [3, 1, 2, 2], title: "Tỉ lệ lỗi của checkout", max: 30, mark: { y: 5, t: "ngưỡng 5%" }, series: [{ pts: [1, 1, 2, 1, 1, 2, 1, 1], c: "ok" }] },
      } },
      naive: { cols: 4, items: {
        s1: { k: "api", at: [1, 1], n: "checkout-1", sub: "tự đẩy số liệu" }, s2: { k: "api", at: [1, 2], n: "search-2", sub: "tự đẩy số liệu" },
        pg: { k: "db", at: [2, 1, 1, 2], n: "PostgreSQL", sub: "một điểm là một dòng" },
        say: { w: "bars", at: [3, 1, 2, 1], title: "Một điểm tốn bao nhiêu chỗ", rows: [["dữ liệu thật", 1, "", "off"], ["đầu dòng và chỉ mục", 1, "", "off"]] },
        gap: { w: "cells", at: [3, 2, 2, 1], title: "Các điểm của checkout-1", rows: [{ l: "mỗi 5 giây một điểm", c: ["812", "812", "813", "", "", "", ""] }] },
      } },
      flap: { cols: 4, items: {
        ch: { w: "line", at: [3, 1, 2, 2], title: "Tỉ lệ lỗi, dao động quanh ngưỡng", max: 12, mark: { y: 5, t: "ngưỡng 5%" }, series: [{ pts: noise, c: "warn" }] },
        ev: { k: "clock", at: [1, 1, 1, 2], n: "Đánh giá luật", sub: "vượt ngưỡng là báo" }, bell: { k: "bell", at: [2, 1, 1, 2], n: "Điện thoại người trực", v: "0 cuộc gọi" },
      } },
      main: { cols: 6, items: {
        s1: { k: "api", at: [1, 1], n: "checkout-1" }, s2: { k: "api", at: [1, 3], n: "search-2" },
        c0: { k: "worker", at: [2, 1], n: "collector-0" }, reg: { k: "file", at: [3, 1], n: "Danh sách target", sub: "do API giữ" }, c1: { k: "worker", at: [2, 3], n: "collector-1" },
        rd: { k: "queue", at: [3, 3], n: "Redis Stream", sub: "samples" }, ing: { k: "worker", at: [4, 3], n: "Ingester" }, ts: { k: "db", at: [5, 3], n: "Kho", sub: "WAL + khối" }, ev: { k: "clock", at: [4, 1], n: "Đánh giá luật" },
        q: { w: "cells", at: [6, 3], title: "Chờ ghi vào kho", rows: [{ l: "0 lô", c: box(0) }] },
        up: { w: "line", at: [5, 2, 2, 1], title: "count(up)", max: 6, series: [{ pts: [0, 0], c: "off" }] },
        bell: { k: "bell", at: [5, 1], n: "Kênh gọi trực", v: "yên lặng" },
      } },
      comp: { cols: 2, items: {
        tt: { w: "table", at: [1, 1], title: "Thời gian (ms)", cols: ["gốc", "khác biệt", "khác biệt của nó", "ghi bằng"], rows: [["1000", "", "", ""], ["6000", "", "", ""], ["11000", "", "", ""], ["16003", "", "", ""]] },
        vv: { w: "table", at: [2, 1], title: "Giá trị", cols: ["gốc", "XOR với số trước", "ghi bằng"], rows: [["812", "", ""], ["812", "", ""], ["813", "", ""]] },
        by: { w: "bars", at: [1, 2, 2, 1], title: "Byte cho mỗi điểm", rows: [["Không nén", 100, "16", "off"], ["Khối 2 phút trên đĩa, gồm cả nhãn", 1, "", "off"], ["Trong RAM, chạy thật", 1, "", "off"], ["Counter tăng đều", 1, "", "off"]] },
      } },
      store: { cols: 5, items: {
        ing: { k: "worker", at: [1, 1, 1, 2], n: "Ingester" }, ts: { k: "db", at: [2, 1, 1, 2], n: "Kho", sub: "Go, tự viết" },
        mem: { w: "cells", at: [3, 1, 3, 1], title: "Đang giữ", rows: [{ l: "WAL trên đĩa", c: ["", "", "", "", "", ""] }, { l: "head trong RAM, đã nén", c: ["", "", "", "", "", ""] }] },
        blk: { w: "time", at: [3, 2, 3, 1], title: "Khối trên đĩa", from: 0, to: 14, ticks: ["05:30", "05:37", "05:44"], lanes: ["Khối thô, 2 phút", "Khối gộp, mỗi phút một điểm"], spans: [...raw(4, 8), ...small(0, 8)] },
      } },
      rate: { cols: 2, items: {
        tb: { w: "table", at: [1, 1], title: "http_requests_total, mỗi 5 giây", cols: ["counter", "trừ thẳng", "rate hiểu là"], rows: [["40", "", ""], ["50", "", ""], ["60", "", ""], ["5", "", ""], ["15", "", ""]] },
        ch: { w: "line", at: [2, 1], title: "Giá trị thô", max: 70, series: [{ pts: [40, 50, 60, 5, 15], c: "go", t: "khởi động lại ở điểm thứ tư" }] },
      } },
      alert: { cols: 6, items: {
        tl: { w: "time", at: [4, 1, 3, 3], title: "Luật: up < 1, kéo dài 30 giây", from: -20, to: 80, ticks: ["-20 giây", "sập", "20", "40", "60", "80 giây"], lanes: ["search-2", "Trạng thái luật", "Thông báo"], ...alarm(6) },
        ts: { k: "db", at: [1, 2], n: "Kho" }, ev: { k: "clock", at: [2, 2], n: "Đánh giá luật", sub: "mỗi 10 giây" }, pg: { k: "db", at: [3, 1], n: "Postgres", sub: "trạng thái cảnh báo", v: "chưa có gì" }, bell: { k: "bell", at: [3, 3], n: "Kênh gọi trực", v: "yên lặng" },
      } },
      grp: { cols: 5, items: {
        ts: { k: "db", at: [1, 1, 1, 2], n: "Kho" }, ins: { w: "cells", at: [4, 1, 2, 1], title: "10 instance", rows: [{ l: "up", c: [...Array(10)].map(() => ["1", "ok"]) }] },
        e1: { k: "clock", at: [2, 1], n: "API bản 1" }, e2: { k: "clock", at: [2, 2], n: "API bản 2" },
        pg: { k: "db", at: [3, 2], n: "PostgreSQL", sub: "khóa 5151" }, bell: { k: "bell", at: [3, 1], n: "Kênh gọi trực", v: "0 cuộc gọi" },
        no: { w: "note", at: [4, 2, 2, 1], t: "Mất kết nối tới instance **(10)**", c: "ok", hide: true },
      } },
      end: { cols: 2, items: {
        l: { w: "bars", at: [1, 1], title: "Từ lúc hỏng tới lúc báo", rows: [["search-2 sập", 31, "36 giây", "go"], ["checkout lỗi 25%", 74, "86 giây", "go"], ["payments-1 rò bộ nhớ", 100, "116 giây", "go"]] },
        n: { w: "note", at: [2, 1], t: "**Im lặng không có nghĩa là ổn.** Phải phân biệt được: ổn, chết, và không nhìn thấy gì.", c: "ok" },
      } },
    },
    steps: [
      { p: 0, b: "why", h: "Dịch vụ đang chạy tốt, hay chỉ là chưa ai kêu?", t: "Không đo thì không biết. Biểu đồ bên phải là thứ ta muốn có, nhưng lúc này chưa ai nhìn thấy nó.", flows: [{ f: "us", to: "s1", m: "thanh toán", c: "ok" }, { f: "s1", to: "us", m: "200", c: "ok" }] },
      { p: 0, b: "why", h: "Một phần tư số request bắt đầu lỗi", t: "Người trực biết tin từ khách hàng, muộn và thiếu chi tiết. Hệ thống giám sát phải nói trước khách, và chỉ nói khi đáng nói.", flows: [
        { f: "us", to: "s1", m: "thanh toán" }, { f: "s1", to: "us", m: "500", c: "bad", set: { s1: { s: "hot", v: "lỗi 25%" }, ch: { series: [{ pts: [1, 1, 2, 1, 22, 25, 24, 25], c: "bad" }] } } },
        { f: "us", to: "dev", m: "sao không trả được?", c: "warn", set: { dev: { s: "hot", v: "biết từ khách" } } }] },

      { p: 1, b: "naive", h: "Ý đầu tiên: mỗi dịch vụ tự ghi vào PostgreSQL", t: "Một điểm chỉ có 16 byte dữ liệu thật, nhưng mỗi dòng phải kèm **vài chục byte** đầu dòng và chỉ mục. Hàng triệu chuỗi thì phần thừa lớn hơn phần thật.", flows: [
        { f: "s1", to: "pg", m: "INSERT" }, { f: "s2", to: "pg", m: "INSERT", w: true, note: "Mã chuỗi, thời gian, giá trị.", set: { say: { rows: [["dữ liệu thật", 30, "16 byte", "ok"], ["đầu dòng và chỉ mục", 80, "vài chục byte", "bad"]] } } }] },
      { p: 1, b: "naive", h: "Kho tắt thì số liệu rơi mất", t: "Dịch vụ không giữ hộ điểm nào. Đúng lúc có sự cố, thứ ta cần xem nhất lại là khoảng trống.", set: { pg: { s: "down", v: "đang tắt" } }, flows: [
        { f: "s1", to: "pg", m: "INSERT", x: true, c: "bad", set: { gap: { rows: [{ l: "mỗi 5 giây một điểm", c: ["812", "812", "813", ["mất", "bad"], ["mất", "bad"], ["mất", "bad"], ""] }] } } }] },
      { p: 1, b: "naive", h: "Một dịch vụ im lặng: chết, hay không có gì để gửi?", t: "Khi dịch vụ tự đẩy, kho chỉ thấy là không có gì tới. Hai trường hợp trông giống hệt nhau.", set: { pg: { s: "", v: "search-2: không rõ" }, s2: { s: "down", v: "đã chết" } }, flows: [
        { f: "s1", to: "pg", m: "INSERT", c: "ok", set: { gap: { rows: [{ l: "mỗi 5 giây một điểm", c: ["812", "812", "813", ["mất", "bad"], ["mất", "bad"], ["mất", "bad"], "840"] }] } } }] },
      { p: 1, b: "flap", h: "Vượt ngưỡng là gọi ngay", t: "Tỉ lệ lỗi nhảy qua lại quanh 5%. Mỗi lần nhô lên là một cuộc gọi, kể cả lúc 3 giờ sáng. Vài hôm sau người trực sẽ tắt chuông.", flows: [
        { f: "ev", to: "bell", m: "6,5%", c: "bad", set: { bell: { v: "1 cuộc gọi" } } }, { f: "ev", to: "bell", m: "7%", c: "bad", set: { bell: { v: "2 cuộc gọi" } } }, { f: "ev", to: "bell", m: "6%", c: "bad", set: { bell: { v: "3 cuộc gọi", s: "hot" } } }] },

      { p: 2, b: "main", h: "Mỗi bộ thu thập tự biết phần việc của mình", t: "Dịch vụ tự đăng ký mỗi 15 giây. Hai bộ thu thập đọc cùng một danh sách rồi tính `crc32(url) % 2`, không cần bàn với nhau.", flows: [
        { f: "reg", to: "c0", m: "danh sách", c: "alt", note: "Dịch vụ vắng mặt 2 phút thì bị xóa khỏi danh sách.", set: { c0: { v: "phần dư 0" } } }, { f: "reg", to: "c1", m: "danh sách", c: "alt", w: true, set: { c1: { v: "phần dư 1" } } }] },
      { p: 2, b: "main", h: "Kéo số liệu về, mỗi 5 giây một lần", t: "Kéo được thì ghi `up = 1`, không được thì `up = 0`. Vì ta chủ động hỏi, **không trả lời** là một câu trả lời rõ ràng.", flows: [
        { f: "c0", to: "s1", m: "GET /metrics" }, { f: "c1", to: "s2", m: "GET /metrics", w: true },
        { f: "s1", to: "c0", m: "số liệu", c: "alt" }, { f: "s2", to: "c1", m: "số liệu", c: "alt", w: true, note: "Bộ thu thập gắn thêm nhãn `job`, `instance` và chuỗi `up`." }] },
      { p: 2, b: "main", h: "Đi qua hàng đợi trước khi vào kho", t: "Lô chỉ được xóa khỏi danh sách chờ **sau khi** kho báo đã ghi. Kho chậm hay tắt thì lô nằm lại, bộ thu thập không hề hay biết.", flows: [
        { f: "c0", to: "rd", m: "XADD", c: "alt" }, { f: "c1", to: "rd", m: "XADD", c: "alt", w: true, set: { q: { rows: [{ l: "2 lô", c: box(2) }] } } },
        { f: "rd", to: "ing", m: "2 lô", c: "alt" }, { f: "ing", to: "ts", m: "POST /write", c: "alt" },
        { f: "ts", to: "ing", m: "đã ghi", c: "ok", set: { up: { series: [{ pts: [5, 5], c: "ok" }] } } }, { f: "ing", to: "rd", m: "XACK", c: "ok", set: { q: { rows: [{ l: "0 lô", c: box(0) }] } } }] },
      { p: 2, b: "comp", h: "Nén thời gian: ghi phần lệch của phần lệch", t: "Điểm tới đều mỗi 5.000 ms, nên khác biệt gần như không đổi, và khác biệt của khác biệt gần như luôn là 0. Số 0 chỉ tốn **1 bit** thay vì 64.", set: { tt: { rows: [["1000", "", "", "mốc đầu"], ["6000", "5000", "", ""], ["11000", "5000", "0", "1 bit"], ["16003", "5003", "3", "9 bit"]], hl: { 2: "ok", 3: "warn" } } } },
      { p: 2, b: "comp", h: "Nén giá trị: chỉ ghi các bit khác số trước", t: "Hai giá trị liền nhau thường giống nhau. XOR chúng ra toàn bit 0 thì ghi 1 bit, khác thì ghi đoạn bit khác nhau ở giữa.", set: { vv: { rows: [["812", "", "nguyên số"], ["812", "0", "1 bit"], ["813", "khác 0", "đoạn bit khác nhau"]], hl: { 1: "ok", 2: "warn" } }, by: { rows: [["Không nén", 100, "16", "bad"], ["Khối 2 phút trên đĩa, gồm cả nhãn", 60, "khoảng 9,6", "warn"], ["Trong RAM, chạy thật", 25.6, "khoảng 4,1", "ok"], ["Counter tăng đều", 11.4, "1,82", "ok"]] } } },
      { p: 2, b: "store", h: "Ghi nhật ký trước, rồi mới vào bộ nhớ", t: "WAL là file chỉ ghi nối thêm, ép xuống đĩa mỗi giây. Kho chết thì đọc lại WAL để dựng lại phần trong RAM, mất tối đa khoảng 1 giây.", flows: [
        { f: "ing", to: "ts", m: "lô số liệu", n: 3, c: "alt" }, { f: "ts", to: "ts", m: "1. nối vào WAL", c: "warn", set: { mem: { rows: [{ l: "WAL trên đĩa", c: [["lô", "warn"], ["lô", "warn"], ["lô", "warn"], "", "", ""] }, { l: "head trong RAM, đã nén", c: ["", "", "", "", "", ""] }] } } },
        { f: "ts", to: "ts", m: "2. vào head", c: "ok", set: { mem: { rows: [{ l: "WAL trên đĩa", c: [["lô", "warn"], ["lô", "warn"], ["lô", "warn"], "", "", ""] }, { l: "head trong RAM, đã nén", c: [["lô", "ok"], ["lô", "ok"], ["lô", "ok"], "", "", ""] }] } } }] },
      { p: 2, b: "store", h: "Cứ 2 phút, cắt head thành khối trên đĩa", t: "Một khối thô giữ mọi điểm, một khối gộp giữ mỗi phút một điểm (avg, min, max, last). Khối đã đóng thì không sửa nữa. Thật ra ngoài đời thường cắt mỗi 2 giờ.", flows: [
        { f: "ts", to: "ts", m: "đóng 05:38 tới 05:40", c: "ok", set: { blk: { spans: [...raw(4, 10), ...small(0, 10)] }, mem: { rows: [{ l: "WAL trên đĩa, đã bỏ phần cũ", c: ["", "", "", "", "", ""] }, { l: "head trong RAM, đã nén", c: ["", "", "", "", "", ""] }] } } }] },
      { p: 2, b: "store", h: "Bỏ bản chi tiết cũ, giữ bản gộp", t: "Khối thô quá 6 phút bị xóa cả file, rất rẻ. Năm khối gộp nhỏ nhập thành một. Xem khoảng cũ thì kho tự lấy bản gộp.", flows: [
        { f: "ts", to: "ts", m: "dọn lúc 05:44", c: "warn", note: "Số của lần chạy thử: giữ thô 6 phút, nhập khối gộp mỗi 10 phút.", set: { blk: { spans: [...raw(8, 14), { a: 0, b: 10, t: "một khối gộp 10 phút", c: "alt", lane: 1 }, ...small(10, 14)] } } }] },
      { p: 2, b: "rate", h: "Không ai nhìn counter thô, ta nhìn tốc độ tăng", t: "Dịch vụ khởi động lại thì counter về 0. `rate` thấy số **giảm** thì hiểu là bắt đầu lại, chứ không tính ra tốc độ âm.", set: { tb: { rows: [["40", "", ""], ["50", "+10", "+10"], ["60", "+10", "+10"], ["5", "-55", "+5"], ["15", "+10", "+10"]], hl: { 3: "warn" } } } },
      { p: 2, b: "flap", h: "Luật có thời gian chờ thì hết báo nhầm", t: "Cùng đường biểu đồ lúc nãy. Phải vượt ngưỡng **liên tục** đủ 60 giây mới bật. Tụt xuống giữa chừng thì bỏ, đếm lại từ đầu.", set: { ev: { sub: "phải kéo dài 60 giây" }, ch: { series: [{ pts: noise, c: "ok" }] } }, flows: [
        { f: "ev", to: "ev", m: "vượt, bắt đầu chờ", c: "warn", set: { ev: { v: "đang chờ" } } }, { f: "ev", to: "ev", m: "tụt xuống, bỏ", c: "ok", set: { ev: { v: "bình thường" }, bell: { v: "0 cuộc gọi", s: "good" } } }] },
      { p: 2, b: "alert", h: "search-2 sập: thấy sau 6 giây, chưa gọi ai", t: "Lần kéo kế tiếp ghi `up = 0`. Bộ đánh giá thấy vượt ngưỡng và ghi nhận trạng thái **đang chờ**.", flows: [
        { f: "ev", to: "ts", m: "up < 1?" }, { f: "ts", to: "ev", m: "search-2 = 0", c: "bad" }, { f: "ev", to: "pg", m: "đang chờ", c: "warn", set: { pg: { v: "đang chờ" }, tl: alarm(30) } }] },
      { p: 2, b: "alert", h: "Đủ 30 giây thì bật, và chỉ gọi một lần", t: "Giây 36 cảnh báo bật. Dịch vụ sống lại thì khoảng 6 giây sau có tin đã ổn. Ở đây ta cho nó sống lại ở giây 50.", flows: [
        { f: "ev", to: "pg", m: "đang bật", c: "bad", set: { pg: { v: "đang bật" }, tl: alarm(48) } }, { f: "ev", to: "bell", m: "ĐANG LỖI", c: "bad", note: "Vẫn lỗi thì 10 phút sau mới nhắc lại.", set: { bell: { v: "1 cuộc gọi", s: "hot" } } },
        { f: "ts", to: "ev", m: "search-2 = 1", c: "ok" }, { f: "ev", to: "bell", m: "ĐÃ ỔN", c: "ok", set: { tl: alarm(80), pg: { v: "đã xóa cảnh báo" }, bell: { v: "đã báo ổn", s: "good" } } }] },

      { p: 3, b: "main", h: "Kho chết: số liệu xếp hàng chờ", t: "Tắt cứng kho 89 giây. Bộ thu thập vẫn chạy bình thường, còn ingester thử lại với khoảng chờ tăng dần và **không** xác nhận lô nào.", set: { ts: { s: "down", v: "đã chết" }, c0: { v: "vẫn chạy" }, c1: { v: "vẫn chạy" }, up: { series: [{ pts: [5, 5, 5, 0, 0, 0], c: "bad", t: "tạm thời không vẽ được" }] } }, flows: [
        { f: "c0", to: "rd", m: "XADD", c: "alt", n: 3 }, { f: "c1", to: "rd", m: "XADD", c: "alt", n: 3, w: true, set: { q: { rows: [{ l: "31 lô chưa ghi", c: [...Array(7)].map(() => ["lô", "warn"]).concat([["…", "warn"]]) }] } } },
        { f: "ing", to: "ts", m: "POST /write", x: true, c: "bad", note: "Chưa ghi được nên lô vẫn nằm trong danh sách chờ." }] },
      { p: 3, b: "main", h: "Kho chết thì mọi luật cũng câm", t: "Không truy vấn được nên không luật nào bật, trông giống hệt mọi thứ đang ổn. Vì vậy bộ đánh giá **tự báo** khi mù quá 60 giây.", flows: [
        { f: "ev", to: "ts", m: "up < 1?", x: true, c: "bad" }, { f: "ev", to: "bell", m: "KHÔNG ĐỌC ĐƯỢC KHO", c: "bad", note: "Đo được 63 giây sau khi kho chết. Tin này không đi qua luật nào.", set: { bell: { v: "giám sát bị mù", s: "hot" } } }] },
      { p: 3, b: "main", h: "Kho sống lại, biểu đồ không có lỗ", t: "Kho đọc lại 86 bản ghi WAL trong vòng 1 giây. Ingester xả hết 31 lô trong khoảng 7 giây, mỗi điểm mang sẵn thời gian gốc nên về đúng chỗ.", set: { ts: { s: "good", v: "đọc lại WAL" } }, flows: [
        { f: "rd", to: "ing", m: "31 lô", c: "alt", n: 5 }, { f: "ing", to: "ts", m: "ghi bù", c: "alt", n: 5, w: true, set: { up: { series: [{ pts: [5, 5, 5, 5, 5, 5], c: "ok", t: "đủ 5 instance suốt thời gian đó" }] } } },
        { f: "ing", to: "rd", m: "XACK", c: "ok", set: { q: { rows: [{ l: "0 lô", c: box(0) }] } } }, { f: "ev", to: "bell", m: "ĐÃ ỔN", c: "ok", set: { bell: { v: "đọc lại được kho", s: "good" } } }] },
      { p: 3, b: "grp", h: "Mười máy cùng sập vẫn chỉ một cuộc gọi", t: "Hai bản API cùng chạy nhưng chỉ bản giữ khóa mới đánh giá luật. Bản đó chết thì khóa tự nhả, bản kia lên thay. Cảnh báo cùng luật được gom lại.", set: { ins: { rows: [{ l: "up", c: [...Array(10)].map(() => ["0", "bad"]) }] } }, flows: [
        { f: "e1", to: "pg", m: "xin khóa", c: "ok", set: { e1: { v: "giữ khóa", s: "good" } } }, { f: "e2", to: "pg", m: "xin khóa", c: "off", w: true, set: { e2: { v: "chỉ phục vụ API" } } },
        { f: "ts", to: "e1", m: "10 chuỗi up = 0", c: "bad" }, { f: "e1", to: "bell", m: "một tin", c: "warn", set: { bell: { v: "1 cuộc gọi" }, no: { hide: false } } }] },

      { p: 4, b: "end", h: "Điều cần giữ lại", t: "Thời gian báo gồm: chu kỳ kéo, cửa sổ tính của truy vấn, thời gian chờ của luật và chu kỳ đánh giá. Muốn nhanh hơn thì phải chịu báo nhầm nhiều hơn." },
    ],
    book: {
      nums: [["5 giây", "chu kỳ kéo số liệu"], ["16 → 1,82 byte", "một điểm của counter tăng đều sau khi nén"], ["36 giây", "từ lúc instance sập tới lúc báo, trong đó chờ 30 giây"], ["89 giây", "kho tắt mà không mất điểm nào, xả bù trong khoảng 7 giây"], ["60 giây", "không đọc được kho thì tự báo là đang mù"]],
      ask: ["Biết sự cố trước khi khách hàng báo.", "Kho hỏng tạm thời không làm mất số liệu.", "Lưu rất nhiều điểm với ít chỗ.", "Xem được cả khoảng gần chi tiết lẫn khoảng xa ở mức gộp.", "Không báo nhầm, không báo trùng, và không im lặng khi chính mình hỏng."],
      naive: [
        ["Mỗi điểm là một dòng PostgreSQL", "Phần đầu dòng và chỉ mục lớn hơn 16 byte dữ liệu thật", "Kho theo chuỗi, nén thời gian và giá trị riêng"],
        ["Ghi thẳng vào kho", "Kho tắt là biểu đồ thủng", "Hàng đợi ở giữa, chỉ XACK sau khi ghi xong"],
        ["Dịch vụ tự đẩy số liệu", "Im lặng không rõ là chết hay không có gì để gửi", "Kéo về, sinh ra chuỗi `up`"],
        ["Vượt ngưỡng là gọi", "Dao động quanh ngưỡng thành nhiều cuộc gọi vô ích", "Phải vượt liên tục đủ thời gian"],
        ["Không có cảnh báo nghĩa là ổn", "Kho chết thì mọi luật im lặng", "Bộ đánh giá tự báo khi không đọc được kho"],
      ],
      flow: [
        ["Một điểm số liệu đi vào", ["Dịch vụ đăng ký, bộ thu thập lấy danh sách", "Kéo `/metrics`, gắn nhãn, sinh `up`", "XADD vào Redis Stream", "Ingester đọc, POST vào kho, thành công mới XACK", "Kho nối vào WAL rồi thêm vào head"]],
        ["Từ RAM xuống đĩa", ["Hết 2 phút, cộng thêm ít giây chờ điểm muộn, thì cắt khối", "Ghi khối thô và khối gộp theo phút", "Bỏ phần WAL tương ứng", "Xóa khối thô quá hạn, nhập các khối gộp nhỏ"]],
        ["Một cảnh báo", ["Mỗi 10 giây chạy truy vấn của từng luật", "Vượt ngưỡng: đang chờ", "Liên tục đủ thời gian: bật, gửi một tin cho cả nhóm", "Hết vượt ngưỡng: gửi tin đã ổn"]],
      ],
      why: [
        ["Kéo thay vì đẩy", "`up = 0` là tín hiệu chắc chắn, một nơi quyết định tần suất", "Việc chạy vài giây có thể bị bỏ sót; khó với máy sau tường lửa"],
        ["Hàng đợi trước kho", "Kho tắt không mất số liệu", "Thêm một thành phần; chỉ giữ tối đa khoảng 200.000 tin"],
        ["fsync WAL mỗi giây", "Ghi nhanh", "Mất điện có thể mất khoảng 1 giây"],
        ["Khối đã đóng thì không sửa", "Đọc đơn giản, xóa cả file", "Điểm đến quá muộn bị từ chối"],
        ["Gộp theo phút", "Vẽ được khoảng dài khi bản thô đã xóa", "Mất chi tiết trong phút"],
        ["Chia việc bằng băm lấy phần dư", "Không cần điều phối", "Đổi số bộ thu thập thì hầu hết target đổi chủ"],
      ],
      fail: [
        ["Kho chết", "Lô nằm trong hàng đợi, ingester thử lại; kho đọc lại WAL rồi nhận bù"],
        ["Ingester chết khi đang giữ lô", "Sau 30 giây không ai xác nhận, `XAUTOCLAIM` giao lô cho người khác"],
        ["Bản ghi WAL ghi dở", "CRC sai nên bị bỏ qua"],
        ["Dịch vụ khởi động lại", "Counter về 0, `rate` coi là bắt đầu lại"],
        ["Bản API đang đánh giá luật chết", "Khóa PostgreSQL tự nhả, bản kia lấy được ở lần thử kế tiếp"],
        ["Bộ đánh giá không đọc được kho", "Quá 60 giây thì gửi thẳng vào kênh gọi trực"],
      ],
      terms: [["Chuỗi (series)", "một tên số liệu cùng một bộ nhãn cố định"], ["Counter", "số chỉ tăng, về 0 khi tiến trình khởi động lại"], ["Gauge", "số lên xuống tự do, như bộ nhớ"], ["Histogram", "nhiều counter đếm số request nhanh hơn từng mốc, dùng để ước lượng p95"], ["WAL", "nhật ký ghi trước, đọc lại để phục hồi"], ["Head", "phần dữ liệu mới nhất còn trong RAM"], ["Tắt tiếng (silence)", "vẫn tính cảnh báo nhưng không gửi thông báo, dùng khi bảo trì"]],
      remember: ["Kéo về thì im lặng cũng là tín hiệu.", "Xác nhận với hàng đợi **sau** khi kho đã ghi.", "Dữ liệu đều đặn thì ghi phần lệch: 1 bit cho phần lớn điểm.", "WAL trước, RAM sau, rồi khối; khối đóng là không sửa.", "Cảnh báo cần thời gian chờ, gom nhóm và tin báo đã ổn.", "Ai đó phải canh chính hệ thống giám sát."],
      qa: [
        ["Cửa sổ của `rate` dài hơn thì cảnh báo thay đổi thế nào?", "Số mượt hơn, ít báo nhầm, nhưng bật chậm và tắt chậm. Ở đây lỗi checkout sửa xong 56 giây mới hết báo, vì cửa sổ là 1 phút."],
        ["Việc chạy 3 giây mỗi đêm thì đo thế nào?", "Kéo mỗi 5 giây rất dễ bỏ lỡ. Cho nó đẩy số liệu tới một chỗ trung gian, rồi kéo từ đó."],
        ["Thêm nhãn `user_id` thì sao?", "Số chuỗi nhân lên theo số người dùng. Một triệu người thành ít nhất hàng triệu chuỗi, kho hết RAM. Thông tin đó nên để trong log."],
        ["Có tính lại p95 từ khối gộp avg, min, max không?", "Không, vì đã mất phân bố. Nhưng khối gộp còn giữ `last` của các counter bucket, nên vẫn ước lượng được p95 từ histogram."],
        ["Cả bộ đánh giá lẫn kho cùng chết thì ai báo?", "Cần một dịch vụ bên ngoài nhận nhịp tim từ hệ thống giám sát, và gọi người khi nhịp tim dừng."],
      ],
    },
  };
})();
