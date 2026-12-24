const SCENE = {
  id: "v1-ch14", vol: 1, ch: 14, title: "Video sharing", vi: "Chia sẻ video", folder: "vol1/ch14-video-sharing",
  one: "File gốc đi **thẳng vào kho**, worker mã hóa nó thành nhiều mức chất lượng cắt đoạn 4 giây, và CDN phát từng đoạn; máy người xem tự chọn mức cho đoạn kế tiếp.",
  search: "Step-by-step animation in Vietnamese of a video sharing system: resumable multipart upload with signed links, a task graph of ffmpeg workers, and HLS adaptive playback through a CDN. Shows why one big file and one server fail, and how a dead worker is replaced.",
  comps: [
    { n: "API", k: "api", on: ["api", "app"], role: "Tạo video, **ký link** upload, nhận tin từ kho, xếp việc, đếm lượt xem. Không chạm vào byte của video.", miss: "Thiếu nó: không ai quyết định được ai được gửi file nào." },
    { n: "Kho file", k: "store", on: ["st", "blob"], role: "Nhận từng phần 5 MB qua link đã ký, ghép lại, rồi tự báo cho API. Giữ cả bản gốc (riêng tư) lẫn bản đã mã hóa (công khai).", miss: "Thiếu nó: hàng GB phải chảy qua API." },
    { n: "PostgreSQL", k: "db", on: ["pg"], role: "Nguồn sự thật: video, và trạng thái **từng bước** xử lý.", miss: "Thiếu nó: mất tin trong hàng đợi là mất luôn việc." },
    { n: "Redis", k: "queue", on: ["q", "rd"], role: "Chuyển lời nhắc có việc tới worker, và cộng dồn lượt xem.", miss: "Thiếu nó: worker phải hỏi database liên tục, mỗi lượt xem là một lần ghi." },
    { n: "Worker", k: "worker", on: ["w1", "w2", "w", "ins", "a", "b", "c", "img", "pack", "pub"], role: "Mỗi lúc nhận một bước (đọc file, mã hóa, làm ảnh, ghép danh sách phát) và gửi nhịp tim khi đang làm.", miss: "Thiếu nó: máy chủ web phải tự mã hóa và nghẽn CPU." },
    { n: "CDN", k: "cdn", on: ["cdn"], role: "Giữ bản sao các đoạn video gần người xem, che cho kho gốc.", miss: "Thiếu nó: máy gốc phải gánh khoảng 130 Gbit/s." },
    { n: "Trình phát", k: "client", on: ["u", "v1", "v2", "p1", "p2", "p3", "v"], role: "Khi đăng: chia file thành phần. Khi xem: đo mạng và **tự chọn** mức cho đoạn kế tiếp.", miss: "Thiếu nó: mạng yếu là đứng hình." },
  ],
  boards: {
    naive: { cols: 4, items: {
      u: { k: "client", at: [1, 1], n: "Người đăng", sub: "file 40 MB" }, v1: { k: "phone", at: [1, 2], n: "Người xem A", sub: "mạng 1 Mbit/s" }, v2: { k: "client", at: [1, 3], n: "Người xem B", sub: "mạng nhanh" },
      api: { k: "api", at: [2, 1, 1, 3], n: "Máy chủ web", sub: "làm hết mọi việc", v: "tải 10%", load: 10 },
      st: { k: "store", at: [3, 1, 1, 3], n: "Ổ đĩa", v: "trống" },
      f: { w: "cells", at: [4, 1, 1, 3], title: "File trên đường gửi", rows: [{ l: "mỗi ô 5 MB", c: ["", "", "", "", "", "", "", ""] }] },
    } },
    size: { cols: 1, items: { tb: { w: "table", at: [1, 1], title: "Hai luồng không giống nhau chút nào", cols: ["", "Đăng và xử lý", "Xem"], rows: [["Mỗi ngày", "50.000 video", "25 triệu lượt"], ["Tốn nhất là", "CPU: khoảng 130 lõi chạy liên tục", "băng thông: khoảng 130 Gbit/s"], ["Được phép chậm?", "vài phút cũng được", "phải phát trong 1 tới 2 giây"]] } } },
    stall: { cols: 1, items: {
      tl: { w: "time", at: [1, 1], title: "Một file 720p duy nhất, mạng 1 Mbit/s", from: 0, to: 30, ticks: ["0 s", "10 s", "20 s", "30 s"], lanes: ["Tải về: 4 giây phim ở 2.500 kbit/s là 10 Mbit", "Màn hình"], spans: [{ a: 0, b: 10, t: "phim 0-4 s" }, { a: 10, b: 20, t: "phim 4-8 s" }, { a: 20, b: 30, t: "phim 8-12 s" }] },
      say: { w: "note", at: [1, 2], t: "Mạng này thừa sức xem 240p (400 kbit/s), nhưng không có bản đó để mà chọn.", c: "bad", hide: true },
    } },
    up: { cols: 4, items: {
      u: { k: "client", at: [1, 1, 1, 3], n: "Trình duyệt", sub: "file 40 MB, 8 phần" },
      api: { k: "api", at: [2, 1], n: "API", sub: "giữ bí mật để ký" }, blob: { k: "store", at: [3, 3], n: "Kho file", v: "chưa có gì" },
      pg: { k: "db", at: [3, 1], n: "PostgreSQL", v: "chưa có video" }, q: { k: "queue", at: [4, 1], n: "Redis Stream", v: "0 việc" },
      f: { w: "cells", at: [4, 3], title: "Phần đã nằm trong kho", rows: [{ l: "mỗi phần 5 MB", c: ["", "", "", "", "", "", "", ""] }] },
    } },
    dag: { cols: 4, items: {
      ins: { k: "search", at: [1, 2, 1, 2], n: "inspect", sub: "đọc cỡ, thời lượng", v: "xếp hàng", s: "warn" },
      a: { k: "worker", at: [2, 1], n: "r240", v: "chờ", s: "off" }, b: { k: "worker", at: [2, 2], n: "r360", v: "chờ", s: "off" }, c: { k: "worker", at: [2, 3], n: "r720", v: "chờ", s: "off" },
      img: { k: "worker", at: [3, 4], n: "thumbnail, storyboard", v: "chờ", s: "off" },
      pack: { k: "file", at: [3, 2, 1, 2], n: "package", sub: "ghép master.m3u8", v: "chờ", s: "off" },
      pub: { k: "bell", at: [4, 2, 1, 2], n: "publish", sub: "mở cho người xem", v: "chờ", s: "off" },
      t: { w: "bars", at: [4, 4], title: "Clip 60 giây, đo thật", rows: [["Cộng từng bước", 100, "64 s", "off"], ["Chạy song song", 37, "23,5 s", "ok"]], hide: true },
    } },
    run: { cols: 4, items: {
      q: { k: "queue", at: [1, 1, 1, 2], n: "Redis Stream", sub: "lời nhắc có việc" },
      w1: { k: "worker", at: [2, 1], n: "Worker 1", v: "rảnh" }, w2: { k: "worker", at: [2, 2], n: "Worker 2", v: "rảnh" },
      pg: { w: "table", at: [3, 1, 2, 2], title: "PostgreSQL: bảng tasks", cols: ["Bước", "Trạng thái", "Ai làm", "Lần"], rows: [["r240", "done", "worker 2", "1"], ["r360", "done", "worker 1", "1"], ["r720", "queued", "", "0"]], hl: { 2: "warn" } },
    } },
    hls: { cols: 2, items: {
      tl: { w: "time", at: [1, 1, 2, 1], title: "Ba bản của cùng một phim, cắt đoạn 4 giây", from: 0, to: 20, ticks: ["0 s", "4 s", "8 s", "12 s", "16 s", "20 s"], lanes: ["720p, 2.500 kbit/s", "360p, 800 kbit/s", "240p, 400 kbit/s"],
        spans: [0, 1, 2].flatMap((lane) => [0, 1, 2, 3, 4].map((i) => ({ a: i * 4, b: i * 4 + 4, t: "đoạn " + i, lane, c: "off" }))) },
      net: { w: "bars", at: [1, 2], title: "Mạng trình phát đo được", rows: [["chưa đo", 0, "?", "off"]] },
      say: { w: "note", at: [2, 2], t: "Mọi mức cắt ở **cùng một giây**, nên đoạn nào cũng ghép được với đoạn sau của mức khác.", c: "go" },
    } },
    edge: { cols: 4, items: {
      p1: { k: "phone", at: [1, 1], n: "Người xem 1" }, p2: { k: "client", at: [1, 2], n: "Người xem 2" }, p3: { k: "client", at: [1, 3], n: "Rất nhiều người", sub: "cùng mở một lúc" },
      cdn: { k: "cdn", at: [2, 1, 1, 3], n: "nginx, vai CDN", sub: "bộ đệm đứng trước kho", v: "chưa có đoạn nào" },
      blob: { k: "store", at: [3, 1], n: "Kho file gốc", v: "đã phục vụ 0 lần" },
      ca: { w: "table", at: [3, 2, 2, 2], title: "Giữ trong bộ đệm bao lâu", cols: ["File", "Hạn", "Vì sao"], rows: [["seg_0000.ts", "1 năm", "không bao giờ đổi"], ["master.m3u8", "60 giây", "nhỏ, còn đổi được"]] },
    } },
    cnt: { cols: 5, items: {
      v: { k: "client", at: [1, 1], n: "Người xem", sub: "đã phát 5 giây" }, app: { k: "api", at: [2, 1], n: "API" }, rd: { k: "cache", at: [3, 1], n: "Redis", sub: "cộng dồn", v: "chờ ghi: 0" }, w: { k: "worker", at: [4, 1], n: "Worker", sub: "ghi mỗi 5 giây" }, pg: { k: "db", at: [5, 1], n: "PostgreSQL", v: "views = 100" },
    } },
    end: { cols: 2, items: {
      l: { w: "table", at: [1, 1], title: "Mỗi thứ tới từ đâu", cols: ["Việc", "Ai gánh"], rows: [["Byte upload", "kho file, qua link ký"], ["CPU mã hóa", "đàn worker co giãn"], ["Băng thông xem", "CDN"], ["Metadata", "API và PostgreSQL"]] },
      n: { w: "note", at: [2, 1], t: "**Cắt nhỏ** là chìa khóa: phần 5 MB để gửi tiếp được, bước nhỏ để làm lại được, đoạn 4 giây để đổi chất lượng được.", c: "ok" },
    } },
  },
  steps: [
    { p: 0, b: "naive", h: "Một người đăng, rất nhiều người xem", t: "File gốc nặng, có đủ định dạng. Người xem thì mỗi người một loại mạng, và ai cũng muốn bấm là phát.", flows: [
      { f: "u", to: "api", m: "đăng video" }, { f: "v1", to: "api", m: "xem", note: "Mạng yếu, 1 Mbit/s." }, { f: "v2", to: "api", m: "xem", w: true, note: "Mạng nhanh, muốn bản nét." }] },
    { p: 0, b: "size", h: "Đăng tốn CPU, xem tốn băng thông", t: "Ước lượng với 5 triệu người xem mỗi ngày. Hai con số to nhất nằm ở hai luồng khác nhau, nên phải thiết kế riêng.", set: { tb: { hl: { 1: "warn" } } } },

    { p: 1, b: "naive", h: "Ý đầu tiên: gửi cả file qua máy chủ web", t: "Một form upload bình thường. Tới phần thứ 5 thì mạng rớt, và một request đứt giữa chừng thì không giữ lại được gì.", flows: [
      { f: "u", to: "api", m: "POST 40 MB", n: 5, c: "warn", note: "API phải nhận từng byte.", set: { f: { rows: [{ l: "đã gửi 25 MB", c: [["1", "warn"], ["2", "warn"], ["3", "warn"], ["4", "warn"], ["5", "warn"], "", "", ""] }] }, api: { v: "tải 45%", load: 45 } } },
      { f: "u", to: "api", m: "phần còn lại", x: true, c: "bad", note: "Mạng rớt. Người dùng phải gửi lại từ byte đầu tiên.", set: { f: { rows: [{ l: "gửi lại từ đầu", c: [["1", "bad"], ["2", "bad"], ["3", "bad"], ["4", "bad"], ["5", "bad"], "", "", ""] }] } } }] },
    { p: 1, b: "naive", h: "Rồi mã hóa luôn trong máy chủ web", t: "Gửi xong thì chạy ffmpeg tại chỗ. Clip 60 giây ở mức 720p đã mất khoảng 22 giây, và trong lúc đó không ai xem được gì.", set: { f: { title: "Đã nhận đủ", rows: [{ l: "source.mp4", c: ["1", "2", "3", "4", "5", "6", "7", "8"] }] } }, flows: [
      { f: "api", to: "api", m: "ffmpeg", c: "warn", set: { api: { v: "tải 100%", load: 100, s: "hot" } } },
      { f: "api", to: "st", m: "720p.mp4", c: "warn", set: { st: { v: "một file 720p" } } },
      { f: "v2", to: "api", m: "xem", x: true, c: "bad", note: "CPU đang bận mã hóa." }, { f: "v1", to: "api", m: "xem", x: true, w: true, c: "bad" }] },
    { p: 1, b: "stall", h: "Một file cho mọi loại mạng thì mạng yếu đứng hình", t: "Tải 4 giây phim mất 10 giây. Cứ xem 4 giây lại ngồi chờ 6 giây.", set: { say: { hide: false }, tl: { spans: [{ a: 0, b: 10, t: "phim 0-4 s" }, { a: 10, b: 20, t: "phim 4-8 s" }, { a: 20, b: 30, t: "phim 8-12 s" }, { a: 0, b: 10, t: "chờ", c: "bad", lane: 1 }, { a: 10, b: 14, t: "phát", c: "ok", lane: 1 }, { a: 14, b: 20, t: "đứng", c: "bad", lane: 1 }, { a: 20, b: 24, t: "phát", c: "ok", lane: 1 }, { a: 24, b: 30, t: "đứng", c: "bad", lane: 1 }] } } },

    { p: 2, b: "up", h: "API chỉ ký giấy phép, không nhận file", t: "Trình duyệt xin phép trước. API trả một link **có chữ ký**: đúng một file, đúng một thao tác, hết hạn sau 60 phút.", flows: [
      { f: "u", to: "api", m: "tên, cỡ file" }, { f: "api", to: "pg", m: "INSERT", set: { pg: { v: "awaiting_upload" } } },
      { f: "api", to: "u", m: "link đã ký", c: "ok", note: "HMAC trên phương thức, bucket, key và hạn. Sửa một chữ là hỏng chữ ký." },
      { f: "u", to: "blob", m: "bắt đầu", note: "Kho kiểm chữ ký, trả về một mã upload." }] },
    { p: 2, b: "up", h: "File được gửi thành từng phần, thẳng vào kho", t: "Ba phần chạy song song. Mạng lại rớt sau phần thứ 5, nhưng lần này năm phần kia đã nằm yên trong kho.", flows: [
      { f: "u", to: "blob", m: "phần 1..5", n: 5, c: "alt", set: { f: { rows: [{ l: "có 5 trên 8", c: ["1", "2", "3", "4", "5", "", "", ""] }] }, blob: { v: "đang nhận" } } },
      { f: "u", to: "blob", m: "phần 6", x: true, c: "bad", note: "Phần dở không được ghi: file tạm chỉ đổi tên khi đã đủ." }] },
    { p: 2, b: "up", h: "Mạng có lại thì hỏi: còn thiếu phần nào?", t: "Trình duyệt nhớ mã upload. Nó hỏi kho rồi chỉ gửi 3 phần còn thiếu, không gửi lại 25 MB đã có.", flows: [
      { f: "u", to: "blob", m: "đã có gì?" }, { f: "blob", to: "u", m: "có 1..5", c: "ok" },
      { f: "u", to: "blob", m: "phần 6, 7, 8", n: 3, c: "alt", set: { f: { rows: [{ l: "đủ 8 trên 8", c: ["1", "2", "3", "4", "5", ["6", "ok"], ["7", "ok"], ["8", "ok"]] }] } } },
      { f: "u", to: "blob", m: "complete 8", c: "ok", note: "Thiếu phần nào là kho từ chối. Đủ thì ghép lại.", set: { blob: { v: "raw/v/1/source.mp4", s: "good" } } }] },
    { p: 2, b: "up", h: "Chính kho báo đã nhận xong, không phải người dùng", t: "API chỉ tin tin nhắn có chữ ký của kho. Sau đó nó tạo các bước xử lý và xếp bước đầu tiên vào hàng.", flows: [
      { f: "blob", to: "api", m: "đã có file", c: "ok" },
      { f: "api", to: "pg", m: "UPDATE", note: "Chỉ đổi nếu đang là `awaiting_upload`, nên tin trùng không tạo việc trùng.", set: { pg: { v: "uploaded, 8 bước" } } },
      { f: "api", to: "q", m: "XADD inspect", set: { q: { v: "1 việc" } } }] },
    { p: 2, b: "dag", h: "Xử lý là một đồ thị các bước nhỏ", t: "Bước đầu đọc file gốc để biết cỡ và thời lượng. Nó xong thì năm bước sau mới đủ điều kiện chạy.", flows: [
      { f: "ins", to: "ins", m: "ffprobe", c: "alt", set: { ins: { v: "xong", s: "good" } } },
      { f: "ins", to: "a", set: { a: { v: "đang mã hóa", s: "warn" } } }, { f: "ins", to: "b", w: true, set: { b: { v: "đang mã hóa", s: "warn" } } }, { f: "ins", to: "c", w: true, set: { c: { v: "đang mã hóa", s: "warn" } }, note: "Nguồn chỉ có 360p thì bước này được bỏ qua, không phóng to video." }, { f: "ins", to: "img", w: true, set: { img: { v: "đang làm ảnh", s: "warn" } } }] },
    { p: 2, b: "dag", h: "Bước nào đủ điều kiện thì chạy bước đó", t: "Các mức chạy song song trên nhiều worker. `package` phải chờ **cả ba** mức, `publish` chờ mọi thứ.", flows: [
      { f: "a", to: "pack", c: "ok", set: { a: { v: "xong", s: "good" } } }, { f: "b", to: "pack", c: "ok", w: true, set: { b: { v: "xong", s: "good" } } },
      { f: "c", to: "pack", c: "ok", note: "Mức cuối cùng xong, worker đó xếp `package`.", set: { c: { v: "xong", s: "good" }, pack: { v: "xong", s: "good" } } },
      { f: "img", to: "pub", c: "ok", set: { img: { v: "xong", s: "good" } } }, { f: "pack", to: "pub", c: "ok", w: true, set: { pub: { v: "video sẵn sàng", s: "good" }, t: { hide: false } } }] },
    { p: 2, b: "run", h: "Hai worker nhận cùng một lời nhắc", t: "Tin trong hàng đợi có thể bị gửi hai lần. Quyền làm việc do một câu UPDATE có điều kiện quyết định: chỉ một người thắng.", flows: [
      { f: "q", to: "w1", m: "r720" }, { f: "q", to: "w2", m: "r720", w: true, note: "Bản sao của cùng một tin." },
      { f: "w1", to: "pg", m: "nhận việc", c: "ok", note: "`SET running WHERE status='queued'`: đổi được 1 hàng.", set: { w1: { v: "đang mã hóa 720p", s: "warn" }, pg: { rows: [["r240", "done", "worker 2", "1"], ["r360", "done", "worker 1", "1"], ["r720", "running", "worker 1", "1"]], hl: { 2: "ok" } } } },
      { f: "w2", to: "pg", m: "nhận việc", c: "off", note: "Không còn `queued`: 0 hàng, bỏ qua.", set: { w2: { v: "bỏ qua, rảnh" } } }] },
    { p: 2, b: "hls", h: "Trình phát bắt đầu ở mức vừa phải", t: "Danh sách phát cho biết có ba mức và mỗi mức cần bao nhiêu băng thông. Trình phát tải đoạn đầu ở 360p và đo tốc độ.", set: { net: { rows: [["đo khi tải đoạn 0", 90, "nhanh", "ok"]] }, tl: { spans: [0, 1, 2].flatMap((lane) => [0, 1, 2, 3, 4].map((i) => ({ a: i * 4, b: i * 4 + 4, t: "đoạn " + i, lane, c: { "1,0": "ok" }[[lane, i]] || "off" }))) } } },
    { p: 2, b: "hls", h: "Mạng nhanh thì đoạn sau lấy bản nét hơn", t: "Đo thấy dư băng thông, đoạn 1 và 2 được lấy ở 720p. Không cần báo gì cho máy chủ.", set: { net: { rows: [["đo khi tải đoạn 2", 90, "nhanh", "ok"]] }, tl: { spans: [0, 1, 2].flatMap((lane) => [0, 1, 2, 3, 4].map((i) => ({ a: i * 4, b: i * 4 + 4, t: "đoạn " + i, lane, c: { "1,0": "ok", "0,1": "ok", "0,2": "ok" }[[lane, i]] || "off" }))) } } },
    { p: 2, b: "hls", h: "Mạng yếu đi thì hạ mức, không đứng hình", t: "Trước đoạn 3 mạng tụt. Trình phát lấy 240p: hình mờ hơn nhưng phim vẫn chạy, và không vấp ở chỗ nối.", set: { net: { rows: [["đo trước đoạn 3", 14, "yếu", "bad"]] }, tl: { spans: [0, 1, 2].flatMap((lane) => [0, 1, 2, 3, 4].map((i) => ({ a: i * 4, b: i * 4 + 4, t: "đoạn " + i, lane, c: { "1,0": "ok", "0,1": "ok", "0,2": "ok", "2,3": "warn", "2,4": "warn" }[[lane, i]] || "off" }))) } } },
    { p: 2, b: "edge", h: "Rất nhiều người mở cùng lúc, kho gốc chỉ thấy một", t: "Đoạn chưa có trong bộ đệm. CDN cho **một** yêu cầu đi lấy, số còn lại đứng chờ bản đó về.", flows: [
      { f: "p1", to: "cdn", m: "seg_0000.ts" }, { f: "p2", to: "cdn", m: "seg_0000.ts", w: true }, { f: "p3", to: "cdn", m: "seg_0000.ts", n: 9, w: true },
      { f: "cdn", to: "blob", m: "lấy một lần", note: "`proxy_cache_lock` giữ những yêu cầu giống nhau lại.", set: { blob: { v: "đã phục vụ 1 lần" } } },
      { f: "blob", to: "cdn", m: "seg_0000.ts", c: "alt", set: { cdn: { v: "đã có seg_0000.ts", s: "good" } } },
      { f: "cdn", to: "p3", m: "cùng một bản", n: 9, c: "ok" }] },
    { p: 2, b: "cnt", h: "Lượt xem được gom lại rồi mới ghi", t: "Ghi thẳng thì hàng nghìn lệnh mỗi giây tranh một hàng. Ở đây Redis cộng dồn, worker ghi một lần mỗi 5 giây.", flows: [
      { f: "v", to: "app", m: "POST /view", n: 3 }, { f: "app", to: "rd", m: "HINCRBY +1", n: 3, set: { rd: { v: "chờ ghi: 3", s: "warn" } } },
      { f: "w", to: "rd", m: "RENAME", c: "warn", note: "Nguyên tử: lượt tới sau rơi vào hash mới, không mất.", set: { rd: { v: "chờ ghi: 0", s: "" }, w: { v: "đang cầm 3 lượt", s: "warn" } } },
      { f: "w", to: "pg", m: "views + 3", c: "ok", set: { pg: { v: "views = 103", s: "good" }, w: { v: "xong", s: "" } } }] },

    { p: 3, b: "run", h: "Worker chết khi đang mã hóa dở", t: "Mỗi bước đang chạy gửi nhịp tim 5 giây một lần. Worker 1 bị giết, nhịp tim im bặt, nhưng bước r720 vẫn ghi trong bảng.", set: { w1: { v: "đang mã hóa 720p", s: "warn" }, pg: { rows: [["r240", "done", "worker 2", "1"], ["r360", "done", "worker 1", "1"], ["r720", "running", "worker 1", "1"]], hl: { 2: "ok" } } }, flows: [
      { f: "w1", to: "pg", m: "nhịp tim", c: "ok" }, { f: "w1", to: "pg", m: "nhịp tim", x: true, c: "bad", note: "`kill -9`: không kịp báo gì.", set: { w1: { v: "đã chết", s: "down" }, pg: { hl: { 2: "bad" } } } }] },
    { p: 3, b: "run", h: "Worker khác nhận lại và làm lại từ đầu bước đó", t: "Quá 30 giây không có nhịp tim thì bước được trả về hàng. Chạy lại là an toàn vì mỗi bước **ghi đè** đầu ra của chính nó.", flows: [
      { f: "w2", to: "pg", m: "ai im quá 30 giây?", c: "warn", set: { pg: { rows: [["r240", "done", "worker 2", "1"], ["r360", "done", "worker 1", "1"], ["r720", "queued", "", "1"]], hl: { 2: "warn" } } } },
      { f: "w2", to: "q", m: "xếp lại r720" }, { f: "q", to: "w2", m: "r720" },
      { f: "w2", to: "pg", m: "nhận việc", c: "ok", note: "Tối đa 3 lần, quá thì bước và video thành `failed`.", set: { w2: { v: "mã hóa 720p, lần 2", s: "warn" }, pg: { rows: [["r240", "done", "worker 2", "1"], ["r360", "done", "worker 1", "1"], ["r720", "running", "worker 2", "2"]], hl: { 2: "ok" } } } }] },
    { p: 3, b: "up", h: "Tin báo xong từ kho bị rớt", t: "API đang khởi động lại đúng lúc kho báo. Kho thử lại tới 8 lần, chờ dài dần từ nửa giây. Hỏng cả 8 lần thì mỗi phút báo lại một lần, vì hồ sơ upload vẫn ghi là **chưa báo**.", set: { pg: { v: "awaiting_upload" }, blob: { v: "raw/v/1/source.mp4", s: "good" }, api: { s: "down", v: "đang khởi động lại" }, f: { rows: [{ l: "đủ 8 trên 8", c: ["1", "2", "3", "4", "5", "6", "7", "8"] }] } }, flows: [
      { f: "blob", to: "api", m: "đã có file", x: true, c: "bad", note: "Không ai trả lời, chờ 0,5 giây rồi 1 giây rồi 2 giây.", set: { api: { s: "", v: "đã sống lại" } } },
      { f: "blob", to: "api", m: "đã có file", c: "ok" }, { f: "api", to: "pg", m: "UPDATE", set: { pg: { v: "uploaded, 8 bước" } } }, { f: "api", to: "q", m: "XADD inspect", set: { q: { v: "1 việc" } } }] },

    { p: 4, b: "end", h: "Điều cần giữ lại", t: "Đẩy byte ra khỏi API, đẩy CPU ra worker, đẩy băng thông ra CDN. Máy chủ ứng dụng chỉ còn việc nhẹ." },
  ],
  book: {
    nums: [["130 Gbit/s", "băng thông phát trung bình, chỉ CDN gánh nổi"], ["130 lõi", "CPU mã hóa chạy liên tục cho 50.000 video mỗi ngày"], ["5 MB", "một phần upload; rớt mạng chỉ gửi lại phần thiếu"], ["4 giây", "một đoạn HLS, cũng là nhịp đổi chất lượng"], ["23,5 s so với 64 s", "clip 60 giây: chạy song song so với cộng từng bước"]],
    ask: ["Đăng file vài GB, rớt mạng không phải gửi lại từ đầu.", "Mọi định dạng gốc thành một bộ file mà trình duyệt nào cũng phát được.", "Bấm là phát trong 1 tới 2 giây, mạng yếu thì hạ mức chứ không đứng.", "Phần lớn lượt tải phải rơi vào CDN vì băng thông là khoản tốn nhất."],
    naive: [
      ["Upload cả file qua API", "API gánh hàng GB; rớt mạng là làm lại từ đầu", "Link ký sẵn, gửi từng phần 5 MB thẳng vào kho"],
      ["Mã hóa ngay trong máy chủ web", "CPU đầy, trang không trả lời", "Hàng đợi và worker riêng, co giãn được"],
      ["Một file mp4 cho mọi người", "Mạng 1 Mbit/s xem 720p: phát 4 giây, đứng 6 giây", "Nhiều mức, cắt đoạn 4 giây, trình phát tự chọn"],
      ["Tin lời client báo đã gửi xong", "Báo xong cho file chưa gửi", "Kho tự báo bằng tin có chữ ký"],
      ["Mỗi lượt xem một câu UPDATE", "Nghìn lệnh tranh khóa của một hàng", "Cộng dồn ở Redis, ghi mỗi 5 giây"],
    ],
    flow: [
      ["Đăng", ["API tạo video và ký link 60 phút", "Trình duyệt gửi 3 phần cùng lúc vào kho", "`complete`: kho ghép và gọi API", "API tạo các bước, xếp `inspect` vào Redis Stream"]],
      ["Xử lý", ["`inspect` đọc file, bỏ các mức cao hơn nguồn", "Các mức và ảnh chạy song song", "`package` chờ mọi mức rồi viết `master.m3u8`", "`publish` mở video cho người xem"]],
      ["Xem", ["Trình phát tải `master.m3u8`, chọn 360p trước", "Tải từng đoạn qua CDN, vừa tải vừa đo mạng", "Chọn mức cho đoạn kế tiếp", "Phát 5 giây mới tính một lượt xem"]],
    ],
    why: [
      ["Link ký sẵn", "API không chạm byte, kho không cần biết người dùng", "Ai cầm link trong hạn cũng gửi được"],
      ["Đồ thị bước nhỏ thay vì một việc lớn", "Song song, hỏng đâu làm lại đó", "Phải quản lý trạng thái và phụ thuộc"],
      ["Trạng thái ở PostgreSQL, Redis chỉ nhắc", "Mất hay trùng tin đều không sao", "Thêm một lượt ghi database mỗi bước"],
      ["Ép khung khóa mỗi 4 giây ở mọi mức", "Đổi mức không vấp hình", "Nén kém hơn một chút"],
      ["Cache đoạn 1 năm, danh sách 60 giây", "CDN giữ được gần như tất cả", "Đoạn không được sửa: nội dung mới phải có id mới"],
    ],
    fail: [["Rớt mạng khi đăng", "Hỏi kho đã có phần nào, gửi phần thiếu; phần dở quá 24 giờ bị dọn"], ["Worker chết", "Quá 30 giây không có nhịp tim thì bước được trả về hàng; đo được 28 giây"], ["Một bước lỗi", "Thử tối đa 3 lần, rồi `failed` và có nút thử lại"], ["Tin báo từ kho trùng hoặc rớt", "Trùng thì câu UPDATE có điều kiện bỏ qua; rớt thì kho thử lại 8 lần, rồi mỗi phút một lần tới khi API nhận"], ["Worker chết sau `RENAME` lượt xem", "Số lượt nằm lại trong hash của worker đó, chờ chính nó quay lại ghi"]],
    fixed: ["Kho báo “đã có file” tối đa 8 lần trong khoảng một phút rồi thôi. API ngừng lâu hơn, hoặc kho khởi động lại giữa chừng, thì video kẹt ở `awaiting_upload` mãi.", "Kho ghi “chưa báo” vào hồ sơ upload trên đĩa. Lúc khởi động và mỗi phút sau đó, kho quét các hồ sơ còn nợ và báo lại cho tới khi API nhận.", "**Chưa chạy thử**: máy viết sách không có Go. Đã thêm test, hãy chạy `go test ./...` trong thư mục `blobstore`.", "Tin báo quan trọng phải nằm trên đĩa trước khi gửi. Đây chính là ý tưởng outbox ở chương [[v2-ch11]]."],
    terms: [["HLS", "cách phát video bằng nhiều đoạn nhỏ và một danh sách phát"], ["Bitrate", "số bit mỗi giây phim; càng cao càng nét, càng tốn mạng"], ["Khung khóa", "khung hình giải mã được mà không cần khung trước nó"], ["Presigned URL", "link có chữ ký, cho đúng một thao tác trên một file trong một thời hạn"], ["Nhịp tim", "tín hiệu đều đặn báo rằng việc vẫn đang được làm"]],
    remember: ["Đăng và xem là **hai hệ thống** khác nhau dùng chung một kho.", "Byte không đi qua API, cả lúc lên lẫn lúc xuống.", "Trình phát chọn chất lượng, không phải máy chủ.", "Các mức phải cắt đoạn ở cùng một giây.", "Bước nào cũng ghi đè đầu ra của nó, nên chạy lại là an toàn."],
    qa: [
      ["Link có chữ ký ngăn được gì, không ngăn được gì?", "Ngăn ghi vào file khác, bằng phương thức khác, hoặc sau hạn. Không ngăn được người được phép chia sẻ link, cũng không biết nội dung gửi lên có đúng là video hay không."],
      ["Hai mức mã hóa xong cùng lúc trên hai máy, vì sao `package` không bị xếp hai lần?", "Worker khóa các hàng của video bằng `SELECT … FOR UPDATE` rồi mới xét. Người thứ hai thấy `package` đã là `queued`."],
      ["50.000 người mở một video mới, cái gì chạm tới máy gốc?", "Một yêu cầu cho danh sách phát và một cho mỗi đoạn ở mỗi mức có người xem. Phần còn lại lấy từ bộ đệm."],
      ["Lượt đăng tăng gấp 5 vào tối thứ Bảy: chờ hay thêm máy?", "Người đăng chịu được vài phút, nên cho hàng đợi dài ra một chút và thêm worker dần. Nhu cầu gấp hơn thì ưu tiên mức thấp trước để video xem được sớm."],
      ["Bỏ ép khung khóa cùng nhịp thì sao?", "Các mức cắt đoạn ở những giây khác nhau. Đổi mức sẽ lặp hình, nhảy hình hoặc khựng lại."],
    ],
  },
};
