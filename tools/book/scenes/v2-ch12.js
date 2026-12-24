const SCENE = (() => {
  /* bảng cân tiền: ví A + ví B + đang trên đường = tổng (đơn vị nghìn đồng) */
  const vnd = (n) => n ? `${n}.000` : "0";
  const sum = (a, b, way, good = true) => ({ rows: [["Ví A", vnd(a)], ["Ví B", vnd(b)], ["Đang trên đường", vnd(way)], ["Tổng", vnd(a + b + way)]], hl: { 3: good ? "ok" : "bad", ...(way ? { 2: "warn" } : {}) } });
  const A0 = ["41", "số dư đang có", "500.000"], B0 = ["17", "số dư đang có", "300.000"], NO = ["", "", ""];
  const total = { w: "table", title: "Cân tiền", cols: ["Ở đâu", "₫"], ...sum(500, 300, 0) };
  return {
  id: "v2-ch12", vol: 2, ch: 12, title: "Digital wallet", vi: "Ví điện tử", folder: "vol2/ch12-digital-wallet",
  one: "Số dư là kết quả cộng dồn một **nhật ký chỉ ghi thêm**; chuyển tiền giữa hai shard là một **saga** gồm từng bước nhỏ, bước nào cũng gửi lại được mà không làm hai lần.",
  search: "Step-by-step animation in Vietnamese of a digital wallet: event sourcing with a single writer per shard, a saga that moves money between shards, compensation and crash recovery. Shows why money is never lost or duplicated, and how CQRS read tables follow the journal.",
  comps: [
    { n: "Gateway", k: "api", on: ["g", "g1", "g2"], role: "Nhận lệnh chuyển tiền, dẫn saga đi từng bước. Vòng lặp nền ở mọi bản nhặt lại việc còn dở.", miss: "Thiếu nó: không ai biết bước tiếp theo sau khi đã trừ tiền là gì." },
    { n: "Shard", k: "lock", on: ["s"], role: "**Người ghi duy nhất** cho nhóm ví của mình: xét lệnh, ghi nhật ký, rồi mới đổi số dư trong RAM.", miss: "Hai người cùng ghi thì cùng thấy số dư cũ và cùng trừ." },
    { n: "Nhật ký sự kiện", k: "file", on: ["log", "s0", "s2", "ev", "jl"], role: "Mọi thay đổi theo đúng thứ tự `seq`. Trigger chặn sửa và xóa.", miss: "Thiếu nó: số dư sai thì không dựng lại, cũng không giải thích được." },
    { n: "Trạng thái trong RAM", k: "cache", on: ["ram"], role: "Số dư hiện tại và danh sách các bước đã làm, để trả lời ngay và chặn lệnh trùng.", miss: "Thiếu nó: mỗi lệnh phải cộng lại cả nhật ký." },
    { n: "Bảng transfers", k: "db", on: ["tf"], role: "Mỗi lần chuyển đang ở bước nào. Gateway khóa dòng này trong lúc làm.", miss: "Thiếu nó: gateway chết là quên luôn khoản tiền đang trên đường." },
    { n: "Bộ chiếu", k: "worker", on: ["p1", "p2"], role: "Đọc nhật ký theo thứ tự rồi dựng bảng đọc. Chỉ một gateway giữ khóa để làm việc này.", miss: "Thiếu nó: xem danh sách và lịch sử phải hỏi thẳng shard, làm chậm đường ghi." },
    { n: "Bảng đọc", k: "store", on: ["v"], role: "Danh sách ví, số dư, lịch sử, để lọc và sắp xếp. Chậm hơn nhật ký một chút.", miss: "Dùng nó để xét rút tiền thì sai, vì nó có thể đang trễ." },
  ],
  boards: {
    bare: { cols: 5, items: {
      u: { k: "phone", at: [1, 2], n: "Chủ ví A" }, g: { k: "api", at: [2, 2], n: "Gateway" },
      s0: { w: "table", at: [3, 1, 3, 1], title: "Shard 0", cols: ["Ví", "Số dư"], rows: [["A: TG-000003", "500.000"]] },
      s2: { w: "table", at: [3, 3, 3, 1], title: "Shard 2", cols: ["Ví", "Số dư"], rows: [["B: TG-000005", "300.000"]] },
    } },
    race: { cols: 4, items: {
      a: { k: "phone", at: [1, 1], n: "Điện thoại", sub: "trả 100.000" }, b: { k: "client", at: [1, 2], n: "Máy tính", sub: "trả 100.000" },
      g1: { k: "api", at: [2, 1], n: "Gateway 1" }, g2: { k: "api", at: [2, 2], n: "Gateway 2" },
      t: { w: "table", at: [3, 1, 2, 2], title: "Cột số dư, sửa tại chỗ", cols: ["", "₫"], rows: [["Số dư ví C", "150.000"], ["Đã trả ra ngoài", "0"]] },
    } },
    naive: { cols: 5, items: {
      g: { k: "api", at: [1, 2], n: "Gateway" },
      s0: { w: "table", at: [2, 1, 2, 1], title: "Shard 0", cols: ["Ví", "Số dư"], rows: [["A", "500.000"]] },
      s2: { w: "table", at: [2, 3, 2, 1], title: "Shard 2", cols: ["Ví", "Số dư"], rows: [["B", "300.000"]] },
      sum: { ...total, at: [4, 1, 2, 3], ...sum(500, 300, 0) },
    } },
    shard: { cols: 5, items: {
      g: { k: "api", at: [1, 2], n: "Gateway" }, s: { k: "lock", at: [2, 2], n: "Shard 0", sub: "mỗi lúc một lệnh" },
      ram: { w: "table", at: [3, 1, 3, 1], title: "Trạng thái trong RAM", cols: ["Ví", "Số dư", "Bước đã làm"], rows: [["A", "500.000", ""]] },
      log: { w: "table", at: [3, 3, 3, 1], title: "Nhật ký trên đĩa", cols: ["seq", "Sự kiện"], rows: [["41", "..."], ["", ""], ["", ""]] },
    } },
    hist: { cols: 2, items: {
      jl: { w: "table", at: [1, 1], title: "Nhật ký của ví A", cols: ["Thứ tự", "Sự kiện", "₫"], rows: [["1", "opened", "0"], ["2", "deposited", "+500.000"], ["3", "debited", "-120.000"], ["4", "credited", "+50.000"]] },
      ln: { w: "bars", at: [2, 1], title: "Số dư sau từng sự kiện", rows: [["sau 1", 0, "0"], ["sau 2", 100, "500.000"], ["sau 3", 76, "380.000"], ["sau 4, bây giờ", 86, "430.000"]] },
    } },
    snap: { cols: 1, items: {
      b: { w: "bars", at: [1, 1], title: "Khởi động lại shard 0, nhật ký có 2.347 sự kiện", rows: [["Phát lại từ đầu, 2.347 sự kiện", 100, "11 ms"], ["Chưa có bản chụp", 0, ""]] },
      say: { w: "note", at: [1, 2], t: "Hai cách phải ra **cùng một dấu vân tay**. Khác nhau là có lỗi.", c: "ok", hide: true },
    } },
    saga: { cols: 5, items: {
      g1: { k: "api", at: [1, 1], n: "Gateway 1" }, tf: { k: "db", at: [1, 2], n: "Bảng transfers", v: "trống" }, g2: { k: "api", at: [1, 3], n: "Gateway 2" },
      s0: { w: "table", at: [2, 1, 2, 1], title: "Shard 0, ví A", cols: ["seq", "Sự kiện", "Số dư"], rows: [A0, NO, NO] },
      s2: { w: "table", at: [2, 3, 2, 1], title: "Shard 2, ví B", cols: ["seq", "Sự kiện", "Số dư"], rows: [B0, NO] },
      sum: { ...total, at: [4, 1, 2, 3], ...sum(500, 300, 0) },
    } },
    fsm: { cols: 1, items: { t: { w: "tree", at: [1, 1], title: "Các trạng thái của một lần chuyển", nodes: [{ id: "s", t: "started" }, { id: "m", p: "s", t: "done (cùng shard)", c: "ok" }, { id: "d", p: "s", t: "debited", c: "go" }, { id: "f", p: "s", t: "failed", c: "bad" }, { id: "k", p: "d", t: "done", c: "ok" }, { id: "r", p: "d", t: "refunding", c: "warn" }, { id: "x", p: "r", t: "refunded", c: "warn" }] } } },
    read: { cols: 5, items: {
      ev: { w: "table", at: [1, 1, 2, 2], title: "Nhật ký shard 0", cols: ["seq", "Sự kiện"], rows: [["41", "..."], ["42", "A bị trừ 120.000"], ["43", ""]] },
      p1: { k: "worker", at: [3, 1], n: "Bộ chiếu 1", sub: "giữ khóa" }, p2: { k: "worker", at: [3, 2], n: "Bộ chiếu 2", sub: "đứng chờ", s: "off" },
      v: { w: "table", at: [4, 1, 2, 1], title: "Bảng đọc", cols: ["Mục", "Giá trị"], rows: [["Số dư ví A", "500.000"], ["Đã chiếu tới seq", "41"]] },
      u: { k: "client", at: [4, 2, 2, 1], n: "Màn hình lịch sử ví" },
    } },
    inv: { cols: 1, items: { t: { w: "table", at: [1, 1], title: "Tính lại từ nhật ký của cả ba shard", cols: ["Điều phải luôn đúng", "Nếu sai nghĩa là"], rows: [["Số dư + đang trên đường = đã nạp - đã rút", "mất tiền hoặc sinh ra tiền"], ["Không ví nào âm", "xét số dư cũ"], ["Mỗi bước của một lần chuyển có tối đa một sự kiện", "chống trùng hỏng"], ["Không lần nào vừa cộng đích vừa hoàn nguồn", "saga đi cả hai nhánh"], ["Dựng lại từ đầu ra đúng trạng thái đang chạy", "RAM lệch với nhật ký"]] } } },
    test: { cols: 1, items: { t: { w: "table", at: [1, 1], title: "1.000 lần chuyển, 30% lần gateway chết sau một bước, 20% lệnh bị 503", cols: ["Lúc", "Còn dở", "Đang trên đường", "Điều phải đúng"], rows: [["ngay sau khi bắn", "242", "10.282.091 ₫", "đủ 7 trên 7"], ["sau 5 giây", "17", "829.570 ₫", "đủ 7 trên 7"], ["sau 10 giây", "1", "0 ₫", "đủ 7 trên 7"], ["sau 15 giây", "0", "0 ₫", "đủ 7 trên 7"]] } } },
    end: { cols: 2, items: {
      l: { w: "bars", at: [1, 1], title: "Tổng tiền sau khi gateway chết giữa chừng, ban đầu 800.000 ₫", rows: [["Trừ rồi chết", 85, "680.000", "bad"], ["Làm lại từ đầu, không có mã", 85, "680.000", "bad"], ["Saga có mã và nhật ký", 100, "800.000", "ok"]] },
      n: { w: "note", at: [2, 1], t: "**Nhật ký là sự thật**, số dư chỉ là kết quả. Bước nào cũng có mã, nên không chắc thì cứ gửi lại.", c: "ok" },
    } },
  },
  steps: [
    { p: 0, b: "bare", h: "Hai ví nằm ở hai máy khác nhau", t: "Ví quá nhiều nên chia ra 3 shard theo băm của số ví. Chuyển 120.000 ₫ là trừ ở máy này và cộng ở máy kia, không có giao dịch nào phủ cả hai.", flows: [
      { f: "u", to: "g", m: "chuyển 120.000 ₫" }, { f: "g", to: "s0", m: "trừ A", note: "`fnv1a(số ví) % 3` cho biết ví ở shard nào.", set: { s0: { rows: [["A: TG-000003", "380.000"]] } } }, { f: "g", to: "s2", m: "cộng B", set: { s2: { rows: [["B: TG-000005", "420.000"]] } } }] },

    { p: 1, b: "race", h: "Ý đầu tiên: số dư là một cột, đọc rồi ghi đè", t: "Ví C có 150.000 ₫ và đang mở ở hai thiết bị. Cả hai cùng trả 100.000 ₫, và cả hai cùng đọc thấy 150.000.", flows: [
      { f: "a", to: "g1", m: "trả 100.000" }, { f: "b", to: "g2", m: "trả 100.000", w: true }, { f: "t", to: "g1", m: "150.000", c: "warn", set: { g1: { v: "đủ tiền" } } }, { f: "t", to: "g2", m: "150.000", c: "warn", w: true, set: { g2: { v: "đủ tiền" } } },
      { f: "g1", to: "t", m: "ghi 50.000", c: "bad", set: { t: { rows: [["Số dư ví C", "50.000"], ["Đã trả ra ngoài", "100.000"]] } } }, { f: "g2", to: "t", m: "ghi 50.000", c: "bad", note: "Có 150.000 mà tiêu được 200.000, còn dư 50.000.", set: { t: { rows: [["Số dư ví C", "50.000"], ["Đã trả ra ngoài", "200.000"]], hl: { 0: "bad", 1: "bad" } } } }] },
    { p: 1, b: "naive", h: "Trừ bên này xong thì máy chết", t: "Gateway đã trừ ví A, chưa kịp cộng ví B. Không ai còn nhớ khoản này, nên **120.000 ₫ biến mất**.", flows: [
      { f: "g", to: "s0", m: "trừ 120.000", set: { s0: { rows: [["A", "380.000"]] }, sum: sum(380, 300, 0, false) } }, { f: "g", to: "s2", m: "cộng 120.000", x: true, c: "bad", set: { g: { s: "down", v: "chết giữa chừng" } } }] },
    { p: 1, b: "naive", h: "Làm lại từ đầu thì trừ hai lần", t: "Gateway sống lại và chạy lại cả lần chuyển. Shard không biết đây là lần gửi lại nên trừ thêm lần nữa. A đã mất 240.000 mà B chỉ nhận 120.000.", set: { g: { s: "", v: "chạy lại từ đầu" } }, flows: [
      { f: "g", to: "s0", m: "trừ 120.000", c: "bad", set: { s0: { rows: [["A", "260.000"]], hl: { 0: "bad" } }, sum: sum(260, 300, 0, false) } }, { f: "g", to: "s2", m: "cộng 120.000", set: { s2: { rows: [["B", "420.000"]] }, sum: sum(260, 420, 0, false) } }] },

    { p: 2, b: "shard", h: "Ghi nhật ký trước, đổi số dư sau", t: "Shard làm ba việc theo thứ tự: **xét** lệnh trên RAM, **ghi** sự kiện xuống đĩa, rồi **áp** vào RAM. Ghi lỗi thì số dư không đổi.", flows: [
      { f: "g", to: "s", m: "trừ A, mã tr_7" }, { f: "s", to: "ram", m: "xét: đủ tiền?", c: "alt" }, { f: "s", to: "log", m: "seq 42", c: "ok", note: "`seq` là khóa chính, không thể ghi trùng số.", set: { log: { rows: [["41", "..."], ["42", "debited A 120.000, tr_7"], ["", ""]], hl: { 1: "ok" } } } },
      { f: "s", to: "ram", m: "áp vào số dư", c: "ok", set: { ram: { rows: [["A", "380.000", "debit:tr_7"]] } } }, { f: "s", to: "g", m: "đã làm", c: "ok" }] },
    { p: 2, b: "shard", h: "Gửi lại cùng mã thì shard biết là đã làm", t: "Danh sách bước đã làm cũng được dựng từ nhật ký, nên shard khởi động lại vẫn nhớ. Lệnh trùng không tạo sự kiện mới.", flows: [
      { f: "g", to: "s", m: "trừ A, mã tr_7", c: "warn", note: "Gửi lại vì không nhận được trả lời." }, { f: "s", to: "ram", m: "có debit:tr_7 rồi", c: "alt", set: { ram: { hl: { 0: "go" } } } }, { f: "s", to: "g", m: "duplicate", c: "ok", note: "Người gọi coi như thành công." }], keep: ["log"] },
    { p: 2, b: "shard", h: "Một người ghi thì không có hai lệnh cùng thấy số dư cũ", t: "Hai lệnh rút 300.000 ₫ tới cùng lúc phải xếp hàng. Lệnh sau thấy đúng kết quả của lệnh trước. Muốn nhanh hơn thì thêm shard.", set: { ram: { hl: {} }, log: { hl: {} } }, flows: [
      { f: "g", to: "s", m: "2 lệnh rút 300.000", n: 2 }, { f: "s", to: "log", m: "seq 43", c: "ok", set: { log: { rows: [["41", "..."], ["42", "debited A 120.000, tr_7"], ["43", "withdrawn A 300.000"]], hl: { 2: "ok" } } } }, { f: "s", to: "ram", m: "còn 80.000", c: "ok", set: { ram: { rows: [["A", "80.000", "debit:tr_7, wd:r1"]] } } },
      { f: "s", to: "g", m: "lệnh 1: đã làm", c: "ok" }, { f: "s", to: "g", m: "lệnh 2: không đủ tiền", c: "bad", note: "Từ chối thì không ghi sự kiện nào." }] },
    { p: 2, b: "hist", h: "Số dư ở bất kỳ lúc nào cũng tính lại được", t: "Phát lại nhật ký tới sự kiện thứ 3 thì thấy số dư lúc đó. Được vậy vì hàm áp sự kiện không đọc giờ, không gọi mạng, không dùng số ngẫu nhiên.", set: { jl: { hl: { 2: "go" } }, ln: { rows: [["sau 1", 0, "0", "ink"], ["sau 2", 100, "500.000", "ink"], ["sau 3, dừng ở đây", 76, "380.000", "go"], ["sau 4, bây giờ", 86, "430.000", "ink"]] } } },
    { p: 2, b: "snap", h: "Bản chụp giúp khởi động lại nhanh hơn", t: "Nhật ký dài mãi ra. Thỉnh thoảng lưu lại cả trạng thái, rồi chỉ cần phát lại phần sau đó.", set: { b: { rows: [["Phát lại từ đầu, 2.347 sự kiện", 100, "11 ms"], ["Bản chụp #1.487 rồi 860 sự kiện", 37, "4 ms", "ok"]] }, say: { hide: false } } },
    { p: 2, b: "saga", h: "Saga bước 1: lưu ý định, rồi trừ ví nguồn", t: "Cùng shard thì một sự kiện `moved` là xong. Khác shard thì chia bước, và bảng transfers nhớ đang ở bước nào.", flows: [
      { f: "g1", to: "tf", m: "lưu tr_7", set: { tf: { v: "tr_7: started" } } }, { f: "g1", to: "s0", m: "debit tr_7", set: { s0: { rows: [A0, ["42", "debited tr_7", "380.000"], NO], hl: { 1: "go" } }, sum: sum(380, 300, 120) } },
      { f: "s0", to: "g1", m: "đã làm", c: "ok" }, { f: "g1", to: "tf", m: "đã trừ", c: "ok", note: "Tiền đang trên đường, và có chỗ ghi lại điều đó.", set: { tf: { v: "tr_7: debited" } } }] },
    { p: 2, b: "saga", h: "Saga bước 2: cộng ví đích", t: "Tiền tới nơi, khoản trên đường về 0. **Tổng luôn là 800.000 ₫**, kể cả ở giữa hai bước.", flows: [
      { f: "g1", to: "s2", m: "credit tr_7", set: { s2: { rows: [B0, ["18", "credited tr_7", "420.000"]], hl: { 1: "ok" } }, sum: sum(380, 420, 0) } }, { f: "s2", to: "g1", m: "đã làm", c: "ok" }, { f: "g1", to: "tf", m: "xong", c: "ok", set: { tf: { v: "tr_7: done", s: "good" } } }] },
    { p: 2, b: "saga", reset: true, h: "Ví đích bị khóa thì trả tiền về ví nguồn", t: "Không hủy ngược được bước 1 vì nó đã commit. Phải làm một bước **bù trừ**: ghi thêm sự kiện hoàn tiền.", set: { tf: { v: "tr_8: debited" }, s0: { rows: [A0, ["42", "debited tr_8", "380.000"], NO] }, s2: { title: "Shard 2, ví B đang bị khóa" }, sum: sum(380, 300, 120) }, flows: [
      { f: "g1", to: "s2", m: "credit tr_8", c: "warn" }, { f: "s2", to: "g1", m: "từ chối: ví bị khóa", c: "bad" }, { f: "g1", to: "tf", m: "cần hoàn", c: "warn", set: { tf: { v: "tr_8: refunding", s: "warn" } } },
      { f: "g1", to: "s0", m: "refund tr_8", note: "Hoàn được cả khi ví nguồn vừa bị khóa.", set: { s0: { rows: [A0, ["42", "debited tr_8", "380.000"], ["43", "refunded tr_8", "500.000"]], hl: { 2: "ok" } }, sum: sum(500, 300, 0) } }, { f: "s0", to: "g1", m: "đã làm", c: "ok" }, { f: "g1", to: "tf", m: "đã hoàn", c: "ok", set: { tf: { v: "tr_8: refunded", s: "good" } } }] },
    { p: 2, b: "fsm", h: "Mọi nhánh đều có điểm kết thúc", t: "Nguồn từ chối thì `failed`, chưa ai mất gì. Đã trừ rồi thì chỉ còn hai đường: cộng được cho đích, hoặc hoàn lại cho nguồn." },
    { p: 2, b: "read", h: "Đường đọc tách khỏi đường ghi", t: "Bộ chiếu đọc nhật ký theo thứ tự và dựng bảng để xem. Cách tách này gọi là CQRS. Bảng đọc trễ một chút, nên xét rút tiền thì phải hỏi shard.", flows: [
      { f: "ev", to: "p1", m: "seq 42", c: "alt" }, { f: "p1", to: "v", m: "số dư và con trỏ", c: "ok", note: "Ghi chung một giao dịch: không sót, không chiếu hai lần.", set: { v: { rows: [["Số dư ví A", "380.000"], ["Đã chiếu tới seq", "42"]], hl: { 0: "ok", 1: "ok" } } } }, { f: "u", to: "v", m: "xem lịch sử" }] },
    { p: 2, b: "inv", h: "Viết ra những điều phải luôn đúng, rồi kiểm được bằng nút bấm", t: "Dòng đầu tiên đúng **ở mọi thời điểm**, kể cả khi hàng trăm lần chuyển còn dở. Đó là cách nói chính xác của không mất tiền.", set: { t: { hl: { 0: "ok" } } } },

    { p: 3, b: "saga", h: "Gateway chết sau khi shard đã trừ tiền", t: "Shard đã ghi, nhưng bảng transfers vẫn nói `started`. Khóa dòng được nhả ra. Tiền đang trên đường, **chưa mất**.", flows: [
      { f: "g1", to: "tf", m: "lưu tr_7", set: { tf: { v: "tr_7: started" } } }, { f: "g1", to: "s0", m: "debit tr_7", set: { s0: { rows: [A0, ["42", "debited tr_7", "380.000"], NO], hl: { 1: "go" } }, sum: sum(380, 300, 120) } }, { f: "s0", to: "g1", m: "đã làm", x: true, c: "bad", note: "Chết trước khi lưu trạng thái mới.", set: { g1: { s: "down", v: "đã chết" } } }] },
    { p: 3, b: "saga", h: "Gateway khác nhặt lên và gửi lại đúng bước đó", t: "Vòng lặp nền tìm việc dở quá 1 giây. Nó không cần biết lần trước dừng ở đâu: cứ gửi lại, shard sẽ nói là đã làm rồi.", flows: [
      { f: "g2", to: "tf", m: "nhặt tr_7" }, { f: "g2", to: "s0", m: "debit tr_7", c: "warn" }, { f: "s0", to: "g2", m: "duplicate", c: "ok", note: "Không trừ thêm: vẫn là seq 42." }, { f: "g2", to: "tf", m: "debited", set: { tf: { v: "tr_7: debited" } } },
      { f: "g2", to: "s2", m: "credit tr_7", set: { s2: { rows: [B0, ["18", "credited tr_7", "420.000"]], hl: { 1: "ok" } }, sum: sum(380, 420, 0) } }, { f: "s2", to: "g2", m: "đã làm", c: "ok" }, { f: "g2", to: "tf", m: "xong", c: "ok", set: { tf: { v: "tr_7: done", s: "good" } } }] },
    { p: 3, b: "saga", reset: true, h: "Shard đích tắt hẳn rồi bật lại", t: "Lần chuyển đứng ở `debited` và được thử lại đều đặn. Shard bật lên, phát lại nhật ký. Đo thật: 1.017 sự kiện, vài giây sau không còn lần nào dở.", set: { tf: { v: "tr_9: debited" }, s0: { rows: [A0, ["42", "debited tr_9", "380.000"], NO] }, s2: { title: "Shard 2: đã tắt", rows: [["17", "chỉ còn nhật ký trên đĩa", ""], NO], hl: { 0: "bad" } }, sum: sum(380, 300, 120) }, flows: [
      { f: "g1", to: "s2", m: "credit tr_9", x: true, c: "bad", note: "Lỗi mạng: giữ nguyên trạng thái, tăng số lần thử." }, { f: "s2", to: "s2", m: "phát lại nhật ký", c: "alt", set: { s2: { title: "Shard 2, ví B", rows: [B0, NO], hl: { 0: "go" } } } }, { f: "g1", to: "s2", m: "credit tr_9", set: { s2: { rows: [B0, ["18", "credited tr_9", "420.000"]], hl: { 1: "ok" } }, sum: sum(380, 420, 0) } }, { f: "s2", to: "g1", m: "đã làm", c: "ok" }, { f: "g1", to: "tf", m: "xong", c: "ok", set: { tf: { v: "tr_9: done", s: "good" } } }] },
    { p: 3, b: "read", reset: true, h: "Bộ chiếu chết giữa chừng", t: "Kết nối đứt thì khóa tự nhả, gateway kia nhận việc. Con trỏ lưu cùng bảng đọc nên nó tiếp tục đúng từ chỗ dở.", set: { v: { rows: [["Số dư ví A", "380.000"], ["Đã chiếu tới seq", "42"]] }, ev: { rows: [["41", "..."], ["42", "A bị trừ 120.000"], ["43", "A được cộng 50.000"]] } }, flows: [
      { f: "ev", to: "p1", m: "seq 43", x: true, c: "bad", set: { p1: { s: "down", sub: "đã chết" }, p2: { s: "", sub: "nhận khóa" } } }, { f: "v", to: "p2", m: "đang ở seq 42", c: "alt" }, { f: "ev", to: "p2", m: "seq 43" }, { f: "p2", to: "v", m: "số dư và con trỏ", c: "ok", set: { v: { rows: [["Số dư ví A", "430.000"], ["Đã chiếu tới seq", "43"]], hl: { 0: "ok", 1: "ok" } } } }] },
    { p: 3, b: "test", h: "Phá thật mạnh rồi đếm lại tiền", t: "Có lúc hơn 10 triệu đồng đang trên đường, nhưng tổng vẫn khớp ở **mọi** lần kiểm. Sau 15 giây không còn lần chuyển nào dở.", set: { t: { hl: { 0: "warn", 3: "ok" } } } },

    { p: 4, b: "end", h: "Điều cần giữ lại", t: "Không cần một giao dịch phủ hai máy. Cần mỗi bước nguyên tử, có mã, và một chỗ nhớ đang ở bước nào." },
  ],
  book: {
    nums: [["800.000 ₫", "tổng trong ví dụ, giữ nguyên trước, trong và sau khi chuyển"], ["1 giây", "lần chuyển dở quá mức này thì vòng lặp nền nhặt lên"], ["987 mỗi giây", "số lần chuyển đo được khi không gây lỗi, 3 shard"], ["11 ms và 4 ms", "dựng lại 2.347 sự kiện từ đầu, và từ bản chụp"], ["7 trên 7", "số điều phải đúng vẫn giữ được khi 30% bước bị chết giữa chừng"]],
    ask: ["Chuyển tiền giữa hai ví ở hai shard mà không mất, không nhân đôi.", "Chứng minh được số dư hiện tại là đúng.", "Gửi lại bao nhiêu lần cũng chỉ chuyển một lần.", "Xem danh sách và lịch sử nhanh mà không làm chậm đường ghi.", "Máy nào chết cũng tự đi tiếp được."],
    naive: [
      ["Số dư là một cột, đọc rồi ghi đè", "Hai lệnh cùng thấy 150.000, tiêu được 200.000", "Mỗi shard một người ghi, lệnh xếp hàng"],
      ["Trừ ở máy này rồi cộng ở máy kia", "Chết ở giữa: tiền biến mất, không ai nhớ", "Saga, có bảng nhớ từng bước"],
      ["Chạy lại từ đầu khi có lỗi", "Trừ hai lần", "Mỗi bước mang mã lần chuyển, làm rồi thì trả `duplicate`"],
      ["Chỉ giữ số dư mới nhất", "Sai mà không biết sai từ lúc nào", "Nhật ký chỉ ghi thêm, phát lại được"],
      ["Đọc danh sách thẳng từ shard", "Người xem làm chậm người chuyển", "Bảng đọc riêng do bộ chiếu dựng"],
    ],
    flow: [
      ["Chuyển khác shard", ["Khách gửi kèm `Idempotency-Key`, gateway lưu lần chuyển `started`", "Khóa dòng bằng `FOR UPDATE SKIP LOCKED`, gửi `debit` tới shard nguồn", "Shard xét, ghi sự kiện, áp vào RAM, trả lời", "Lưu `debited`, gửi `credit` tới shard đích", "Lưu `done`; nếu đích từ chối thì `refunding`, gửi `refund`, rồi `refunded`"]],
      ["Chuyển cùng shard", ["Lưu `started`", "Shard ghi một sự kiện `moved`: trừ và cộng cùng lúc", "Lưu `done`"]],
      ["Khôi phục", ["Mỗi 0,7 giây tìm lần chuyển dở quá 1 giây", "Gửi lại đúng bước đang ghi trong bảng", "Shard trả đã làm hoặc `duplicate`, cả hai đều đi tiếp"]],
      ["Đọc", ["Bộ chiếu lấy sự kiện kế tiếp theo `seq`", "Cập nhật bảng đọc và con trỏ trong một giao dịch", "Thấy hở số thì dừng, chờ lượt sau"]],
    ],
    why: [
      ["Event sourcing", "Có lịch sử đầy đủ, dựng lại và kiểm chứng được", "Nhật ký dài mãi, cần bản chụp"],
      ["Một người ghi mỗi shard", "Không có tranh chấp, không cần khóa dòng", "Mỗi shard chạy tuần tự; muốn nhanh hơn phải thêm shard"],
      ["Saga thay vì giao dịch phủ hai máy", "Không máy nào phải giữ khóa chờ máy khác", "Có lúc tiền đang trên đường, ai xem cũng thấy"],
      ["Trừ thật ở bước 1, không giữ chỗ", "Ít trạng thái hơn", "Đích từ chối thì phải có bước hoàn tiền không được phép hỏng"],
      ["CQRS, tách bảng đọc", "Xem và lọc nhanh, đường ghi không bị ảnh hưởng", "Dữ liệu xem trễ một chút"],
    ],
    fail: [
      ["Gateway chết giữa hai bước", "Bản khác nhặt sau 1 giây, gửi lại, shard trả `duplicate`"],
      ["Shard trả 503 hoặc mất mạng", "Giữ nguyên trạng thái, tăng số lần thử, vòng lặp nền thử lại"],
      ["Shard sập", "Bật lên, nạp bản chụp, phát lại phần còn lại của nhật ký"],
      ["Ví đích bị khóa hoặc không tồn tại", "Hoàn tiền về ví nguồn, kể cả khi ví nguồn đang bị khóa"],
      ["Ghi nhật ký lỗi", "Không áp vào RAM, trả lỗi; RAM không bao giờ đi trước đĩa"],
      ["Bộ chiếu chết", "Khóa tự nhả, bản khác tiếp tục từ con trỏ"],
    ],
    terms: [["Event sourcing", "lưu mọi thay đổi theo thứ tự, trạng thái là kết quả cộng dồn"], ["Saga", "một việc lớn chia thành các bước nguyên tử nhỏ, có bước bù trừ khi hỏng"], ["Bù trừ", "làm thêm một bước ngược lại, thay vì xóa bước đã làm"], ["CQRS", "tách đường ghi và đường đọc thành hai mô hình dữ liệu"], ["Bản chụp", "trạng thái lưu sẵn tại một `seq`, để khỏi phát lại từ đầu"], ["Bất biến", "điều phải đúng ở mọi thời điểm"], ["Dấu vân tay", "băm của cả trạng thái, để so hai bản có giống nhau không"]],
    remember: ["**Ghi nhật ký trước, đổi RAM sau.**", "Số dư là kết quả, nhật ký mới là sự thật.", "Mỗi shard một người ghi thì hết tranh chấp.", "Mỗi bước của saga phải nguyên tử và gửi lại được.", "Đã commit thì không hủy ngược, chỉ có thể bù trừ. Bước bù trừ không được phép thất bại.", "Số dư cộng tiền đang trên đường luôn bằng đã nạp trừ đã rút.", "Bảng đọc để xem, shard để quyết định."],
    qa: [
      ["Vì sao ghi đĩa trước rồi mới áp vào RAM?", "Đảo lại thì có lúc RAM đã trừ tiền và trả lời khách, rồi máy sập trước khi ghi. Khởi động lại, tiền trở về như chưa từng trừ, trong khi bên kia có thể đã nhận."],
      ["Vì sao hàm áp sự kiện không được đọc giờ hay sinh số ngẫu nhiên?", "Vì phát lại phải ra đúng trạng thái cũ. Giờ và số ngẫu nhiên khác nhau mỗi lần chạy, nên phát lại sẽ ra kết quả khác."],
      ["Gateway chết sau khi đích đã cộng nhưng chưa lưu `done` thì sao?", "Lần chuyển vẫn là `debited`. Bản khác gửi lại `credit` cùng mã, shard đích thấy mã đã có nên trả `duplicate`, rồi saga sang `done`. Tiền chỉ được cộng một lần."],
      ["Lúc tiền đang trên đường, người dùng thấy gì?", "Ví nguồn đã giảm, ví đích chưa tăng. Chấp nhận được nếu lần chuyển hiện là đang xử lý, vì nó sẽ kết thúc bằng tới nơi hoặc hoàn lại."],
      ["Màn hình nào được đọc từ bảng đọc?", "Danh sách, lịch sử, báo cáo. Việc quyết định có đủ tiền để rút hay chuyển thì phải hỏi thẳng shard."],
      ["Khác gì sổ cái kép ở chương 11?", "Cả hai đều chỉ ghi thêm và giải thích được số dư. Sổ kép chứng minh bằng Nợ bằng Có trong từng bút toán. Ở đây chứng minh bằng cách phát lại sự kiện và cân tổng tiền toàn hệ thống."],
    ],
  },
  };
})();
