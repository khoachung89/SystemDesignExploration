/* Bình stands in the middle of the map; the circle is his 5 km radius */
const view = (an, tone, extra = {}) => ({ circles: [{ x: 50, y: 50, r: 30, c: "go" }], pts: [{ x: 50, y: 50, t: "Bình", c: "go", r: 2.6 }, { x: 36, y: 62, t: "Chi", c: "ok", r: 2.4 }, { x: an[0], y: an[1], t: "An", c: tone, r: 2.6 }], ...extra });
const SCENE = {
  id: "v2-ch02", vol: 2, ch: 2, title: "Nearby friends", vi: "Bạn bè ở gần", folder: "vol2/ch02-nearby-friends",
  one: "Mỗi người có **một kênh** riêng và chỉ phát vị trí một lần. Gateway nào đang giữ bạn của họ thì tự nhận tin, rồi **lọc khoảng cách** trước khi đẩy xuống.",
  search: "Step-by-step animation in Vietnamese of a nearby friends system: WebSocket gateways, one pub/sub channel per user and consistent hashing across Redis shards. Shows why polling and broadcasting fail, and what happens when a gateway or worker dies.",
  comps: [
    { n: "Gateway WebSocket", k: "api", on: ["g1", "g2", "g3", "gx", "gy"], role: "Giữ kết nối, nhận vị trí, nghe kênh của bạn bè, **tính khoảng cách** rồi mới đẩy tin xuống.", miss: "Một gateway chết: người của nó nối sang gateway khác." },
    { n: "Redis pub/sub", k: "cache", on: ["ps"], role: "Chuyển tin `loc:{id}` tới mọi gateway đang nghe. Có hai shard, chia kênh bằng vòng băm.", miss: "Thiếu nó: tin của An không sang được gateway đang giữ Bình." },
    { n: "Redis chính", k: "cache", on: ["rd"], role: "Giữ vị trí mới nhất `pos:{id}`, tự hết hạn sau 10 phút.", miss: "Thiếu nó: vừa mở app sẽ không thấy ai cho tới khi họ di chuyển." },
    { n: "Stream loc:history", k: "queue", on: ["st"], role: "Đệm lịch sử vị trí để việc lưu không cản đường cập nhật trực tiếp.", miss: "Thiếu nó: mỗi lần di chuyển phải chờ cơ sở dữ liệu." },
    { n: "Worker lịch sử", k: "worker", on: ["wk"], role: "Đọc stream theo lô, chép vào PostgreSQL, xóa bản ghi quá 7 ngày.", miss: "Nó ngừng: lịch sử tới trễ, radar vẫn chạy bình thường." },
    { n: "API và PostgreSQL", k: "db", on: ["api", "db", "sv", "dbs"], role: "Giữ người dùng, quan hệ bạn bè và lịch sử vị trí.", miss: "Thiếu nó: gateway không biết phải nghe kênh của ai." },
  ],
  boards: {
    intro: { cols: 2, items: {
      mp: { w: "map", at: [1, 1], title: "Radar của Bình, bán kính 5 km", ...view([88, 24], "off") },
      n: { w: "table", at: [2, 1], title: "Bình đang thấy", cols: ["Bạn", "Trạng thái"], rows: [["Chi", "trong bán kính"], ["An", "ở xa"]] },
    } },
    load: { cols: 2, items: {
      l: { w: "bars", at: [1, 1], title: "Tin mỗi giây với 10 triệu người đang mở", rows: [["Vị trí gửi lên", 3, "~334 nghìn", "go"], ["Tin phải chuyển tới bạn bè", 100, "~13 triệu", "bad"]] },
      n: { w: "note", at: [2, 1], t: "Mỗi người có khoảng **40 bạn đang trực tuyến**, nên một tin nhân ra 40.", c: "warn" },
    } },
    poll: { cols: 4, items: {
      b: { k: "phone", at: [1, 1], n: "Bình", sub: "400 bạn", v: "hỏi mỗi 2 giây" }, o: { k: "phone", at: [1, 2], n: "Hàng triệu người khác", sub: "cũng hỏi như vậy" },
      sv: { k: "api", at: [2, 1, 1, 2], n: "Server" }, dbs: { k: "db", at: [3, 1, 1, 2], n: "Bảng vị trí", v: "rảnh", load: 5 },
      say: { w: "note", at: [4, 1, 1, 2], t: "Phần lớn lần hỏi nhận về **đúng câu trả lời cũ**.", c: "bad", hide: true },
    } },
    bcast: { cols: 4, items: {
      an: { k: "phone", at: [1, 2], n: "An", sub: "vừa di chuyển" }, g1: { k: "api", at: [2, 2], n: "Gateway 1", sub: "giữ An" },
      g2: { k: "api", at: [3, 1], n: "Gateway 2", sub: "giữ Bình, bạn của An" }, gx: { k: "api", at: [3, 2], n: "Gateway 3", sub: "không ai quen An" }, gy: { k: "api", at: [3, 3], n: "Gateway 100", sub: "không ai quen An" },
      b: { k: "phone", at: [4, 1], n: "Bình" }, say: { w: "note", at: [4, 2, 1, 2], t: "Mỗi gateway nhận **cả 334 nghìn** tin mỗi giây. Thêm máy cũng không nhẹ hơn.", c: "bad", hide: true },
    } },
    conn: { cols: 4, items: {
      b: { k: "phone", at: [1, 2], n: "Bình", sub: "vừa mở radar" }, g2: { k: "api", at: [2, 2], n: "Gateway 2", v: "chưa nghe kênh nào" },
      api: { k: "db", at: [3, 1], n: "API và PostgreSQL", sub: "quan hệ bạn bè" }, ps: { k: "cache", at: [3, 2], n: "Redis pub/sub", sub: "kênh loc:{id}" }, rd: { k: "cache", at: [3, 3], n: "Redis chính", sub: "pos:{id}, sống 10 phút" },
      ch: { w: "cells", at: [4, 1, 1, 3], title: "Gateway 2 đang nghe", rows: [{ l: "loc:An", c: [""] }, { l: "loc:Chi", c: [""] }] },
    } },
    order: { cols: 1, items: {
      a: { w: "time", at: [1, 1], title: "Đọc trước, nghe sau", label: "Đọc trước, nghe sau", from: 0, to: 10, ticks: ["mở app", "", "", "sẵn sàng"], lanes: ["Bình chuẩn bị", "An di chuyển"], spans: [], marks: [] },
      b: { w: "time", at: [1, 2], title: "Nghe trước, đọc sau", label: "Nghe trước, đọc sau", from: 0, to: 10, ticks: ["mở app", "", "", "sẵn sàng"], lanes: ["Bình chuẩn bị", "An di chuyển"], spans: [], marks: [] },
    } },
    main: { cols: 5, items: {
      an: { k: "phone", at: [1, 2], n: "An", sub: "đang đi bộ" }, g1: { k: "api", at: [2, 2], n: "Gateway 1", sub: "giữ An" },
      rd: { k: "cache", at: [3, 1], n: "Redis chính", sub: "vị trí mới nhất" }, ps: { k: "cache", at: [3, 2], n: "Redis pub/sub", sub: "kênh loc:An" }, st: { k: "queue", at: [3, 3], n: "loc:history", sub: "chờ lưu lâu dài" },
      g2: { k: "api", at: [4, 2], n: "Gateway 2", sub: "đang nghe loc:An" }, b: { k: "phone", at: [5, 2], n: "Bình", v: "chưa thấy An" },
    } },
    filter: { cols: 4, items: {
      ps: { k: "cache", at: [1, 1], n: "Kênh loc:An" }, g2: { k: "api", at: [2, 1], n: "Gateway 2", sub: "nhớ Bình ở đâu", v: "An đang ở gần" }, b: { k: "phone", at: [1, 2], n: "Bình", v: "đang thấy An" },
      mp: { w: "map", at: [3, 1, 2, 2], title: "Bán kính của Bình: 5 km", ...view([58, 38], "ok") },
    } },
    ref: { cols: 4, items: {
      b: { k: "phone", at: [1, 1], n: "Bình", sub: "bạn của An" }, d: { k: "phone", at: [1, 2], n: "Dũng", sub: "cũng là bạn của An" },
      g2: { k: "api", at: [2, 1, 1, 2], n: "Gateway 2" }, ps: { k: "cache", at: [3, 1, 1, 2], n: "Redis pub/sub", v: "loc:An: 0 nơi nghe" },
      ct: { w: "cells", at: [4, 1, 1, 2], title: "Ai cần loc:An", rows: [{ l: "đếm: 0", c: ["", ""] }] },
    } },
    ring: { cols: 2, items: {
      r: { w: "ring", at: [1, 1], title: "Vòng băm (vẽ ít nút cho dễ nhìn)", nodes: [{ t: "S1", a: 60 }, { t: "S2", a: 150, c: "alt" }, { t: "S1", a: 240 }, { t: "S2", a: 330, c: "alt" }], keys: [], arcs: [] },
      tb: { w: "table", at: [2, 1], title: "Kênh thuộc shard nào", cols: ["Kênh", "Shard"], rows: [["loc:42", "?"], ["loc:8", "?"], ["loc:1337", "?"]] },
    } },
    hist: { cols: 4, items: {
      g1: { k: "api", at: [1, 1], n: "Gateway", sub: "không chờ cơ sở dữ liệu" }, st: { k: "queue", at: [2, 1], n: "loc:history", v: "2.000 vị trí chờ" }, wk: { k: "worker", at: [3, 1], n: "Worker lịch sử" }, db: { k: "db", at: [4, 1], n: "PostgreSQL", sub: "location_history", v: "0 dòng mới" },
      tr: { w: "cells", at: [4, 2], title: "Một lô trong stream", rows: [{ l: "đang chờ", c: ["1", "2", "3", "..."] }] },
    } },
    restart: { cols: 4, items: {
      cl: { k: "phone", at: [1, 1, 1, 2], n: "Người của Gateway 1", v: "đang nối" }, g1: { k: "api", at: [2, 1], n: "Gateway 1" }, g3: { k: "api", at: [2, 2], n: "Gateway 2" },
      tl: { w: "time", at: [3, 1, 2, 2], title: "Ba người, ba lúc nối lại khác nhau", label: "Lúc nối lại", from: 0, to: 4, ticks: ["0", "1", "2", "3", "4 giây"], lanes: ["An", "Hoa", "Nam"], spans: [], marks: [] },
    } },
    miss: { cols: 1, items: { tl: { w: "time", at: [1, 1], title: "Gateway 2 mất liên lạc với pub/sub vài giây", label: "Trục thời gian", from: 0, to: 15, ticks: ["0 giây", "3", "6", "9", "12", "15"], lanes: ["An gửi vị trí, 3 giây một lần", "Gateway 2 nghe kênh", "Bình thấy An"], marks: [], spans: [] }, say: { w: "note", at: [1, 2], t: "Vị trí mới **thay thế** vị trí cũ, nên lỡ một tin không cần lấy bù.", c: "ok", hide: true } } },
    end: { cols: 2, items: {
      n1: { w: "note", at: [1, 1], t: "**Phát một lần, không cần biết ai nghe.** Ai cần thì tự đăng ký kênh.", c: "ok" },
      n2: { w: "note", at: [2, 1], t: "**Lọc ở phía nhận.** Chỉ nơi giữ Bình mới biết Bình đang ở đâu và nhìn xa bao nhiêu.", c: "go" },
    } },
  },
  steps: [
    { p: 0, b: "intro", h: "Radar bạn bè: cả hai phía đều di chuyển", t: "Quán cà phê đứng yên nên lập chỉ mục một lần là xong. Bạn bè thì cứ vài giây lại đổi chỗ, và **chính mình** cũng vậy.", flows: [
      { f: "mp", to: "n", m: "An bước vào 5 km", c: "ok", note: "Màn hình của Bình phải đổi trong khoảng một giây.", set: { mp: view([64, 40], "ok", { lines: [{ p: [[88, 24], [64, 40]], c: "ok", dash: true }] }), n: { rows: [["Chi", "trong bán kính"], ["An", "vừa tới gần"]], hl: { 1: "ok" } } } }] },
    { p: 0, b: "load", h: "Khó ở chỗ chuyển tin, không ở chỗ lưu", t: "10 triệu người, mỗi người gửi vị trí 30 giây một lần. Vị trí hiện tại của tất cả chỉ khoảng 1 GB." },

    { p: 1, b: "poll", h: "Ý đầu tiên: cứ vài giây hỏi server bạn tôi ở đâu", t: "Mỗi lần hỏi là tìm vị trí của 400 người bạn rồi tính khoảng cách. Một mình Bình dùng thì chạy tốt.", flows: [
      { f: "b", to: "sv", m: "bạn tôi ở đâu?" }, { f: "sv", to: "dbs", m: "vị trí của 400 bạn", c: "warn" }, { f: "sv", to: "b", m: "Chi ở gần", c: "ok" }] },
    { p: 1, b: "poll", h: "Hỏi dày thì sập, hỏi thưa thì cũ", t: "Hàng triệu người cùng hỏi, dù hầu hết bạn bè chưa hề nhúc nhích. Hỏi thưa đi thì radar lại chỉ sai chỗ.", flows: [
      { f: "b", to: "sv", m: "bạn tôi ở đâu?" }, { f: "o", to: "sv", m: "bạn tôi ở đâu?", n: 9, w: true, c: "bad" }, { f: "sv", to: "dbs", m: "400 vị trí mỗi lần", n: 9, c: "bad", set: { dbs: { v: "quá tải đọc", load: 100, s: "hot" }, say: { hide: false } } }] },
    { p: 1, b: "bcast", h: "Đẩy qua WebSocket, nhưng Bình ở máy nào?", t: "Một máy giữ khoảng 100.000 kết nối, vậy cần 100 máy. Gateway 1 không biết Bình ở đâu nên gửi cho **tất cả**.", flows: [
      { f: "an", to: "g1", m: "vị trí mới" }, { f: "g1", to: "g2", m: "An ở đây", c: "ok" }, { f: "g1", to: "gx", m: "An ở đây", c: "bad", w: true, set: { gx: { v: "nhận rồi vứt", s: "hot" } } }, { f: "g1", to: "gy", m: "An ở đây", c: "bad", w: true, set: { gy: { v: "nhận rồi vứt", s: "hot" } } },
      { f: "g2", to: "b", m: "An ở gần", c: "ok", set: { say: { hide: false } } }] },

    { p: 2, b: "conn", h: "Mỗi người một kênh, chỉ nghe kênh của bạn mình", t: "Khi Bình mở radar, gateway hỏi danh sách bạn rồi đăng ký đúng các kênh đó. Không có ai lạ lọt vào.", flows: [
      { f: "b", to: "g2", m: "/ws?token", note: "Token sai thì trả 401 ngay lúc mở kết nối." }, { f: "g2", to: "api", m: "bạn của Bình?", c: "alt" },
      { f: "g2", to: "ps", m: "SUBSCRIBE An, Chi", set: { ch: { rows: [{ l: "loc:An", c: ["nghe"] }, { l: "loc:Chi", c: ["nghe"] }] }, g2: { v: "nghe 2 kênh" } } }] },
    { p: 2, b: "conn", h: "Rồi đọc vị trí gần nhất đã lưu", t: "Nhờ `pos:{id}`, Bình thấy bạn bè ngay khi mở app, không phải đợi họ di chuyển. Ai im quá 10 phút thì khóa tự hết hạn.", flows: [
      { f: "g2", to: "rd", m: "MGET pos:An, pos:Chi", c: "alt" }, { f: "rd", to: "g2", m: "vị trí của An, Chi", c: "alt" }, { f: "g2", to: "b", m: "nearby", c: "ok", set: { b: { v: "đang thấy: Chi", s: "good" } } }] },
    { p: 2, b: "order", h: "Vì sao phải nghe trước, đọc sau", t: "Làm ngược lại thì có một khe hở: An di chuyển đúng lúc đó là **mất tin**. Nghe trước thì tệ nhất là thấy một tin hai lần, vô hại.", set: {
      a: { spans: [{ a: 0.5, b: 3, t: "đọc", c: "alt" }, { a: 3, b: 6, t: "khe hở", c: "bad" }, { a: 6, b: 10, t: "nghe", c: "go" }], marks: [{ at: 4.5, t: "X", c: "bad", lane: 1 }] },
      b: { spans: [{ a: 0.5, b: 5, t: "bắt đầu nghe", c: "go" }, { a: 5, b: 10, t: "đọc, vẫn đang nghe", c: "alt" }], marks: [{ at: 4.5, t: "✓", c: "ok", lane: 1 }] } } },
    { p: 2, b: "main", h: "An di chuyển: ba việc cùng một lúc", t: "Gateway lưu vị trí mới, xếp vào hàng lịch sử và phát lên kênh của An. Không việc nào phải chờ cơ sở dữ liệu.", flows: [
      { f: "an", to: "g1", m: "vị trí mới", note: "Nhanh hơn 1 tin mỗi giây thì bỏ bớt." },
      { f: "g1", to: "rd", m: "SET pos:An, 600 giây", c: "alt", set: { rd: { v: "pos:An mới" } } }, { f: "g1", to: "ps", m: "PUBLISH loc:An", w: true, set: { ps: { v: "1 tin" } } }, { f: "g1", to: "st", m: "XADD", c: "alt", w: true, set: { st: { v: "1 vị trí chờ" } } },
      { f: "g1", to: "an", m: "nearby của An", c: "ok" }] },
    { p: 2, b: "main", h: "Gateway nào có bạn của An thì tự nhận được", t: "An phát **một lần** và không cần biết ai đang nghe. Đo thật trên một máy: từ An tới Bình khoảng 1,6 ms.", flows: [
      { f: "ps", to: "g2", m: "An ở đây" }, { f: "g2", to: "g2", m: "cách Bình 152 m", note: "Nhỏ hơn 5 km nên đẩy xuống." }, { f: "g2", to: "b", m: "friend: An, 152 m", c: "ok", set: { b: { v: "thấy An cách 152 m", s: "good" } } }] },
    { p: 2, b: "filter", h: "Bước ra khỏi vòng tròn: báo đúng một lần", t: "Gateway nhớ An vừa ở gần Bình. Giờ An ra ngoài 5 km nên nó gửi tin `gone`, và An biến khỏi radar.", flows: [
      { f: "ps", to: "g2", m: "An ở chỗ mới", set: { mp: view([84, 30], "warn", { lines: [{ p: [[58, 38], [84, 30]], c: "warn", dash: true }] }) } }, { f: "g2", to: "b", m: "gone: An", c: "warn", set: { g2: { v: "An đang ở xa" }, b: { v: "không còn thấy An" } } }], keep: ["mp"] },
    { p: 2, b: "filter", h: "Vẫn ở xa thì im lặng", t: "An cứ đi tiếp ở ngoài vòng. Gateway chỉ ghi nhớ, không gửi gì. Phần lớn tin **dừng lại ở đây**, không tốn mạng của điện thoại.", flows: [
      { f: "ps", to: "g2", m: "An ở chỗ mới", set: { mp: view([90, 62], "off", { lines: [{ p: [[84, 30], [90, 62]], c: "off", dash: true }] }) } }, { f: "g2", to: "g2", m: "xa, chỉ ghi nhớ", c: "off", note: "Bản mẫu: khoảng 3.600 trong 22.700 tin là nằm trong bán kính." }], keep: ["mp", "b"] },
    { p: 2, b: "ref", h: "Hai người chung bạn, gateway chỉ nghe một lần", t: "Gateway đếm bao nhiêu người của mình cần kênh `loc:An`. Chỉ đăng ký ở người **đầu tiên**, và chỉ hủy khi người **cuối cùng** rời đi.", flows: [
      { f: "b", to: "g2", m: "mở radar", set: { ct: { rows: [{ l: "đếm: 1", c: ["Bình", ""] }] } } }, { f: "g2", to: "ps", m: "SUBSCRIBE loc:An", set: { ps: { v: "loc:An: 1 nơi nghe" } } },
      { f: "d", to: "g2", m: "mở radar", note: "Đếm lên 2, không đăng ký thêm.", set: { ct: { rows: [{ l: "đếm: 2", c: ["Bình", "Dũng"] }] } } }, { f: "b", to: "g2", m: "đóng app", c: "warn", note: "Còn 1 nên vẫn nghe.", set: { ct: { rows: [{ l: "đếm: 1", c: ["", "Dũng"] }] }, b: { s: "off" } } }], keep: ["ct"] },
    { p: 2, b: "ring", h: "Một Redis không đủ thì chia kênh bằng vòng băm", t: "Băm tên kênh ra một điểm, đi theo chiều kim đồng hồ, gặp shard nào thì thuộc shard đó. Mọi gateway tự tính ra **cùng một đáp án**.", set: {
      r: { keys: [{ t: "42", a: 20, c: "go" }, { t: "8", a: 100, c: "alt" }, { t: "1337", a: 300, c: "alt" }], arcs: [{ a: 20, b: 60 }, { a: 100, b: 150, c: "alt" }, { a: 300, b: 330, c: "alt" }] }, tb: { rows: [["loc:42", "S1"], ["loc:8", "S2"], ["loc:1337", "S2"]], hl: { 0: "go", 1: "alt", 2: "alt" } } } },
    { p: 2, b: "ring", h: "Thêm shard thứ ba: chỉ vài kênh đổi chủ", t: "S3 chỉ nhận những kênh nằm ngay trước nó, khoảng **một phần ba** tổng số. Lúc chuyển nên nghe ở cả hai nơi để không lỡ tin.", set: {
      r: { nodes: [{ t: "S1", a: 60 }, { t: "S2", a: 150, c: "alt" }, { t: "S1", a: 240 }, { t: "S2", a: 330, c: "alt" }, { t: "S3", a: 125, c: "ok" }, { t: "S3", a: 275, c: "ok" }], keys: [{ t: "42", a: 20, c: "go" }, { t: "8", a: 100, c: "ok" }, { t: "1337", a: 300, c: "alt" }], arcs: [{ a: 60, b: 125, c: "ok" }, { a: 240, b: 275, c: "ok" }] }, tb: { rows: [["loc:42", "S1"], ["loc:8", "S3, vừa đổi"], ["loc:1337", "S2"]], hl: { 0: "go", 1: "ok", 2: "alt" } } } },
    { p: 2, b: "hist", h: "Lịch sử đi đường riêng, chậm cũng không sao", t: "Worker đọc tối đa 2.000 vị trí một lô rồi chép vào PostgreSQL bằng một lệnh `COPY`, thay vì hàng nghìn lệnh `INSERT`.", flows: [
      { f: "g1", to: "st", m: "XADD", n: 5 }, { f: "st", to: "wk", m: "lô 2.000", n: 3, set: { wk: { v: "đang giữ 1 lô" } } }, { f: "wk", to: "db", m: "COPY 2.000 dòng", c: "alt", set: { db: { v: "+2.000 dòng" }, wk: { v: "" } } },
      { f: "wk", to: "st", m: "XACK, XDEL", c: "ok", set: { st: { v: "0 vị trí chờ" }, tr: { rows: [{ l: "đã lưu xong", c: [["1", "ok"], ["2", "ok"], ["3", "ok"], ["...", "ok"]] }] } } }], keep: ["tr"] },

    { p: 3, b: "restart", h: "Gateway khởi động lại, mọi người nối sang máy khác", t: "Gateway đóng kết nối với mã 1001. Mỗi người chờ 0,5 giây, 1 giây, 2 giây... **nhân với số ngẫu nhiên**, nên không cùng ùa vào.", flows: [
      { f: "g1", to: "cl", m: "đóng, mã 1001", c: "warn", n: 3, set: { g1: { s: "down", v: "đang tắt" }, cl: { v: "mất kết nối", s: "warn" } } },
      { f: "cl", to: "g3", m: "nối lại, mỗi người một lúc", c: "ok", n: 3, note: "Gateway mới đăng ký lại kênh và đọc `pos` như lúc mở app.", set: { g3: { v: "nhận thêm người", s: "good" }, cl: { v: "đã nối lại", s: "good" }, tl: { spans: [{ a: 0, b: 0.4, t: "", c: "off" }, { a: 0, b: 0.7, t: "", c: "off", lane: 1 }, { a: 0, b: 1.6, t: "chờ thêm", c: "off", lane: 2 }], marks: [{ at: 0.5, t: "✓", c: "ok" }, { at: 0.8, t: "✓", c: "ok", lane: 1 }, { at: 1.7, t: "✓", c: "ok", lane: 2 }] } } }] },
    { p: 3, b: "miss", h: "Lỡ vài tin vị trí thì sao?", t: "Redis pub/sub không giữ tin. Mất liên lạc vài giây là lỡ mấy tin, nhưng tin kế tiếp tới sau vài giây và sửa lại hết.", set: { say: { hide: false }, tl: { marks: [{ at: 0.4, t: "1" }, { at: 3, t: "2" }, { at: 6, t: "3", c: "bad" }, { at: 9, t: "4" }, { at: 12, t: "5" }], spans: [{ a: 0, b: 4.5, t: "nghe", c: "ok", lane: 1 }, { a: 4.5, b: 7.5, t: "đứt", c: "bad", lane: 1 }, { a: 7.5, b: 15, t: "nghe lại", c: "ok", lane: 1 }, { a: 0.4, b: 3, t: "chỗ 1", lane: 2 }, { a: 3, b: 9, t: "chỗ 2, hơi cũ", c: "warn", lane: 2 }, { a: 9, b: 12, t: "chỗ 4", lane: 2 }, { a: 12, b: 15, t: "chỗ 5", lane: 2 }] } } },
    { p: 3, b: "hist", reset: true, h: "Worker lịch sử chết giữa chừng: không mất dữ liệu", t: "Lô đã đọc mà chưa XACK vẫn nằm trong danh sách chờ. Worker sống lại thì làm lại lô đó. Đã lỡ chép rồi thì lịch sử **có thể bị trùng**.", flows: [
      { f: "st", to: "wk", m: "lô 2.000", n: 3, set: { tr: { rows: [{ l: "đã đọc, chưa XACK", c: [["1", "warn"], ["2", "warn"], ["3", "warn"], ["...", "warn"]] }] } } },
      { f: "wk", to: "db", m: "COPY", x: true, c: "bad", set: { wk: { s: "down", v: "chết" } } }, { f: "st", to: "wk", m: "đọc lại lô đó", c: "warn", n: 3, set: { wk: { s: "good", v: "đã sống lại" } } }, { f: "wk", to: "db", m: "COPY 2.000 dòng", c: "ok", set: { db: { v: "+2.000 dòng" } } },
      { f: "wk", to: "st", m: "XACK, XDEL", c: "ok", set: { st: { v: "0 vị trí chờ" }, tr: { rows: [{ l: "đã lưu xong", c: [["1", "ok"], ["2", "ok"], ["3", "ok"], ["...", "ok"]] }] } } }], keep: ["tr"] },

    { p: 4, b: "end", h: "Điều cần giữ lại", t: "Bài toán này là **định tuyến tin nhắn**: làm sao đưa mỗi tin tới đúng những máy cần nó, và chỉ những máy đó." },
  ],
  book: {
    nums: [["~334 nghìn", "tin vị trí gửi lên mỗi giây với 10 triệu người đang mở"], ["~13 triệu", "tin phải chuyển tới bạn bè mỗi giây, trước khi lọc"], ["10 phút", "vị trí cũ hơn thì coi như người đó đã tắt app"], ["5 km", "bán kính mặc định"], ["1/3", "số kênh đổi chủ khi thêm shard thứ ba"]],
    ask: ["Chỉ thấy bạn bè của mình, không thấy người lạ.", "Bạn trong bán kính di chuyển thì màn hình đổi trong khoảng một giây.", "Ra khỏi bán kính thì biến khỏi danh sách.", "Vị trí quá 10 phút coi như hết hạn.", "Lưu lịch sử mà không làm chậm đường trực tiếp.", "Thêm hay khởi động lại gateway, người dùng chỉ thấy nối lại vài giây."],
    naive: [
      ["Cứ vài giây hỏi vị trí của 400 bạn", "Hàng triệu người cùng hỏi, phần lớn câu trả lời không đổi", "WebSocket, chỉ đẩy khi có người di chuyển"],
      ["Gửi mỗi vị trí cho tất cả gateway", "Máy nào cũng gánh toàn bộ tin, thêm máy vô ích", "Mỗi người một kênh, gateway chỉ nghe kênh nó cần"],
      ["Đọc vị trí đã lưu rồi mới nghe kênh", "Tin tới đúng khe hở là mất", "Nghe trước, đọc sau"],
      ["Lọc khoảng cách ở phía người gửi", "Phía gửi không biết bạn bè đang ở đâu, chọn bán kính nào", "Lọc ở gateway của người nhận"],
      ["Lưu lịch sử ngay trên đường cập nhật", "Mọi chuyển động phải chờ cơ sở dữ liệu", "Đẩy vào stream, worker chép theo lô"],
    ],
    flow: [
      ["Mở radar", ["Trình duyệt mở WebSocket kèm token đã ký", "Gateway hỏi API danh sách bạn", "SUBSCRIBE kênh `loc:{bạn}`", "MGET `pos:{bạn}`", "Trả danh sách bạn trong bán kính"]],
      ["Một lần di chuyển", ["Gateway nhận vị trí, tối đa 1 tin mỗi giây", "Cùng lúc: lưu `pos`, thêm vào `loc:history`, phát lên `loc:{id}`", "Gateway đang nghe tính khoảng cách tới từng người của mình", "Trong bán kính: `friend`. Vừa ra ngoài: `gone`. Vẫn xa: không gửi"]],
      ["Kết bạn khi đang mở", ["API lưu quan hệ rồi phát `friends:changed`", "Gateway đang giữ một trong hai người tải lại danh sách bạn", "Đăng ký kênh mới, gửi `nearby` mới"]],
    ],
    why: [
      ["Kênh theo người", "Người gửi phát một lần, không cần biết ai nghe", "Mỗi gateway phải nghe hàng nghìn kênh"],
      ["Lọc khoảng cách ở phía nhận", "Mỗi người chọn bán kính riêng", "Gateway nhận cả tin của bạn ở xa rồi bỏ"],
      ["Chia kênh bằng vòng băm", "Mọi gateway tự tính ra cùng shard, thêm shard ít xáo trộn", "Lúc đổi số shard phải nghe ở cả hai nơi"],
      ["Pub/sub không lưu tin", "Rất nhanh", "Có thể lỡ tin; chấp nhận được vì vị trí mới tới ngay sau"],
      ["Đếm tham chiếu cho kênh", "Nhiều người chung bạn chỉ tốn một lần đăng ký", "Phải đếm đúng khi có người ra vào"],
    ],
    fail: [["Gateway khởi động lại", "Đóng với mã 1001, client chờ tăng dần có ngẫu nhiên rồi nối sang máy khác"], ["Mất liên lạc với pub/sub vài giây", "Lỡ vài vị trí, tin kế tiếp sửa lại"], ["Worker lịch sử chết", "Lô chưa XACK được đọc lại; không mất, có thể trùng"], ["Kết nối chết mà không báo", "Gateway ping 30 giây một lần, không trả lời thì cắt"], ["Client gửi quá nhanh", "Quá 1 tin mỗi giây thì bỏ"], ["Người dùng tắt app", "`pos` hết hạn sau 10 phút"]],
    terms: [["Gateway WebSocket", "server giữ kết nối mở lâu dài với điện thoại"], ["Kênh pub/sub", "tên để phát và nghe; phát lúc không ai nghe thì tin mất"], ["Vòng băm nhất quán", "cách chia khóa cho máy sao cho thêm máy thì ít khóa phải đổi chỗ"], ["TTL", "thời gian sống của khóa, hết thì tự xóa"], ["Đếm tham chiếu", "đếm số người còn cần, về 0 mới hủy"]],
    remember: ["Mỗi người một kênh, phát **một lần**.", "Gateway chỉ nghe kênh của bạn những người nó đang giữ.", "**Nghe trước, đọc sau.**", "Lọc khoảng cách ở phía nhận.", "Đường trực tiếp không bao giờ chờ cơ sở dữ liệu.", "Vị trí mới thay vị trí cũ, nên lỡ một tin không sao."],
    qa: [
      ["Vì sao mỗi người một kênh mà không phải mỗi gateway một kênh?", "Kênh theo gateway thì người gửi phải biết từng người bạn đang ở gateway nào và phát tới nhiều nơi. Kênh theo người chỉ phát một lần, đổi lại gateway phải nghe nhiều kênh."],
      ["Đặt các shard pub/sub sau một load balancer thường thì hỏng ở đâu?", "Lệnh phát và lệnh nghe của cùng một kênh có thể rơi vào hai shard khác nhau, tin đi lạc. Gateway phải gọi đúng tên từng shard."],
      ["Vì sao thu nhỏ số gateway phải chậm?", "Mỗi máy bị bớt là hàng nghìn người phải nối lại cùng lúc. Bản mẫu bớt tối đa một máy mỗi 2 phút, và chỉ khi tải đã thấp suốt 10 phút."],
      ["Một người có 5.000 bạn thì sao?", "Gateway của họ nhận rất nhiều tin rồi bỏ gần hết. Nên chia kênh theo ô địa lý như geohash, chỉ nghe các ô quanh mình."],
    ],
  },
};
