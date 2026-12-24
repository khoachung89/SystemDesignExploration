const SCENE = {
  id: "v1-ch08", vol: 1, ch: 8, title: "URL shortener", vi: "Rút gọn URL", folder: "vol1/ch08-url-shortener",
  one: "Đổi một **số đếm không trùng** thành mã 7 ký tự, chuyển hướng từ **cache**, còn đếm lượt bấm thì để làm sau.",
  search: "Step-by-step animation in Vietnamese of a URL shortener: turning a counter into a 7 character base62 code, handling hash collisions, serving redirects from layered caches and counting clicks through a stream. Shows 301 versus 302 and what survives when Redis or a worker dies.",
  comps: [
    { n: "Xáo trộn", k: "worker", on: ["x"], role: "Hàm nhỏ trong API: đổi số đếm thành số khác, một đổi một, rồi viết bằng base62.", miss: "Thiếu nó: mã là 0000001, 0000002... và ai cũng dò được link của người khác." },
    { n: "Edge (nginx)", k: "lb", on: ["e"], role: "Đứng trước domain ngắn: cân bằng tải, giữ bản 301 và 404, gộp các request trùng nhau.", miss: "Thiếu nó: link vừa nổi tiếng là mọi lượt bấm ập thẳng vào API." },
    { n: "API", k: "api", on: ["a1", "a2", "sv", "g", "r1", "r2", "ap"], role: "Tạo mã và trả 301/302. Chỉ giữ trong RAM một khối 100 số.", miss: "Đây là phần làm việc chính; chạy nhiều bản vì đường chuyển hướng nóng nhất." },
    { n: "Redis cache", k: "cache", on: ["rd"], role: "Nhớ link đã tra trong 1 giờ, và nhớ cả **mã không tồn tại** trong 60 giây.", miss: "Thiếu nó: khoảng 4.000 lượt đọc mỗi giây rơi hết vào Postgres." },
    { n: "Stream clicks", k: "queue", on: ["st"], role: "Giữ các lượt bấm chờ được đếm.", miss: "Thiếu nó: mỗi lượt bấm phải chờ một lần ghi database." },
    { n: "Worker", k: "worker", on: ["w"], role: "Đọc từng lô tối đa 500 lượt bấm, cộng dồn rồi mới ghi.", miss: "Thiếu nó: lượt bấm nằm lại trong stream, thống kê đứng yên." },
    { n: "PostgreSQL", k: "db", on: ["pg", "db", "q"], role: "Nguồn sự thật của link và thống kê; cấp khối số đếm. Khóa chính chặn mã trùng.", miss: "Thiếu nó: Redis xóa cache là mất luôn link." },
  ],
  boards: {
    idea: { cols: 3, items: {
      u: { k: "user", at: [1, 1], n: "Người tạo link" }, f: { k: "client", at: [1, 2], n: "Người bấm link" },
      sv: { k: "api", at: [2, 1, 1, 2], n: "Dịch vụ rút gọn" },
      m: { w: "code", at: [3, 1], title: "Phải nhớ", t: "\n" },
      b: { w: "bars", at: [3, 2], title: "Lượng việc mỗi giây (ước lượng)", rows: [["ghi: tạo link", 1, "~40", "ok"], ["đọc: bấm link", 1, "?"]] },
    } },
    walk: { cols: 3, items: {
      x: { k: "user", at: [1, 1], n: "Người tò mò", v: "có link 0000001" },
      sv: { k: "api", at: [2, 1], n: "Dịch vụ rút gọn", sub: "đổi thẳng số đếm ra mã" },
      t: { w: "table", at: [3, 1], title: "Link đã tạo", cols: ["Mã", "Của ai"], rows: [["0000001", "anh ta"], ["0000002", "người khác"], ["0000003", "người khác"]] },
    } },
    heavy: { cols: 3, items: {
      f: { k: "client", at: [1, 1, 1, 2], n: "Người bấm link" }, ap: { k: "api", at: [2, 1, 1, 2], n: "API" },
      db: { k: "db", at: [3, 1], n: "PostgreSQL", v: "rảnh", load: 10 },
      l: { w: "cells", at: [3, 2], title: "Dòng của link đang nổi", rows: [{ l: "clicks", c: ["1.200"] }] },
    } },
    gen: { cols: 4, items: {
      q: { k: "db", at: [1, 1], n: "PostgreSQL", sub: "sequence, bước 100", v: "khối kế tiếp: 1" },
      g: { k: "api", at: [2, 1], n: "api-1", v: "chưa có số" }, x: { k: "worker", at: [3, 1], n: "Xáo trộn", sub: "n × K mod 62⁷" },
      o: { w: "table", at: [4, 1], title: "Mã phát ra", cols: ["n", "Mã"], rows: [["1", ""], ["2", ""], ["3", ""]] },
      b: { w: "cells", at: [4, 2], title: "Khối số trong RAM", rows: [{ l: "đã xin về", c: ["", "", "", "", ""] }] },
    } },
    mod: { cols: 1, items: {
      c: { w: "cells", at: [1, 1], title: "Thu nhỏ: 10 số thay cho 62⁷ số", rows: [{ l: "số đếm n", c: ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"] }, { l: "n × 3 mod 10", c: ["", "", "", "", "", "", "", "", "", ""] }, { l: "n × 2 mod 10", c: ["", "", "", "", "", "", "", "", "", ""] }] },
    } },
    hash: { cols: 3, items: {
      r1: { k: "api", at: [1, 1], n: "api-1", sub: "https://a.vn/2" }, r2: { k: "api", at: [1, 2], n: "api-2", sub: "https://a.vn/93" },
      db: { k: "db", at: [2, 1, 1, 2], n: "PostgreSQL", sub: "code là khóa chính" },
      t: { w: "table", at: [3, 1, 1, 2], title: "Bảng links (mã 2 ký tự)", cols: ["code", "url"], rows: [["", ""], ["", ""]] },
    } },
    main: { cols: 5, items: {
      c: { k: "client", at: [1, 1, 1, 3], n: "Trình duyệt" }, e: { k: "lb", at: [2, 1, 1, 3], n: "Edge (nginx)", v: "không giữ gì" },
      a1: { k: "api", at: [3, 1], n: "api-1" }, a2: { k: "api", at: [3, 3], n: "api-2" },
      rd: { k: "cache", at: [4, 1], n: "Redis cache", v: "trống" }, st: { k: "queue", at: [4, 3], n: "Stream clicks", v: "0 lượt chờ" },
      pg: { k: "db", at: [4, 2], n: "PostgreSQL", v: "clicks = 0" }, w: { k: "worker", at: [5, 1, 1, 3], n: "Worker ×2" },
    } },
    codes: { cols: 1, items: { tb: { w: "table", at: [1, 1], title: "Cùng 200 lượt bấm vào một link, đo trong repo", cols: ["", "302: tạm thời", "301: vĩnh viễn"], rows: [["Tới được API", "200", "1"], ["Đếm được", "200", "1"], ["p50", "~1,4 ms", "~0,6 ms"], ["Đổi hoặc xóa đích", "có hiệu lực ngay", "phải chờ bản cũ hết hạn"], ["Chọn khi", "cần thống kê, có thể đổi đích", "cần tải thấp nhất"]] } } },
    end: { cols: 2, items: {
      l: { w: "bars", at: [1, 1], title: "Lượt bấm tới được API, trên 200", rows: [["302", 100, "200"], ["301, edge giữ bản sao", 1, "1", "ok"]] },
      n: { w: "note", at: [2, 1], t: "Mã đến từ **số không trùng**. Chuyển hướng đến từ **cache**. Đếm thì để **làm sau**.", c: "ok" },
    } },
  },
  steps: [
    { p: 0, b: "idea", h: "Đổi một URL dài thành một mã 7 ký tự", t: "Dịch vụ nhớ cặp mã và URL. Ai mở link ngắn thì được đưa tới URL gốc.", flows: [
      { f: "u", to: "sv", m: "URL dài" }, { f: "sv", to: "m", m: "ghi nhớ", c: "alt", set: { m: { t: "02TDK01\n→ https://a.vn/ao-khoac" } } }, { f: "sv", to: "u", m: "mã 02TDK01", c: "ok" }] },
    { p: 0, b: "idea", h: "Tạo một lần, bấm rất nhiều lần", t: "Giả sử 100 triệu link mới mỗi tháng và cứ một lần tạo có 100 lượt bấm. Chỗ phải làm nhanh là **chuyển hướng**.", flows: [
      { f: "f", to: "sv", m: "GET /02TDK01", n: 9, set: { b: { rows: [["ghi: tạo link", 1, "~40", "ok"], ["đọc: bấm link", 100, "~4.000", "warn"]] } } }, { f: "sv", to: "f", m: "tới URL gốc", c: "ok", note: "Lúc cao điểm có thể tới khoảng 20.000 lượt mỗi giây." }] },

    { p: 1, b: "walk", h: "Ý đầu tiên: lấy số đếm làm mã", t: "Link thứ nhất là 0000001, thứ hai là 0000002. Không trùng, dễ làm. Nhưng ai cũng đoán được mã kế tiếp.", flows: [
      { f: "x", to: "sv", m: "GET /0000002", c: "bad", set: { t: { hl: { 1: "bad" } } } }, { f: "sv", to: "x", m: "link của người khác", c: "bad" },
      { f: "x", to: "sv", m: "GET /0000003", c: "bad", note: "Một vòng lặp là đi hết mọi link trong hệ thống.", set: { t: { hl: { 1: "bad", 2: "bad" } }, x: { v: "đọc được mọi link" } } }] },
    { p: 1, b: "heavy", h: "Mỗi lượt bấm: đọc rồi cộng thẳng vào database", t: "Vài người bấm thì không sao. Link vừa nổi thì mọi lượt bấm cùng đọc **một** dòng và tranh nhau sửa dòng đó.", flows: [
      { f: "f", to: "ap", m: "GET /mã", n: 9 }, { f: "ap", to: "db", m: "SELECT url", n: 9, c: "warn", set: { db: { v: "quá tải đọc", load: 70, s: "warn" } } },
      { f: "ap", to: "db", m: "clicks = clicks + 1", n: 9, c: "bad", note: "Các lệnh sửa cùng một dòng phải xếp hàng chờ khóa.", set: { db: { v: "xếp hàng chờ khóa", load: 100, s: "hot" }, l: { rows: [{ l: "clicks, đang bị khóa", c: [["1.201", "bad"]] }] } } },
      { f: "ap", to: "f", m: "trả lời chậm dần", c: "bad", note: "Người bấm phải đợi một việc không liên quan tới họ." }] },
    { p: 1, b: "hash", h: "Băm URL rồi kiểm tra xem mã đã có chưa", t: "Hai URL khác nhau có thể ra cùng một mã. Nếu cả hai máy hỏi trước rồi mới ghi, khe hở ở giữa làm một link bị cướp.", flows: [
      { f: "r1", to: "db", m: "mã lp có chưa?" }, { f: "r2", to: "db", m: "mã lp có chưa?", w: true }, { f: "db", to: "r1", m: "chưa", c: "warn" }, { f: "db", to: "r2", m: "chưa", c: "warn", w: true },
      { f: "r1", to: "db", m: "ghi lp", set: { t: { rows: [["lp", "https://a.vn/2"], ["", ""]] } } }, { f: "r2", to: "db", m: "ghi đè lp", c: "bad", note: "Ai bấm link của máy 1 sẽ tới nhầm chỗ.", set: { t: { rows: [["lp", "https://a.vn/93"], ["", ""]], hl: { 0: "bad" } } } }] },

    { p: 2, b: "gen", h: "Xin một lần 100 số, dùng dần trong RAM", t: "Số đến từ sequence của Postgres nên không bao giờ trùng, khỏi kiểm tra. 100 link mới chỉ hỏi database một lần.", flows: [
      { f: "g", to: "q", m: "nextval" }, { f: "q", to: "g", m: "khối 1..100", c: "ok", set: { q: { v: "khối kế tiếp: 101" }, g: { v: "còn 100 số" }, b: { rows: [{ l: "đã xin về", c: ["1", "2", "3", "...", "100"] }] } } }] },
    { p: 2, b: "gen", h: "Xáo trộn số trước khi đổi thành chữ", t: "Nhân với một số K cố định, lấy dư cho 62⁷, rồi viết bằng 62 ký tự 0-9, a-z, A-Z. Có mã này cũng không cộng 1 ra mã sau được.", flows: [
      { f: "g", to: "x", m: "n = 1" }, { f: "x", to: "o", m: "02TDK01", c: "alt", set: { o: { rows: [["1", "02TDK01"], ["2", ""], ["3", ""]] }, b: { rows: [{ l: "đã xin về", c: ["", "2", "3", "...", "100"] }] } } },
      { f: "g", to: "x", m: "n = 2" }, { f: "x", to: "o", m: "05Nhu02", c: "alt", set: { o: { rows: [["1", "02TDK01"], ["2", "05Nhu02"], ["3", ""]] }, b: { rows: [{ l: "đã xin về", c: ["", "", "3", "...", "100"] }] }, g: { v: "còn 98 số" } } }] },
    { p: 2, b: "mod", h: "Vì sao xáo trộn mà không sinh ra mã trùng?", t: "Nhân 3 rồi lấy dư cho 10: mười số vào, mười số **khác nhau** đi ra. Được vậy vì 3 và 10 không có ước chung.", set: { c: { rows: [{ l: "số đếm n", c: ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"] }, { l: "n × 3 mod 10: đủ mười số, không trùng", c: ["0", "3", "6", "9", "2", "5", "8", "1", "4", "7"].map((x) => [x, "ok"]) }, { l: "n × 2 mod 10", c: ["", "", "", "", "", "", "", "", "", ""] }] } } },
    { p: 2, b: "mod", h: "Chọn sai số nhân là trùng ngay", t: "2 và 10 có ước chung là 2, nên n = 1 và n = 6 cùng ra 2. Vì vậy K không được chia hết cho 2 hay 31, hai ước nguyên tố của 62.", set: { c: { rows: [{ l: "số đếm n", c: ["0", ["1", "warn"], "2", "3", "4", "5", ["6", "warn"], "7", "8", "9"] }, { l: "n × 3 mod 10: đủ mười số, không trùng", c: ["0", "3", "6", "9", "2", "5", "8", "1", "4", "7"].map((x) => [x, "ok"]) }, { l: "n × 2 mod 10: chỉ còn năm số", c: ["0", "2", "4", "6", "8", "0", "2", "4", "6", "8"].map((x) => [x, "bad"]) }] } } },
    { p: 2, b: "hash", h: "Vẫn muốn băm thì để khóa chính phân xử", t: "Bỏ bước hỏi trước, cứ chèn thẳng. Database chỉ cho một bên thắng; bên thua thêm muối `#1` rồi băm lại.", flows: [
      { f: "r1", to: "db", m: "INSERT lp", set: { t: { rows: [["lp", "https://a.vn/2"], ["", ""]], hl: {} } } }, { f: "r2", to: "db", m: "INSERT lp", w: true },
      { f: "db", to: "r1", m: "được", c: "ok" }, { f: "db", to: "r2", m: "mã đã có chủ", c: "warn", w: true, note: "`ON CONFLICT (code) DO NOTHING`: không chèn được dòng nào." },
      { f: "r2", to: "r2", m: "băm url + #1 = hZ", c: "warn" }, { f: "r2", to: "db", m: "INSERT hZ", c: "ok", note: "7 ký tự và 12 tỉ link thì chưa tới 0,4% phải thử lại.", set: { t: { rows: [["lp", "https://a.vn/2"], ["hZ", "https://a.vn/93"]], hl: { 1: "ok" } } } }] },
    { p: 2, b: "main", h: "Lượt bấm đầu tiên: hỏi tới tận database", t: "Redis chưa có nên API đọc Postgres rồi chép vào Redis, giữ 1 giờ. Cách này gọi là cache-aside.", flows: [
      { f: "c", to: "e", m: "GET /02TDK01" }, { f: "e", to: "a1", m: "GET /02TDK01" }, { f: "a1", to: "rd", m: "có l:02TDK01?", c: "warn", note: "Chưa có." },
      { f: "a1", to: "pg", m: "SELECT url" }, { f: "a1", to: "rd", m: "nhớ 1 giờ", c: "alt", set: { rd: { v: "giữ 02TDK01", s: "good" } } },
      { f: "a1", to: "e", m: "302", c: "ok" }, { f: "e", to: "c", m: "302 + URL gốc", c: "ok" }] },
    { p: 2, b: "main", h: "Những lượt sau: Redis trả lời, database nghỉ", t: "Máy API nào cũng dùng chung cache này. Trong repo, 200 lượt bấm thì Redis trúng 199.", flows: [
      { f: "c", to: "e", m: "GET", n: 5 }, { f: "e", to: "a2", m: "GET", n: 5 }, { f: "a2", to: "rd", m: "có l:02TDK01?", n: 5 }, { f: "rd", to: "a2", m: "có", c: "ok" }, { f: "a2", to: "e", m: "302", c: "ok" }, { f: "e", to: "c", m: "302", c: "ok" }] },
    { p: 2, b: "main", h: "Đếm lượt bấm mà không bắt người bấm chờ", t: "API chỉ thả một tin vào stream rồi trả lời ngay. Worker gom tối đa 500 tin một lô, cộng dồn rồi mới ghi database.", flows: [
      { f: "a2", to: "st", m: "XADD, không chờ", n: 6, set: { st: { v: "200 lượt chờ" } } }, { f: "st", to: "w", m: "một lô 200 lượt", c: "alt", set: { w: { v: "cộng dồn: +200" } } },
      { f: "w", to: "pg", m: "clicks + 200", c: "ok", note: "Một transaction thay vì 200 lệnh sửa.", set: { pg: { v: "clicks = 200" } } }, { f: "w", to: "st", m: "XACK, đã xong", c: "ok", set: { st: { v: "0 lượt chờ" }, w: { v: "" } } }] },
    { p: 2, b: "main", h: "Dùng 301 thì edge trả lời thay luôn", t: "301 nghĩa là “mãi mãi ở đó”, nên edge được giữ bản sao tối đa 300 giây. API không biết có lượt bấm, nên **không đếm được**.", set: { pg: { v: "clicks = 1" } }, flows: [
      { f: "c", to: "e", m: "GET", note: "Lượt đầu vẫn vào tới API." }, { f: "e", to: "a1", m: "GET" }, { f: "a1", to: "e", m: "301, giữ 300 giây", c: "alt", set: { e: { v: "giữ bản 301", s: "good" } } },
      { f: "c", to: "e", m: "GET", n: 6 }, { f: "e", to: "c", m: "301 từ bản sao", c: "ok", note: "199 lượt sau dừng ở đây; thống kê chỉ thấy 1." }] },
    { p: 2, b: "codes", h: "301 hay 302: đổi thống kê lấy tải thấp", t: "Dự án mặc định dùng 302. Chỉ chọn 301 khi chắc chắn đích không đổi và không cần đếm.", set: { tb: { hl: { 1: "warn" } } } },
    { p: 2, b: "main", h: "Nhớ cả những mã không tồn tại", t: "Kẻ dò mã bịa ra mã ngẫu nhiên. Redis ghi nhớ “không có” trong 60 giây, nên hỏi lại cùng mã thì không tới database.", reset: true, flows: [
      { f: "c", to: "e", m: "GET /zz1", c: "warn" }, { f: "e", to: "a1", m: "GET /zz1", c: "warn" }, { f: "a1", to: "pg", m: "SELECT", c: "warn", note: "Không thấy dòng nào." },
      { f: "a1", to: "rd", m: "zz1 = không có", c: "alt", set: { rd: { v: "zz1: không có, 60 giây" } } }, { f: "a1", to: "e", m: "404", c: "bad", set: { e: { v: "giữ 404" } } }, { f: "e", to: "c", m: "404", c: "bad" }] },

    { p: 3, b: "main", h: "Redis sập: link vẫn mở được", t: "API đọc thẳng Postgres. Chậm hơn và nặng hơn, nhưng người bấm vẫn tới nơi. Chỉ mất phần đếm trong lúc đó.", reset: true, set: { rd: { s: "down", v: "không trả lời" }, st: { s: "down", v: "không trả lời" } }, flows: [
      { f: "c", to: "e", m: "GET" }, { f: "e", to: "a1", m: "GET" }, { f: "a1", to: "rd", m: "hỏi cache", c: "bad", x: true }, { f: "a1", to: "pg", m: "SELECT url", c: "warn", set: { pg: { v: "nhận mọi lượt đọc", s: "warn" } } },
      { f: "a1", to: "e", m: "302", c: "ok", note: "Kèm `X-Cache: nocache` để biết đang chạy không cache." }, { f: "e", to: "c", m: "302", c: "ok" }] },
    { p: 3, b: "main", h: "Worker chết giữa chừng: có thể đếm dư", t: "Worker ghi database xong nhưng chết trước khi báo đã xong. Stream tưởng lô đó chưa ai làm, nên sau 30 giây giao lại.", reset: true, set: { st: { v: "50 lượt chờ" } }, flows: [
      { f: "st", to: "w", m: "50 lượt", c: "alt" }, { f: "w", to: "pg", m: "clicks + 50", c: "ok", set: { pg: { v: "clicks = 50" }, w: { s: "down", v: "một bản chết" } } }, { f: "w", to: "st", m: "XACK", c: "bad", x: true },
      { f: "st", to: "w", m: "giao lại 50 lượt", c: "warn", set: { w: { s: "", v: "bản còn lại nhận" } } }, { f: "w", to: "pg", m: "clicks + 50 nữa", c: "bad", note: "Ít nhất một lần: không mất lượt nào, nhưng có thể dư.", set: { pg: { v: "clicks = 100, dư 50", s: "warn" }, st: { v: "0 lượt chờ" } } }] },
    { p: 3, b: "main", h: "Xóa link 301 nhưng nó vẫn chạy", t: "Xóa ở Postgres và Redis chưa đủ. Bản sao ở edge và trình duyệt nằm ngoài tầm với, phải chờ hết 300 giây.", reset: true, set: { e: { v: "giữ bản 301", s: "warn" }, rd: { v: "giữ 02TDK01" } }, flows: [
      { f: "a1", to: "pg", m: "DELETE", c: "warn", set: { pg: { v: "đã xóa" } } }, { f: "a1", to: "rd", m: "xóa l:02TDK01", c: "warn", set: { rd: { v: "trống" } } },
      { f: "c", to: "e", m: "GET /02TDK01" }, { f: "e", to: "c", m: "301, bản cũ", c: "bad", note: "Với link 302 thì lúc này đã là 404." }] },

    { p: 4, b: "end", h: "Điều cần giữ lại", t: "Ghi rất ít, đọc rất nhiều. Cả thiết kế xoay quanh việc giữ cho đường chuyển hướng ngắn nhất." },
  ],
  book: {
    nums: [["62⁷ ≈ 3,5 nghìn tỉ", "số mã 7 ký tự; 12 tỉ link sau 10 năm dùng chưa tới 0,4%"], ["40 và 4.000", "lượt ghi và lượt đọc mỗi giây, tỉ lệ 1:100"], ["~35 GB", "RAM để giữ 20% link nóng mỗi ngày"], ["1 giờ, 60 giây, 300 giây", "Redis nhớ link, nhớ mã không có, edge giữ 301"], ["500", "lượt bấm tối đa mỗi lô worker xử lý"]],
    ask: ["Mã ngắn, không trùng, khó dò.", "Chuyển hướng cực nhanh dù đọc gấp 100 lần ghi.", "Đếm được lượt bấm mà không làm chậm người bấm.", "Link có thể hết hạn, bị xóa, hoặc tự chọn tên."],
    naive: [
      ["Lấy số đếm 1, 2, 3 làm mã", "Ai cũng dò hết link của người khác", "Nhân với K rồi lấy dư cho 62⁷ trước khi đổi ra chữ"],
      ["Băm URL, hỏi database có chưa, rồi ghi", "Hai máy cùng thấy “chưa có”, ghi đè nhau", "`INSERT ... ON CONFLICT DO NOTHING`, thua thì thêm muối"],
      ["`UPDATE clicks = clicks + 1` khi chuyển hướng", "Mọi lượt bấm tranh khóa một dòng", "Thả vào stream, worker cộng dồn theo lô"],
      ["Chỉ cache link có thật", "Dò mã ngẫu nhiên đâm thẳng database", "Nhớ “không có” trong 60 giây"],
    ],
    flow: [
      ["Tạo link", ["Kiểm tra URL: chỉ http/https, tối đa 2.048 ký tự, không trỏ về chính domain ngắn", "Lấy số kế tiếp trong khối 100 số", "Xáo trộn, đổi ra base62 đủ 7 ký tự", "Ghi Postgres, xóa dấu “không có” cũ trong Redis"]],
      ["Chuyển hướng", ["Edge còn giữ bản 301 thì trả luôn", "API hỏi Redis; không có thì đọc Postgres rồi chép vào Redis", "Thả một tin vào stream `clicks`, không chờ", "Trả 302 (không ai được giữ) hoặc 301 (được giữ 300 giây)"]],
      ["Đếm", ["Worker đọc một lô tối đa 500 tin", "Cộng dồn theo phút, theo nguồn", "Ghi trong một transaction, rồi mới `XACK`"]],
    ],
    why: [
      ["Số đếm + base62 thay vì băm", "Không bao giờ trùng, không phải thử lại", "Cần một sequence chung; khởi động lại thì bỏ phần khối còn lại"],
      ["302 làm mặc định", "Đếm đủ, đổi đích được ngay", "Mọi lượt bấm đều tới server"],
      ["Đếm qua stream", "Database không nằm trên đường chuyển hướng", "Thống kê trễ vài giây, có thể đếm dư"],
      ["Ba lớp cache: trình duyệt, edge, Redis", "Hầu hết lượt bấm không chạm Postgres", "Xóa hay đổi link phải nghĩ tới từng lớp"],
      ["`proxy_cache_lock` ở edge", "Nhiều người cùng hỏi một mã mới thì chỉ một request đi tiếp", "Những người còn lại chờ request đó"],
    ],
    fail: [["Redis sập", "Chuyển hướng đọc thẳng Postgres; lượt bấm lúc đó không được đếm"], ["Worker dừng", "Lượt bấm nằm chờ trong stream, chạy lại là đếm bù"], ["Worker chết sau khi ghi, trước khi XACK", "Lô được giao lại sau 30 giây, đếm dư"], ["API khởi động lại", "Bỏ phần còn lại của khối 100 số; mã không trùng, chỉ hổng số"], ["Link quá hạn", "Trả `410 Gone`, khác với 404 là chưa từng có"]],
    fixed: ["README ghi số 4217 thành mã `0ew6vpO`, nhưng code cho ra mã khác. Chỉ sai trong tài liệu.", "Sửa ví dụ thành `b4u5L61` và thêm một test giữ đúng ví dụ này.", "Đã chạy test bằng Node, đạt.", "Ví dụ trong tài liệu nên có test đi kèm, nếu không nó sẽ lệch dần mà không ai hay."],
    terms: [["Base62", "viết số bằng 62 ký tự: 0-9, a-z, A-Z"], ["Song ánh", "mỗi đầu vào ra đúng một đầu ra riêng, không trùng"], ["Cache-aside", "ứng dụng tự hỏi cache trước, không có thì đọc DB rồi chép vào cache"], ["Negative cache", "nhớ cả kết quả “không có”"], ["Consumer group", "nhóm worker chia nhau một stream, mỗi tin giao cho một worker"]],
    remember: ["Đọc gấp 100 lần ghi: tối ưu đường chuyển hướng trước.", "Mã từ số đếm thì không trùng; mã từ hàm băm thì **phải** xử lý trùng.", "Xáo trộn chỉ che mắt, không phải mã hóa: biết K là đảo ngược được.", "301 giảm tải nhưng mất thống kê và khó thu hồi.", "Đừng để việc đếm nằm trên đường của người dùng.", "Báo xong **sau** khi ghi: không mất, nhưng có thể dư."],
    qa: [
      ["Vì sao nhân với K rồi lấy dư không làm trùng mã?", "Vì K không có ước chung với 62⁷. Khi đó phép nhân có phép đảo, nên mỗi mã chỉ ứng với đúng một số đếm."],
      ["Đổi đích của một link 301 đã phát hành được không?", "Đổi trong database thì được, nhưng edge và trình duyệt còn giữ bản cũ tới hết `max-age`, ở đây là 300 giây."],
      ["Khi nào nên dùng mã 8 ký tự với cách băm?", "Khi tỉ lệ phải thử lại tăng rõ. Xác suất va lần đầu xấp xỉ tỉ lệ mã đã dùng, nên theo dõi chính tỉ lệ đó."],
      ["Muốn đếm chính xác từng lượt bấm thì sao?", "Ghi ID sự kiện cuối đã xử lý trong cùng transaction với số đếm, gặp sự kiện cũ thì bỏ qua."],
      ["Muốn đếm số người khác nhau thay vì số lượt?", "Dùng HyperLogLog: vài KB mỗi link, sai số nhỏ, không phải lưu mọi IP."],
    ],
  },
};
