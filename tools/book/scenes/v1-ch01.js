const SCENE = {
  id: "v1-ch01", vol: 1, ch: 1, title: "Scale from zero to millions", vi: "Từ 0 tới hàng triệu người dùng", folder: "vol1/ch01-scale-from-zero-to-millions",
  one: "Bắt đầu bằng một máy. Mỗi lần có thứ quá tải hoặc chết, **tách đúng phần đó ra** và thêm bản dự phòng, cho tới khi không máy nào là không thể thiếu.",
  search: "Step-by-step animation in Vietnamese of scaling a web app from one server to millions of users: load balancer, stateless web tier, database replica, cache, CDN, message queue. Shows which failure makes each component necessary.",
  comps: [
    { n: "Load balancer", k: "lb", on: ["lb"], role: "Địa chỉ duy nhất người dùng thấy. Chia đều request, **loại máy hỏng** khỏi vòng quay.", miss: "Thiếu nó: người dùng phải biết địa chỉ từng máy, máy chết là họ thấy lỗi." },
    { n: "API", k: "api", on: ["a1", "a2", "a3", "sv"], role: "Chạy logic và **không giữ gì trong RAM**, nên máy nào cũng phục vụ được mọi người.", miss: "Nếu nó giữ session: không thêm bớt máy tùy ý được." },
    { n: "Redis session", k: "cache", on: ["se"], role: "Kho session dùng chung: token nào thuộc về ai.", miss: "Thiếu nó: đăng nhập ở máy này, sang máy kia thành người lạ." },
    { n: "Redis cache", k: "cache", on: ["ca"], role: "Giữ sẵn kết quả hay đọc, có hạn dùng (TTL) 30 tới 60 giây.", miss: "Thiếu nó: mỗi lượt xem là một truy vấn database." },
    { n: "DB primary", k: "db", on: ["pr", "db"], role: "Nơi **duy nhất** nhận lệnh ghi, là bản đúng của dữ liệu.", miss: "Có hai nơi cùng nhận ghi thì phải giải quyết xung đột." },
    { n: "DB replica", k: "db", on: ["rp"], role: "Chép liên tục từ primary và gánh phần đọc.", miss: "Thiếu nó: đọc và ghi tranh nhau một máy, dữ liệu chỉ có một bản." },
    { n: "Hàng đợi", k: "queue", on: ["qu"], role: "Giữ việc nặng cho tới khi có worker làm xong và xác nhận.", miss: "Thiếu nó: người dùng ngồi chờ việc nặng, API chết là mất việc." },
    { n: "Worker", k: "worker", on: ["w1", "w2", "wk"], role: "Lấy việc từ hàng đợi, làm chậm rãi phía sau, cập nhật database.", miss: "Thiếu nó: hàng đợi chỉ dài ra." },
    { n: "CDN", k: "cdn", on: ["cd"], role: "Trả file tĩnh (JS, CSS, ảnh) từ nơi gần người dùng.", miss: "Thiếu nó: máy API phải tốn sức gửi những file không bao giờ đổi." },
    { n: "Data center", k: "api", on: ["da", "dd"], role: "Một bộ hệ thống đầy đủ đặt ở một nơi: load balancer, web, database.", miss: "Chỉ có một nơi thì mất điện hay cháy nổ là dừng hẳn." },
    { n: "GeoDNS", k: "ext", on: ["geo"], role: "Trả về địa chỉ của data center gần người dùng nhất và còn sống.", miss: "Thiếu nó: cả khu vực mất điện là mất dịch vụ." },
  ],
  boards: {
    one: { cols: 3, items: {
      u: { k: "user", at: [1, 1, 1, 2], n: "Người dùng", sub: "vài người" },
      sv: { k: "api", at: [2, 1, 1, 2], n: "1 máy chủ", sub: "web + API + database", v: "rảnh", load: 8 },
      say: { w: "note", at: [3, 1, 1, 2], t: "Web, API và database chung một máy, nên **cùng nghẽn và cùng chết**.", c: "bad", hide: true },
    } },
    big: { cols: 3, items: {
      u: { k: "user", at: [1, 1, 1, 2], n: "Người dùng", sub: "ngày một đông" },
      sv: { k: "api", at: [2, 1, 1, 2], n: "1 máy chủ", sub: "4 CPU", v: "quá tải", load: 100, s: "hot" },
      ts: { w: "bars", at: [3, 1], title: "Giá mua thêm sức", rows: [["Máy gốc", 12, "rẻ"]] },
      say: { w: "note", at: [3, 2], t: "Máy to tới đâu cũng có trần, và vẫn chỉ là **một** máy.", c: "bad", hide: true },
    } },
    stick: { cols: 4, items: {
      u: { k: "user", at: [1, 1, 1, 2], n: "An" }, lb: { k: "lb", at: [2, 1, 1, 2], n: "Load balancer", sub: "chia lần lượt" },
      a1: { k: "api", at: [3, 1], n: "API 1", v: "RAM: trống" }, a2: { k: "api", at: [3, 2], n: "API 2", v: "RAM: trống" },
      say: { w: "note", at: [4, 1, 1, 2], t: "Session nằm trong RAM của **một** máy: khó thêm bớt máy, máy chết là mất đăng nhập.", c: "bad", hide: true },
    } },
    web: { cols: 4, items: {
      u: { k: "user", at: [1, 2], n: "Người dùng" }, lb: { k: "lb", at: [2, 2], n: "Load balancer", sub: "nginx", hide: true },
      a1: { k: "api", at: [3, 1], n: "API 1" }, a2: { k: "api", at: [3, 2], n: "API 2", hide: true }, a3: { k: "api", at: [3, 3], n: "API 3", hide: true },
      db: { k: "db", at: [4, 1], n: "Database", sub: "máy riêng" }, se: { k: "cache", at: [4, 3], n: "Redis session", sub: "kho dùng chung", hide: true },
    } },
    data: { cols: 4, items: {
      u: { k: "user", at: [1, 2], n: "Người dùng" }, a1: { k: "api", at: [2, 2], n: "API", sub: "máy nào cũng được" },
      ca: { k: "cache", at: [3, 1], n: "Redis cache", hide: true }, pr: { k: "db", at: [3, 3], n: "DB primary", sub: "nhận ghi", v: "mới nhất: bài 41" },
      rp: { k: "db", at: [4, 2], n: "DB replica", sub: "phục vụ đọc", v: "mới nhất: bài 41" },
      kv: { w: "table", at: [4, 1], title: "Trong cache", cols: ["Khóa", "Còn"], rows: [["(trống)", ""]], hide: true },
    } },
    cdn: { cols: 3, items: {
      u: { k: "client", at: [1, 1, 1, 2], n: "Trình duyệt" }, cd: { k: "cdn", at: [2, 1], n: "CDN", sub: "file tĩnh, gần người dùng" }, lb: { k: "lb", at: [2, 2], n: "Load balancer", sub: "chỉ còn /api" },
      hd: { w: "table", at: [3, 1, 1, 2], title: "Giữ bản sao bao lâu?", cols: ["File", "Cache-Control"], rows: [["/assets/* (tên có hash)", "1 năm, immutable"], ["index.html, config.js", "no-cache"]] },
    } },
    job: { cols: 4, items: {
      u: { k: "user", at: [1, 2], n: "Người dùng", v: "đang chờ" }, a1: { k: "api", at: [2, 2], n: "API" },
      pr: { k: "db", at: [3, 1], n: "DB primary", v: "chưa có bài" }, qu: { k: "queue", at: [3, 3], n: "Redis Streams", v: "trống" },
      w1: { k: "worker", at: [4, 1], n: "Worker 1", v: "rảnh" }, w2: { k: "worker", at: [4, 3], n: "Worker 2", v: "rảnh" },
    } },
    all: { cols: 5, items: {
      u: { k: "user", at: [1, 2], n: "Người dùng" }, cd: { k: "cdn", at: [2, 1], n: "CDN" }, lb: { k: "lb", at: [2, 2], n: "Load balancer" },
      a1: { k: "api", at: [3, 1], n: "API 1" }, a2: { k: "api", at: [3, 2], n: "API 2" }, a3: { k: "api", at: [3, 3], n: "API 3" },
      ca: { k: "cache", at: [4, 1], n: "Cache, session" }, qu: { k: "queue", at: [4, 3], n: "Hàng đợi" },
      pr: { k: "db", at: [4, 2], n: "Primary" }, wk: { k: "worker", at: [5, 3], n: "Worker ×2" }, rp: { k: "db", at: [5, 2], n: "Replica" },
    } },
    dc: { cols: 4, items: {
      u: { k: "user", at: [1, 1, 1, 2], n: "Người dùng" }, geo: { k: "ext", at: [2, 1, 1, 2], n: "GeoDNS", sub: "chọn nơi gần nhất" },
      da: { k: "api", at: [3, 1], n: "Data center A", sub: "LB, web, DB" }, dd: { k: "api", at: [3, 2], n: "Data center B", sub: "LB, web, DB" },
      say: { w: "note", at: [4, 1, 1, 2], t: "Khó nhất không phải chuyển người dùng, mà là **đồng bộ dữ liệu** giữa hai nơi.", c: "warn" },
    } },
    end: { cols: 1, items: {
      tb: { w: "table", at: [1, 1], title: "Thứ gì hỏng thì thêm thứ đó", cols: ["Thấy gì", "Thêm gì", "Điều kiện đi kèm"], rows: [["Database và web giành CPU", "Tách máy database", "một chặng mạng nữa"], ["Một API không đủ, hoặc chết", "Load balancer, nhiều API", "API không giữ session"], ["Đọc nhiều hơn ghi", "Replica, cache", "chấp nhận dữ liệu trễ chút"], ["File tĩnh chiếm băng thông", "CDN", "tên file có hash"], ["Người dùng chờ việc nặng", "Hàng đợi, worker", "làm lại vẫn đúng"], ["Primary không chịu nổi lượng ghi", "Chia shard", "chọn khóa chia thật kỹ"]] },
      n: { w: "note", at: [1, 2], t: "Đừng dựng hết ngay ngày đầu. **Thấy nghẽn ở đâu, tách ở đó.**", c: "ok" },
    } },
  },
  steps: [
    { p: 0, b: "one", h: "Ngày đầu: một máy làm tất cả", t: "Bảng tin nhỏ, vài người dùng. Web, API và database cùng nằm trên một máy: rẻ và dễ triển khai.", flows: [
      { f: "u", to: "sv", m: "GET /api/posts" }, { f: "sv", to: "u", m: "danh sách bài", c: "ok" }] },
    { p: 0, b: "one", h: "Người dùng đông lên, mọi thứ nghẽn cùng lúc", t: "Truy vấn nặng của database ăn hết CPU của phần web. Máy chết thì mất cả trang lẫn dữ liệu.", flows: [
      { f: "u", to: "sv", m: "hàng nghìn người", n: 9, c: "bad", set: { u: { sub: "hàng nghìn người" }, sv: { v: "quá tải", load: 100, s: "hot" } } },
      { f: "sv", to: "u", m: "hết giờ chờ", x: true, c: "bad", set: { say: { hide: false } } }] },

    { p: 1, b: "big", h: "Ý đầu tiên: mua máy to hơn", t: "Gọi là scale dọc. Không phải sửa dòng code nào, và đúng là đỡ ngay. Nhưng mỗi bậc sau lại đắt hơn bậc trước.", flows: [
      { f: "sv", to: "sv", m: "nâng lên 64 CPU", c: "warn", set: { sv: { sub: "64 CPU", v: "tạm ổn", load: 45, s: "" }, ts: { rows: [["Máy gốc", 12, "rẻ"], ["To hơn", 38, "đắt", "warn"], ["To nhất", 100, "hết đường nâng", "bad"]] } } }] },
    { p: 1, b: "big", h: "Máy to vẫn là một máy", t: "Hỏng nguồn, lỗi đĩa hay chỉ là cập nhật hệ điều hành: mọi người cùng thấy trang trắng.", flows: [
      { f: "sv", to: "sv", m: "hỏng nguồn", c: "bad", set: { sv: { s: "down", v: "tắt", load: 0 } } },
      { f: "u", to: "sv", m: "GET /", x: true, c: "bad", set: { say: { hide: false } } }] },
    { p: 1, b: "stick", h: "Ý thứ hai: thêm một máy y hệt", t: "An đăng nhập, rơi vào API 1. API 1 ghi nhớ An trong RAM của mình, như lúc còn một máy.", flows: [
      { f: "u", to: "lb", m: "đăng nhập" }, { f: "lb", to: "a1", m: "đăng nhập", set: { a1: { v: "RAM: session An", s: "good" } } }, { f: "a1", to: "u", m: "token", c: "ok" }] },
    { p: 1, b: "stick", h: "Request sau rơi vào máy kia: An thành người lạ", t: "Buộc An luôn về API 1 (sticky session) thì chạy được, cho tới khi API 1 chết và session chết theo.", flows: [
      { f: "u", to: "lb", m: "đăng bài + token" }, { f: "lb", to: "a2", m: "đăng bài + token", c: "bad", note: "API 2 không có session nào của An." },
      { f: "a2", to: "u", m: "401 chưa đăng nhập", c: "bad", set: { a2: { v: "không biết An là ai", s: "warn" }, say: { hide: false } } }] },

    { p: 2, b: "web", h: "Tách database ra máy riêng", t: "Bước chia đầu tiên. Web cần CPU, database cần RAM và đĩa: giờ mỗi bên nâng cấp theo nhu cầu của mình.", flows: [
      { f: "u", to: "a1", m: "GET /api/posts" }, { f: "a1", to: "db", m: "SELECT", c: "alt" }, { f: "db", to: "a1", m: "các bài", c: "alt" }, { f: "a1", to: "u", m: "JSON", c: "ok" }] },
    { p: 2, b: "web", h: "Đặt load balancer, thêm API", t: "Đây là scale ngang. Người dùng chỉ biết một địa chỉ; phía sau thêm hay bớt máy lúc nào cũng được.", set: { lb: { hide: false }, a2: { hide: false }, a3: { hide: false } }, flows: [
      { f: "u", to: "lb", m: "3 request", n: 3 }, { f: "lb", to: "a1", m: "1", set: { a1: { v: "nhận 1" } } }, { f: "lb", to: "a2", m: "2", w: true, set: { a2: { v: "nhận 1" } } }, { f: "lb", to: "a3", m: "3", w: true, note: "nginx hỏi lại DNS mỗi 5 giây nên tự thấy máy mới.", set: { a3: { v: "nhận 1" } } }] },
    { p: 2, b: "web", h: "Đưa session ra kho dùng chung", t: "API không nhớ gì trong RAM nữa. An đăng nhập ở máy 1, máy 3 vẫn nhận ra nhờ hỏi Redis.", set: { se: { hide: false }, a1: { v: "" }, a2: { v: "" }, a3: { v: "" } }, flows: [
      { f: "a1", to: "se", m: "session:<token> = An", c: "alt", note: "Lúc đăng nhập. Hạn dùng 24 giờ.", set: { se: { v: "1 session: An" } } },
      { f: "u", to: "lb", m: "đăng bài + token" }, { f: "lb", to: "a3", m: "đăng bài + token" },
      { f: "a3", to: "se", m: "token này của ai?", c: "alt" }, { f: "se", to: "a3", m: "An", c: "ok", set: { a3: { v: "nhận ra An", s: "good" } } }] },
    { p: 2, b: "data", h: "Nhân bản database: ghi một nơi, đọc nơi khác", t: "Phần lớn ứng dụng đọc nhiều hơn ghi. Primary nhận mọi lệnh ghi rồi chuyển nhật ký thay đổi (WAL) sang replica.", flows: [
      { f: "a1", to: "pr", m: "INSERT bài 42", set: { pr: { v: "mới nhất: bài 42", s: "good" } } },
      { f: "pr", to: "a1", m: "bài 42", c: "ok", note: "Trả lại chính bản vừa ghi, nên người viết thấy bài ngay dù replica chưa có." },
      { f: "pr", to: "rp", m: "WAL", c: "alt", note: "Replica luôn chậm hơn một chút.", set: { rp: { v: "mới nhất: bài 42", s: "good" } } },
      { f: "a1", to: "rp", m: "SELECT cho người khác" }] },
    { p: 2, b: "data", h: "Cache: lần đầu phải hỏi database", t: "API hỏi cache trước. Không có (miss) thì đọc replica, rồi **tự cất** kết quả vào cache. Cách này gọi là cache-aside.", set: { ca: { hide: false }, kv: { hide: false }, pr: { s: "", v: "mới nhất: bài 42" }, rp: { s: "", v: "mới nhất: bài 42" } }, flows: [
      { f: "u", to: "a1", m: "xem bài 42" }, { f: "a1", to: "ca", m: "GET cache:post:42" }, { f: "ca", to: "a1", m: "không có", c: "warn" },
      { f: "a1", to: "rp", m: "SELECT id = 42" }, { f: "rp", to: "a1", m: "bài 42", c: "alt" },
      { f: "a1", to: "ca", m: "SET, TTL 60 giây", c: "alt", set: { kv: { rows: [["cache:post:42", "60 giây"]], hl: { 0: "ok" } } } }] },
    { p: 2, b: "data", h: "Những lần sau không chạm tới database", t: "Có trong cache (hit) thì trả ngay. Khi dữ liệu đổi, xóa khóa cũ đi; lỡ quên xóa thì TTL cũng dọn giúp.", flows: [
      { f: "u", to: "a1", m: "xem bài 42", n: 5 }, { f: "a1", to: "ca", m: "GET cache:post:42", n: 5 }, { f: "ca", to: "a1", m: "có ngay", c: "ok", n: 5, set: { ca: { v: "5 lần trúng", s: "good" } } },
      { f: "a1", to: "ca", m: "DEL khi có thay đổi", c: "warn", note: "Đăng bài mới thì xóa `cache:posts:latest`; bài 42 đổi thì xóa cả khóa của nó.", set: { kv: { rows: [["(vừa xóa)", ""]], hl: {} } } }] },
    { p: 2, b: "cdn", h: "File tĩnh không cần đi qua API", t: "JS, CSS, ảnh giống nhau với mọi người. Để CDN trả từ nơi gần họ; máy của ta chỉ còn lo `/api`.", keep: ["hd"], flows: [
      { f: "u", to: "cd", m: "/assets/app-3f9c.js", note: "Đổi nội dung là đổi tên file, nên giữ một năm vẫn không dính bản cũ." }, { f: "cd", to: "u", m: "file JS", c: "ok" }, { f: "u", to: "lb", m: "/api/posts" }] },
    { p: 2, b: "job", h: "Việc nặng: ghi lại rồi trả lời ngay", t: "Xử lý một bài mất 1,5 giây. API không làm luôn, chỉ lưu bài với trạng thái chờ và bỏ một việc vào hàng đợi.", flows: [
      { f: "u", to: "a1", m: "POST /api/posts" }, { f: "a1", to: "pr", m: "INSERT, pending", c: "alt", set: { pr: { v: "bài 43: pending" } } },
      { f: "a1", to: "qu", m: "XADD post_id = 43", c: "alt", set: { qu: { v: "1 việc chờ" } } }, { f: "a1", to: "u", m: "201 Created", c: "ok", note: "Người dùng không phải chờ 1,5 giây kia.", set: { u: { v: "xong, đi tiếp", s: "good" } } }] },
    { p: 2, b: "job", h: "Worker làm phần chậm ở phía sau", t: "Mỗi việc chỉ một worker nhận. Làm xong mới xác nhận (XACK), lúc đó việc mới ra khỏi danh sách chờ.", flows: [
      { f: "qu", to: "w2", m: "post_id = 43", c: "alt", set: { qu: { v: "1 việc đang giao, chưa ACK", s: "warn" }, w2: { v: "đang xử lý" } } }, { f: "w2", to: "w2", m: "làm 1,5 giây" },
      { f: "w2", to: "pr", m: "UPDATE processed", c: "ok", note: "Rồi xóa các khóa cache cũ của bài này.", set: { pr: { v: "bài 43: processed", s: "good" } } },
      { f: "w2", to: "qu", m: "XACK", c: "ok", set: { qu: { v: "trống", s: "" }, w2: { v: "rảnh" } } }] },
    { p: 2, b: "all", h: "Ghép lại: một lần đăng bài đi qua đâu", t: "Mỗi ô ở đây có mặt vì một lần quá tải hoặc hỏng ở các bước trước. Mọi ô API, worker đều thêm bản được.", flows: [
      { f: "u", to: "cd", m: "tải trang", c: "alt" }, { f: "u", to: "lb", m: "POST /api/posts" }, { f: "lb", to: "a2", m: "chọn 1 máy" }, { f: "a2", to: "ca", m: "session, xóa cache" }, { f: "a2", to: "pr", m: "ghi" }, { f: "a2", to: "qu", m: "việc nặng", c: "alt" }, { f: "pr", to: "rp", m: "WAL", w: true, c: "alt" }] },

    { p: 3, b: "web", h: "Một API chết: người dùng không hay biết", t: "Request gặp máy hỏng được nginx gửi lại sang máy khác. Lỗi 2 lần thì máy đó bị loại khỏi vòng quay 10 giây.", set: { lb: { hide: false }, a2: { hide: false, s: "down", v: "đã chết" }, a3: { hide: false }, se: { hide: false, v: "session còn nguyên" } }, flows: [
      { f: "u", to: "lb", m: "GET /api/posts" }, { f: "lb", to: "a2", m: "GET", x: true, c: "bad", note: "Không kết nối được." },
      { f: "lb", to: "a3", m: "gửi lại", c: "warn", note: "Máy nào cũng thay được nhau vì session không nằm trong API." }, { f: "a3", to: "u", m: "200", c: "ok", set: { a3: { v: "phục vụ thay", s: "good" } } }] },
    { p: 3, b: "data", h: "Replica chết: đọc tạm từ primary", t: "Trang chậm hơn vì primary gánh cả hai phần, nhưng vẫn chạy. Primary chết thì khó hơn: phải nâng replica lên thay.", set: { ca: { hide: false }, rp: { s: "down", v: "không trả lời" } }, flows: [
      { f: "u", to: "a1", m: "xem bài" }, { f: "a1", to: "rp", m: "SELECT", x: true, c: "bad" }, { f: "a1", to: "pr", m: "SELECT lại", c: "warn", set: { pr: { v: "gánh cả đọc lẫn ghi", s: "warn" } } },
      { f: "a1", to: "u", m: "200", c: "ok", note: "Kèm header `X-Data-Source: primary-fallback` để biết mà xử lý." }] },
    { p: 3, b: "data", h: "Cache chết: đọc được, nhưng không đăng nhập được", t: "Lỗi cache thì API đọc thẳng database. Riêng session cũng nằm ở Redis này, nên đăng nhập hỏng theo: một đánh đổi của mẫu này.", reset: true, set: { ca: { hide: false, s: "down", v: "sập" } }, flows: [
      { f: "a1", to: "ca", m: "GET cache:post:42", x: true, c: "bad" }, { f: "a1", to: "rp", m: "SELECT", c: "warn", set: { rp: { v: "tải tăng", s: "warn" } } }, { f: "a1", to: "u", m: "200", c: "ok" }] },
    { p: 3, b: "job", h: "Worker chết giữa chừng: việc không mất", t: "Chưa có XACK nên việc vẫn còn đó. Quá 30 giây, worker khác nhận lại. Việc có thể chạy hai lần, nên phải viết sao cho làm lại vẫn đúng.", set: { u: { v: "xong từ lâu" }, pr: { v: "bài 43: pending" }, qu: { v: "1 việc đang giao, chưa ACK", s: "warn" }, w2: { s: "down", v: "chết khi đang làm" } }, flows: [
      { f: "w1", to: "qu", m: "XAUTOCLAIM quá 30 giây" }, { f: "qu", to: "w1", m: "post_id = 43", c: "alt", set: { w1: { v: "làm lại từ đầu" } } },
      { f: "w1", to: "pr", m: "UPDATE processed", c: "ok", note: "Ghi đè cùng một kết quả: chạy hai lần không khác một lần.", set: { pr: { v: "bài 43: processed", s: "good" } } }, { f: "w1", to: "qu", m: "XACK", c: "ok", set: { qu: { v: "trống", s: "" }, w1: { v: "rảnh" } } }] },
    { p: 3, b: "dc", h: "Cả data center mất điện", t: "Bước tiếp theo khi hệ thống lớn hơn nữa (mẫu chưa cài): hai nơi, GeoDNS đưa người dùng sang nơi còn sống.", set: { da: { s: "down", v: "mất điện" } }, keep: ["say"], flows: [
      { f: "u", to: "geo", m: "địa chỉ ở đâu?" }, { f: "geo", to: "da", m: "kiểm tra", x: true, c: "bad" }, { f: "geo", to: "dd", m: "chuyển sang B", c: "ok", set: { dd: { v: "nhận toàn bộ", s: "good" } } }] },

    { p: 4, b: "end", h: "Điều cần giữ lại", t: "Không cần thuộc sơ đồ cuối. Hãy nhớ mỗi thành phần chữa **vấn đề nào** và đòi hỏi gì." },
  ],
  book: {
    nums: [["30 / 60 giây", "TTL của danh sách bài và của một bài trong cache"], ["24 giờ", "hạn dùng của session trong Redis"], ["1,5 giây", "việc nặng (giả lập) mà người dùng không phải chờ"], ["30 giây", "việc chưa ACK quá mức này thì worker khác nhận lại"], ["2 lỗi, 10 giây", "ngưỡng nginx tạm loại một API"]],
    ask: ["Chạy tốt khi người dùng tăng từ vài người lên hàng triệu.", "Biết thêm thành phần **theo thứ tự nào** và vì sao.", "Một máy bất kỳ chết thì trang vẫn chạy.", "Thêm bớt máy mà không ảnh hưởng người đang dùng."],
    naive: [
      ["Mua máy to hơn mãi", "Có trần, đắt dần, vẫn là một điểm chết", "Scale ngang: nhiều máy sau load balancer"],
      ["Giữ session trong RAM của API", "Sang máy khác thành chưa đăng nhập; máy chết là mất session", "Session ở Redis dùng chung"],
      ["Mọi lượt đọc đều vào một database", "Đọc và ghi giành nhau tài nguyên", "Replica cho phần đọc, cache cho thứ hay đọc"],
      ["Làm việc nặng ngay trong request", "Người dùng chờ, API chết là mất việc", "Hàng đợi và worker, trả lời trước, làm sau"],
      ["Để API gửi cả file JS, CSS", "Tốn CPU và băng thông cho thứ không đổi", "CDN với tên file có hash"],
    ],
    flow: [
      ["Đọc một bài", ["Load balancer chọn một API", "API hỏi `cache:post:42`", "Trúng: trả ngay", "Trượt: đọc replica, cất vào cache với TTL 60 giây, rồi trả"]],
      ["Đăng một bài", ["API hỏi Redis xem token là của ai", "INSERT vào primary với trạng thái `pending`", "Xóa `cache:posts:latest`, bỏ `post_id` vào hàng đợi", "Trả 201 kèm bài vừa ghi"]],
      ["Xử lý nền", ["Worker nhận việc bằng XREADGROUP", "Làm việc nặng, UPDATE thành `processed`", "Xóa cache danh sách và cache của bài", "XACK, việc rời danh sách chờ"]],
    ],
    why: [
      ["API không giữ trạng thái", "Thêm, bớt, thay máy tùy ý", "Mỗi request thêm một lượt hỏi Redis"],
      ["Đọc từ replica", "Primary nhẹ hẳn, có thêm một bản dữ liệu", "Replica trễ một chút, phải lo người vừa ghi đọc lại"],
      ["Cache-aside kèm TTL", "Database chỉ chịu các lượt trượt; cache chết vẫn chạy", "Dữ liệu có thể cũ tới hết TTL"],
      ["Giao việc ít nhất một lần", "Worker chết không mất việc", "Việc có thể chạy hai lần, phải viết cho làm lại vẫn đúng"],
      ["Tách Redis cache và Redis hàng đợi", "Cache được phép xóa bớt khi đầy, hàng đợi thì không", "Thêm một máy phải chăm"],
    ],
    fail: [["Một API chết", "nginx gửi lại sang máy khác, tạm loại máy hỏng 10 giây"], ["Replica chết", "API đọc từ primary, gắn `primary-fallback`"], ["Primary chết", "Phải nâng replica lên làm primary; mẫu này chưa tự động hóa"], ["Cache chết", "Đọc thẳng database; không đăng nhập mới được vì session chung chỗ"], ["Worker chết trước XACK", "Sau 30 giây worker khác nhận lại bằng XAUTOCLAIM"]],
    terms: [["Scale dọc", "nâng một máy lên to hơn"], ["Scale ngang", "thêm nhiều máy cùng làm một việc"], ["Stateless", "máy không nhớ gì giữa hai request"], ["Cache-aside", "ứng dụng tự đọc cache, trượt thì đọc database rồi cất vào cache"], ["WAL", "nhật ký thay đổi của PostgreSQL, replica chạy lại nhật ký này để giống primary"], ["Idempotent", "làm lại nhiều lần vẫn ra cùng một kết quả"], ["Sharding", "chia dữ liệu ra nhiều database theo một khóa"]],
    remember: ["Đừng để thứ gì trong RAM của API mà mất đi thì người dùng bị ảnh hưởng.", "Replica giúp **đọc**. Ghi quá nhiều thì phải chia shard.", "Cache là để nhanh hơn, không phải để đúng: cache chết thì hệ thống vẫn phải chạy.", "Trả lời người dùng trước, việc nặng để hàng đợi lo.", "Chỉ xác nhận việc **sau khi** đã làm xong.", "Với mỗi ô trên sơ đồ, hỏi: ô này chết thì sao?"],
    qa: [
      ["Replica chậm 2 giây, người dùng vừa sửa hồ sơ tải lại thấy bản cũ. Làm sao?", "Trả luôn bản ghi từ primary sau khi sửa, cho người vừa ghi đọc từ primary trong vài giây, hoặc chỉ đọc replica khi nó đã theo kịp vị trí ghi của họ."],
      ["Worker cập nhật database xong nhưng chết trước XACK thì sao?", "Sau 30 giây việc được giao lại và chạy lần hai. Lệnh UPDATE ghi đúng kết quả cũ nên dữ liệu vẫn đúng."],
      ["Load balancer giờ là điểm chết duy nhất, xử lý thế nào?", "Chạy ít nhất hai load balancer: một cặp dùng chung IP ảo để máy kia nhận thay, hoặc nhiều địa chỉ trong DNS, hoặc dùng loại có sẵn dự phòng của nhà cung cấp."],
      ["Khi nào cần shard thay vì thêm replica?", "Khi nghẽn ở **ghi** hoặc dữ liệu không còn vừa một máy. Replica nào cũng phải nhận mọi lệnh ghi, nên thêm replica không giúp phần ghi."],
      ["Khi nào dùng write-through thay cho cache-aside?", "Khi dữ liệu vừa ghi gần như chắc chắn được đọc ngay và không muốn có lượt trượt. Đổi lại, mỗi lần ghi chậm hơn và cache chứa cả thứ ít ai đọc."],
    ],
  },
};
