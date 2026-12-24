const SCENE = {
  id: "v2-ch08", vol: 2, ch: 8, title: "Email service", vi: "Dịch vụ email", folder: "vol2/ch08-email-service",
  one: "Cửa SMTP chỉ **cất thư rồi xếp hàng**, worker làm phần nặng; thư gửi ra nằm trong hàng đợi có thử lại; nội dung lớn lưu một lần cho mọi hộp thư.",
  search: "Step-by-step animation in Vietnamese of an email service: SMTP front door, a queue and workers for incoming mail, retries and bounces for outgoing mail, threading by Message-ID, and content-addressed attachments. Shows why doing everything in one connection loses mail.",
  comps: [
    { n: "Máy chủ khác", k: "ext", on: ["xa", "xo"], role: "Nhà cung cấp email bên ngoài, ở đây tên `xa.test`. Gửi thư vào và nhận thư ra bằng SMTP.", miss: "Email là mạng của nhiều nhà: ta không điều khiển được bên kia." },
    { n: "Cửa SMTP", k: "mail", on: ["sm", "smtp"], role: "Từ chối người lạ và người không tồn tại, cất thư thô, xếp hàng, rồi mới trả `250`.", miss: "Thiếu nó: không ai ngoài hệ thống gửi thư vào được." },
    { n: "Kho tệp", k: "store", on: ["blob"], role: "Thư thô và tệp đính kèm, tên là SHA-256 của nội dung.", miss: "Thiếu nó: 200 người nhận là 200 bản của cùng một tệp." },
    { n: "Redis", k: "queue", on: ["rd", "ps"], role: "Hàng đợi thư vào `mail:in`, tập người dùng hợp lệ, và chuông báo thư mới.", miss: "Thiếu nó: cửa SMTP phải chờ mọi việc phía sau." },
    { n: "Worker", k: "worker", on: ["w1", "w2", "ow", "pw"], role: "Phân tích thư, chấm điểm rác, chia vào hộp. Một luồng khác gửi thư ra và thử lại.", miss: "Thiếu nó: thư nằm trong hàng, không vào hộp nào." },
    { n: "API", k: "api", on: ["api", "pa", "pp"], role: "Phục vụ giao diện: đọc hộp thư, gửi, tìm kiếm, giữ luồng SSE.", miss: "Thiếu nó: người dùng không đọc được thư." },
    { n: "nginx", k: "lb", on: ["ng"], role: "Chuyển yêu cầu tới một bản API và để luồng SSE chảy thẳng, không đệm.", miss: "Nếu nó đệm lại: tin báo thư mới tới muộn." },
    { n: "PostgreSQL", k: "db", on: ["db", "box", "inb"], role: "Mỗi người nhận một dòng thư riêng; bảng `outbound` nhớ thư nào chưa đi được.", miss: "Thiếu nó: worker chết là quên mất thư đang gửi dở." },
  ],
  boards: {
    naive: { cols: 4, items: {
      xa: { k: "ext", at: [1, 1, 1, 2], n: "xa.test", sub: "đang chờ trả lời", v: "giữ bản của nó" },
      sm: { k: "mail", at: [2, 1, 1, 2], n: "Máy chủ thư", sub: "làm hết trong kết nối", v: "rảnh", load: 5 },
      db: { k: "db", at: [3, 1], n: "PostgreSQL", v: "0 thư" },
      job: { w: "cells", at: [4, 1], title: "Việc phải làm", rows: [{ l: "cho mỗi lá thư", c: [["nhận", "off"], ["phân tích", "off"], ["chấm rác", "off"], ["ghi hộp thư", "off"]] }] },
      say: { w: "note", at: [3, 2, 2, 1], t: "Đã nói `250` thì bên gửi **xóa bản của họ**. Từ lúc đó thư chỉ còn ở bên mình.", c: "bad", hide: true },
    } },
    copy: { cols: 2, items: {
      l: { w: "cells", at: [1, 1], title: "Lan gửi tệp 1,5 MB cho 200 người", rows: [{ l: "mỗi ô là một hộp thư giữ nguyên một bản", c: Array(24).fill(["1,5", "bad"]).concat([["…", "bad"]]) }] },
      b: { w: "bars", at: [2, 1], title: "Chỗ trên đĩa, đo thật", rows: [["Mỗi người một bản", 100, "714 MB", "bad"], ["Lưu theo nội dung", 1, "", "off"]] },
    } },
    main: { cols: 5, items: {
      xa: { k: "ext", at: [1, 2], n: "xa.test", v: "giữ bản của nó" },
      smtp: { k: "mail", at: [2, 2], n: "Cửa SMTP", sub: "smtp-in" },
      rd: { k: "queue", at: [3, 1], n: "Redis", sub: "hàng đợi mail:in", v: "0 thư chờ" },
      blob: { k: "store", at: [3, 3], n: "Kho tệp", sub: "tên là mã băm", v: "0 tệp" },
      w1: { k: "worker", at: [4, 1], n: "Worker 1", v: "rảnh" }, w2: { k: "worker", at: [4, 3], n: "Worker 2", v: "rảnh" },
      box: { k: "db", at: [5, 1, 1, 3], n: "Hộp thư của Lan", sub: "trong PostgreSQL", v: "trống" },
    } },
    push: { cols: 5, items: {
      pw: { k: "worker", at: [1, 1], n: "Worker", sub: "vừa ghi xong thư" }, ps: { k: "bell", at: [2, 1], n: "Redis pub/sub", sub: "kênh evt:lan" }, pa: { k: "api", at: [3, 1], n: "API", sub: "bản đang giữ kết nối" }, ng: { k: "lb", at: [4, 1], n: "nginx", sub: "không đệm" }, br: { k: "client", at: [5, 1], n: "Trình duyệt của Lan", v: "0 thư mới" },
    } },
    out: { cols: 5, items: {
      lan: { k: "user", at: [1, 1], n: "Lan", v: "bấm gửi" }, inb: { k: "mail", at: [5, 2], n: "Hộp thư của Lan", v: "không có gì mới" },
      api: { k: "api", at: [2, 1], n: "API" },
      ob: { w: "table", at: [2, 2, 3, 1], title: "Bảng outbound", cols: ["Tới", "Trạng thái", "Lần", "Trả lời"], rows: [["(trống)", "", "", ""]] },
      ow: { k: "worker", at: [4, 1], n: "Worker gửi", v: "rảnh" }, xo: { k: "ext", at: [5, 1], n: "xa.test", sub: "bên nhận" },
    } },
    wait: { cols: 1, items: {
      tl: { w: "time", at: [1, 1], title: "Lịch thử lại một thư bị hoãn", from: 0, to: 160, ticks: ["0 s", "40 s", "80 s", "120 s", "160 s"], lanes: ["Thời gian chờ giữa hai lần", "Các lần gửi"], spans: [{ a: 0, b: 5, t: "" }, { a: 5, b: 15, t: "10" }, { a: 15, b: 35, t: "20 s" }, { a: 35, b: 75, t: "40 s" }, { a: 75, b: 155, t: "80 s" }], marks: [[0, "1"], [5, "2"], [15, "3"], [35, "4"], [75, "5"], [155, "6"]].map(([at, t]) => ({ at, t, lane: 1, c: t === "6" ? "bad" : "warn" })) },
      say: { w: "note", at: [1, 2], t: "Chờ gấp đôi sau mỗi lần để bên kia kịp hồi. Lần thứ 6 vẫn lỗi thì coi như không gửi được và **trả thư**.", c: "go" },
    } },
    thr: { cols: 2, items: {
      m: { w: "tree", at: [1, 1], title: "Các thư trỏ về nhau", nodes: [{ id: "a", t: "a@xa: Họp nhóm", c: "go" }] },
      ix: { w: "table", at: [2, 1], title: "thread_index của Lan", cols: ["Message-ID", "Hội thoại"], rows: [["a@xa", "số 7"]] },
    } },
    one: { cols: 3, items: {
      bx: { w: "table", at: [1, 1], title: "Hộp thư: mỗi người một dòng", cols: ["Người", "Đã đọc", "Tệp"], rows: [["nv001", "chưa", "35…"], ["nv002", "rồi", "35…"], ["… nv200", "chưa", "35…"]] },
      blob: { k: "store", at: [2, 1], n: "Kho tệp", v: "chưa có 35…" },
      b: { w: "bars", at: [3, 1], title: "Chỗ trên đĩa, đo thật", rows: [["Mỗi người một bản", 100, "714 MB", "off"], ["Lưu theo nội dung", 1, "?", "off"]] },
    } },
    part: { cols: 4, items: {
      pu: { k: "user", at: [1, 1], n: "Lan", v: "mở hộp thư" }, pp: { k: "api", at: [2, 1], n: "API" },
      p: { w: "cells", at: [3, 1, 2, 1], title: "Bảng messages, chia theo user_id (ví dụ)", rows: [["p0", ["An", "An"]], ["p1", ["nv001"]], ["p2", ["Lan", "Lan", "Lan", "nv137"]], ["p3", ["Minh", "Minh"]]].map(([l, c]) => ({ l: "phân vùng " + l, c })) },
    } },
    end: { cols: 2, items: {
      l: { w: "table", at: [1, 1], title: "Một mã trả lời, một cách xử lý", cols: ["Mã", "Nghĩa", "Bên gửi làm gì"], rows: [["250", "đã cất xong", "xóa bản của mình"], ["4xx", "lỗi tạm", "giữ lại, gửi sau"], ["5xx", "không bao giờ được", "trả thư cho người viết"]], hl: { 0: "ok", 1: "warn", 2: "bad" } },
      n: { w: "note", at: [2, 1], t: "Nói `250` là **nhận trách nhiệm**. Cất xong đã rồi hãy nói.", c: "ok" },
    } },
  },
  steps: [
    { p: 0, b: "naive", h: "Email là chuyện giữa hai máy chủ xa lạ", t: "Máy chủ của người gửi gọi tới máy chủ của mình bằng SMTP, đưa thư, và chờ một mã trả lời. `250` nghĩa là: tôi giữ rồi.", flows: [
      { f: "xa", to: "sm", m: "DATA: thư cho Lan" }, { f: "sm", to: "xa", m: "250", c: "ok", note: "Từ đây bên gửi yên tâm quên lá thư.", set: { xa: { v: "đã xóa bản của nó" } } }] },

    { p: 1, b: "naive", h: "Ý đầu tiên: làm hết rồi mới trả lời", t: "Nhận thư, phân tích, chấm điểm rác, ghi vào hộp thư, xong mới nói 250. Một lá thì ổn. Cả trăm lá tới cùng lúc thì mọi kết nối đều phải chờ.", reset: true, flows: [
      { f: "xa", to: "sm", m: "rất nhiều thư", n: 9, c: "warn", set: { sm: { v: "tải 100%", load: 100, s: "hot" }, job: { rows: [{ l: "cho mỗi lá thư", c: [["nhận", "ok"], ["phân tích", "bad"], ["chấm rác", "bad"], ["ghi hộp thư", "bad"]] }] } } },
      { f: "sm", to: "db", m: "ghi từng hộp", c: "warn" }, { f: "xa", to: "sm", m: "thư kế tiếp", x: true, c: "bad", note: "Không còn chỗ nhận. Phần chậm phía sau đã chặn luôn cửa trước." }] },
    { p: 1, b: "naive", h: "Vậy trả lời trước, làm sau trong bộ nhớ?", t: "Cửa thông thoáng hơn, nhưng máy khởi động lại đúng lúc đó thì thư biến mất ở **cả hai** bên.", reset: true, flows: [
      { f: "xa", to: "sm", m: "DATA", set: { sm: { v: "thư chỉ ở trong RAM", s: "warn" } } }, { f: "sm", to: "xa", m: "250", c: "warn", set: { xa: { v: "đã xóa bản của nó" } } },
      { f: "sm", to: "db", m: "ghi hộp thư", x: true, c: "bad", note: "Mất điện trước khi ghi.", set: { sm: { v: "đã tắt, RAM trống", s: "down" }, say: { hide: false } } }] },
    { p: 1, b: "copy", h: "Mỗi người nhận một bản đầy đủ thì tốn đĩa", t: "Một thư kèm tệp 1,5 MB cho 200 người. Lưu mỗi hộp một bản thư thô và tệp là **714 MB** cho đúng một nội dung.", flows: [{ f: "l", to: "b", m: "200 bản giống nhau", n: 6, c: "bad" }] },

    { p: 2, b: "main", h: "Từ chối sớm, ngay trong lúc nói chuyện", t: "Cửa SMTP hỏi Redis xem người nhận có thật không. Không có thì trả `550` tại chỗ, chưa nhận chữ nào của thư.", flows: [
      { f: "xa", to: "smtp", m: "RCPT khongai@othu.test" }, { f: "smtp", to: "rd", m: "có người này?" }, { f: "rd", to: "smtp", m: "không", c: "bad" },
      { f: "smtp", to: "xa", m: "550", c: "bad", note: "Nhận rồi mới báo lỗi thì phải gửi thư trả về, thường là cho một địa chỉ bị giả mạo." }] },
    { p: 2, b: "main", h: "Cất thư, xếp hàng, rồi mới nói 250", t: "Cửa chỉ làm hai việc nhanh: ghi thư thô xuống kho tệp và thêm một mục vào hàng đợi. Không phân tích gì cả.", flows: [
      { f: "xa", to: "smtp", m: "DATA cho Lan" }, { f: "smtp", to: "blob", m: "thư thô", c: "alt", set: { blob: { v: "1 tệp" } } },
      { f: "smtp", to: "rd", m: "XADD mail:in", c: "alt", note: "Mang tên tệp, người nhận và mã hàng đợi.", set: { rd: { v: "1 thư chờ" } } },
      { f: "smtp", to: "xa", m: "250", c: "ok", note: "Một trong hai bước ghi hỏng thì trả `451`, bên kia sẽ gửi lại sau.", set: { xa: { v: "đã xóa bản của nó" } } }] },
    { p: 2, b: "main", h: "Worker làm phần nặng phía sau", t: "Worker lấy một mục, đọc thư thô, chấm điểm rác rồi ghi vào hộp của Lan. Tổng điểm từ 5 trở lên thì vào Thư rác.", flows: [
      { f: "rd", to: "w1", m: "một mục", set: { w1: { v: "phân tích, chấm rác" } } }, { f: "blob", to: "w1", m: "thư thô", c: "alt" },
      { f: "w1", to: "box", m: "INSERT", c: "ok", set: { box: { v: "1 thư: Họp nhóm", s: "good" } } },
      { f: "w1", to: "rd", m: "XACK", c: "ok", note: "Chỉ xác nhận sau khi đã ghi.", set: { rd: { v: "0 thư chờ" }, w1: { v: "rảnh" } } }] },
    { p: 2, b: "push", h: "Thư mới tự hiện lên màn hình", t: "Trình duyệt giữ sẵn một kết nối nghe, gọi là Server-Sent Events. Worker rung chuông, API đang giữ kết nối đẩy tin xuống.", flows: [
      { f: "pw", to: "ps", m: "có thư mới" }, { f: "ps", to: "pa", m: "có thư mới", note: "Lan nối vào bản API nào thì bản đó đang nghe kênh này. Worker không cần biết là bản nào." }, { f: "pa", to: "ng", m: "SSE", c: "ok" }, { f: "ng", to: "br", m: "SSE", c: "ok", note: "Trình duyệt tải lại danh sách thư qua API.", set: { br: { v: "1 thư mới", s: "good" } } }] },
    { p: 2, b: "out", h: "Gửi ra ngoài: ghi lại trước, gửi sau", t: "Lan bấm gửi là xong ngay. Mỗi người nhận bên ngoài thành **một dòng** trong bảng `outbound`, worker sẽ lấy dần.", flows: [
      { f: "lan", to: "api", m: "gửi ban.be@xa.test" }, { f: "api", to: "ob", m: "INSERT", c: "alt", set: { ob: { rows: [["ban.be@xa.test", "queued", "0", ""]] } } }, { f: "api", to: "lan", m: "đã nhận", c: "ok", set: { lan: { v: "đã gửi" } } }] },
    { p: 2, b: "out", h: "Bên kia bận: lỗi tạm thì giữ lại", t: "`451` nghĩa là bây giờ chưa được. Dòng chuyển thành `deferred` kèm giờ thử lại, và Lan không cần làm gì.", flows: [
      { f: "ob", to: "ow", m: "lấy việc", note: "`SKIP LOCKED`: dòng worker khác đang giữ thì bỏ qua, nên không gửi trùng.", set: { ob: { rows: [["ban.be@xa.test", "sending", "1", ""]] } } },
      { f: "ow", to: "xo", m: "thư" }, { f: "xo", to: "ow", m: "451", c: "warn" },
      { f: "ow", to: "ob", m: "chờ 5 giây", c: "warn", set: { ob: { rows: [["ban.be@xa.test", "deferred", "1", "451"]], hl: { 0: "warn" } } } }] },
    { p: 2, b: "wait", h: "Thử lại thưa dần, tối đa 6 lần", t: "Chờ 5, 10, 20, 40, 80 giây. Nếu cứ gửi dồn, ta đang giẫm thêm lên một máy chủ vốn đã quá tải.", keep: ["tl"], set: { tl: { title: "Lịch thử lại: 6 lần trong khoảng 155 giây" } } },
    { p: 2, b: "out", h: "Địa chỉ không tồn tại: trả thư ngay", t: "`550` là lỗi vĩnh viễn, thử lại vô ích. Worker soạn một thư từ `mailer-daemon` nói rõ ai không nhận được và vì sao.", set: { ob: { rows: [["ban.be@xa.test", "sent", "2", "250"], ["khongco@xa.test", "queued", "0", ""]], hl: { 0: "ok" } }, lan: { v: "đã gửi" } }, flows: [
      { f: "ob", to: "ow", m: "khongco@xa.test" }, { f: "ow", to: "xo", m: "thư" }, { f: "xo", to: "ow", m: "550", c: "bad" },
      { f: "ow", to: "ob", m: "bounced", c: "bad", set: { ob: { rows: [["ban.be@xa.test", "sent", "2", "250"], ["khongco@xa.test", "bounced", "1", "550"]], hl: { 0: "ok", 1: "bad" } } } },
      { f: "ow", to: "inb", m: "thư báo", c: "warn", note: "Thư này trỏ về thư gốc nên nằm ngay trong hội thoại đó.", set: { inb: { v: "1 thư: không gửi được", s: "warn" } } }] },
    { p: 2, b: "thr", h: "Gom hội thoại bằng mã thư, không bằng tiêu đề", t: "Mỗi thư có một `Message-ID`. Thư trả lời ghi rõ nó trả lời mã nào, nên chỉ cần tra mã đó trong chỉ mục của người nhận.", flows: [
      { f: "m", to: "ix", m: "b trả lời a", note: "`a@xa` có trong chỉ mục, thuộc hội thoại 7.", set: { m: { nodes: [{ id: "a", t: "a@xa: Họp nhóm", c: "go" }, { id: "b", p: "a", t: "b@othu: Re: Họp nhóm", c: "go" }] }, ix: { rows: [["a@xa", "số 7"], ["b@othu", "số 7"]], hl: { 1: "go" } } } },
      { f: "m", to: "ix", m: "c không trả lời ai", c: "alt", note: "Cùng tiêu đề, nhưng là cuộc họp của tuần khác.", set: { m: { nodes: [{ id: "a", t: "a@xa: Họp nhóm", c: "go" }, { id: "b", p: "a", t: "b@othu: Re: Họp nhóm", c: "go" }, { id: "c", t: "c@xa: Họp nhóm", c: "alt" }] }, ix: { rows: [["a@xa", "số 7"], ["b@othu", "số 7"], ["c@xa", "số 8, mới"]], hl: { 2: "alt" } } } }] },
    { p: 2, b: "one", h: "Dòng thư thì riêng, nội dung nặng thì chung", t: "Mỗi người có dòng riêng để tự đánh dấu, tự xóa. Tệp mang tên là mã băm của nội dung, nên 200 dòng cùng trỏ về **một** tệp.", flows: [
      { f: "bx", to: "blob", m: "200 lần trỏ tới 35…", n: 6, c: "alt", set: { blob: { v: "35…: 1 tệp, 200 lượt trỏ", s: "good" }, b: { rows: [["Mỗi người một bản", 100, "714 MB", "off"], ["Lưu theo nội dung", 1, "3,56 MB", "ok"]] } } }] },
    { p: 2, b: "part", h: "Mở hộp thư chỉ chạm một phân vùng", t: "Thư được chia theo người dùng. Đọc, tìm kiếm, mở hội thoại đều kèm `user_id`, nên database biết ngay phải tìm ở đâu.", flows: [
      { f: "pu", to: "pp", m: "thư của tôi" }, { f: "pp", to: "p", m: "WHERE user_id = Lan", note: "Băm user_id ra phân vùng, ba phân vùng kia không bị đụng tới.", set: { p: { rows: [["p0: không đọc", [["An", "off"], ["An", "off"]]], ["p1: không đọc", [["nv001", "off"]]], ["p2: đọc ở đây", [["Lan", "ok"], ["Lan", "ok"], ["Lan", "ok"], "nv137"]], ["p3: không đọc", [["Minh", "off"], ["Minh", "off"]]]].map(([l, c]) => ({ l: "phân vùng " + l, c })) } } }, { f: "p", to: "pp", m: "3 thư", c: "ok" }] },

    { p: 3, b: "main", h: "Mọi worker đều ngừng, thư vẫn vào", t: "Đo thật: tắt hết worker rồi dồn 500 thư. Cả 500 được nhận trong 3,5 giây và nằm chờ trong hàng đợi.", set: { w1: { s: "down", v: "đã tắt" }, w2: { s: "down", v: "đã tắt" }, box: { n: "Các hộp thư", v: "chưa thêm gì", s: "" }, xa: { v: "đang giữ 500 thư" } }, flows: [
      { f: "xa", to: "smtp", m: "500 thư", n: 9 }, { f: "smtp", to: "blob", m: "thư thô", n: 5, c: "alt", set: { blob: { v: "đã cất đủ 500" } } }, { f: "smtp", to: "rd", m: "XADD", n: 5, w: true, c: "alt", set: { rd: { v: "500 thư chờ", s: "warn" } } }, { f: "smtp", to: "xa", m: "250 × 500", n: 5, c: "ok", set: { xa: { v: "đã xóa bản của nó" } } }] },
    { p: 3, b: "main", h: "Worker quay lại, hàng đợi tự rút", t: "Hai worker chia nhau, mỗi bên đúng 250 thư, xong trong 1,5 giây. Không ai phải gửi lại gì.", set: { w1: { s: "", v: "đang làm" }, w2: { s: "", v: "đang làm" } }, flows: [
      { f: "rd", to: "w1", m: "250 thư", n: 6 }, { f: "rd", to: "w2", m: "250 thư", n: 6, w: true, set: { rd: { v: "0 thư chờ", s: "" } } },
      { f: "w1", to: "box", m: "INSERT", c: "ok", set: { w1: { v: "xong 250" } } }, { f: "w2", to: "box", m: "INSERT", c: "ok", w: true, set: { w2: { v: "xong 250" }, box: { v: "thêm đủ 500", s: "good" } } }] },
    { p: 3, b: "main", reset: true, h: "Worker ghi xong nhưng chết trước khi xác nhận", t: "Mục chưa `XACK` nên sau 60 giây worker khác lấy lại và làm lần nữa. Khóa duy nhất theo từng bản thư chặn bản thứ hai.", set: { rd: { v: "1 thư chờ" }, blob: { v: "1 tệp" }, xa: { v: "đã xóa bản của nó" } }, flows: [
      { f: "rd", to: "w1", m: "một mục" }, { f: "w1", to: "box", m: "INSERT", c: "ok", set: { box: { v: "1 thư: Họp nhóm", s: "good" } } },
      { f: "w1", to: "rd", m: "XACK", x: true, c: "bad", set: { w1: { s: "down", v: "đã chết" } } },
      { f: "rd", to: "w2", m: "mục bỏ dở", c: "warn", note: "`XAUTOCLAIM`: lấy lại việc của người đã im 60 giây." },
      { f: "w2", to: "box", m: "INSERT, trùng", c: "off", note: "Cùng người và cùng `dedup_key`: không thêm gì." }, { f: "w2", to: "rd", m: "XACK", c: "ok", set: { rd: { v: "0 thư chờ" } } }] },

    { p: 4, b: "end", h: "Điều cần giữ lại", t: "Email dạy một điều dùng ở mọi nơi: xác nhận nghĩa là đã cất chắc, và bên kia có quyền tin vào điều đó." },
  ],
  book: {
    nums: [["500 thư, 3,5 s", "cửa SMTP nhận khi mọi worker đều tắt; bật lại thì 1,5 s là rút hết"], ["714 so với 3,56 MB", "một tệp 1,5 MB cho 200 người: mỗi người một bản so với lưu theo nội dung"], ["5, 10, 20, 40… s", "giãn cách thử lại, tối đa 6 lần gửi"], ["60 giây", "mục bỏ dở được worker khác lấy lại"], ["30 người mỗi phút", "giới hạn người nhận của một người gửi"]],
    ask: ["Nhận thư từ máy chủ khác và không bao giờ làm mất thư đã nhận.", "Gửi ra ngoài kể cả khi bên kia đang bận.", "Gom thư thành hội thoại, lọc rác, tìm kiếm được khi gõ không dấu.", "Thư mới tự hiện, không cần tải lại trang."],
    naive: [
      ["Làm hết trong kết nối SMTP", "Bên gửi phải chờ, thư dồn là nghẽn cửa", "Cất thư thô, xếp hàng, để worker làm sau"],
      ["Trả 250 rồi mới ghi", "Mất điện là mất thư ở cả hai bên", "Ghi tệp và hàng đợi xong mới trả 250"],
      ["Nhận mọi thư rồi báo lỗi sau", "Thư trả về bay tới địa chỉ giả mạo, mình thành nguồn spam", "Trả `550` ngay ở `RCPT TO`"],
      ["Gom hội thoại theo tiêu đề", "Hai việc khác nhau cùng tên bị trộn", "Dùng `Message-ID`, `In-Reply-To`, `References`"],
      ["Mỗi người nhận một bản tệp", "200 người tốn 714 MB", "Tên tệp là SHA-256, đếm lượt tham chiếu"],
    ],
    flow: [
      ["Thư vào", ["Kiểm người nhận, từ chối chuyển tiếp", "Ghi thư thô, `XADD mail:in`, trả `250`", "Worker phân tích, chấm điểm rác, `INSERT`", "`XACK`, rồi báo trình duyệt qua Redis và SSE"]],
      ["Thư ra", ["API ghi một dòng `outbound` cho mỗi người nhận ngoài", "Worker lấy dòng bằng `SKIP LOCKED`, tra MX, gửi", "2xx là `sent`, 4xx là `deferred`, 5xx là `bounced`", "Bị trả thì đặt thư báo vào hộp người gửi"]],
    ],
    why: [
      ["Hàng đợi sau cửa SMTP", "Nhận đều tay dù phía sau đang ngừng", "Thư hiện chậm hơn một chút; hàng đợi phải bền"],
      ["Mỗi người nhận một dòng thư", "Tự đánh dấu, tự xóa, đọc nhanh", "Thư gửi 200 người là 200 lần ghi"],
      ["Tệp đặt tên theo nội dung", "Tiết kiệm 99,5% chỗ trong phép đo", "Phải đếm tham chiếu mới dám xóa"],
      ["Chia bảng theo `user_id`", "Mở hộp thư chỉ chạm một phân vùng", "Câu hỏi xuyên người dùng phải quét tất cả"],
      ["SSE thay vì WebSocket", "HTTP thường, qua proxy dễ, đủ cho báo tin một chiều", "Trình duyệt không gửi ngược lại được trên đường đó"],
    ],
    fail: [["Ghi tệp hoặc Redis lỗi khi nhận thư", "Trả `451`, bên gửi giữ thư và gửi lại sau"], ["Worker chết giữa chừng", "Sau 60 giây worker khác lấy mục; `UNIQUE (user_id, dedup_key)` chặn bản trùng"], ["Máy chủ bên kia bận", "Hoãn và thử lại thưa dần, tối đa 6 lần rồi trả thư"], ["Worker chết khi đang gửi ra", "Dòng kẹt ở `sending` quá 2 phút được đưa về `deferred`"], ["Tài khoản bị chiếm để gửi spam", "Quá 30 người nhận mỗi phút thì trả `429`"]],
    terms: [["SMTP", "giao thức các máy chủ thư dùng để đưa thư cho nhau"], ["MX", "bản ghi DNS cho biết máy chủ nào nhận thư của một tên miền"], ["Bounce", "thư hệ thống báo cho người viết rằng thư không tới nơi"], ["Relay", "nhận thư rồi chuyển hộ sang tên miền khác; cửa mở cho mọi người thì thành nguồn spam"], ["SSE", "kết nối HTTP mở lâu để máy chủ đẩy tin xuống trình duyệt"]],
    remember: ["`250` là lời nhận trách nhiệm: cất xong mới nói.", "4xx thì giữ lại và thử thưa dần, 5xx thì trả thư ngay.", "Hàng đợi tách cửa vào khỏi phần nặng.", "Làm lại được thì phải có khóa chống trùng.", "Dòng thư riêng cho từng người, nội dung nặng dùng chung.", "Hội thoại gom theo mã thư, không theo tiêu đề."],
    qa: [
      ["Cửa trả `250` rồi máy chết trước khi worker đọc. Thư mất không?", "Không, thư thô đã trên đĩa và mục nằm trong stream. Nhưng Redis phải bật `appendonly`, nếu không mất stream là mất thư."],
      ["Vì sao thời gian thử lại tăng gấp đôi?", "Bên kia thường đang quá tải. Chờ dài dần giúp nó hồi, và một máy hỏng lâu không ngốn hết công sức của hàng đợi."],
      ["Vì sao chỉ mục hội thoại tách theo người dùng?", "Hai người có thể nhận cùng một thư nhưng thuộc hai chuỗi khác nhau. Tách ra thì mỗi hộp thư tự nhất quán và cùng nằm trong phân vùng của người đó."],
      ["Câu truy vấn nào phải chạm mọi phân vùng?", "Câu không có `user_id`, ví dụ tìm mọi người đã nhận một thư. Nên đi đường khác, như thống kê riêng."],
      ["Bỏ giới hạn gửi thì ai chịu thiệt?", "Mọi người dùng. Các nhà cung cấp khác sẽ chặn cả tên miền vì một tài khoản bị chiếm."],
    ],
  },
};
