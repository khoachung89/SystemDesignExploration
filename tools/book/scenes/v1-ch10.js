const SCENE = {
  id: "v1-ch10", vol: 1, ch: 10, title: "Notification system", vi: "Hệ thống thông báo", folder: "vol1/ch10-notification-system",
  one: "API chỉ **ghi lại rồi xếp hàng**; worker gửi dần qua từng kênh, lỗi thì thử lại, và mỗi tin mang một khóa để không tới hai lần.",
  search: "Step-by-step animation in Vietnamese of a notification system for push, SMS and email: an API that queues, workers that send, retries with backoff and jitter, rate limits and a dead letter queue. Shows how a crash in the middle of sending still delivers each message once.",
  comps: [
    { n: "Dịch vụ gọi", k: "api", on: ["o", "l", "svc"], role: "Chỉ báo sự kiện gì, cho ai, kèm một khóa chống trùng. Không biết có bao nhiêu kênh.", miss: "Quên gửi khóa thì gọi lại là thành tin mới." },
    { n: "Notification API", k: "api", on: ["n", "api"], role: "Lọc người nhận, dựng nội dung, ghi nhật ký, xếp vào hàng đợi rồi trả lời `202` ngay.", miss: "Thiếu nó: mỗi dịch vụ tự gọi nhà cung cấp và tự xử lý lỗi." },
    { n: "Hàng đợi theo kênh", k: "queue", on: ["q1", "q2", "q3", "st", "q"], role: "Redis Stream `nq:push`, `nq:sms`, `nq:email`. Giữ tin tới khi worker báo **đã xong**.", miss: "Thiếu nó: cổng SMS sập là kéo cả push và email đứng theo." },
    { n: "Worker", k: "worker", on: ["w1", "w2"], role: "Lấy tin, gọi nhà cung cấp, ghi kết quả; tự quyết định thử lại, bỏ hay chuyển sang hàng đợi lỗi.", miss: "Thiếu nó: tin nằm mãi trong hàng đợi." },
    { n: "PostgreSQL", k: "db", on: ["pg", "row"], role: "Trạng thái từng tin và dòng thời gian. Unique index chặn yêu cầu bị gửi lại.", miss: "Thiếu nó: không ai trả lời được “sao tôi không nhận được tin”." },
    { n: "Bộ đếm tốc độ", k: "cache", on: ["rl"], role: "Đếm số tin gửi trong giây này, dùng chung cho mọi worker.", miss: "Thiếu nó: bị nhà cung cấp trả 429 liên tục." },
  ],
  boards: {
    need: { cols: 3, items: {
      o: { k: "api", at: [1, 1], n: "Dịch vụ đơn hàng" }, l: { k: "api", at: [1, 2], n: "Dịch vụ đăng nhập" },
      n: { k: "bell", at: [2, 1, 1, 2], n: "Hệ thống thông báo" },
      p: { k: "phone", at: [3, 1], n: "Máy của An", v: "0 tin" }, m: { k: "mail", at: [3, 2], n: "Email của An", v: "0 tin" },
    } },
    direct: { cols: 4, items: {
      c: { k: "client", at: [1, 1, 1, 2], n: "Khách đặt hàng" }, o: { k: "api", at: [2, 1, 1, 2], n: "Dịch vụ đơn hàng" },
      s1: { k: "ext", at: [3, 1], n: "Cổng push" }, s2: { k: "ext", at: [3, 2], n: "Cổng email" },
      p: { k: "phone", at: [4, 1], n: "Điện thoại", v: "0 tin" }, m: { k: "mail", at: [4, 2], n: "Hộp thư", v: "0 tin" },
    } },
    main: { cols: 5, items: {
      svc: { k: "api", at: [1, 1, 1, 3], n: "Dịch vụ đơn hàng" }, api: { k: "api", at: [2, 1], n: "Notification API" }, pg: { k: "db", at: [2, 3], n: "PostgreSQL" },
      q1: { k: "queue", at: [3, 1], n: "nq:push", v: "0 tin" }, q2: { k: "queue", at: [3, 2], n: "nq:email", v: "0 tin" }, q3: { k: "queue", at: [3, 3], n: "nq:sms", v: "0 tin" },
      w1: { k: "worker", at: [4, 1, 1, 3], n: "Worker ×2" },
      s1: { k: "ext", at: [5, 1], n: "Cổng push" }, s2: { k: "ext", at: [5, 2], n: "Cổng email" }, s3: { k: "ext", at: [5, 3], n: "Cổng SMS" },
    } },
    fan: { cols: 3, items: {
      api: { k: "api", at: [1, 1], n: "Notification API", sub: "xét từng người × từng kênh" },
      tb: { w: "table", at: [2, 1, 2, 1], title: "Nhật ký tin", cols: ["Sự kiện", "Người, kênh", "Kết quả"], rows: [["đơn đã gửi", "An: 2 push, 1 email", ""], ["quảng cáo", "Dũng: push", ""], ["mã đăng nhập", "Dũng: SMS", ""], ["quảng cáo thứ 3", "Emily: push", ""], ["mã đăng nhập", "Bình: SMS", ""]] },
    } },
    send: { cols: 4, items: {
      st: { w: "cells", at: [1, 1, 1, 2], title: "nq:push", rows: [{ l: "đang chờ", c: ["42"] }, { l: "đã giao, chưa xong", c: [""] }] },
      w1: { k: "worker", at: [2, 1], n: "worker-1" }, w2: { k: "worker", at: [2, 2], n: "worker-2" },
      pr: { k: "ext", at: [3, 1], n: "Cổng push", v: "" }, row: { w: "table", at: [4, 2], title: "Tin 42 (Postgres)", cols: ["Trạng thái", "Lần thử"], rows: [["queued", "0"]] },
      ph: { k: "phone", at: [4, 1], n: "Điện thoại An", v: "0 tin" },
    } },
    codes: { cols: 1, items: { tb: { w: "table", at: [1, 1], title: "Nhà cung cấp trả lời gì, ta làm gì", cols: ["Trả về", "Nghĩa là", "Làm gì"], rows: [["2xx", "đã nhận", "sent, chờ báo đã tới máy"], ["5xx, quá 3 giây", "họ đang lỗi", "thử lại, chờ lâu dần"], ["429", "mình gửi quá nhanh", "chờ, không tính là một lần lỗi"], ["410", "người dùng đã gỡ app", "tắt token, lần sau không gửi"], ["4xx khác", "yêu cầu của mình sai", "bỏ, thử lại cũng vậy"]] } } },
    wait: { cols: 2, items: {
      tl: { w: "time", at: [1, 1, 2, 1], title: "Một tin lỗi 5 lần liên tiếp", label: "Các lần thử", from: 0, to: 8, ticks: ["0 giây", "2", "4", "6", "8 giây"], lanes: ["Chọn ngẫu nhiên trong khoảng này (giây)", "Lần thử"], spans: [], marks: [{ at: .1, t: "1", lane: 1, c: "bad" }] },
      ch: { w: "line", at: [1, 2], title: "Lượt thử lại trong mỗi 50 ms", series: [{ t: "không rải", c: "bad", pts: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1000, 0, 0] }, { t: "rải ngẫu nhiên", c: "ok", pts: [0, 0, 0, 0, 0, 200, 200, 200, 200, 200, 0, 0, 0] }], max: 1000, hide: true },
      say: { w: "note", at: [2, 2], t: "Mức trần 0,5 giây: 1.000 tin rải đều trong 250 ms cuối, tức 5 nhịp 50 ms, mỗi nhịp **200** thay vì **1.000**.", c: "ok", hide: true },
    } },
    delay: { cols: 4, items: {
      w1: { k: "worker", at: [1, 1], n: "worker-1", v: "tin 42 vừa lỗi" }, w2: { k: "worker", at: [1, 2], n: "worker-2", v: "quét mỗi 250 ms" },
      z: { w: "table", at: [2, 1, 2, 2], title: "nq:delayed", cols: ["Tin", "Tới hạn", "Vì sao"], rows: [["email:57", "10:05:00", "hẹn giờ"], ["", "", ""]] },
      q: { k: "queue", at: [4, 1, 1, 2], n: "nq:push", v: "0 tin" },
    } },
    rate: { cols: 4, items: {
      w1: { k: "worker", at: [1, 1], n: "worker-1" }, w2: { k: "worker", at: [1, 2], n: "worker-2" },
      rl: { k: "cache", at: [2, 1, 1, 2], n: "Bộ đếm tốc độ", v: "chưa bật", s: "off" },
      s1: { k: "ext", at: [3, 1, 1, 2], n: "Cổng push", sub: "nhận 5 tin mỗi giây" },
      b: { w: "bars", at: [4, 1, 1, 2], title: "Số lần bị 429 khi gửi 50 tin", rows: [["không tự giới hạn", 1, ""], ["tự giới hạn 5/giây", 1, ""]] },
    } },
    end: { cols: 1, items: {
      t: { w: "table", at: [1, 1], title: "Ba chốt chống gửi hai lần", cols: ["Chốt", "Chặn chuyện gì"], rows: [["Đầu vào: unique index theo khóa của bên gọi", "dịch vụ gọi API hai lần"], ["Ở giữa: chỉ nhận dòng đang chờ, xong mới XACK", "hàng đợi giao lại một tin đã xong"], ["Đầu ra: Idempotency-Key gửi nhà cung cấp", "worker chết khi vừa gửi xong"]] },
      n: { w: "note", at: [1, 2], t: "**Ít nhất một lần, cộng chống trùng ở cả hai đầu.** Không có “đúng một lần” qua mạng.", c: "ok" },
    } },
  },
  steps: [
    { p: 0, b: "need", h: "Một sự kiện, nhiều tin, nhiều kênh", t: "Dịch vụ đơn hàng chỉ nói “đơn đã gửi”. An có hai điện thoại và một email, nên một sự kiện thành ba tin.", flows: [
      { f: "o", to: "n", m: "order_shipped, An" }, { f: "n", to: "p", m: "2 push", n: 2, c: "ok", set: { p: { v: "2 push, mỗi máy một tin" } } }, { f: "n", to: "m", m: "1 email", c: "ok", w: true, set: { m: { v: "1 email" } } }] },
    { p: 0, b: "need", h: "Mất tin thì không được, lặp tin cũng không", t: "Mã đăng nhập phải tới. Quảng cáo thì phải tôn trọng người đã tắt. Mà cổng push, SMS, email là của người khác: có lúc chậm, có lúc sập.", flows: [
      { f: "l", to: "n", m: "otp_login, An" }, { f: "n", to: "p", m: "SMS mã đăng nhập", c: "ok", set: { p: { v: "2 push, 1 SMS" } } }] },

    { p: 1, b: "direct", h: "Ý đầu tiên: gọi thẳng nhà cung cấp", t: "Khách đặt hàng, dịch vụ đơn hàng gọi luôn cổng push và cổng email rồi mới trả lời. Ngày đẹp trời thì chạy tốt.", flows: [
      { f: "c", to: "o", m: "đặt hàng" }, { f: "o", to: "s1", m: "gửi push" }, { f: "s1", to: "p", m: "push", c: "ok", set: { p: { v: "1 tin" } } }, { f: "o", to: "s2", m: "gửi email" }, { f: "s2", to: "m", m: "email", c: "ok", set: { m: { v: "1 tin" } } }, { f: "o", to: "c", m: "đã đặt", c: "ok" }] },
    { p: 1, b: "direct", h: "Cổng email chậm, khách đặt hàng cũng phải đợi", t: "Đơn đã lưu xong mà trang vẫn quay. Một việc phụ của người khác giữ chân việc chính của mình.", reset: true, set: { s2: { s: "down", v: "không trả lời" } }, flows: [
      { f: "c", to: "o", m: "đặt hàng" }, { f: "o", to: "s1", m: "gửi push" }, { f: "s1", to: "p", m: "push", c: "ok", set: { p: { v: "1 tin" } } }, { f: "o", to: "s2", m: "gửi email", x: true, c: "bad", set: { o: { v: "đang chờ email", s: "hot" } } }, { f: "o", to: "c", m: "lỗi, hết giờ", c: "bad", note: "Khách tưởng đơn chưa đặt được.", set: { c: { v: "bấm lại lần nữa" } } }] },
    { p: 1, b: "direct", h: "Thử lại từ đầu thì khách nhận hai tin", t: "Dịch vụ chạy lại cả đoạn code: push đã gửi rồi vẫn gửi thêm. Không ai nhớ tin nào đã xong, tin nào chưa.", flows: [
      { f: "c", to: "o", m: "đặt hàng lần nữa", c: "warn" }, { f: "o", to: "s1", m: "gửi push", c: "warn" }, { f: "s1", to: "p", m: "push thứ hai", c: "bad", set: { p: { v: "2 tin giống nhau", s: "hot" } } }, { f: "o", to: "s2", m: "gửi email", x: true, c: "bad", note: "Còn email thì vẫn mất.", set: { m: { v: "0 tin", s: "warn" } } }] },

    { p: 2, b: "main", h: "API ghi lại, xếp hàng, rồi trả lời ngay", t: "Mỗi kênh một hàng đợi. API không gọi nhà cung cấp nào, nên họ nhanh hay chậm cũng không ảnh hưởng tới khách.", flows: [
      { f: "svc", to: "api", m: "POST /api/notify" }, { f: "api", to: "pg", m: "INSERT 3 tin", note: "Nội dung dựng luôn lúc này: thử lại vẫn đúng câu chữ cũ.", set: { pg: { v: "3 tin: queued" } } },
      { f: "api", to: "q1", m: "XADD", n: 2, c: "alt", set: { q1: { v: "2 tin" } } }, { f: "api", to: "q2", m: "XADD", c: "alt", w: true, set: { q2: { v: "1 tin" } } }, { f: "api", to: "svc", m: "202 đã nhận", c: "ok" }] },
    { p: 2, b: "fan", h: "Trước khi xếp hàng: có nên gửi không?", t: "Xét lần lượt: người dùng có tắt loại này không, có địa chỉ không, còn trong giới hạn mỗi giờ không. Tin bị giữ vẫn được ghi lại lý do.", flows: [
      { f: "api", to: "tb", m: "đủ điều kiện", c: "ok", set: { tb: { rows: [["đơn đã gửi", "An: 2 push, 1 email", "xếp hàng 3 tin"], ["quảng cáo", "Dũng: push", ""], ["mã đăng nhập", "Dũng: SMS", ""], ["quảng cáo thứ 3", "Emily: push", ""], ["mã đăng nhập", "Bình: SMS", ""]], hl: { 0: "ok" } } } },
      { f: "api", to: "tb", m: "đã tắt quảng cáo", c: "warn", note: "Nhưng mã đăng nhập thuộc loại bảo mật, không tắt được.", set: { tb: { rows: [["đơn đã gửi", "An: 2 push, 1 email", "xếp hàng 3 tin"], ["quảng cáo", "Dũng: push", "giữ: đã tắt"], ["mã đăng nhập", "Dũng: SMS", "xếp hàng"], ["quảng cáo thứ 3", "Emily: push", ""], ["mã đăng nhập", "Bình: SMS", ""]], hl: { 0: "ok", 1: "warn", 2: "ok" } } } },
      { f: "api", to: "tb", m: "quá 2 quảng cáo/giờ", c: "warn", set: { tb: { rows: [["đơn đã gửi", "An: 2 push, 1 email", "xếp hàng 3 tin"], ["quảng cáo", "Dũng: push", "giữ: đã tắt"], ["mã đăng nhập", "Dũng: SMS", "xếp hàng"], ["quảng cáo thứ 3", "Emily: push", "giữ: quá giới hạn"], ["mã đăng nhập", "Bình: SMS", ""]], hl: { 0: "ok", 1: "warn", 2: "ok", 3: "warn" } } } },
      { f: "api", to: "tb", m: "không có số điện thoại", c: "warn", set: { tb: { rows: [["đơn đã gửi", "An: 2 push, 1 email", "xếp hàng 3 tin"], ["quảng cáo", "Dũng: push", "giữ: đã tắt"], ["mã đăng nhập", "Dũng: SMS", "xếp hàng"], ["quảng cáo thứ 3", "Emily: push", "giữ: quá giới hạn"], ["mã đăng nhập", "Bình: SMS", "giữ: không có số"]], hl: { 0: "ok", 1: "warn", 2: "ok", 3: "warn", 4: "warn" } } } }] },
    { p: 2, b: "send", h: "Worker nhận tin, gửi, rồi mới báo xong", t: "Hàng đợi chưa xóa tin khi giao. Nó chuyển sang ngăn “đã giao, chưa xong” và chờ worker gọi `XACK`.", flows: [
      { f: "st", to: "w1", m: "tin 42", set: { st: { rows: [{ l: "đang chờ", c: [""] }, { l: "đã giao, chưa xong", c: [["42", "warn"]] }] } } }, { f: "w1", to: "row", m: "nhận dòng này", note: "Chỉ nhận nếu dòng còn đang chờ; tin đã xong thì bỏ qua.", set: { row: { rows: [["sending", "1"]] } } },
      { f: "w1", to: "pr", m: "gửi, khóa n-42" }, { f: "pr", to: "ph", m: "push", c: "ok", set: { ph: { v: "1 tin", s: "good" } } }, { f: "pr", to: "w1", m: "202 đã nhận", c: "ok" }, { f: "w1", to: "row", m: "sent", c: "ok", set: { row: { rows: [["sent", "1"]] } } },
      { f: "w1", to: "st", m: "XACK", c: "ok", set: { st: { rows: [{ l: "đang chờ", c: [""] }, { l: "đã giao, chưa xong", c: [""] }] } } }] },
    { p: 2, b: "send", h: "Đã gửi, đã tới, đã mở là ba chuyện khác nhau", t: "`sent` chỉ là nhà cung cấp đã nhận. Tin tới máy thì họ gọi ngược về API; người dùng mở thì app báo.", flows: [
      { f: "ph", to: "pr", m: "đã tới máy", c: "ok" }, { f: "pr", to: "row", m: "gọi ngược: delivered", c: "ok", set: { row: { rows: [["delivered", "1"]] } } }, { f: "ph", to: "row", m: "người dùng mở", c: "alt", set: { row: { rows: [["opened", "1"]] } } }] },
    { p: 2, b: "codes", h: "Lỗi có nhiều loại, đừng thử lại tất cả", t: "Chỉ thử lại khi lần sau có cơ may khác đi. Sai số điện thoại thì gửi mười lần vẫn sai.", set: { tb: { hl: { 1: "warn", 2: "warn", 3: "bad", 4: "bad" } } } },
    { p: 2, b: "wait", h: "Mỗi lần thử lại chờ lâu gấp đôi", t: "Mức trần là 0,5 rồi 1, 2, 4 giây. Giờ thật được chọn ngẫu nhiên trong nửa trên của mức đó. Lần thứ 5 vẫn lỗi thì thôi.", set: { tl: { spans: [{ a: .35, b: .6, t: "", c: "warn" }, { a: 1, b: 1.5, t: "", c: "warn" }, { a: 2.3, b: 3.3, t: "1 tới 2", c: "warn" }, { a: 4.9, b: 6.9, t: "2 tới 4", c: "warn" }], marks: [{ at: .1, t: "1", lane: 1, c: "bad" }, { at: .5, t: "2", lane: 1, c: "bad" }, { at: 1.3, t: "3", lane: 1, c: "bad" }, { at: 2.9, t: "4", lane: 1, c: "bad" }, { at: 5.9, t: "5", lane: 1, c: "bad" }] } } },
    { p: 2, b: "wait", h: "Vì sao phải ngẫu nhiên?", t: "1.000 tin lỗi cùng lúc mà chờ y như nhau thì sẽ quay lại **cùng một lúc**, đánh sập nơi vừa hồi. Rải ra (jitter) thì mỗi nhịp chỉ còn khoảng 200.", set: { ch: { hide: false }, say: { hide: false } } },
    { p: 2, b: "delay", h: "Tin phải chờ nằm ở một ngăn riêng", t: "Thử lại và hẹn giờ là một việc: gửi vào lúc khác. Cả hai vào `nq:delayed`, tới giờ thì được đưa trở lại hàng đợi chính.", flows: [
      { f: "w1", to: "z", m: "42, chờ 0,4 giây", c: "warn", set: { z: { rows: [["push:42", "10:00:00,4", "thử lại"], ["email:57", "10:05:00", "hẹn giờ"]], hl: { 0: "warn" } }, w1: { v: "làm tin khác" } } },
      { f: "w2", to: "z", m: "có gì tới hạn?", note: "Lấy ra và đưa vào hàng đợi trong một Lua script, hai worker không chuyển trùng." }, { f: "z", to: "q", m: "push:42 tới giờ", c: "ok", set: { q: { v: "1 tin", s: "good" }, z: { rows: [["email:57", "10:05:00", "hẹn giờ"], ["", "", ""]], hl: {} } } }] },
    { p: 2, b: "rate", h: "Gửi quá nhanh thì chỉ nhận toàn 429", t: "Cổng push nhận 5 tin mỗi giây. 50 tin mà cứ gửi hết sức thì hơn 300 cuộc gọi là vô ích.", flows: [
      { f: "w1", to: "s1", m: "gửi", n: 9, c: "warn" }, { f: "w2", to: "s1", m: "gửi", n: 9, c: "warn", w: true, set: { s1: { v: "chỉ qua được 5", s: "hot" } } }, { f: "s1", to: "w1", m: "429", n: 7, c: "bad" }, { f: "s1", to: "w2", m: "429", n: 7, c: "bad", w: true, set: { b: { rows: [["không tự giới hạn", 100, "306", "bad"], ["tự giới hạn 5/giây", 1, ""]] } } }] },
    { p: 2, b: "rate", h: "Tự đếm trước khi gửi, dùng chung một bộ đếm", t: "Mọi worker xin chỗ trong giây này. Hết chỗ thì chờ sang giây sau. Thời gian xong gần như cũ, mà bớt được hơn 90% cuộc gọi hỏng.", set: { rl: { v: "giây này: 0/5", s: "" }, s1: { v: "", s: "" } }, flows: [
      { f: "w1", to: "rl", m: "xin 1 chỗ", set: { rl: { v: "giây này: 5/5" } } }, { f: "rl", to: "w1", m: "được", c: "ok" }, { f: "w1", to: "s1", m: "gửi", c: "ok", set: { s1: { v: "5 tin mỗi giây", s: "good" } } },
      { f: "w2", to: "rl", m: "xin 1 chỗ" }, { f: "rl", to: "w2", m: "hết, chờ giây sau", c: "warn", note: "Vẫn còn 26 lần 429 vì hai bên chia giây khác nhau.", set: { b: { rows: [["không tự giới hạn", 100, "306", "bad"], ["tự giới hạn 5/giây", 8, "26", "ok"]] } } }] },

    { p: 3, b: "main", h: "Cổng SMS sập: chỉ SMS đứng lại", t: "Push và email có hàng đợi riêng nên vẫn đi. Tin SMS thử đủ 5 lần, khoảng 5 giây, rồi vào hàng đợi lỗi `dlq:sms` chờ người xem.", reset: true, set: { q1: { v: "2 tin" }, q2: { v: "1 tin" }, q3: { v: "1 tin" }, s3: { s: "down", v: "không trả lời" } }, flows: [
      { f: "q1", to: "w1", m: "2 tin", w: true, set: { q1: { v: "0 tin" } } }, { f: "q2", to: "w1", m: "1 tin", w: true, set: { q2: { v: "0 tin" } } }, { f: "q3", to: "w1", m: "1 tin", w: true, set: { q3: { v: "đang thử lại" } } },
      { f: "w1", to: "s1", m: "push", n: 2, c: "ok" }, { f: "w1", to: "s2", m: "email", c: "ok", w: true }, { f: "w1", to: "s3", m: "SMS, 5 lần", c: "bad", x: true, w: true }, { f: "w1", to: "q3", m: "hết lượt, vào dlq:sms", c: "warn", note: "Sửa xong cổng thì bấm “Gửi lại”. Riêng mã đăng nhập đã quá 5 phút thì đừng gửi nữa.", set: { q3: { v: "dlq:sms: 1 tin", s: "warn" } } }] },
    { p: 3, b: "send", h: "Worker chết khi vừa gửi xong", t: "Trường hợp xấu nhất: tin đã tới điện thoại, nhưng worker chết trước khi ghi `sent` và trước khi `XACK`. Không ai biết là đã xong.", reset: true, flows: [
      { f: "st", to: "w1", m: "tin 42", set: { st: { rows: [{ l: "đang chờ", c: [""] }, { l: "đã giao, chưa xong", c: [["42", "warn"]] }] }, row: { rows: [["sending", "1"]] } } }, { f: "w1", to: "pr", m: "gửi, khóa n-42", set: { pr: { v: "nhớ khóa n-42" } } },
      { f: "pr", to: "ph", m: "push", c: "ok", set: { ph: { v: "1 tin", s: "good" } } }, { f: "pr", to: "w1", m: "202", x: true, c: "bad", set: { w1: { s: "down", v: "đã chết" } } }] },
    { p: 3, b: "send", h: "Máy khác nhặt lại, nhà cung cấp nhận ra khóa cũ", t: "Tin nằm im quá 30 giây thì worker-2 lấy lại và gửi lần hai. Khóa vẫn là `n-42`, nên điện thoại **không rung thêm lần nào**.", flows: [
      { f: "st", to: "w2", m: "XAUTOCLAIM: tin 42", c: "warn" }, { f: "w2", to: "row", m: "kẹt sending quá 25 giây", c: "warn", note: "Coi như chủ cũ đã chết, được phép nhận lại.", set: { row: { rows: [["sending", "2"]] } } },
      { f: "w2", to: "pr", m: "gửi, khóa n-42" }, { f: "pr", to: "w2", m: "đã nhận trước đó", c: "ok", note: "Trả lại kết quả cũ, không gửi nữa." }, { f: "w2", to: "row", m: "sent", c: "ok", set: { row: { rows: [["sent", "2"]] } } }, { f: "w2", to: "st", m: "XACK", c: "ok", set: { st: { rows: [{ l: "đang chờ", c: [""] }, { l: "đã giao, chưa xong", c: [""] }] } } }] },
    { p: 3, b: "main", h: "Dịch vụ gọi API hai lần vì tưởng lần đầu hỏng", t: "Bên gọi gửi kèm `idempotency_key`. Postgres có unique index trên khóa, người, kênh và địa chỉ, nên lần hai không tạo thêm tin nào.", reset: true, set: { pg: { v: "3 tin, khóa don-881" } }, flows: [
      { f: "svc", to: "api", m: "lại khóa don-881", c: "warn" }, { f: "api", to: "pg", m: "INSERT 3 tin", c: "warn", note: "`ON CONFLICT DO NOTHING`: cả ba đều đã có.", set: { pg: { v: "vẫn 3 tin", s: "good" } } }, { f: "api", to: "svc", m: "202, đều là duplicate", c: "ok", note: "Không có gì được xếp thêm vào hàng đợi." }] },

    { p: 4, b: "end", h: "Điều cần giữ lại", t: "Nhận nhanh, gửi sau. Mỗi chỗ có thể lặp thì đặt một chốt nhận ra tin cũ." },
  ],
  book: {
    nums: [["115 và 1.200", "push mỗi giây: trung bình và lúc cao điểm, với 10 triệu tin mỗi ngày"], ["5 lần", "thử tối đa trước khi vào hàng đợi lỗi"], ["30 giây", "tin nằm im bao lâu thì worker khác được lấy lại"], ["306 còn 26", "số lần bị 429 khi gửi 50 tin, trước và sau khi tự giới hạn"], ["70 ký tự", "một đoạn SMS tiếng Việt có dấu, so với 160 khi không dấu"]],
    ask: ["Một API chung cho push, SMS và email.", "Nhà cung cấp chậm hay sập thì tin vẫn tới, và không tới hai lần.", "Tôn trọng cài đặt của người dùng, trừ tin bảo mật.", "Không spam: giới hạn số tin mỗi giờ.", "Trả lời được: đã gửi, đã tới, đã mở chưa."],
    naive: [
      ["Dịch vụ gọi thẳng nhà cung cấp", "Họ chậm thì khách của mình cũng phải đợi", "Ghi lại, xếp hàng, trả 202; worker gửi sau"],
      ["Lỗi thì chạy lại từ đầu", "Tin đã gửi lại gửi thêm lần nữa", "Theo dõi từng tin, thử lại đúng tin hỏng"],
      ["Một hàng đợi cho mọi kênh", "SMS tắc kéo push và email đứng theo", "Mỗi kênh một hàng đợi"],
      ["Thử lại ngay, thử mãi", "Nghìn tin quay lại cùng lúc, đánh sập nơi vừa hồi", "Chờ gấp đôi, rải ngẫu nhiên, tối đa 5 lần"],
      ["Coi 429 là lỗi thường", "27 trong 50 tin rơi vào hàng đợi lỗi dù không ai hỏng", "Chờ theo `Retry-After`, không tính lượt, và tự giới hạn"],
    ],
    flow: [
      ["Nhận yêu cầu", ["Kiểm tra sự kiện và biến của mẫu", "Với mỗi người và kênh: đã tắt? có địa chỉ? còn trong giới hạn giờ?", "Dựng nội dung theo ngôn ngữ", "INSERT, trùng khóa thì là `duplicate`", "XADD vào hàng đợi của kênh, trả `202`"]],
      ["Gửi một tin", ["Worker đọc hàng đợi, tối đa chờ 1 giây", "Đổi dòng sang `sending`, chỉ khi nó đang chờ", "Xin chỗ trong giới hạn tốc độ", "Gọi nhà cung cấp kèm `Idempotency-Key: n-<id>`, chờ tối đa 3 giây", "Ghi kết quả, rồi mới XACK"]],
      ["Thử lại", ["Tính giờ chờ: gấp đôi mỗi lần, rải trong nửa trên", "Đưa vào `nq:delayed`", "Mỗi 250 ms worker quét, tin tới hạn trở lại hàng đợi", "Hỏng lần thứ 5 thì vào `dlq:<kênh>`"]],
    ],
    why: [
      ["API trả 202 trước khi gửi", "Không phụ thuộc nhà cung cấp", "Bên gọi phải xem trạng thái sau, không biết kết quả ngay"],
      ["Mỗi kênh một hàng đợi", "Kênh hỏng không lan, tăng worker theo từng kênh", "Nhiều thứ phải theo dõi hơn"],
      ["XACK sau khi xong", "Worker chết thì tin không mất", "Có thể gửi lại, nên cần chống trùng"],
      ["Dựng nội dung lúc xếp hàng", "Thử lại vẫn đúng câu chữ ban đầu", "Sửa mẫu không áp dụng cho tin đang chờ"],
      ["Tự giới hạn tốc độ", "Bớt cuộc gọi hỏng, không bị khóa tài khoản", "Thêm một bộ đếm chung ở Redis"],
    ],
    fail: [["Cổng SMS sập", "Thử 5 lần trong khoảng 5 giây, vào `dlq:sms`; push và email không ảnh hưởng"], ["Worker chết giữa chừng", "Sau 30 giây worker khác lấy lại; khóa `n-<id>` chặn gửi trùng"], ["Người dùng gỡ app", "Nhà cung cấp trả 410, tắt token đó"], ["Bên gọi gọi lại", "Unique index nhận ra, trả `duplicate`"], ["Nhà cung cấp không nhận khóa chống trùng", "Chấp nhận đôi khi trùng, hoặc chọn nhiều nhất một lần cho loại tin đó"]],
    terms: [["Idempotency key", "mã kèm theo yêu cầu, để làm lại nhiều lần cũng chỉ tính một"], ["Consumer group", "nhóm worker chia nhau một stream, mỗi tin giao cho một worker"], ["XACK", "lệnh báo đã xử lý xong một tin của Redis Stream"], ["XAUTOCLAIM", "lấy lại các tin đã giao mà lâu không ai báo xong"], ["Jitter", "phần ngẫu nhiên thêm vào thời gian chờ để không dồn cùng lúc"], ["Dead letter queue", "nơi chứa tin đã hết lượt thử, chờ người xem"]],
    remember: ["Nhận nhanh, gửi sau: trả `202` rồi để hàng đợi lo.", "Báo xong **sau** khi làm xong, không phải lúc nhận.", "Ít nhất một lần + chống trùng = người dùng thấy đúng một lần.", "Thử lại phải có trần, có ngẫu nhiên, có chỗ dừng.", "429 là mình nhanh quá, không phải tin hỏng.", "Tin không gửi cũng phải ghi lại lý do."],
    qa: [
      ["Vì sao XACK đặt sau khi gửi?", "XACK trước mà worker chết thì tin biến mất, không ai biết. XACK sau thì tệ nhất là gửi lại, và đã có khóa chống trùng."],
      ["Gửi quảng cáo cho 10 triệu người mà không làm chậm mã đăng nhập?", "Tách hàng đợi theo mức ưu tiên, worker riêng cho tin bảo mật, và cho quảng cáo chạy với giới hạn tốc độ riêng."],
      ["Mã đăng nhập nằm trong hàng đợi lỗi 10 phút, có gửi lại không?", "Không. Mã hết hạn sau 5 phút, gửi lại chỉ gây rối. Tin loại này nên có hạn dùng."],
      ["Báo `delivered` tới trước khi worker ghi `sent` thì sao?", "API chỉ cập nhật dòng đang ở `sent`, nên báo cáo đó bị bỏ và tin đứng ở `sent`. Muốn đủ thì lưu báo cáo lại để đối chiếu sau."],
      ["Vì sao không tin báo cáo gọi ngược ngay?", "Ai biết địa chỉ cũng gọi được. Hệ thật phải kiểm chữ ký của nhà cung cấp."],
    ],
  },
};
