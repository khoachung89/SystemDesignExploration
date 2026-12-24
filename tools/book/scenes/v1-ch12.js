const chat = (at, n, extra) => ({ k: "api", at, n, ...extra });
const SCENE = {
  id: "v1-ch12", vol: 1, ch: 12, title: "Chat system", vi: "Hệ thống chat", folder: "vol1/ch12-chat-system",
  one: "Mỗi người giữ một WebSocket tới một server. Tin được **lưu kèm số thứ tự** rồi phát qua kênh riêng của người nhận; ai lỡ thì **lấy bù theo số**.",
  search: "Step-by-step animation in Vietnamese of a chat system: WebSocket servers, Redis pub/sub between servers and per-conversation sequence numbers. Shows why naive routing loses messages, how retries stay unique, and how clients catch up after a crash.",
  comps: [
    { n: "nginx", k: "lb", on: ["ng"], role: "`/api` chia đều cho mọi server. `/ws/chat-2` thì đưa tới **đúng** chat-2.", miss: "Thiếu nó: client phải biết địa chỉ thật của từng server." },
    { n: "Server chat", k: "api", on: ["c1", "c2", "c1b", "any"], role: "Giữ các kết nối đang mở, nhận tin, lưu tin, đẩy tin xuống. API HTTP của nó cũng chọn server cho client.", miss: "Một server chết: client của nó tự nối sang server khác." },
    { n: "Redis", k: "cache", on: ["rd"], role: "Cấp số thứ tự tin, chuyển tin giữa các server, nhớ ai đang online và server nào còn sống.", miss: "Thiếu nó: tin không sang được server khác, nhưng tin đã lưu vẫn còn." },
    { n: "PostgreSQL", k: "db", on: ["pg"], role: "Giữ tin nhắn lâu dài. Có tin ở đây rồi mới được báo là đã gửi.", miss: "Thiếu nó: ai vắng mặt lúc tin tới là mất tin." },
  ],
  boards: {
    intro: { cols: 4, items: {
      an: { k: "phone", at: [1, 1], n: "An" }, c1: chat([2, 1], "chat-1", { sub: "giữ kết nối của An" }), c2: chat([3, 1], "chat-2", { sub: "giữ kết nối của Bình" }), b: { k: "phone", at: [4, 1], n: "Bình" },
      say: { w: "note", at: [3, 2, 2, 1], t: "Kết nối sống lâu và **gắn chặt** với một server. Tin cho người ở server khác thì đi đường nào?", c: "warn", hide: true },
    } },
    poll: { cols: 1, items: { tl: { w: "time", at: [1, 1], title: "Bình hỏi server mỗi 5 giây một lần", label: "Trục thời gian", from: 0, to: 20, ticks: ["0 giây", "5", "10", "15", "20"], lanes: ["Bình hỏi: có tin mới không?", "An gửi tin", "Bình đợi"], marks: [], spans: [] }, say: { w: "note", at: [1, 2], t: "Hỏi thưa thì tin tới muộn, hỏi dày thì phần lớn câu trả lời là **không có gì**.", c: "bad", hide: true } } },
    lost: { cols: 4, items: {
      an: { k: "phone", at: [1, 1], n: "An" }, c1: chat([2, 1], "chat-1", { sub: "chỉ biết kết nối của mình", v: "đang giữ: An" }), c2: chat([3, 1], "chat-2", { v: "đang giữ: Bình" }), b: { k: "phone", at: [4, 1], n: "Bình", v: "chưa thấy gì" },
      say: { w: "note", at: [3, 2, 2, 1], t: "Hai người đều online, vậy mà tin **không tới**.", c: "bad", hide: true },
    } },
    clock: { cols: 4, items: {
      an: { k: "phone", at: [1, 1], n: "An" }, b: { k: "phone", at: [1, 2], n: "Bình" },
      c1: chat([2, 1], "chat-1", { sub: "đồng hồ đúng" }), c2: chat([2, 2], "chat-2", { sub: "đồng hồ chậm 200 ms" }),
      tb: { w: "table", at: [3, 1, 2, 2], title: "Cuộc trò chuyện, xếp theo giờ máy", cols: ["Giờ ghi", "Tin"], rows: [["", "chưa có tin"]] },
    } },
    dup: { cols: 4, items: {
      an: { k: "phone", at: [1, 1], n: "An", sub: "mạng chập chờn" }, c1: chat([2, 1], "chat-1", { sub: "tự sinh mã cho tin" }),
      tb: { w: "table", at: [3, 1, 2, 1], title: "Tin đã lưu", cols: ["Mã", "Tin"], rows: [["", "chưa có tin"]] },
    } },
    conn: { cols: 4, items: {
      b: { k: "phone", at: [1, 1, 1, 2], n: "Bình", sub: "vừa mở app" }, ng: { k: "lb", at: [2, 1, 1, 2], n: "nginx" },
      any: chat([3, 1], "Server bất kỳ", { sub: "trả lời HTTP" }), c2: chat([3, 2], "chat-2", { v: "48 kết nối" }),
      rd: { w: "table", at: [4, 1, 1, 2], title: "Redis", cols: ["Server", "Kết nối"], rows: [["chat-1", "52"], ["chat-2", "48"]] },
    } },
    herd: { cols: 2, items: {
      l: { w: "bars", at: [1, 1], title: "Chỉ nhìn nhịp tim: 200 client vào cùng lúc", rows: [["server thứ nhất", 80, "160", "bad"], ["server thứ hai", 20, "40", "off"]] },
      r: { w: "bars", at: [2, 1], title: "Cộng thêm assigned: 300 client vào cùng lúc", rows: [["server thứ nhất", 49, "147", "ok"], ["server thứ hai", 51, "153", "ok"]] },
    } },
    main: { cols: 5, items: {
      an: { k: "phone", at: [1, 2], n: "An", sub: "ở chat-1", v: "đã thấy tới 41" }, c1: chat([2, 2], "chat-1", { sub: "nghe kênh u:1" }),
      rd: { k: "cache", at: [3, 1], n: "Redis", sub: "số thứ tự, kênh", v: "seq:1 = 41" }, pg: { k: "db", at: [3, 3], n: "PostgreSQL", v: "tin cuối: 41" },
      c2: chat([4, 2], "chat-2", { sub: "nghe kênh u:2" }), b: { k: "phone", at: [5, 2], n: "Bình", sub: "ở chat-2", v: "đã thấy tới 41" },
    } },
    group: { cols: 5, items: {
      an: { k: "phone", at: [1, 2], n: "An", sub: "gửi vào nhóm" }, c1: chat([2, 2], "chat-1", { sub: "giữ An và Chi" }),
      ch: { w: "cells", at: [3, 1, 1, 3], title: "Kênh Redis", rows: [{ l: "u:1 (An)", c: [""] }, { l: "u:2 (Bình)", c: [""] }, { l: "u:3 (Chi)", c: [""] }, { l: "u:4 (Dũng)", c: [""] }] },
      c2: chat([4, 3], "chat-2", { sub: "giữ Bình và Dũng" }), c1b: chat([4, 1], "chat-1", { sub: "vẫn là server trên" }),
      chi: { k: "phone", at: [5, 1], n: "Chi" }, b: { k: "phone", at: [5, 2], n: "Bình" }, d: { k: "phone", at: [5, 3], n: "Dũng" },
    } },
    seen: { cols: 4, items: {
      b: { k: "phone", at: [1, 1], n: "Bình", v: "2 tin chưa đọc" }, c2: chat([2, 1], "chat-2"),
      ms: { w: "cells", at: [3, 1, 2, 1], title: "Bình đã đọc tới đâu", rows: [{ l: "last_read_seq = 40", c: [["38", "ok"], ["39", "ok"], ["40", "ok"], ["41", "warn"], ["42", "warn"]] }] },
      an: { k: "phone", at: [1, 2], n: "An", sub: "mở app ở hai tab", v: "online" }, c1: chat([2, 2], "chat-1"),
      pr: { w: "cells", at: [3, 2, 2, 1], title: "Redis: pconn của An", rows: [{ l: "kết nối đang mở, tự hết hạn sau 30 giây", c: ["tab 1", "tab 2"] }] },
    } },
    stop: { cols: 4, items: {
      cl: { k: "client", at: [1, 1, 1, 2], n: "52 client", sub: "đang ở chat-2", v: "đã nối" },
      c1: chat([2, 1], "chat-1", { v: "48 kết nối", load: 48 }), c2: chat([2, 2], "chat-2", { v: "52 kết nối", load: 52 }),
      rd: { w: "table", at: [3, 1, 2, 2], title: "Redis: servers còn sống", cols: ["Server", "Nhịp tim"], rows: [["chat-1", "mỗi 2 giây"], ["chat-2", "mỗi 2 giây"]] },
    } },
    kill: { cols: 1, items: { tl: { w: "time", at: [1, 1], title: "chat-2 bị kill -9 ở giây thứ 5", label: "Trục thời gian", from: 0, to: 40, ticks: ["0 giây", "10", "20", "30", "40"], lanes: ["Nhịp tim của chat-2", "Discovery còn chỉ tới chat-2", "Client nối lại", "Người ở chat-2 còn hiện online"], marks: [{ at: 0.6, t: "", lane: 0 }, { at: 2, t: "", lane: 0 }, { at: 4, t: "", lane: 0 }], spans: [] }, say: { w: "note", at: [1, 2], t: "Không ai phải dọn tay: **mọi dấu vết đều có hạn dùng**.", c: "ok", hide: true } } },
    end: { cols: 2, items: {
      n1: { w: "note", at: [1, 1], t: "**Lưu rồi mới phát.** Đường phát nhanh được phép làm rơi tin, vì tin đã nằm trong PostgreSQL.", c: "ok" },
      n2: { w: "note", at: [2, 1], t: "**Mỗi tin một số.** Nhớ số cuối đã thấy là đủ để xếp thứ tự, lấy bù và đếm chưa đọc.", c: "go" },
    } },
  },
  steps: [
    { p: 0, b: "intro", h: "Nhắn một câu, người kia phải thấy ngay", t: "Không mất tin, không trùng tin, đúng thứ tự. Người vừa mất mạng quay lại phải thấy đủ những gì đã lỡ.", flows: [
      { f: "an", to: "c1", m: "chào" }, { f: "c1", to: "c2", m: "chuyển thế nào?", c: "warn" }, { f: "c2", to: "b", m: "chào", c: "ok" }] },
    { p: 0, b: "intro", h: "Cái khó: kết nối gắn với đúng một server", t: "2 triệu người online, mỗi máy giữ khoảng 50.000 kết nối, vậy cần khoảng 40 máy. Hai người nhắn nhau thường ở **hai máy khác nhau**.", set: { c1: { v: "~50.000 kết nối", load: 90 }, c2: { v: "~50.000 kết nối", load: 90 }, say: { hide: false } } },

    { p: 1, b: "poll", h: "Ý đầu tiên: cứ vài giây hỏi server một lần", t: "HTTP quen thuộc, dễ làm. An gửi ở giây thứ 6, nhưng Bình chỉ biết ở lần hỏi kế tiếp, giây thứ 10.", set: { tl: { marks: [{ at: 0.3, t: "", c: "off" }, { at: 5, t: "", c: "off" }, { at: 10, t: "", c: "ok" }, { at: 15, t: "", c: "off" }, { at: 19.7, t: "", c: "off" }, { at: 6, t: "A", lane: 1 }], spans: [{ a: 6, b: 10, t: "trễ 4 giây", c: "bad", lane: 2 }] }, say: { hide: false } } },
    { p: 1, b: "lost", h: "Đổi sang WebSocket, rồi thêm server thứ hai", t: "Giờ server đẩy tin xuống được ngay. Nhưng chat-1 chỉ biết những kết nối của chính nó.", flows: [
      { f: "an", to: "c1", m: "gửi Bình: chào" }, { f: "c1", to: "c1", m: "tìm Bình", c: "warn", note: "Trong bộ nhớ của chat-1 không có kết nối nào của Bình.", set: { c1: { v: "không thấy Bình", s: "hot" } } },
      { f: "c1", to: "c2", m: "Bình ở đâu?", x: true, c: "bad", set: { say: { hide: false } } }] },
    { p: 1, b: "clock", h: "Xếp tin theo giờ máy thì câu trả lời đứng trước câu hỏi", t: "Hai server lệch nhau 200 ms. Bình trả lời sau An 100 ms, nhưng tin của Bình lại mang giờ sớm hơn.", flows: [
      { f: "an", to: "c1", m: "Đi ăn không?" }, { f: "c1", to: "tb", m: "ghi 10:00:00,300", set: { tb: { rows: [["10:00:00,300", "An: Đi ăn không?"]] } } },
      { f: "b", to: "c2", m: "Đi!", note: "Thật ra là 10:00:00,400." }, { f: "c2", to: "tb", m: "ghi 10:00:00,200", c: "bad", set: { tb: { rows: [["10:00:00,200", "Bình: Đi!"], ["10:00:00,300", "An: Đi ăn không?"]], hl: { 0: "bad" } } } }] },
    { p: 1, b: "dup", h: "Mạng rớt lúc chờ trả lời, gửi lại là trùng tin", t: "An không biết tin đã tới hay chưa nên gửi lại. Server tự sinh mã mới cho mỗi lần nhận, thành hai tin.", flows: [
      { f: "an", to: "c1", m: "chào" }, { f: "c1", to: "tb", m: "lưu", set: { tb: { rows: [["901", "chào"]] } } }, { f: "c1", to: "an", m: "đã nhận", x: true, c: "bad", note: "Câu trả lời rớt giữa đường." },
      { f: "an", to: "c1", m: "chào (gửi lại)", c: "warn" }, { f: "c1", to: "tb", m: "lưu lần nữa", c: "bad", set: { tb: { rows: [["901", "chào"], ["902", "chào"]], hl: { 1: "bad" } } } }] },

    { p: 2, b: "conn", h: "Hỏi trước: tôi nên nối vào server nào?", t: "Mỗi server ghi nhịp tim vào Redis 2 giây một lần. Client hỏi bằng HTTP thường, và được chỉ tới server **ít tải nhất**.", flows: [
      { f: "b", to: "ng", m: "GET /api/connect" }, { f: "ng", to: "any", m: "máy nào cũng được" },
      { f: "any", to: "rd", m: "HGETALL servers", c: "alt", note: "Server nào im quá 6 giây thì coi như đã chết.", set: { rd: { hl: { 1: "ok" } } } },
      { f: "any", to: "ng", m: "chat-2", c: "ok", note: "Kèm đường dẫn `/ws/chat-2`." }, { f: "ng", to: "b", m: "chat-2", c: "ok", set: { b: { v: "sẽ vào chat-2" } } }] },
    { p: 2, b: "conn", h: "Mở kết nối tới đúng server đó", t: "Từ đây kết nối nằm yên ở chat-2. Server này xin nghe kênh riêng của Bình trên Redis, xong rồi mới chào.", flows: [
      { f: "b", to: "ng", m: "WebSocket /ws/chat-2" }, { f: "ng", to: "c2", m: "đúng chat-2" },
      { f: "c2", to: "rd", m: "SUBSCRIBE u:2", c: "alt", note: "Đợi Redis xác nhận, để tin tới ngay sau đó không bị lọt.", set: { c2: { v: "49 kết nối, nghe u:2" } } },
      { f: "c2", to: "ng", m: "hello", c: "ok" }, { f: "ng", to: "b", m: "hello", c: "ok", set: { b: { v: "đang ở chat-2", s: "good" }, rd: { rows: [["chat-1", "52"], ["chat-2", "49"]] } } }] },
    { p: 2, b: "herd", h: "Nhịp tim có thể cũ tới 2 giây", t: "Hàng trăm người vào cùng lúc đều thấy một server đang rảnh và dồn hết vào đó. Redis đếm thêm **số người vừa được chỉ tới** trong 3 giây qua để chia đều." },
    { p: 2, b: "main", h: "Gửi tin: lấy số, lưu, rồi mới báo đã gửi", t: "An kèm một mã `cid` do máy An tự tạo. Khi An nhận được ack thì tin đã nằm trong PostgreSQL, không thể mất.", flows: [
      { f: "an", to: "c1", m: "chào, cid a-123" }, { f: "c1", to: "pg", m: "đã có a-123 chưa?", c: "alt" },
      { f: "c1", to: "rd", m: "INCR seq:1", note: "Mỗi cuộc trò chuyện có dãy số riêng.", set: { rd: { v: "seq:1 = 42" } } },
      { f: "c1", to: "pg", m: "INSERT tin 42", c: "alt", set: { pg: { v: "tin cuối: 42" } } }, { f: "c1", to: "an", m: "ack 42", c: "ok", set: { an: { v: "đã gửi, số 42" } } }] },
    { p: 2, b: "main", h: "Phát tin vào kênh của người nhận", t: "chat-1 không cần biết Bình ở đâu. Server nào đang giữ Bình thì đã nghe sẵn kênh `u:2`.", flows: [
      { f: "c1", to: "rd", m: "PUBLISH u:2", note: "Phát thêm vào `u:1` cho các tab khác của An." }, { f: "rd", to: "c2", m: "tin 42" }, { f: "c2", to: "b", m: "tin 42", c: "ok", note: "Đo thật: khoảng 40 ms qua hai server.", set: { b: { v: "đã thấy tới 42", s: "good" } } }] },
    { p: 2, b: "main", h: "Hai người gửi cùng lúc vẫn có thứ tự", t: "Hai server cùng xin số. `INCR` là thao tác nguyên tử nên không bao giờ cấp trùng, và ai cũng xếp theo số, không theo giờ.", flows: [
      { f: "c1", to: "rd", m: "INCR seq:1" }, { f: "c2", to: "rd", m: "INCR seq:1", w: true, set: { rd: { v: "seq:1 = 44" } } },
      { f: "rd", to: "c1", m: "43", c: "ok", set: { c1: { v: "tin của An: 43" } } }, { f: "rd", to: "c2", m: "44", c: "ok", w: true, set: { c2: { v: "tin của Bình: 44" } } },
      { f: "c1", to: "pg", m: "INSERT 43", c: "alt" }, { f: "c2", to: "pg", m: "INSERT 44", c: "alt", w: true, set: { pg: { v: "tin cuối: 44" }, an: { v: "đã thấy tới 44" }, b: { v: "đã thấy tới 44" } } }] },
    { p: 2, b: "group", h: "Tin nhóm: phát một lần cho mỗi thành viên", t: "Kênh theo **người**, không theo nhóm: ở 50 nhóm vẫn chỉ nghe một kênh. Đổi lại, nhóm 300 người là 300 lần phát cho mỗi tin.", flows: [
      { f: "an", to: "c1", m: "Họp lúc 3 giờ" }, { f: "c1", to: "ch", m: "PUBLISH", n: 4, set: { ch: { rows: [{ l: "u:1 (An)", c: ["tin"] }, { l: "u:2 (Bình)", c: ["tin"] }, { l: "u:3 (Chi)", c: ["tin"] }, { l: "u:4 (Dũng)", c: ["tin"] }] } } },
      { f: "ch", to: "c1b", m: "u:1, u:3" }, { f: "ch", to: "c2", m: "u:2, u:4", w: true },
      { f: "c1b", to: "chi", m: "tin", c: "ok" }, { f: "c2", to: "b", m: "tin", c: "ok", w: true }, { f: "c2", to: "d", m: "tin", c: "ok", w: true }] },
    { p: 2, b: "seen", h: "Đã xem chỉ là một con số", t: "Bình đọc tới tin nào thì lưu số đó. Số chưa đọc = 42 − 40 = 2, không phải đếm từng tin.", flows: [
      { f: "b", to: "c2", m: "đã đọc tới 42" }, { f: "c2", to: "ms", m: "last_read_seq = 42", c: "alt", set: { ms: { rows: [{ l: "last_read_seq = 42", c: ["38", "39", "40", "41", "42"].map((x) => [x, "ok"]) }] }, b: { v: "0 tin chưa đọc" } } },
      { f: "c2", to: "an", m: "Bình đã xem", c: "ok" }], keep: ["ms"] },
    { p: 2, b: "seen", h: "Online đếm theo kết nối, không theo người", t: "An đóng một tab thì vẫn online. Hết kết nối mới là offline. Còn **đang gõ** thì chỉ phát đi, không lưu, mất cũng không sao.", flows: [
      { f: "an", to: "c1", m: "đóng tab 2", c: "warn" }, { f: "c1", to: "pr", m: "bớt 1 kết nối", c: "alt", note: "Còn 1 kết nối nên chưa báo offline.", set: { pr: { rows: [{ l: "kết nối đang mở, tự hết hạn sau 30 giây", c: ["tab 1", ""] }] }, an: { v: "vẫn online", s: "good" } } }] },

    { p: 3, b: "main", h: "Ack bị rớt, An gửi lại, vẫn chỉ một tin", t: "Lần gửi lại mang **cùng cid**. PostgreSQL chặn trùng theo cuộc trò chuyện, người gửi và cid.", set: { an: { v: "chờ ack của a-124" }, rd: { v: "seq:1 = 45" }, pg: { v: "tin cuối: 45" } }, flows: [
      { f: "c1", to: "an", m: "ack 45", x: true, c: "bad" }, { f: "an", to: "c1", m: "gửi lại, cid a-124", c: "warn" }, { f: "c1", to: "pg", m: "đã có a-124 chưa?", c: "alt" },
      { f: "pg", to: "c1", m: "có rồi, số 45", c: "ok", set: { c1: { v: "không lưu, không phát lại" } } }, { f: "c1", to: "an", m: "ack 45, duplicate", c: "ok", set: { an: { v: "đã gửi, số 45", s: "good" } } }] },
    { p: 3, b: "main", reset: true, h: "Bình mất mạng: tin rơi ở đường phát", t: "Redis pub/sub không giữ tin cho ai vắng mặt. Nhưng tin đã lưu trước khi phát, nên chỉ rơi bản chép.", set: { b: { v: "mất mạng, thấy tới 41", s: "off" } }, flows: [
      { f: "an", to: "c1", m: "3 tin", n: 3 }, { f: "c1", to: "pg", m: "lưu 42, 43, 44", c: "alt", n: 3, set: { pg: { v: "tin cuối: 44" }, rd: { v: "seq:1 = 44" }, an: { v: "đã gửi tới 44" } } },
      { f: "c1", to: "rd", m: "PUBLISH u:2", n: 3 }, { f: "rd", to: "c2", m: "không ai nghe u:2", x: true, c: "bad", note: "Bình đã rời đi nên chat-2 bỏ nghe kênh này." }] },
    { p: 3, b: "main", h: "Nối lại rồi hỏi: sau số 41 còn gì?", t: "Client nhớ số cuối đã thấy của mỗi cuộc trò chuyện. Một câu hỏi là lấy đủ phần lỡ, trùng thì bỏ theo số.", set: { b: { v: "đã nối lại, thấy tới 41", s: "" } }, flows: [
      { f: "b", to: "c2", m: "messages?after=41" }, { f: "c2", to: "pg", m: "tin có số > 41", c: "alt" }, { f: "pg", to: "c2", m: "42, 43, 44", c: "alt", n: 3 },
      { f: "c2", to: "b", m: "3 tin bù", c: "ok", n: 3, set: { b: { v: "đã thấy tới 44", s: "good" } } }] },
    { p: 3, b: "stop", h: "Tắt server có báo trước", t: "chat-2 xóa tên mình khỏi danh sách, rồi đóng mọi kết nối với mã 1012. Đo thật: 52 client sang chat-1 trong khoảng 1 giây.", flows: [
      { f: "c2", to: "rd", m: "xóa chat-2", c: "warn", set: { rd: { rows: [["chat-1", "mỗi 2 giây"], ["chat-2", "đã rời đi"]], hl: { 1: "warn" } } } },
      { f: "c2", to: "cl", m: "đóng, mã 1012", c: "warn", n: 5, set: { c2: { s: "off", v: "0 kết nối", load: 0 }, cl: { v: "hỏi lại chỗ nối ngay" } } },
      { f: "cl", to: "c1", m: "nối lại, lấy bù", c: "ok", n: 5, set: { c1: { v: "100 kết nối", load: 100 }, cl: { sub: "đã sang chat-1", v: "đã nối", s: "good" } } }] },
    { p: 3, b: "kill", h: "Server chết đột ngột, không kịp báo ai", t: "Client thấy đứt kết nối thì chờ 0,3 giây, 0,6 giây, 1,2 giây... **có cộng ngẫu nhiên** để không cùng ùa vào. Nhịp tim và online tự hết hạn.", set: { say: { hide: false }, tl: { marks: [{ at: 0.6, t: "", lane: 0 }, { at: 2, t: "", lane: 0 }, { at: 4, t: "", lane: 0 }, { at: 5, t: "X", c: "bad", lane: 0 }], spans: [{ a: 0, b: 10, t: "tới giây 10", c: "warn", lane: 1 }, { a: 5, b: 12, t: "thử lại", c: "go", lane: 2 }, { a: 0, b: 34, t: "tối đa 30 giây sau lần ping cuối", c: "warn", lane: 3 }] } } },

    { p: 4, b: "end", h: "Điều cần giữ lại", t: "Hệ thống có hai đường: đường **nhanh** để thấy ngay, đường **chắc** để không bao giờ mất. Số thứ tự nối hai đường lại." },
  ],
  book: {
    nums: [["~50.000", "kết nối mỗi server chat giữ được theo ước lượng"], ["2 giây, 6 giây", "nhịp tim của server, và thời gian im lặng để coi là chết"], ["30 giây", "trạng thái online tự hết hạn nếu không ping"], ["N lần", "số lần phát cho một tin trong nhóm N người"]],
    ask: ["Chat 1-1 và chat nhóm, tin tới gần như tức thì.", "Không mất tin, không trùng tin dù mạng chập chờn.", "Thứ tự rõ ràng trong mỗi cuộc trò chuyện.", "Người vừa nối lại lấy bù đúng phần đã lỡ.", "Có online, đang gõ, đã xem.", "Tắt một server thì người dùng tự sang server khác."],
    naive: [
      ["Cứ vài giây hỏi server một lần", "Tin tới muộn, phần lớn lượt hỏi là thừa", "WebSocket: server chủ động đẩy xuống"],
      ["Server chỉ tìm người nhận trong bộ nhớ của mình", "Người nhận ở server khác không nhận được tin", "Mỗi người một kênh Redis `u:<uid>`"],
      ["Xếp tin theo giờ máy", "Đồng hồ lệch vài ms là đảo thứ tự", "Số `seq` tăng dần cho từng cuộc trò chuyện"],
      ["Server tự sinh mã tin", "Mạng rớt, gửi lại thành hai tin", "Client tạo `cid`, cơ sở dữ liệu chặn trùng"],
      ["Tin vào pub/sub để giao tin", "Ai đang mất mạng là mất tin", "Lưu trước, phát sau, lấy bù theo `seq`"],
    ],
    flow: [
      ["Kết nối", ["`GET /api/connect`, server bất kỳ trả lời", "Chọn server ít tải nhất theo nhịp tim cộng `assigned`", "Mở `/ws/chat-2`, nginx đưa tới đúng server", "Server nghe kênh `u:<uid>`, đợi xác nhận rồi gửi `hello`"]],
      ["Gửi tin", ["Client gửi kèm `cid`", "Server kiểm tra `cid` đã có chưa", "Lấy số bằng `INCR seq:<conv>`", "Lưu vào PostgreSQL rồi trả ack", "Phát vào kênh của từng thành viên"]],
      ["Lấy bù", ["Kết nối đứt, chờ có ngẫu nhiên rồi hỏi lại chỗ nối", "Gửi lại mọi tin chưa có ack với cùng `cid`", "Hỏi `after=<seq cuối>` cho mỗi cuộc trò chuyện", "Gộp theo `seq`, bỏ trùng"]],
    ],
    why: [
      ["Client hỏi trước nên nối vào đâu", "Chia theo tải thật, client biết mình ở server nào", "Thêm một lượt hỏi trước khi kết nối"],
      ["Kênh theo người, không theo nhóm", "Ở bao nhiêu nhóm cũng chỉ nghe một kênh", "Tin nhóm N người là N lần phát"],
      ["`seq` riêng cho từng cuộc trò chuyện", "Xếp thứ tự, lấy bù và đếm chưa đọc bằng một con số", "Mỗi tin thêm một lượt hỏi Redis"],
      ["Pub/sub không lưu tin", "Nhanh và đơn giản", "Phải có đường lấy bù từ PostgreSQL"],
      ["Đang gõ không lưu", "Rẻ nhất có thể", "Có thể mất, và không sao"],
    ],
    fail: [["Ack bị rớt", "Client gửi lại cùng `cid`, server trả số cũ với `duplicate=true`"], ["Người nhận mất mạng", "Nối lại rồi lấy bù theo `seq` cuối đã thấy"], ["Server tắt có báo trước", "Rời danh sách, đóng với mã 1012, client nối sang server khác ngay"], ["Server chết đột ngột", "Client chờ lùi dần rồi nối lại; discovery thôi chỉ tới nó sau 6 giây"], ["Redis mất khóa `seq`", "Lấy số lớn nhất trong PostgreSQL đặt lại, số không đi lùi"], ["Redis chết hẳn", "Mất đường chuyển tin giữa các server; tin đã lưu vẫn còn, client lấy bù khi Redis trở lại"]],
    fixed: ["Client chỉ gửi lại tin gõ **lúc đang mất mạng**. Tin đã gửi đi mà mạng rớt trước khi có ack thì không bao giờ được gửi lại, dù server đã sẵn sàng chống trùng.", "Giữ mọi tin trong hàng chờ cho tới khi có ack; nối lại thì gửi lại tất cả với cùng `cid`.", "Đã mở trang chat thật trong Chrome với một server giả, cho rớt một tin trước khi lưu và một ack sau khi lưu: code cũ mất một tin, code mới lưu đủ hai tin và không trùng. Chưa chạy với server Rust thật.", "Gửi đi chưa phải là đã tới. Chỉ ack mới cho phép quên một tin."],
    terms: [["WebSocket", "kết nối hai chiều mở lâu dài, server gửi xuống được bất cứ lúc nào"], ["Pub/sub", "gửi vào kênh, ai đang nghe thì nhận; không ai nghe thì tin mất"], ["Presence", "trạng thái online hay offline"], ["Discovery", "tìm xem server nào còn sống và nên nối vào đâu"], ["Backoff có jitter", "chờ lâu dần giữa các lần thử, cộng thời gian ngẫu nhiên"]],
    remember: ["**Lưu rồi mới phát.** Ack nghĩa là tin đã an toàn.", "Mỗi cuộc trò chuyện một dãy số, không dùng giờ máy.", "`cid` do client tạo để gửi lại không thành hai tin.", "Mỗi người một kênh, server nào giữ họ thì nghe.", "Số kết nối quyết định số máy, không phải số tin mỗi giây.", "Nối lại phải chờ ngẫu nhiên, để không cùng ùa vào."],
    qa: [
      ["Vì sao HTTP chia đều được mà WebSocket phải tới đúng server?", "Mỗi request HTTP tự đủ thông tin, máy nào xử lý cũng được. WebSocket là một kết nối sống, nằm trong bộ nhớ của đúng một máy."],
      ["Pub/sub làm rơi tin mà vì sao hệ thống không mất tin?", "Tin đã nằm trong PostgreSQL trước khi phát. Client nối lại, hỏi các tin sau số cuối đã thấy là có đủ."],
      ["Vì sao không dùng một dãy số cho toàn hệ thống?", "Chỉ cần thứ tự trong từng cuộc trò chuyện. Một dãy chung thành điểm nghẽn, và khiến không tính được số chưa đọc bằng phép trừ."],
      ["Người ở 200 nhóm: kênh theo người hay theo nhóm?", "Theo người: 1 kênh phải nghe, nhưng tin nhóm phát N lần. Theo nhóm: nghe 200 kênh, mỗi tin phát một lần. Nhóm rất đông nên dùng kênh theo nhóm."],
      ["Server bị kill -9, trạng thái online sai bao lâu?", "Tối đa 30 giây kể từ lần ping cuối, khi khóa `pconn` tự hết hạn."],
    ],
  },
};
