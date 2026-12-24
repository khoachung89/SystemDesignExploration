const SCENE = {
  id: "v1-ch04", vol: 1, ch: 4, title: "Rate limiter", vi: "Giới hạn tốc độ", folder: "vol1/ch04-rate-limiter",
  one: "Mỗi người gọi có một ngân sách request; gateway hỏi một bộ đếm chung bằng **một lệnh nguyên tử** rồi cho qua hoặc trả 429.",
  search: "Step-by-step animation in Vietnamese of a distributed rate limiter: a gateway checks a shared Redis counter before letting requests through. Shows the race condition of naive counting, the token bucket, and what happens when Redis dies.",
  comps: [
    { n: "nginx", k: "lb", on: ["ng"], role: "Chia request cho các gateway và **ghi đè** `X-Forwarded-For` bằng IP thật.", miss: "Thiếu nó: client tự khai IP giả để có hạn mức mới." },
    { n: "Gateway", k: "api", on: ["g1", "g2"], role: "Chọn luật theo đường dẫn, chọn khóa đếm, hỏi Redis, rồi chuyển tiếp hoặc trả 429.", miss: "Thiếu nó: mỗi dịch vụ phải tự viết lại phần chặn." },
    { n: "Redis", k: "cache", on: ["rd"], role: "Giữ bộ đếm **dùng chung** và chạy Lua script trọn vẹn, không xen kẽ.", miss: "Thiếu nó: mỗi gateway đếm riêng, hạn mức nhân theo số gateway." },
    { n: "Upstream", k: "api", on: ["up"], role: "Dịch vụ được bảo vệ, chỉ nhận request đã qua cửa.", miss: "Đây là thứ sẽ sập nếu không có limiter." },
  ],
  boards: {
    bare: { cols: 3, items: {
      a: { k: "client", at: [1, 1], n: "Khách bình thường" }, b: { k: "client", at: [1, 2], n: "Script lỗi", sub: "vòng lặp vô tận" },
      up: { k: "api", at: [2, 1, 1, 2], n: "Upstream", sub: "dịch vụ thật", v: "tải 10%", load: 10 },
      say: { w: "note", at: [3, 1, 1, 2], t: "Một người gọi quá nhiều thì **mọi người** cùng chịu.", c: "bad", hide: true },
    } },
    naive: { cols: 4, items: {
      c: { k: "client", at: [1, 1, 1, 2], n: "Client", sub: "hạn mức 5" },
      g1: { k: "api", at: [2, 1], n: "Gateway 1" }, g2: { k: "api", at: [2, 2], n: "Gateway 2" },
      rd: { k: "cache", at: [3, 1, 1, 2], n: "Redis", v: "đếm = 4" },
      up: { k: "api", at: [4, 1], n: "Upstream" },
      out: { w: "note", at: [4, 2], t: "6 request lọt qua hạn mức 5", c: "bad", hide: true },
    } },
    edge: { cols: 1, items: {
      tl: { w: "time", at: [1, 1], title: "Cửa sổ cố định: 5 request mỗi 5 giây", label: "Trục thời gian", from: 0, to: 10, ticks: ["10:00:00", "10:00:05", "10:00:10"], spans: [{ a: 0, b: 5, t: "ô 1: 0/5" }, { a: 5, b: 10, t: "ô 2: 0/5" }], lanes: ["Bộ đếm của từng ô", "Request tới"], marks: [] },
      say: { w: "note", at: [1, 2], t: "10 request qua trong 0,3 giây, **gấp đôi** hạn mức, mà không ô nào báo vượt.", c: "bad", hide: true },
    } },
    main: { cols: 5, items: {
      c: { k: "client", at: [1, 2], n: "Client", sub: "key: demo" },
      ng: { k: "lb", at: [2, 2], n: "nginx", sub: "chia tải" },
      g1: { k: "api", at: [3, 1], n: "Gateway 1" }, g2: { k: "api", at: [3, 3], n: "Gateway 2" },
      rd: { k: "cache", at: [4, 2], n: "Redis", sub: "chạy Lua" },
      up: { k: "api", at: [5, 1], n: "Upstream", v: "nhận 0" },
      bk: { w: "cells", at: [5, 2, 1, 2], title: "Xô token của demo", rows: [{ l: "sức chứa 5, nạp 1 mỗi giây", c: ["●", "●", "●", "●", "●"] }] },
    } },
    algo: { cols: 1, items: { tb: { w: "table", at: [1, 1], title: "Cùng 12 request ập tới, hạn mức 5", cols: ["Thuật toán", "Phải nhớ", "Kết quả", "Dùng khi"], rows: [["Cửa sổ cố định", "1 số", "5 qua, nhưng dồn được ở mép", "hạn mức thô theo ngày"], ["Nhật ký trượt", "1 mốc mỗi request", "5 qua, chính xác", "đăng nhập, OTP"], ["Bộ đếm trượt", "2 số", "gần đúng, rẻ", "hạn mức lớn theo phút"], ["Xô token", "2 số", "5 qua ngay, rồi 1 mỗi giây", "API công khai nói chung"], ["Xô rò rỉ", "1 số", "5 vào hàng, ra đều 1 mỗi giây", "phía sau không chịu được dồn"]] } } },
    end: { cols: 2, items: {
      l: { w: "bars", at: [1, 1], title: "Request lọt qua khi hạn mức là 5", rows: [["Đọc rồi ghi, 2 gateway", 60, "6", "bad"], ["Cửa sổ cố định, sát mép", 100, "10", "bad"], ["Lua + xô token", 50, "5", "ok"]] },
      n: { w: "note", at: [2, 1], t: "**Đọc, so sánh và ghi** phải là một bước. Limiter hỏng thì quyết định trước: cho qua hay chặn.", c: "ok" },
    } },
  },
  steps: [
    { p: 0, b: "bare", h: "Một API công khai, hai kiểu người gọi", t: "Lúc bình thường dịch vụ rảnh rang. Nhưng ai cũng gọi được, kể cả một script viết sai.", flows: [{ f: "a", to: "up", m: "GET /orders", c: "ok", note: "Khách gọi vài lần mỗi phút." }] },
    { p: 0, b: "bare", h: "Một script lỗi chiếm hết tài nguyên", t: "Script gọi liên tục. Dịch vụ không phân biệt ai với ai, nên khách tử tế cũng không vào được.", flows: [
      { f: "b", to: "up", m: "hàng nghìn lần", n: 9, c: "bad", note: "Mỗi lần gọi đều được phục vụ như nhau.", set: { up: { v: "tải 100%", load: 100, s: "hot" } } },
      { f: "a", to: "up", m: "GET /orders", x: true, c: "bad", note: "Hết chỗ, request của khách bị rớt.", set: { say: { hide: false } } }] },

    { p: 1, b: "naive", h: "Ý đầu tiên: đọc bộ đếm, so sánh, rồi ghi lại", t: "Hạn mức 5, đã dùng 4. Còn đúng **một** chỗ, và hai request tới cùng lúc ở hai gateway.", flows: [
      { f: "c", to: "g1", m: "request A" }, { f: "c", to: "g2", m: "request B", w: true },
      { f: "g1", to: "rd", m: "GET", note: "Gateway 1 đọc bộ đếm." }, { f: "g2", to: "rd", m: "GET", w: true, note: "Gateway 2 cũng đọc, trước khi ai kịp ghi." }] },
    { p: 1, b: "naive", h: "Cả hai cùng đọc thấy 4", t: "Giữa lúc đọc và lúc ghi có một khe hở. Hai gateway đều tin rằng chỗ cuối cùng là của mình.", flows: [
      { f: "rd", to: "g1", m: "4", c: "warn", set: { g1: { v: "4 < 5, cho qua" } } }, { f: "rd", to: "g2", m: "4", c: "warn", w: true, set: { g2: { v: "4 < 5, cho qua" } } },
      { f: "g1", to: "rd", m: "SET 5", c: "bad" }, { f: "g2", to: "rd", m: "SET 5", c: "bad", w: true, note: "Ghi đè lên nhau: 6 request mà bộ đếm chỉ là 5.", set: { rd: { v: "đếm = 5", s: "hot" } } },
      { f: "g1", to: "up", m: "A", c: "bad" }, { f: "g2", to: "up", m: "B", c: "bad", w: true, set: { out: { hide: false } } }] },
    { p: 1, b: "edge", h: "Đếm theo ô thời gian cũng có kẽ hở", t: "Cách rẻ nhất là chia giờ thành ô 5 giây. Người gọi dồn 5 request vào **cuối** ô đầu.", set: { tl: { spans: [{ a: 0, b: 5, t: "ô 1: 5/5", c: "warn" }, { a: 5, b: 10, t: "ô 2: 0/5" }], marks: [{ at: 4.2, t: "", lane: 1 }, { at: 4.35, t: "", lane: 1 }, { at: 4.5, t: "", lane: 1 }, { at: 4.65, t: "", lane: 1 }, { at: 4.8, t: "", lane: 1 }] } } },
    { p: 1, b: "edge", h: "Sang ô mới, bộ đếm về 0", t: "Thêm 5 request ở **đầu** ô sau. Từng ô đều đúng luật, nhưng dịch vụ phía sau nhận một cú dồn gấp đôi.", set: { say: { hide: false }, tl: { spans: [{ a: 0, b: 5, t: "ô 1: 5/5", c: "warn" }, { a: 5, b: 10, t: "ô 2: 5/5", c: "warn" }], marks: [4.2, 4.35, 4.5, 4.65, 4.8, 5.1, 5.25, 5.4, 5.55, 5.7].map((at) => ({ at, t: "", lane: 1, c: "bad" })) } } },

    { p: 2, b: "main", h: "Đặt một cửa kiểm soát trước dịch vụ", t: "Mọi request qua gateway trước. Bộ đếm nằm ở Redis để mọi gateway cùng nhìn một con số.", flows: [
      { f: "c", to: "ng", m: "GET /api", note: "Kèm API key để biết ai đang gọi." },
      { f: "ng", to: "g1", m: "+ IP thật", note: "nginx ghi đè `X-Forwarded-For`, client không khai gian được." }] },
    { p: 2, b: "main", h: "Hỏi và trừ ngân sách trong một lệnh", t: "Gateway gửi **một** Lua script. Redis đọc, tính và ghi xong mới nhận lệnh khác, nên không còn khe hở.", flows: [
      { f: "g1", to: "rd", m: "EVALSHA", note: "Kèm khóa `key:demo`, giờ hiện tại, sức chứa, tốc độ nạp." },
      { f: "rd", to: "bk", m: "lấy 1 token", c: "alt", set: { bk: { rows: [{ l: "còn 4, nạp 1 mỗi giây", c: ["●", "●", "●", "●", ""] }] } } },
      { f: "rd", to: "g1", m: "được, còn 4", c: "ok" },
      { f: "g1", to: "up", m: "chuyển tiếp", c: "ok", set: { up: { v: "nhận 1" } } }] },
    { p: 2, b: "main", h: "Hai gateway hỏi cùng lúc vẫn đúng", t: "Hai script tới cùng lúc thì xếp hàng trong Redis. Mỗi script thấy kết quả của script trước.", flows: [
      { f: "g1", to: "rd", m: "EVALSHA" }, { f: "g2", to: "rd", m: "EVALSHA", w: true, note: "Phải chờ script kia chạy xong.", set: { bk: { rows: [{ l: "còn 2, nạp 1 mỗi giây", c: ["●", "●", "", "", ""] }] } } },
      { f: "rd", to: "g1", m: "còn 3", c: "ok" }, { f: "rd", to: "g2", m: "còn 2", c: "ok", w: true, set: { up: { v: "nhận 3" } } }] },
    { p: 2, b: "main", h: "Hết token thì chặn ngay tại cửa", t: "Dồn thêm vài request là xô cạn. Gateway trả 429 kèm thời gian nên thử lại, dịch vụ không hề hay biết.", set: { bk: { rows: [{ l: "còn 0, chờ nạp", c: ["", "", "", "", ""] }] }, up: { v: "nhận 5" } }, flows: [
      { f: "g2", to: "rd", m: "EVALSHA" }, { f: "rd", to: "g2", m: "hết, chờ 1 giây", c: "bad" },
      { f: "g2", to: "ng", m: "429", c: "bad", note: "Kèm `Retry-After: 1`." }, { f: "ng", to: "c", m: "429", c: "bad", note: "Client ngoan sẽ lùi lại rồi thử sau." }] },
    { p: 2, b: "main", h: "Thời gian trôi, token tự đầy lại", t: "Không cần tiến trình nạp chạy nền: chỉ lưu **số token** và **mốc cập nhật cuối**, có request mới tính bù.", flows: [
      { f: "rd", to: "bk", m: "3 giây = +3", c: "alt", note: "Tính từ mốc cũ tới bây giờ.", set: { bk: { rows: [{ l: "còn 3, nạp 1 mỗi giây", c: ["●", "●", "●", "", ""] }] } } }] },
    { p: 2, b: "algo", h: "Năm thuật toán, chọn theo thứ đứng phía sau", t: "Xô token là mặc định hợp lý: cho dồn ngắn nhưng giữ đúng tốc độ trung bình.", set: { tb: { hl: { 3: "ok" } } } },

    { p: 3, b: "main", h: "Redis sập thì sao?", t: "Gateway chỉ chờ 300 ms. Mặc định là **cho qua**: lớp bảo vệ hỏng không nên kéo cả API ngừng theo.", set: { rd: { s: "down", v: "không trả lời" }, bk: { title: "Không đọc được", rows: [{ l: "tạm thời không đếm", c: ["", "", "", "", ""] }] }, up: { v: "nhận 5" } }, flows: [
      { f: "c", to: "ng", m: "GET /api" }, { f: "ng", to: "g1", m: "GET /api" },
      { f: "g1", to: "rd", m: "EVALSHA", x: true, c: "bad", note: "Hết 300 ms, không đợi thêm." },
      { f: "g1", to: "up", m: "cho qua", c: "warn", note: "Phản hồi có `x-ratelimit-degraded` để còn biết mà báo động.", set: { up: { v: "nhận 6" } } }] },
    { p: 3, b: "main", h: "Có những luật phải chặn khi không chắc", t: "Với thứ đắt tiền hoặc dễ bị lạm dụng, đổi `on_redis_error` thành `deny`: thà trả 503 còn hơn mở toang cửa.", flows: [
      { f: "g2", to: "rd", m: "EVALSHA", x: true, c: "bad" }, { f: "g2", to: "ng", m: "503", c: "warn", note: "Đổi lại, limiter trở thành điểm chết." }] },

    { p: 4, b: "end", h: "Điều cần giữ lại", t: "Phần khó không phải là đếm, mà là đếm **đúng** khi nhiều máy cùng đếm." },
  ],
  book: {
    nums: [["300 ms", "gateway chờ Redis tối đa"], ["2 số", "xô token phải nhớ cho mỗi người gọi"], ["×2, ×5", "hạn mức gói free và pro so với ẩn danh"]],
    ask: ["Chặn người gọi quá nhiều **trước khi** tốn tài nguyên phía sau.", "Nhiều gateway vẫn đếm đúng một con số.", "Đổi luật không cần khởi động lại.", "Client biết còn bao nhiêu và khi nào thử lại."],
    naive: [
      ["Đọc bộ đếm, so sánh, ghi lại", "Hai gateway cùng đọc 4, cùng cho qua: 6 lọt hạn mức 5", "Lua script chạy nguyên tử trong Redis"],
      ["Mỗi gateway tự đếm trong RAM", "Hạn mức thật bằng hạn mức nhân số gateway", "Bộ đếm chung ở Redis"],
      ["Đếm theo ô thời gian cố định", "Dồn sát mép: 10 request trong 0,3 giây", "Xô token hoặc bộ đếm trượt"],
      ["Tin `X-Forwarded-For` client gửi", "Đổi header là có hạn mức mới", "nginx ghi đè bằng IP thật"],
    ],
    flow: [
      ["Được phép", ["Client gửi request kèm API key", "nginx ghi IP thật, chọn một gateway", "Gateway chọn luật đầu tiên khớp đường dẫn, chọn khóa theo key hoặc IP", "Redis chạy script: tính bù token, trừ 1, trả về số còn lại", "Gateway chuyển tiếp, gắn `RateLimit-Remaining`"]],
      ["Bị chặn", ["Script trả về hết token và thời gian chờ", "Gateway trả `429` kèm `Retry-After`", "Upstream không nhận gì"]],
    ],
    why: [
      ["Gateway riêng thay vì middleware", "Một chỗ, chặn sớm, dùng cho mọi ngôn ngữ", "Thêm một chặng mạng, gateway phải rất nhanh"],
      ["Xô token làm mặc định", "Cho dồn ngắn, chỉ nhớ 2 số", "Phía sau phải chịu được cú dồn bằng sức chứa"],
      ["Xô rò rỉ khi phía sau yếu", "Lưu lượng ra phẳng", "Người gọi phải chờ, gateway giữ kết nối"],
      ["Redis hỏng thì cho qua", "API vẫn sống", "Tạm thời không có giới hạn"],
    ],
    fail: [["Redis không trả lời", "Quá 300 ms thì cho qua, gắn `x-ratelimit-degraded`; hoặc trả 503 nếu luật chọn `deny`"], ["File luật sai cú pháp", "Giữ luật cũ, ghi cảnh báo vào log"], ["Key bịa", "Đếm theo IP với gói ẩn danh, không cấp bộ đếm mới"], ["Đồng hồ các gateway lệch", "Cửa sổ lệch theo; cần NTP, hoặc cho script đọc `TIME` của Redis"]],
    terms: [["Fail open", "bộ phận bảo vệ hỏng thì cho qua"], ["Burst", "một loạt request dồn trong thời gian rất ngắn"], ["EVALSHA", "gọi script đã nạp sẵn bằng mã băm, khỏi gửi lại nội dung"]],
    remember: ["Đọc, tính, ghi phải nằm trong **một** thao tác nguyên tử.", "Cửa sổ cố định cho lọt tới **gấp đôi** ở mép hai ô.", "Xô token: cho dồn ngắn. Xô rò rỉ: ép phẳng, đổi bằng thời gian chờ.", "429 luôn đi kèm `Retry-After`.", "Quyết định trước: limiter hỏng thì mở hay đóng."],
    qa: [
      ["Hai data center, mỗi nơi một Redis: hạn mức 100/phút còn đúng không?", "Không, tối đa thành 200. Có thể chia sẵn hạn mức cho từng nơi, định tuyến mỗi người gọi về một nơi cố định, hoặc đồng bộ định kỳ và chấp nhận sai số."],
      ["Khi nào nên đếm tạm trong RAM của gateway?", "Khi một lượt hỏi Redis cho mỗi request là quá đắt và chấp nhận sai số. Càng lâu mới đồng bộ thì càng dễ lọt quá hạn mức."],
      ["Vì sao không chỉ giới hạn theo IP?", "Cả công ty có thể chung một IP sau NAT, còn kẻ tấn công có hàng nghìn IP. Ưu tiên API key hoặc tài khoản, IP chỉ là phương án cuối."],
    ],
  },
};
