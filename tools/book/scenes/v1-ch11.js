const SCENE = {
  id: "v1-ch11", vol: 1, ch: 11, title: "News feed", vi: "Bảng tin", folder: "vol1/ch11-news-feed",
  one: "Lúc đăng, **đẩy id bài** vào feed có sẵn của người theo dõi. Riêng người quá nổi tiếng thì không đẩy, để người đọc **tự kéo** lúc mở app.",
  search: "Step-by-step animation in Vietnamese of a news feed system: fan-out on write, fan-out on read and the hybrid that handles celebrities. Shows feeds cached in Redis, background fanout workers, cursor paging and what happens when a worker dies.",
  comps: [
    { n: "Feed API", k: "api", on: ["api"], role: "Nhận bài, lưu, xếp việc rồi trả lời ngay. Khi đọc thì trộn các danh sách và lấy nội dung.", miss: "Không giữ trạng thái nên chết một máy, máy khác làm tiếp." },
    { n: "PostgreSQL", k: "db", on: ["pg"], role: "Nguồn sự thật: bài, người dùng, ai theo dõi ai.", miss: "Thiếu nó: mất Redis là mất luôn bài." },
    { n: "Redis: cache bài", k: "cache", on: ["ca", "ct"], role: "Giữ nội dung `post:<id>` và danh sách bài gần đây của từng tác giả `authored:<uid>`.", miss: "Thiếu nó: mỗi lần mở app phải hỏi PostgreSQL từng bài." },
    { n: "Redis: feed", k: "cache", on: ["fd"], role: "Danh sách id bài ghép sẵn cho từng người đang hoạt động, tối đa 200 id.", miss: "Thiếu nó: mở app là phải gom bài từ mọi người mình theo dõi." },
    { n: "Hàng đợi fanout:jobs", k: "queue", on: ["q"], role: "Giữ việc chép bài, để người đăng không phải chờ.", miss: "Thiếu nó: người nổi tiếng bấm Đăng rồi ngồi đợi hàng nghìn lần ghi." },
    { n: "Fanout worker", k: "worker", on: ["w1", "w2"], role: "Đọc việc, tra người theo dõi, chép id bài vào feed của họ. Thêm máy là chép nhanh hơn.", miss: "Thiếu nó: bài đã lưu nhưng không ai thấy." },
  ],
  boards: {
    intro: { cols: 3, items: {
      b: { k: "user", at: [1, 1], n: "Bình" }, c: { k: "user", at: [1, 2], n: "Chi" }, s: { k: "user", at: [1, 3], n: "Sao Hạng A", sub: "20.005 người theo dõi" },
      fd: { w: "cells", at: [2, 1, 1, 3], title: "Feed của An", rows: [{ l: "bài", c: ["", "", ""] }] },
      an: { k: "phone", at: [3, 2], n: "An", sub: "theo dõi cả ba" },
    } },
    load: { cols: 2, items: {
      l: { w: "bars", at: [1, 1], title: "Số việc mỗi giây", rows: [["Đọc feed", 5, "1.200", "go"], ["Đăng bài", 1, "120", "ok"], ["Ghi vào feed nếu chép hết", 100, "24.000", "warn"]] },
      n: { w: "note", at: [2, 1], t: "Đọc nhiều gấp **10 lần** đăng. Nên bỏ công lúc đăng để lúc đọc nhẹ.", c: "go" },
    } },
    pull: { cols: 4, items: {
      an: { k: "phone", at: [1, 1], n: "An", sub: "theo dõi 3 người" }, mai: { k: "phone", at: [1, 2], n: "Mai", sub: "theo dõi 505 người" },
      api: { k: "api", at: [2, 1, 1, 2], n: "Feed API", sub: "gom bài lúc đọc" },
      pg: { k: "db", at: [3, 1, 1, 2], n: "PostgreSQL", sub: "bài của từng tác giả", v: "rảnh", load: 5 },
      say: { w: "note", at: [4, 1, 1, 2], t: "Càng theo dõi nhiều người thì mở app càng chậm, **lần nào cũng vậy**.", c: "bad", hide: true },
    } },
    push: { cols: 4, items: {
      b: { k: "user", at: [1, 1], n: "Bình", sub: "3 người theo dõi" }, s: { k: "user", at: [1, 2], n: "Sao Hạng A", sub: "20.005 người theo dõi" },
      api: { k: "api", at: [2, 1, 1, 2], n: "Feed API", sub: "chép bài lúc đăng", v: "ghi 0 feed", load: 0 },
      fd: { w: "cells", at: [3, 1, 2, 1], title: "Feed của từng người", rows: [{ l: "An", c: ["510", "498", ""] }, { l: "Chi", c: ["509", "498", ""] }, { l: "Dũng", c: ["510", "", ""] }] },
      say: { w: "note", at: [3, 2, 2, 1], t: "Một lần bấm Đăng thành **20.005 lần ghi**, và người đăng ngồi chờ.", c: "bad", hide: true },
    } },
    post: { cols: 5, items: {
      b: { k: "phone", at: [1, 2], n: "Bình", sub: "3 người theo dõi" },
      api: { k: "api", at: [2, 2], n: "Feed API" },
      pg: { k: "db", at: [3, 1], n: "PostgreSQL", sub: "bài, quan hệ" }, ca: { k: "cache", at: [3, 2], n: "Cache bài", sub: "post, authored" }, q: { k: "queue", at: [3, 3], n: "fanout:jobs", v: "0 việc chờ" },
      w1: { k: "worker", at: [4, 2], n: "Worker 1" }, w2: { k: "worker", at: [4, 3], n: "Worker 2" },
      fd: { w: "cells", at: [5, 1, 1, 3], title: "Feed trong Redis", rows: [{ l: "feed:An", c: ["510", "498"] }, { l: "feed:Chi", c: ["509", "498"] }, { l: "feed:Dũng", c: ["", ""] }] },
    } },
    read: { cols: 4, items: {
      an: { k: "phone", at: [1, 2], n: "An", sub: "mở app" },
      api: { k: "api", at: [2, 2], n: "Feed API", sub: "gom, trộn, lấy 20 bài" },
      fd: { w: "cells", at: [3, 1, 2, 1], title: "feed:An", rows: [{ l: "đã ghép sẵn", c: ["511", "510", "498"] }] },
      au: { w: "cells", at: [3, 2, 2, 1], title: "authored:Sao", rows: [{ l: "bài của riêng Sao, chưa chép cho ai", c: [["512", "alt"], ["505", "alt"], ""] }] },
      ct: { k: "cache", at: [1, 3], n: "Cache bài", sub: "post:id, user:id" }, pg: { k: "db", at: [3, 3], n: "PostgreSQL", sub: "chỉ hỏi khi thiếu" },
    } },
    cmp: { cols: 1, items: { tb: { w: "table", at: [1, 1], title: "Đo thật: 5.000 bot đang hoạt động theo dõi Sao, Mai theo dõi 505 người", cols: ["Cách làm", "Sao đăng 1 bài", "Bot đọc feed (p50)", "Mai đọc feed (p50)"], rows: [["Push: chép hết", "5.000 lần ghi, ~200 ms", "1,9 ms", "~10 ms"], ["Pull: gom lúc đọc", "0 lần ghi", "2,5 ms", "~25 ms, kéo 506 người"], ["Hybrid: trộn hai cách", "0 lần ghi", "2,4 ms", "~10 ms"]] } } },
    page: { cols: 1, items: {
      f: { w: "cells", at: [1, 1], title: "Feed, mỗi trang 3 bài", rows: [{ l: "danh sách", c: [["9", "ok"], ["8", "ok"], ["7", "ok"], "6", "5", "4"] }] },
      r: { w: "cells", at: [1, 2], title: "Trang 2 nhận được", rows: [{ l: "theo số trang: bỏ qua 3 bài đầu", c: ["", "", ""] }, { l: "theo con trỏ: bài cũ hơn bài 7", c: ["", "", ""] }] },
    } },
    end: { cols: 2, items: {
      l: { w: "bars", at: [1, 1], title: "Việc phải làm khi Sao đăng 1 bài", rows: [["Push, 5.000 người đang hoạt động", 100, "5.000 lần ghi", "warn"], ["Hybrid", 1, "0 lần ghi", "ok"]] },
      n: { w: "note", at: [2, 1], t: "**Đẩy** cho người thường, **kéo** với người nổi tiếng. Feed chỉ là bản chép, mất thì dựng lại.", c: "ok" },
    } },
  },
  steps: [
    { p: 0, b: "intro", h: "Mở app là thấy bài mới của người mình theo dõi", t: "An theo dõi ba người. Hệ thống phải gom bài của họ thành **một** danh sách, bài mới nằm trên.", flows: [
      { f: "s", to: "fd", m: "bài 505", c: "alt", set: { fd: { rows: [{ l: "bài", c: [["505", "alt"], "", ""] }] } } },
      { f: "c", to: "fd", m: "bài 510", c: "ok", set: { fd: { rows: [{ l: "bài", c: [["510", "ok"], ["505", "alt"], ""] }] } } },
      { f: "b", to: "fd", m: "bài 511", set: { fd: { rows: [{ l: "bài", c: ["511", ["510", "ok"], ["505", "alt"]] }] } } },
      { f: "fd", to: "an", m: "20 bài mới nhất", note: "Phải đủ nhanh để cuộn mượt." }] },
    { p: 0, b: "load", h: "Câu hỏi khó: ghép bài vào feed lúc nào?", t: "Ước lượng cho 10 triệu người, mỗi người theo dõi 200 người. Có hai lúc để ghép: lúc **đăng**, hoặc lúc **đọc**. Rẻ đầu này thì đắt đầu kia." },

    { p: 1, b: "pull", h: "Ý đầu tiên: mở app thì mới đi gom", t: "Lúc đăng chỉ lưu bài. Khi An mở app, lấy bài mới của từng người An theo dõi rồi trộn lại. Với ba người thì quá ổn.", flows: [
      { f: "an", to: "api", m: "mở app" }, { f: "api", to: "pg", m: "bài của 3 người", n: 3, set: { pg: { v: "vài lần đọc", load: 12 } } }, { f: "api", to: "an", m: "xong ngay", c: "ok" }] },
    { p: 1, b: "pull", h: "Người theo dõi nhiều phải trả giá mỗi lần mở app", t: "Mai theo dõi 505 người. Mỗi lần mở là đọc 506 danh sách, tính cả của chính Mai, dù chẳng có bài nào mới.", flows: [
      { f: "mai", to: "api", m: "mở app" }, { f: "api", to: "pg", m: "bài của 506 người", n: 9, c: "bad", set: { pg: { v: "506 danh sách", load: 95, s: "hot" }, api: { v: "đang chờ gom đủ", s: "warn" } } },
      { f: "api", to: "mai", m: "chậm", c: "bad", note: "Đo thật: khoảng 25 ms, so với 10 ms khi feed đã ghép sẵn.", set: { say: { hide: false } } }] },
    { p: 1, b: "push", h: "Đảo lại: vừa đăng là chép ngay vào feed mọi người", t: "Bình đăng bài, server chép vào feed của ba người theo dõi. Lúc đọc chỉ còn mở **một** danh sách có sẵn.", flows: [
      { f: "b", to: "api", m: "đăng bài 511" }, { f: "api", to: "fd", m: "chép 511", n: 3, c: "ok", set: { api: { v: "ghi 3 feed", load: 5 }, fd: { rows: [{ l: "An", c: [["511", "ok"], "510", "498"] }, { l: "Chi", c: [["511", "ok"], "509", "498"] }, { l: "Dũng", c: [["511", "ok"], "510", ""] }] } } }, { f: "api", to: "b", m: "đã đăng", c: "ok" }] },
    { p: 1, b: "push", h: "Rồi một người nổi tiếng bấm Đăng", t: "Cùng đoạn code đó, giờ phải ghi cho hơn 20.000 người. Nhiều người trong số ấy cả tuần không mở app.", flows: [
      { f: "s", to: "api", m: "đăng bài 512" }, { f: "api", to: "fd", m: "chép 512", n: 9, c: "bad", note: "Mỗi người theo dõi là một lần ghi.", set: { api: { v: "đang ghi 20.005 feed", load: 100, s: "hot" }, fd: { rows: [{ l: "An", c: [["512", "bad"], "511", "510"] }, { l: "Chi", c: [["512", "bad"], "511", "509"] }, { l: "và 20.003 feed nữa", c: [["512", "bad"], ["512", "bad"], ["512", "bad"]] }] } } },
      { f: "api", to: "s", m: "vẫn đang chép...", x: true, c: "bad", set: { say: { hide: false } } }] },

    { p: 2, b: "post", h: "Đăng bài: lưu xong là trả lời, việc chép để sau", t: "API chỉ làm phần bắt buộc: lưu bài vào PostgreSQL. Việc chép vào feed được ghi thành một mẩu việc trong hàng đợi.", flows: [
      { f: "b", to: "api", m: "POST /api/posts", note: "Mỗi người tối đa 5 bài trong 10 giây." },
      { f: "api", to: "pg", m: "INSERT, id 511", c: "alt", set: { pg: { v: "có bài 511" } } },
      { f: "api", to: "ca", m: "post:511", c: "alt", note: "Nội dung vào cache, id vào `authored` của Bình.", set: { ca: { v: "có 511" } } },
      { f: "api", to: "q", m: "XADD bài 511", set: { q: { v: "1 việc chờ" } } },
      { f: "api", to: "b", m: "201", c: "ok", note: "Bình không phải đợi việc chép." }] },
    { p: 2, b: "post", h: "Worker chép id bài vào feed, chạy phía sau", t: "Feed chỉ chứa **id và thời điểm**, không chứa nội dung. Bình sửa bài thì chỉ sửa một chỗ.", flows: [
      { f: "q", to: "w1", m: "việc: bài 511", set: { q: { v: "0 việc chờ" }, w1: { v: "đang làm 511" } } },
      { f: "w1", to: "pg", m: "ai theo dõi Bình?", note: "Danh sách được cắt thành từng việc 1.000 người, nhiều worker cùng làm được." },
      { f: "w1", to: "fd", m: "ZADD 511", c: "ok", n: 2, set: { w1: { v: "đã ghi 2 feed" }, fd: { rows: [{ l: "feed:An", c: [["511", "ok"], "510"] }, { l: "feed:Chi", c: [["511", "ok"], "509"] }, { l: "feed:Dũng", c: ["", ""] }] } } }] },
    { p: 2, b: "post", h: "Ai lâu không mở app thì bỏ qua", t: "Feed không ai đọc 3 ngày thì hết hạn. Worker chỉ ghi vào feed **đang có**. Đây là chỗ cắt được nhiều công chép nhất.", flows: [
      { f: "w1", to: "fd", m: "EXISTS feed:Dũng? không", c: "warn", note: "Khi Dũng quay lại, feed được dựng lại từ PostgreSQL.", set: { w1: { v: "ghi 2, bỏ qua 1" }, fd: { rows: [{ l: "feed:An", c: ["511", "510"] }, { l: "feed:Chi", c: ["511", "509"] }, { l: "Dũng: bỏ qua", c: [["", "warn"], ["", "warn"]] }] } } }] },
    { p: 2, b: "post", h: "Người nổi tiếng: không chép cho ai cả", t: "Từ 1.000 người theo dõi trở lên thì coi là nổi tiếng. Bài chỉ nằm trong danh sách riêng của Sao, chờ người đọc tới kéo.", set: { b: { n: "Sao Hạng A", sub: "20.005 người theo dõi" }, w1: { v: "" } }, flows: [
      { f: "b", to: "api", m: "đăng bài 512" }, { f: "api", to: "ca", m: "authored:Sao + 512", c: "alt", set: { ca: { v: "Sao có 512" } } },
      { f: "api", to: "q", m: "XADD bài 512", set: { q: { v: "1 việc chờ" } } }, { f: "q", to: "w2", m: "việc: bài 512", set: { q: { v: "0 việc chờ" } } },
      { f: "w2", to: "w2", m: "20.005 ≥ 1.000", c: "ok", note: "Bỏ qua, không ghi vào feed nào.", set: { w2: { v: "ghi 0 feed", s: "good" } } }] },
    { p: 2, b: "read", h: "Đọc: feed có sẵn, cộng thêm vài danh sách phải kéo", t: "An theo dõi Bình, Chi và Sao. Bài của Bình và Chi đã nằm sẵn trong feed. Chỉ còn Sao là phải hỏi riêng.", flows: [
      { f: "an", to: "api", m: "GET /api/feed" }, { f: "fd", to: "api", m: "511, 510, 498", c: "ok" }, { f: "au", to: "api", m: "512, 505", c: "alt", note: "Nhiều người nổi tiếng thì hỏi gộp trong một lượt." },
      { f: "api", to: "api", m: "trộn, bỏ trùng", note: "Danh sách nào cũng đã xếp sẵn nên trộn rất nhanh.", set: { api: { v: "512 511 510 505 498" } } }] },
    { p: 2, b: "read", h: "Có id rồi mới lấy nội dung", t: "Nội dung bài và tên tác giả nằm ở cache riêng. Thiếu bài nào thì mới hỏi PostgreSQL bài đó.", flows: [
      { f: "api", to: "ct", m: "HGETALL post:512...", c: "alt" }, { f: "ct", to: "api", m: "nội dung, tên tác giả", c: "alt" },
      { f: "api", to: "an", m: "20 bài + con trỏ", c: "ok", set: { an: { v: "bài 512 nằm trên cùng", s: "good" } } }] },
    { p: 2, b: "page", h: "Trang sau: nhớ bài cuối, đừng nhớ số trang", t: "An vừa xem 9, 8, 7 thì có bài 10 chen lên đầu. Đếm theo số trang sẽ đưa lại bài 7. Con trỏ `ms:id` thì không bị lệch.", flows: [
      { f: "f", to: "f", m: "bài 10 chen vào", c: "warn", set: { f: { rows: [{ l: "danh sách", c: [["10", "warn"], ["9", "ok"], ["8", "ok"], ["7", "ok"], "6", "5", "4"] }] } } },
      { f: "f", to: "r", m: "trang 2", set: { r: { rows: [{ l: "theo số trang: bỏ qua 3 bài đầu", c: [["7", "bad"], "6", "5"] }, { l: "theo con trỏ: bài cũ hơn bài 7", c: [["6", "ok"], ["5", "ok"], ["4", "ok"]] }] } } }] },
    { p: 2, b: "cmp", h: "Hybrid lấy phần rẻ của cả hai cách", t: "Đọc gần nhanh như chép sẵn, mà người nổi tiếng đăng bài không làm hệ thống phải ghi ồ ạt. Đổi lại phải chọn một **ngưỡng** nổi tiếng.", set: { tb: { hl: { 2: "ok" } } } },

    { p: 3, b: "post", reset: true, h: "Worker chết khi đang chép dở", t: "Worker 1 vừa ghi xong feed của An thì tắt. Nó **chưa báo xong** (XACK), nên việc vẫn nằm trong danh sách đang chờ của hàng đợi.", set: { pg: { v: "có bài 511" }, ca: { v: "có 511" }, q: { v: "1 việc chờ" } }, flows: [
      { f: "q", to: "w1", m: "việc: bài 511", set: { q: { v: "1 việc chưa XACK", s: "warn" } } },
      { f: "w1", to: "fd", m: "ZADD feed:An", c: "ok", set: { fd: { rows: [{ l: "feed:An", c: [["511", "ok"], "510"] }, { l: "feed:Chi", c: ["509", "498"] }, { l: "feed:Dũng", c: ["", ""] }] } } },
      { f: "w1", to: "fd", m: "ZADD feed:Chi", x: true, c: "bad", set: { w1: { s: "down", v: "chết giữa chừng" } } }] },
    { p: 3, b: "post", h: "Worker khác làm lại, feed vẫn đúng", t: "Sau 30 giây, worker 2 nhận lại việc và làm từ đầu. Ghi cùng một id hai lần vào feed thì vẫn chỉ có một bài.", flows: [
      { f: "q", to: "w2", m: "XAUTOCLAIM sau 30 giây", c: "warn", set: { w2: { v: "làm lại 511" } } },
      { f: "w2", to: "fd", m: "ZADD An và Chi", c: "ok", note: "An đã có 511: không đổi gì. Chi giờ mới có.", set: { fd: { rows: [{ l: "feed:An", c: ["511", "510"] }, { l: "feed:Chi", c: [["511", "ok"], "509"] }, { l: "feed:Dũng", c: ["", ""] }] } } },
      { f: "w2", to: "q", m: "XACK", c: "ok", note: "Dấu `fo:<post>:done` giữ cho số đếm cũng không bị cộng hai lần.", set: { q: { v: "0 việc chờ", s: "good" } } }] },
    { p: 3, b: "read", reset: true, h: "Feed biến mất khỏi Redis thì dựng lại", t: "Hết hạn, hoặc Redis mất dữ liệu, đều xử lý như nhau. Lần mở app đầu tiên chậm hơn, các lần sau lại nhanh.", set: { fd: { rows: [{ l: "không có trong cache", c: ["", "", ""] }] } }, flows: [
      { f: "an", to: "api", m: "GET /api/feed" }, { f: "fd", to: "api", m: "không có", c: "warn" },
      { f: "api", to: "pg", m: "bài của người được đẩy", c: "alt", note: "Đọc thẳng từ nguồn sự thật, tối đa 200 bài." },
      { f: "api", to: "fd", m: "ghi lại, kèm dấu -", c: "ok", note: "Dấu `-` nghĩa là đã dựng xong, phân biệt feed rỗng thật với feed chưa dựng.", set: { fd: { rows: [{ l: "vừa dựng lại", c: [["511", "ok"], ["510", "ok"], ["498", "ok"], ["-", "off"]] }] } } },
      { f: "api", to: "an", m: "20 bài", c: "ok" }] },

    { p: 4, b: "end", h: "Điều cần giữ lại", t: "Không có cách ghép nào tốt cho mọi người. Hãy nhìn **số người theo dõi** của tác giả rồi mới chọn đẩy hay kéo." },
  ],
  book: {
    nums: [["200 id", "độ dài tối đa của một feed trong Redis, khoảng 4 KB mỗi người"], ["1.000", "số người theo dõi để bị coi là nổi tiếng, cũng là số người trong một việc chép"], ["3 ngày", "feed không ai đọc thì hết hạn"], ["30 giây", "việc bỏ dở được worker khác nhận lại"], ["10 lần", "đọc feed nhiều hơn đăng bài"]],
    ask: ["Đăng bài xong thì người theo dõi thấy trong feed.", "Mở app là có 20 bài mới nhất, đủ nhanh để cuộn mượt.", "Phân trang không lặp, không sót bài.", "Người có hàng chục nghìn người theo dõi đăng bài mà hệ thống không nghẽn."],
    naive: [
      ["Mở app mới đi gom bài (pull)", "Theo dõi 505 người là 506 danh sách mỗi lần mở, khoảng 25 ms", "Chép sẵn id bài vào feed lúc đăng"],
      ["Đăng là chép cho mọi người (push)", "20.005 người theo dõi là 20.005 lần ghi cho một bài", "Người nổi tiếng thì không chép, người đọc tự kéo"],
      ["Chép ngay trong request đăng bài", "Người đăng ngồi chờ", "Hàng đợi và worker chạy phía sau"],
      ["Lưu cả nội dung trong feed", "Sửa một bài phải sửa hàng nghìn feed", "Feed chỉ giữ id, nội dung ở cache riêng"],
      ["Phân trang theo số trang", "Bài mới chen vào làm trang sau lặp bài", "Con trỏ `ms:id` của bài cuối đã xem"],
    ],
    flow: [
      ["Đăng bài", ["API kiểm tra token và hạn mức 5 bài trong 10 giây", "Lưu vào PostgreSQL, ghi cache `post`, thêm vào `authored` và feed của chính tác giả", "Đẩy việc vào `fanout:jobs` rồi trả `201`", "Worker đọc việc, xem số người theo dõi", "Người thường: cắt thành việc 1.000 người, chép id vào feed đang có. Người nổi tiếng: bỏ qua"]],
      ["Đọc feed", ["Chia người mình theo dõi thành nhóm được đẩy và nhóm phải kéo", "Đọc `feed:<uid>`, chưa có thì dựng lại từ PostgreSQL", "Kéo `authored:<uid>` của từng người nổi tiếng trong một lượt", "Trộn, bỏ trùng, lấy 20 id", "Lấy nội dung từ cache, thiếu thì hỏi PostgreSQL"]],
      ["Theo dõi và bỏ theo dõi", ["Theo dõi: chép ngay bài gần đây của người đó vào feed", "Bỏ theo dõi: xóa id bài của người đó khỏi feed"]],
    ],
    why: [
      ["Hybrid thay vì chỉ push hoặc pull", "Đọc nhanh, ghi không bùng nổ", "Hai đường đọc phải trộn, thêm một ngưỡng phải chọn"],
      ["Feed chỉ chứa id", "Nhẹ, sửa bài một chỗ", "Phải lấy thêm nội dung lúc đọc"],
      ["Chỉ ghi vào feed đang có", "Không tốn công cho người đã bỏ app", "Lần quay lại đầu tiên chậm hơn"],
      ["Cắt việc theo từng 1.000 người", "Nhiều worker cùng làm một bài", "Phải theo dõi việc nào đã xong"],
      ["Giữ phần tử canh gác `-` trong feed", "Biết feed đã dựng xong hay chưa", "Nhớ đừng cắt mất nó khi thu gọn feed"],
    ],
    fail: [["Worker chết giữa chừng", "Việc chưa XACK, sau 30 giây worker khác nhận lại; ghi lại cùng id không gây sai"], ["Redis hết bộ nhớ", "Bỏ các key có hạn dùng ít dùng nhất; feed bị bỏ thì lần đọc sau dựng lại"], ["Mất hết feed trong Redis", "Dựng lại từ PostgreSQL khi từng người mở app"], ["Một người đăng dồn dập", "Quá 5 bài trong 10 giây thì trả 429, hàng đợi không bị ngập"]],
    terms: [["Fan-out", "một bài được nhân ra nhiều feed"], ["Push (fan-out on write)", "chép bài vào feed ngay lúc đăng"], ["Pull (fan-out on read)", "đi gom bài lúc người đọc mở app"], ["ZSET", "tập hợp của Redis có điểm số để xếp thứ tự; ở đây điểm là thời điểm đăng"], ["XACK", "báo cho hàng đợi biết việc đã làm xong"]],
    remember: ["Đẩy cho người thường, **kéo** với người nổi tiếng.", "Feed chỉ giữ **id**, nội dung nằm chỗ khác.", "Lưu bài xong là trả lời; việc chép chạy phía sau.", "Chỉ chép vào feed của người **đang hoạt động**.", "Feed là bản chép. PostgreSQL mới là sự thật.", "Việc có thể bị làm hai lần, nên làm lại phải vô hại."],
    qa: [
      ["Chọn ngưỡng nổi tiếng thế nào?", "Thấp quá thì ai cũng phải kéo, hybrid thành pull. Cao quá thì lại chép ồ ạt như push. Đo số lần ghi mỗi bài và số người phải kéo trung bình rồi chỉnh."],
      ["Một tuần không mở app rồi mở lại thì sao?", "Feed đã hết hạn nên được dựng lại từ PostgreSQL, tối đa 200 bài mới nhất. Lần đầu chậm hơn, sau đó bình thường."],
      ["Bỏ phần tử canh gác `-` thì sai thế nào?", "Không phân biệt được feed rỗng thật với feed chưa dựng. Feed của người không có bài nào sẽ bị dựng lại mãi."],
      ["Một việc chép bị làm hai lần, feed có sai không?", "Không. Thêm cùng một id vào ZSET không đổi gì, và dấu `fo:<post>:done` giữ cho số đếm chỉ cộng một lần."],
    ],
  },
};
