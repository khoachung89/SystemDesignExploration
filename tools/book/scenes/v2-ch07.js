const SCENE = (() => {
  /* 11 chỗ mỗi đêm: 10 phòng thật và 1 chỗ bán vượt */
  const night = (d, n) => ({ l: `Đêm ${d}: đã giữ ${n} trên 11`, c: Array.from({ length: 11 }, (_, i) => i < n ? ["●", i === 10 ? "warn" : "go"] : "") });
  const inv = (a, b, c) => [night("10/8", a), night("11/8", b), night("12/8", c)];
  const one = (n, c) => ({ rows: [["10/8", "11", String(n)]], hl: c ? { 0: c } : {} });
  return {
  id: "v2-ch07", vol: 2, ch: 7, title: "Hotel reservation", vi: "Đặt phòng khách sạn", folder: "vol2/ch07-hotel-reservation",
  one: "Mỗi đêm là một bộ đếm; việc kiểm tra còn phòng nằm **ngay trong câu UPDATE**, còn mọi lần gửi lại đều mang **mã cũ** nên không thành hai đặt phòng hay hai lần thu tiền.",
  search: "Step-by-step animation in Vietnamese of a hotel reservation system: per-night room inventory, the double booking race and four ways to hold a room. Also shows idempotency keys, slow payments and the sweeper that reconciles expired bookings.",
  comps: [
    { n: "nginx", k: "lb", on: ["lb"], role: "Cửa vào duy nhất, chia request cho hai bản `reservation`, giới hạn 5 lần đặt mỗi giây cho mỗi IP.", miss: "Thiếu nó: một người bấm liên tục cũng chiếm hết chỗ của dịch vụ đặt phòng." },
    { n: "reservation", k: "api", on: ["r", "r1", "r2", "ta", "tb"], role: "Tính tiền, tạo đặt phòng, giữ phòng, gọi thanh toán. Không giữ trạng thái nên chạy bao nhiêu bản cũng được.", miss: "Chạy nhiều bản cũng là lý do phải để cơ sở dữ liệu làm trọng tài." },
    { n: "PostgreSQL", k: "db", on: ["inv", "rv", "pg", "s0", "s1", "n1", "n2", "bk", "av"], role: "Giữ tồn kho từng đêm và đặt phòng. Bắt hai câu UPDATE cùng một dòng phải **xếp hàng**.", miss: "Thiếu nó: không ai phân xử được phòng cuối cùng thuộc về ai." },
    { n: "Payment", k: "money", on: ["p", "ch"], role: "Bên thanh toán giả lập. Ghi khóa thu tiền **trước** khi làm phần chậm, cùng khóa thì không thu lần hai.", miss: "Nếu nó không nhớ khóa, hỏi lại một câu cũng có thể thành thu thêm một lần." },
    { n: "Vòng dọn", k: "worker", on: ["w1", "w2"], role: "Mỗi 5 giây tìm đặt phòng chưa trả tiền quá 120 giây, **hỏi bên thanh toán** rồi mới trả phòng.", miss: "Thiếu nó: khách bỏ đi nhưng phòng vẫn bị giữ mãi." },
    { n: "Khóa advisory", k: "lock", on: ["lk"], role: "Mỗi shard một khóa. Bản nào giữ được khóa thì bản đó dọn shard ấy.", miss: "Thiếu nó: hai bản cùng dọn một chỗ, làm việc thừa." },
    { n: "Redis", k: "cache", on: ["rd"], role: "Lưu trang khách sạn 60 giây để đỡ đọc cơ sở dữ liệu. Chỉ dùng để xem.", miss: "Thiếu nó: trang chậm hơn, nhưng đặt phòng vẫn đúng." },
  ],
  boards: {
    bare: { cols: 4, items: {
      a: { k: "client", at: [1, 1], n: "Khách A", sub: "10/8 tới 13/8" }, b: { k: "client", at: [1, 2], n: "Khách B", sub: "10/8 tới 13/8" },
      r: { k: "api", at: [2, 1, 1, 2], n: "reservation", sub: "dịch vụ đặt phòng" },
      inv: { w: "cells", at: [3, 1, 2, 2], title: "Tồn kho của loại phòng Đôi", rows: inv(8, 10, 6) },
    } },
    race: { cols: 4, items: {
      a: { k: "client", at: [1, 1], n: "Khách A" }, b: { k: "client", at: [1, 2], n: "Khách B" },
      r1: { k: "api", at: [2, 1], n: "reservation 1" }, r2: { k: "api", at: [2, 2], n: "reservation 2" },
      inv: { w: "table", at: [3, 1, 2, 1], title: "Tồn kho", cols: ["Đêm", "Được bán", "Đã giữ"], rows: [["10/8", "11", "10"]] },
      out: { w: "note", at: [3, 2, 2, 1], t: "Hai khách cùng được nhận, dòng này thành **12 trên 11**.", c: "bad", hide: true },
    } },
    dup: { cols: 4, items: {
      c: { k: "client", at: [1, 1], n: "Khách", sub: "bấm hai lần" }, r: { k: "api", at: [2, 1], n: "reservation", sub: "tự sinh mã" },
      rv: { w: "table", at: [3, 1, 2, 1], title: "Bảng đặt phòng", cols: ["Mã", "Khách", "Số phòng"], rows: [["", "", ""], ["", "", ""]] },
    } },
    npay: { cols: 5, items: {
      c: { k: "client", at: [1, 1, 1, 2], n: "Khách" }, r: { k: "api", at: [2, 1, 1, 2], n: "reservation", sub: "chờ tối đa 2 giây" }, p: { k: "money", at: [3, 1, 1, 2], n: "Bên thanh toán", sub: "đang chậm" },
      say: { w: "note", at: [4, 2, 2, 1], t: "Khách trả **hai lần** cho một phòng.", c: "bad", hide: true },
      ch: { w: "table", at: [4, 1, 2, 1], title: "Các khoản đã thu", cols: ["Khóa", "Số tiền"], rows: [["", ""], ["", ""]] },
    } },
    dead: { cols: 3, items: {
      ta: { k: "api", at: [1, 1, 1, 2], n: "Giao dịch A" }, n1: { k: "db", at: [2, 1], n: "Dòng đêm 10/8", v: "chưa ai khóa" }, n2: { k: "db", at: [2, 2], n: "Dòng đêm 11/8", v: "chưa ai khóa" }, tb: { k: "api", at: [3, 1, 1, 2], n: "Giao dịch B" },
    } },
    cmp: { cols: 1, items: { t: { w: "table", at: [1, 1], title: "Đo thật: 50 người tranh 1 phòng cuối, 1 đêm, tối đa 11", cols: ["Cách giữ phòng", "Chỗ kiểm tra", "Đặt được", "Đã giữ", "p50", "Khi nào chọn"], rows: [["Đọc rồi ghi", "trong code", "8", "18 (bán lố 7)", "52,4 ms", "không dùng"], ["Khóa dòng", "trong code, sau khi khóa", "1", "11", "27,3 ms", "cần kiểm tra phức tạp trước khi ghi"], ["Lạc quan", "so version lúc ghi", "1", "11", "33,0 ms", "hiếm khi tranh nhau"], ["Điều kiện trong UPDATE", "cơ sở dữ liệu tự kiểm", "1", "11", "13,1 ms", "mặc định của bài này"]] } } },
    idem: { cols: 5, items: {
      c: { k: "client", at: [1, 2], n: "Trình duyệt", sub: "đang mở form" }, lb: { k: "lb", at: [2, 2], n: "nginx" },
      r1: { k: "api", at: [3, 1], n: "reservation 1" }, r2: { k: "api", at: [3, 3], n: "reservation 2" },
      rv: { w: "table", at: [4, 2, 2, 1], title: "Đặt phòng (mã là khóa chính)", cols: ["Mã", "Trạng thái"], rows: [["", ""]] },
      inv: { w: "table", at: [4, 1, 2, 1], title: "Tồn kho", cols: ["Đêm", "Được bán", "Đã giữ"], rows: [["10/8", "11", "0"]] },
    } },
    pay: { cols: 5, items: {
      c: { k: "client", at: [1, 1, 1, 2], n: "Khách" }, r: { k: "api", at: [2, 1, 1, 2], n: "reservation", sub: "chờ tối đa 2 giây" }, p: { k: "money", at: [3, 1], n: "Bên thanh toán" },
      rv: { w: "table", at: [4, 2, 2, 1], title: "Đặt phòng", cols: ["Mã", "Trạng thái", "Lần thử"], rows: [["r7", "pending", "1"]] },
      ch: { w: "table", at: [4, 1, 2, 1], title: "Các khoản thu", cols: ["Khóa", "Trạng thái"], rows: [["", ""], ["", ""]] },
    } },
    shard: { cols: 3, items: {
      r: { k: "api", at: [1, 1], n: "reservation" }, m: { w: "code", at: [1, 2], title: "Chọn shard", t: "hotel_id % 2" },
      s0: { w: "table", at: [2, 1, 2, 1], title: "Shard 0: id chẵn", cols: ["Khách sạn", "Nằm chung với nó"], rows: [["2, 4, 6, 8", "giá, tồn kho, đặt phòng"]] },
      s1: { w: "table", at: [2, 2, 2, 1], title: "Shard 1: id lẻ", cols: ["Khách sạn", "Nằm chung với nó"], rows: [["1, 3, 5, 7", "giá, tồn kho, đặt phòng"]] },
    } },
    cache: { cols: 4, items: {
      c: { k: "client", at: [1, 1], n: "Khách" }, r: { k: "api", at: [2, 1], n: "reservation" }, pg: { k: "db", at: [2, 2], n: "PostgreSQL", sub: "khách sạn 5" },
      rd: { w: "table", at: [3, 1, 2, 2], title: "Redis", cols: ["Khóa", "Giá trị"], rows: [["inv:ver:5", "3"], ["avail:5:v3:...", "trang đã lưu"], ["", ""]] },
    } },
    sweep: { cols: 4, items: {
      lk: { k: "lock", at: [1, 1], n: "Khóa advisory", sub: "của shard này", v: "trống" }, w2: { k: "worker", at: [1, 2], n: "Vòng dọn 2" },
      w1: { k: "worker", at: [2, 1], n: "Vòng dọn 1", sub: "mỗi 5 giây" }, p: { k: "money", at: [2, 2], n: "Bên thanh toán", sub: "B: đã thu" },
      bk: { w: "table", at: [3, 1, 2, 1], title: "Đặt phòng quá hạn giữ", cols: ["Mã", "Phòng", "Trạng thái"], rows: [["A", "2", "pending"], ["B", "2", "pending"]] },
      av: { w: "bars", at: [3, 2, 2, 1], title: "Số phòng còn bán được", rows: [["lúc đầu 13, A và B giữ 4", 69, "9", "warn"]] },
    } },
    end: { cols: 2, items: {
      l: { w: "bars", at: [1, 1], title: "Đã giữ khi mức tối đa là 11", rows: [["Đọc rồi ghi", 100, "18", "bad"], ["Khóa dòng", 61, "11", "ok"], ["Lạc quan", 61, "11", "ok"], ["Điều kiện trong UPDATE", 61, "11", "ok"]] },
      n: { w: "note", at: [2, 1], t: "**Kiểm tra** phải nằm trong lúc **ghi**. Không biết kết quả thì hỏi lại bằng **khóa cũ**.", c: "ok" },
    } },
  },
  steps: [
    { p: 0, b: "bare", h: "Bán loại phòng theo từng đêm, không bán phòng số 305", t: "Mỗi đêm là một bộ đếm. Có 10 phòng thật, cho phép bán vượt 10% vì luôn có người đặt mà không tới, nên tối đa là **11**.", flows: [
      { f: "a", to: "r", m: "xem 10/8 tới 13/8" }, { f: "r", to: "inv", m: "đọc 3 đêm", c: "alt", note: "Ở 3 đêm là 3 dòng tồn kho: 10/8, 11/8, 12/8." }] },
    { p: 0, b: "bare", h: "Phải giữ được cả 3 đêm, thiếu một đêm là không đặt được", t: "Khách A lấy chỗ cuối của đêm 11/8. Khách B vẫn thấy đêm 10 và 12 trống, nhưng đặt 3 đêm thì không được.", flows: [
      { f: "a", to: "r", m: "đặt 1 phòng" }, { f: "r", to: "inv", m: "+1 cả 3 đêm", c: "ok", set: { inv: { rows: inv(9, 11, 7) }, a: { v: "đã giữ phòng", s: "good" } } },
      { f: "b", to: "r", m: "đặt 1 phòng" }, { f: "r", to: "b", m: "hết đêm 11/8", c: "bad", note: "Trả 409. Hai đêm kia không bị giữ dở dang.", set: { b: { v: "409, hết phòng" } } }] },

    { p: 1, b: "race", h: "Ý đầu tiên: đọc xem còn phòng không, rồi ghi", t: "Đêm 10/8 đã giữ 10 trên 11, còn đúng **một** chỗ. Hai khách bấm đặt cùng lúc, rơi vào hai máy khác nhau.", flows: [
      { f: "a", to: "r1", m: "đặt 1 phòng" }, { f: "b", to: "r2", m: "đặt 1 phòng", w: true },
      { f: "r1", to: "inv", m: "SELECT" }, { f: "r2", to: "inv", m: "SELECT", w: true, note: "Đọc trước khi máy kia kịp ghi." },
      { f: "inv", to: "r1", m: "10", c: "warn", set: { r1: { v: "10 + 1 ≤ 11, còn" } } }, { f: "inv", to: "r2", m: "10", c: "warn", w: true, set: { r2: { v: "10 + 1 ≤ 11, còn" } } }] },
    { p: 1, b: "race", h: "Cả hai cùng ghi, và khách sạn bán lố", t: "Phép kiểm tra đúng lúc đọc, nhưng đã cũ lúc ghi. Đo thật với 50 người tranh 1 phòng: giữ tới **18** trên mức 11.", flows: [
      { f: "r1", to: "inv", m: "UPDATE +1", c: "bad", set: { inv: one(11) } }, { f: "r2", to: "inv", m: "UPDATE +1", c: "bad", note: "Câu lệnh không hỏi lại còn chỗ hay không.", set: { inv: one(12, "bad"), out: { hide: false } } },
      { f: "r1", to: "a", m: "đặt được", c: "bad" }, { f: "r2", to: "b", m: "đặt được", c: "bad", w: true }] },
    { p: 1, b: "dup", h: "Bấm hai lần thành hai đặt phòng", t: "Mạng chậm nên khách bấm thêm một lần. Máy chủ tự sinh mã mới cho mỗi request, nên không biết đây là cùng một ý định.", flows: [
      { f: "c", to: "r", m: "đặt phòng" }, { f: "r", to: "rv", m: "mã mới 501", c: "bad", set: { rv: { rows: [["501", "An", "1"], ["", "", ""]] } } },
      { f: "c", to: "r", m: "bấm lần 2" }, { f: "r", to: "rv", m: "mã mới 502", c: "bad", note: "Một người, một chuyến đi, hai phòng bị giữ.", set: { rv: { rows: [["501", "An", "1"], ["502", "An", "1"]], hl: { 0: "bad", 1: "bad" } } } }] },
    { p: 1, b: "npay", h: "Hết giờ thì coi là thất bại, rồi thu lại bằng khóa mới", t: "Hết 2 giây chưa có câu trả lời **không** có nghĩa là chưa trừ tiền. Tiền đã thu, chỉ có câu trả lời bị chậm.", flows: [
      { f: "c", to: "r", m: "thanh toán" }, { f: "r", to: "p", m: "thu, khóa k1", set: { ch: { rows: [["k1", "1.200.000 ₫"], ["", ""]] } } },
      { f: "p", to: "r", m: "đã thu", x: true, c: "warn", note: "Trả lời tới sau khi đã hết 2 giây.", set: { r: { v: "coi là thất bại", s: "hot" } } },
      { f: "c", to: "r", m: "bấm lại" }, { f: "r", to: "p", m: "thu, khóa k2", c: "bad", note: "Khóa mới thì bên thanh toán coi là một khoản mới.", set: { ch: { rows: [["k1", "1.200.000 ₫"], ["k2", "1.200.000 ₫"]], hl: { 0: "bad", 1: "bad" } }, say: { hide: false } } }] },

    { p: 2, b: "race", h: "Đưa điều kiện vào ngay trong câu UPDATE", t: "Chỉ còn một câu: `UPDATE ... SET reserved = reserved + 1 WHERE reserved + 1 <= 11`. Hai câu nhắm cùng một dòng thì câu sau phải chờ.", flows: [
      { f: "a", to: "r1", m: "đặt 1 phòng" }, { f: "b", to: "r2", m: "đặt 1 phòng", w: true },
      { f: "r1", to: "inv", m: "UPDATE có điều kiện", note: "10 + 1 ≤ 11: ghi được, và giữ khóa dòng này.", set: { r1: { v: "1 dòng, chờ commit" }, inv: one("10, A đang ghi 11", "go") } },
      { f: "r2", to: "inv", m: "UPDATE có điều kiện", c: "warn", note: "Dòng đang bị A khóa.", set: { r2: { v: "đang chờ A", s: "warn" } } }] },
    { p: 2, b: "race", h: "A ghi xong, PostgreSQL xét lại điều kiện cho B", t: "Câu của B được kiểm lại trên **bản dòng mới nhất**: 11 + 1 vượt 11 nên không trúng dòng nào. Không còn khe hở giữa kiểm tra và ghi.", flows: [
      { f: "r1", to: "inv", m: "COMMIT", c: "ok", set: { inv: one(11, "ok"), r1: { v: "đã giữ", s: "good" } } },
      { f: "inv", to: "r2", m: "0 dòng", c: "bad", note: "Điều kiện sai trên bản mới.", set: { r2: { v: "hết phòng, ROLLBACK", s: "" } } },
      { f: "r1", to: "a", m: "201", c: "ok" }, { f: "r2", to: "b", m: "409", c: "bad", w: true }] },
    { p: 2, b: "race", reset: true, h: "Cách khác: khóa dòng trước khi đọc", t: "`SELECT ... FOR UPDATE` bắt người sau đứng chờ ngay từ lúc **đọc**. B chỉ đọc được sau khi A xong, nên thấy số đúng.", flows: [
      { f: "r1", to: "inv", m: "SELECT FOR UPDATE", set: { r1: { v: "đọc 10, giữ khóa" }, inv: { hl: { 0: "go" } } } }, { f: "r2", to: "inv", m: "SELECT FOR UPDATE", c: "warn", set: { r2: { v: "đứng chờ", s: "warn" } } },
      { f: "r1", to: "inv", m: "UPDATE, COMMIT", c: "ok", set: { inv: one(11, "ok"), r1: { v: "đã giữ", s: "good" } } },
      { f: "inv", to: "r2", m: "11", c: "bad", note: "Giờ mới được đọc, và thấy số mới.", set: { r2: { v: "11 + 1 > 11, hết", s: "" } } }] },
    { p: 2, b: "race", reset: true, h: "Cách khác nữa: không khóa, nhưng ghi thì phải đúng version", t: "Khóa lạc quan: ai cũng đọc được, kèm số version. Lúc ghi mà version đã đổi thì **thử lại từ đầu**, tối đa 5 lần.", set: { inv: { cols: ["Đêm", "Đã giữ", "version"], rows: [["10/8", "10", "7"]] } }, flows: [
      { f: "inv", to: "r1", m: "10, version 7" }, { f: "inv", to: "r2", m: "10, version 7", w: true },
      { f: "r1", to: "inv", m: "UPDATE nếu là 7", c: "ok", set: { inv: { rows: [["10/8", "11", "8"]], hl: { 0: "ok" } }, r1: { v: "đã giữ", s: "good" } } },
      { f: "r2", to: "inv", m: "nếu là 7", x: true, c: "bad", note: "Version đã là 8, không trúng dòng nào.", set: { r2: { v: "quay về SAVEPOINT", s: "warn" } } },
      { f: "inv", to: "r2", m: "11, version 8", note: "Đọc lại thì thấy hết phòng.", set: { r2: { v: "hết phòng", s: "" } } }] },
    { p: 2, b: "dead", h: "Đặt nhiều đêm mà khóa ngược thứ tự thì kẹt mãi", t: "A khóa đêm 10 rồi xin đêm 11. B khóa đêm 11 rồi xin đêm 10. Hai bên chờ nhau, gọi là deadlock.", flows: [
      { f: "ta", to: "n1", m: "khóa 10/8", set: { n1: { v: "A giữ" } } }, { f: "tb", to: "n2", m: "khóa 11/8", c: "alt", w: true, set: { n2: { v: "B giữ" } } },
      { f: "ta", to: "n2", m: "xin 11/8", c: "bad", set: { ta: { v: "chờ B", s: "hot" } } }, { f: "tb", to: "n1", m: "xin 10/8", c: "bad", w: true, set: { tb: { v: "chờ A", s: "hot" } } }] },
    { p: 2, b: "dead", reset: true, h: "Luôn khóa các đêm theo ngày tăng dần", t: "Ai cũng xin đêm 10 trước. Người tới sau chờ ở ngay cửa đầu tiên, tay chưa giữ gì, nên không thể kẹt vòng tròn.", flows: [
      { f: "ta", to: "n1", m: "khóa 10/8", c: "ok", set: { n1: { v: "A giữ" } } }, { f: "tb", to: "n1", m: "xin 10/8", c: "warn", w: true, set: { tb: { v: "chờ, chưa giữ gì", s: "warn" } } },
      { f: "ta", to: "n2", m: "khóa 11/8", c: "ok", set: { n2: { v: "A giữ" } } }, { f: "ta", to: "ta", m: "COMMIT", c: "ok", note: "Nhả cả hai dòng.", set: { ta: { v: "xong", s: "good" }, n1: { v: "đến lượt B" }, n2: { v: "chưa ai khóa" }, tb: { v: "đi tiếp", s: "" } } }] },
    { p: 2, b: "cmp", h: "Ba cách đúng nhanh gần như nhau, một cách sai", t: "Thứ tự nhanh chậm đổi giữa các lần đo. Hãy chọn theo độ dễ hiểu và dễ đúng, không theo vài mili giây.", set: { t: { hl: { 0: "bad", 3: "ok" } } } },
    { p: 2, b: "idem", h: "Trình duyệt tạo mã trước, mọi lần gửi đều mang mã đó", t: "Mở form là có sẵn một UUID, ở đây gọi tắt là r7. Máy chủ **chèn đặt phòng trước**, giữ phòng sau, trong cùng một giao dịch.", flows: [
      { f: "c", to: "c", m: "id = r7", note: "Tạo một lần khi form hiện ra." }, { f: "c", to: "lb", m: "bấm 2 lần, đều r7", n: 2 },
      { f: "lb", to: "r1", m: "r7" }, { f: "lb", to: "r2", m: "r7", w: true },
      { f: "r1", to: "rv", m: "INSERT r7", set: { rv: { rows: [["r7", "đang ghi"]], hl: { 0: "go" } } } }, { f: "r2", to: "rv", m: "INSERT r7", c: "warn", note: "Trùng khóa chính với giao dịch chưa xong, phải chờ.", set: { r2: { v: "đang chờ", s: "warn" } } },
      { f: "r1", to: "inv", m: "+1", c: "ok", set: { inv: { rows: [["10/8", "11", "1"]] } } }] },
    { p: 2, b: "idem", h: "Lần gửi thứ hai nhận lại đúng đặt phòng cũ", t: "Đo thật: gửi cùng một mã 10 lần cùng lúc, 1 lần tạo mới, 9 lần nhận bản cũ, số phòng đã giữ tăng đúng 1.", flows: [
      { f: "r1", to: "rv", m: "COMMIT", c: "ok", set: { rv: { rows: [["r7", "pending"]], hl: { 0: "ok" } } } }, { f: "rv", to: "r2", m: "r7 đã có", c: "warn", note: "Đọc bản đã lưu, không giữ thêm phòng.", set: { r2: { v: "không giữ thêm", s: "" } } },
      { f: "r1", to: "lb", m: "201", c: "ok" }, { f: "r2", to: "lb", m: "200, replayed", c: "ok", w: true }, { f: "lb", to: "c", m: "cùng một r7", c: "ok", n: 2 }] },
    { p: 2, b: "shard", h: "Mọi thứ của một khách sạn nằm chung một shard", t: "Chia dữ liệu theo `hotel_id`. Đặt phòng chỉ cần một giao dịch thường trên một máy. Cái giá: tìm theo thành phố phải hỏi **mọi** shard rồi gộp lại.", flows: [
      { f: "r", to: "m", m: "khách sạn 5" }, { f: "r", to: "s1", m: "5 % 2 = 1", c: "ok", note: "Giá, tồn kho và đặt phòng trong cùng một giao dịch.", set: { s1: { hl: { 0: "ok" } } } }] },
    { p: 2, b: "cache", h: "Đổi số phiên bản thay vì đi xóa từng trang đã lưu", t: "Một khách sạn có hàng trăm trang trong Redis, mỗi cặp ngày một trang. Có đặt phòng thì chỉ cần tăng `inv:ver:5` lên 1.", flows: [
      { f: "r", to: "pg", m: "giữ phòng", c: "ok", note: "Đặt phòng luôn kiểm trong PostgreSQL, không tin cache." }, { f: "r", to: "rd", m: "INCR inv:ver:5", set: { rd: { rows: [["inv:ver:5", "4"], ["avail:5:v3:...", "không ai tìm tới nữa"], ["", ""]], hl: { 0: "go", 1: "off" } } } },
      { f: "c", to: "r", m: "xem trang" }, { f: "r", to: "rd", m: "tìm bản v4", c: "warn", note: "Chưa có, đọc cơ sở dữ liệu." }, { f: "r", to: "pg", m: "SELECT", c: "alt" },
      { f: "r", to: "rd", m: "lưu 60 giây", c: "ok", set: { rd: { rows: [["inv:ver:5", "4"], ["avail:5:v3:...", "tự hết hạn"], ["avail:5:v4:...", "trang mới"]], hl: { 1: "off", 2: "ok" } } } }] },

    { p: 3, b: "pay", h: "Bên thanh toán chậm 3 giây, ta chỉ chờ 2 giây", t: "Khóa thu tiền là mã đặt phòng kèm lần thử: `r7#1`. Bên thanh toán ghi khóa **trước** khi làm phần chậm. Hết giờ thì trạng thái là chưa biết.", set: { p: { s: "warn", v: "chậm 3 giây" } }, flows: [
      { f: "c", to: "r", m: "thanh toán" }, { f: "r", to: "p", m: "thu, khóa r7#1" }, { f: "p", to: "ch", m: "ghi trước", c: "alt", set: { ch: { rows: [["r7#1", "processing"], ["", ""]], hl: { 0: "warn" } } } },
      { f: "p", to: "r", m: "trả lời", x: true, c: "warn", set: { r: { v: "hết giờ, chưa biết", s: "warn" } } }, { f: "r", to: "c", m: "chưa biết kết quả", c: "warn", note: "Giữ nguyên lần thử là 1." }] },
    { p: 3, b: "pay", h: "Bấm lại vẫn dùng đúng khóa cũ", t: "Cùng khóa thì bên thanh toán chỉ trả về trạng thái hiện có, không thu lần hai. Ba lần bấm, **một** khoản thu. Chỉ khi được trả lời rõ là bị từ chối thì mới sang khóa `r7#2`.", flows: [
      { f: "c", to: "r", m: "bấm lại ngay" }, { f: "r", to: "p", m: "hỏi r7#1" }, { f: "p", to: "r", m: "đang xử lý", c: "warn" },
      { f: "c", to: "r", m: "bấm sau 3 giây", set: { ch: { rows: [["r7#1", "succeeded"], ["", ""]], hl: { 0: "ok" } }, p: { v: "đã làm xong", s: "" } } }, { f: "r", to: "p", m: "hỏi r7#1" }, { f: "p", to: "r", m: "đã thu", c: "ok", set: { r: { v: "đã rõ", s: "good" } } }, { f: "r", to: "rv", m: "paid", c: "ok", set: { rv: { rows: [["r7", "paid", "1"]], hl: { 0: "ok" } } } }] },
    { p: 3, b: "sweep", h: "Khách bỏ đi: chỉ một vòng dọn được làm việc", t: "Quá 120 giây chưa trả tiền thì phòng phải được trả lại. Hai bản `reservation` đều chạy vòng dọn, khóa advisory chọn ra một.", flows: [
      { f: "w1", to: "lk", m: "xin khóa", c: "ok", set: { lk: { v: "vòng dọn 1 giữ" }, w1: { s: "good", v: "được dọn" } } }, { f: "w2", to: "lk", m: "xin khóa", x: true, c: "warn", set: { w2: { s: "off", v: "bỏ qua lượt này" } } },
      { f: "w1", to: "bk", m: "tìm pending quá hạn", c: "alt", note: "Có hai đặt phòng, mỗi cái giữ 2 phòng.", set: { bk: { hl: { 0: "warn", 1: "warn" } } } }] },
    { p: 3, b: "sweep", h: "Hỏi bên thanh toán trước, rồi mới trả phòng", t: "B thật ra đã trả tiền, chỉ là câu trả lời bị mất. Nếu cứ thế hủy, khách mất tiền mà không có phòng.", flows: [
      { f: "w1", to: "p", m: "A thu chưa?" }, { f: "p", to: "w1", m: "chưa có khoản nào", c: "warn" }, { f: "w1", to: "bk", m: "A hết hạn", c: "bad", note: "Đổi trạng thái và trả 2 phòng trong cùng giao dịch.", set: { bk: { rows: [["A", "2", "expired"], ["B", "2", "pending"]], hl: { 0: "off", 1: "warn" } }, av: { rows: [["A trả lại 2 phòng", 85, "11", "ok"]] } } },
      { f: "w1", to: "p", m: "B thu chưa?" }, { f: "p", to: "w1", m: "đã thu", c: "ok" }, { f: "w1", to: "bk", m: "B đã trả tiền", c: "ok", set: { bk: { rows: [["A", "2", "expired"], ["B", "2", "paid"]], hl: { 0: "off", 1: "ok" } } } }] },
    { p: 3, b: "pay", reset: true, h: "Tiền tới sau khi đặt phòng đã hết hạn thì hoàn lại ngay", t: "Phòng có thể đã thuộc về người khác, nên không thể hồi sinh đặt phòng. Dịch vụ hoàn tiền bằng đúng khóa đã thu và báo khách.", flows: [
      { f: "r", to: "p", m: "thu, khóa r7#1", note: "Lúc gửi đi, đặt phòng vẫn còn hạn.", set: { ch: { rows: [["r7#1", "succeeded"], ["", ""]], hl: { 0: "ok" } }, rv: { rows: [["r7", "expired", "1"]], hl: { 0: "off" } } } }, { f: "p", to: "r", m: "đã thu", c: "ok" },
      { f: "r", to: "rv", m: "đổi sang paid", x: true, c: "bad", note: "Chỉ dòng còn `pending` mới được đổi." }, { f: "r", to: "p", m: "hoàn r7#1", c: "warn", set: { ch: { rows: [["r7#1", "refunded"], ["", ""]], hl: { 0: "warn" } } } }, { f: "r", to: "c", m: "hết hạn, đã hoàn", c: "warn" }] },

    { p: 4, b: "end", h: "Điều cần giữ lại", t: "Hai lỗi đắt nhất, bán lố và thu hai lần, đều sinh ra ở khoảng giữa lúc **biết** và lúc **làm**." },
  ],
  book: {
    nums: [["11 trên 10", "mức bán tối đa mỗi đêm khi có 10 phòng và cho vượt 10%"], ["18 trên 11", "đo thật khi 50 người đọc rồi ghi, tranh 1 phòng"], ["2 giây", "thời gian chờ bên thanh toán trước khi nói chưa biết"], ["120 giây", "giữ phòng chưa trả tiền, quá thì vòng dọn xét"], ["1 trên 10", "số lần tạo mới khi gửi cùng một mã 10 lần cùng lúc"]],
    ask: ["Không bán một chỗ cho hai người, dù họ bấm cùng lúc ở hai máy.", "Bán vượt có kiểm soát, theo từng loại phòng và từng đêm.", "Bấm nhiều lần vẫn ra một đặt phòng.", "Thanh toán chậm hoặc mất câu trả lời vẫn chỉ thu một lần.", "Khách bỏ đi thì phòng được trả lại."],
    naive: [
      ["Đọc số đã giữ, kiểm trong code, rồi ghi", "Hai người cùng đọc thấy 10, cùng ghi: 12 trên 11", "Đặt điều kiện ngay trong UPDATE"],
      ["Máy chủ tự sinh mã đặt phòng", "Bấm hai lần thành hai đặt phòng", "Trình duyệt tạo UUID, mã đó là khóa chính"],
      ["Thanh toán hết giờ thì coi là thất bại", "Thu lại bằng khóa mới: trừ tiền hai lần", "Giữ nguyên khóa, hỏi lại tới khi có câu trả lời rõ"],
      ["Quá hạn là trả phòng ngay", "Khách đã trả tiền mà mất phòng", "Hỏi bên thanh toán trước khi trả phòng"],
      ["Đi xóa từng trang cache khi có đặt phòng", "Hàng trăm khóa, dễ sót", "Số phiên bản nằm trong tên khóa"],
    ],
    flow: [
      ["Đặt phòng", ["Trình duyệt mở form, tạo sẵn UUID", "nginx chọn một bản `reservation`", "Chọn shard bằng `hotel_id % 2`, tính tiền theo từng đêm", "BEGIN, chèn đặt phòng; mã đã có thì trả bản cũ", "UPDATE có điều kiện cho từng đêm, theo ngày tăng dần; thiếu một đêm thì hủy cả giao dịch", "COMMIT, tăng số phiên bản cache"]],
      ["Thanh toán", ["Gửi khóa `<mã>#<lần thử>`", "Bên thanh toán ghi `processing`, rồi mới làm phần chậm", "Thành công thì sang `paid`; bị từ chối thì tăng lần thử; chưa rõ thì giữ khóa cũ"]],
      ["Dọn quá hạn", ["Lấy khóa advisory của shard", "Tìm `pending` quá 120 giây", "Hỏi bên thanh toán", "Đã thu thì `paid`; chưa có khoản nào thì `expired` và trả phòng; chưa rõ thì để lượt sau"]],
    ],
    why: [
      ["Đếm theo loại phòng và từng đêm", "Tồn kho chỉ là vài con số, không phải xếp phòng sớm", "Ở nhiều đêm phải giữ nhiều dòng trong một giao dịch"],
      ["Điều kiện trong UPDATE", "Ngắn, không cần thử lại, quy tắc nằm cạnh dữ liệu", "Chỉ hợp với điều kiện viết được bằng SQL"],
      ["Khóa dòng", "Kiểm tra được mọi thứ trong code", "Người sau phải chờ; khóa sai thứ tự là deadlock"],
      ["Khóa lạc quan", "Không ai phải chờ khi hiếm tranh nhau", "Đông người thì phần lớn phải thử lại, quá 5 lần là bỏ cuộc"],
      ["Chia shard theo khách sạn", "Một lần đặt là một giao dịch trên một máy", "Tìm theo thành phố hay theo mã phải hỏi mọi shard"],
    ],
    fail: [
      ["Bên thanh toán trả lời chậm", "Báo khách chưa biết kết quả, giữ khóa cũ để hỏi lại"],
      ["Câu trả lời đã thu tiền bị mất", "Vòng dọn hỏi lại và chuyển đặt phòng sang `paid`"],
      ["Tiền tới sau khi đặt phòng hết hạn", "Hoàn tiền ngay và báo khách"],
      ["Redis tắt", "Đọc thẳng cơ sở dữ liệu, chậm hơn nhưng vẫn đặt được"],
      ["Một bản reservation chết giữa giao dịch", "PostgreSQL hủy cả giao dịch, không có phòng bị giữ dở; gửi lại cùng mã là an toàn"],
      ["Tồn kho lệch với đặt phòng", "`/api/audit` so hai con số cho từng đêm và chỉ ra chỗ lệch"],
    ],
    terms: [["Idempotency key", "mã đi kèm request, gửi lại bao nhiêu lần cũng chỉ có tác dụng một lần"], ["Overbooking", "cố ý bán vượt số phòng thật một chút, khác với bán lố do lỗi"], ["FOR UPDATE", "khóa dòng vừa đọc cho tới khi giao dịch kết thúc"], ["Khóa lạc quan", "không khóa khi đọc, lúc ghi mới kiểm version"], ["Deadlock", "hai giao dịch giữ thứ bên kia cần và chờ nhau mãi"], ["Scatter-gather", "hỏi mọi shard cùng lúc rồi gộp kết quả"], ["Đối chiếu", "hỏi lại bên kia để biết sự thật trước khi hành động"]],
    remember: ["Kiểm tra và ghi phải là **một** câu lệnh, hoặc phải có khóa ở giữa.", "Mã chống trùng do **phía gọi** tạo, trước lần gửi đầu tiên.", "Hết giờ là **chưa biết**, không phải thất bại. Hỏi lại bằng khóa cũ.", "Chỉ đổi khóa thu tiền khi được trả lời rõ là bị từ chối.", "Khóa nhiều dòng thì luôn theo một thứ tự.", "Hỏi bên thanh toán trước khi trả phòng.", "Cache để xem, cơ sở dữ liệu để quyết định."],
    qa: [
      ["Vì sao đếm theo loại phòng và từng đêm, không theo phòng cụ thể?", "Khách không quan tâm số phòng, chỉ cần loại phòng. Đếm thì mỗi đêm một dòng, còn gán phòng 305 từ sớm sẽ tạo ra những khe trống khó lấp. Số phòng được xếp lúc nhận phòng."],
      ["Tách UPDATE có điều kiện thành SELECT rồi UPDATE thì còn đúng không?", "Không. Cách kia đúng vì PostgreSQL xét lại điều kiện trên bản dòng mới nhất sau khi hết chờ. Tách ra thì điều kiện được xét trên bản cũ."],
      ["Khi nào chọn khóa lạc quan thay vì khóa dòng?", "Khi hiếm có hai người sửa cùng một dòng, hoặc giữa lúc đọc và ghi có khoảng dài không nên giữ khóa. Khi nhiều người tranh một dòng thì khóa dòng hoặc UPDATE có điều kiện tốt hơn."],
      ["Vì sao mã chống trùng do trình duyệt tạo?", "Nếu máy chủ tạo thì hai lần bấm nhận hai mã. Mã phải có trước lần gửi đầu tiên thì lần gửi lại mới mang được cùng mã."],
      ["Tìm theo thành phố có thể chỉ hỏi một nơi không?", "Có, nếu giữ thêm một bảng tìm kiếm riêng gom theo thành phố. Đổi lại phải đồng bộ bảng đó, và kết quả có thể trễ một chút so với tồn kho thật."],
    ],
  },
  };
})();
