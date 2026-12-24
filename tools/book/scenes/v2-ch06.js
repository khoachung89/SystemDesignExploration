const SCENE = (() => {
  // clicks by event time (seconds after 10:00:00), numbered in order of arrival
  const at = { 1: 20, 2: 45, 3: 70, 4: 57, 5: 85, 6: 32 };
  const view = (n, w, wm, late) => ({
    marks: Object.entries(at).filter(([k]) => k <= n).map(([k, s]) => ({ at: s, t: k, c: k === "6" ? "bad" : "alt" })),
    spans: [...w.map(([t, c], i) => ({ a: i * 60, b: i * 60 + 60, t, c, lane: 1 })), ...(wm ? [{ a: 0, b: wm, t: late || "an toàn tới đây", c: "off", lane: 2 }] : [])] });
  const stream = (read, saved) => [{ l: "id trong stream", c: ["1", "2", "3", "4", "5", "6"].map((t, i) => [t, i < saved ? "ok" : i < read ? "warn" : "off"]) }];
  return {
    id: "v2-ch06", vol: 2, ch: 6, title: "Ad click aggregation", vi: "Tổng hợp lượt click quảng cáo", folder: "vol2/ch06-ad-click-aggregation",
    one: "Đếm click theo **phút xảy ra**, đóng phút khi watermark đi qua, ghi kết quả cùng vị trí đọc trong **một giao dịch**, rồi đối soát lại bằng dữ liệu thô.",
    search: "Step-by-step animation in Vietnamese of ad click aggregation: event time windows, watermark, late clicks, de-duplication and bot filtering. Shows why the result and the read position must be saved in one transaction, and how a batch recount reconciles the stream.",
    comps: [
      { n: "Ingest", k: "api", on: ["ing", "srv"], role: "Kiểm tra click, đóng dấu giờ nhận, chọn phân vùng theo `ad_id`. Không lọc trùng.", miss: "Thiếu nó: click có giờ sai hoặc quá dài lọt vào trong." },
      { n: "Redis Stream", k: "queue", on: ["s0", "s1", "rd"], role: "Giữ click theo thứ tự, để đọc lại được khi có máy chết.", miss: "Thiếu nó: bộ tổng hợp chết là click đang tới mất theo." },
      { n: "Bộ tổng hợp", k: "worker", on: ["a0", "a1", "ag", "old", "neu"], role: "Mỗi bản đọc **một** phân vùng, gom theo phút, lọc trùng và bot, ghi kết quả kèm checkpoint.", miss: "Thiếu nó: mỗi lần xem phải đếm lại từ click thô." },
      { n: "Archiver", k: "store", on: ["arc"], role: "Chép **mọi** click thô vào PostgreSQL, ghi xong mới xác nhận.", miss: "Thiếu nó: không có gì để đối soát hay tính lại." },
      { n: "PostgreSQL", k: "db", on: ["pg", "db"], role: "Giữ số đếm theo phút, checkpoint, click muộn, click thô, và khóa cho mỗi phân vùng.", miss: "Kết quả và checkpoint ở hai nơi thì không ghi chung một giao dịch được." },
      { n: "Tính lại theo lô", k: "clock", on: ["calc"], role: "Đếm lại từ click thô bằng SQL, so với luồng nhanh, thay vào khi được duyệt.", miss: "Thiếu nó: click muộn không bao giờ được tính." },
    ],
    boards: {
      why: { cols: 4, items: {
        ph: { k: "phone", at: [1, 1], n: "Người xem" }, bot: { k: "client", at: [1, 2], n: "Bot", sub: "click liên tục" },
        srv: { k: "api", at: [2, 1, 1, 2], n: "Máy chủ đếm" }, inv: { k: "money", at: [3, 1, 1, 2], n: "Hóa đơn quảng cáo", v: "0 click" },
        say: { w: "note", at: [4, 1, 1, 2], t: "Mỗi click là **tiền**. Đếm thừa thì khách kiện, đếm thiếu thì mất tiền.", c: "warn", hide: true },
      } },
      nv: { cols: 6, items: {
        ph: { k: "phone", at: [1, 1], n: "Điện thoại", sub: "mạng chập chờn" }, srv: { k: "api", at: [2, 2], n: "Máy chủ" }, db: { k: "db", at: [3, 3], n: "Bộ đếm ad-01", v: "đếm = 0" },
        tl: { w: "time", at: [3, 1, 4, 2], title: "Một click, hai mốc giờ", from: 0, to: 120, ticks: ["10:00", "10:01", "10:02"], lanes: ["Lúc người dùng click", "Lúc máy chủ nhận"], marks: [] },
      } },
      ck: { cols: 6, items: {
        rd: { k: "queue", at: [1, 1], n: "Redis Stream" }, st: { w: "cells", at: [3, 1, 2, 1], title: "clicks:0", rows: stream(3, 3) },
        ag: { k: "worker", at: [2, 2], n: "Bộ tổng hợp" }, ram: { w: "cells", at: [5, 1, 2, 1], title: "Trong RAM", rows: [{ l: "đếm được, đọc tới", c: [["3", "ok"], ["id 3", "ok"]] }] },
        pg: { k: "db", at: [3, 3], n: "Postgres" }, tb: { w: "table", at: [3, 2, 4, 1], title: "Đã lưu", cols: ["mục", "giá trị"], rows: [["số đếm", "3"], ["vị trí đọc", "3"]] },
      } },
      main: { cols: 5, items: {
        gen: { k: "phone", at: [1, 2], n: "Người dùng" }, ing: { k: "api", at: [2, 2], n: "Ingest ×2" },
        s0: { k: "queue", at: [3, 1], n: "clicks:0" }, s1: { k: "queue", at: [3, 3], n: "clicks:1" },
        a0: { k: "worker", at: [4, 1], n: "aggregator-0" }, arc: { k: "store", at: [4, 2], n: "Archiver" }, a1: { k: "worker", at: [4, 3], n: "aggregator-1" }, pg: { k: "db", at: [5, 2], n: "PostgreSQL" },
      } },
      win: { cols: 6, items: {
        tl: { w: "time", at: [3, 1, 4, 2], title: "Số trong vòng là thứ tự tới nơi, vị trí là lúc click xảy ra", from: 0, to: 180, ticks: ["10:00", "10:01", "10:02", "10:03"], lanes: ["Click", "Cửa sổ một phút", "Watermark"], ...view(0, [], 0) },
        rd: { k: "queue", at: [1, 1], n: "clicks:0" }, ag: { k: "worker", at: [2, 2], n: "Bộ tổng hợp 0", v: "chưa có cửa sổ" }, pg: { k: "db", at: [3, 3], n: "Postgres" },
        tb: { w: "table", at: [4, 3, 3, 1], title: "Đã ghi", cols: ["phút", "click"], rows: [["", ""], ["", ""]] },
      } },
      filt: { cols: 6, items: {
        rd: { k: "queue", at: [1, 1, 1, 2], n: "clicks:0" }, ag: { k: "worker", at: [2, 1, 1, 2], n: "Bộ tổng hợp 0", v: "trùng: 0" },
        seen: { w: "cells", at: [3, 1, 4, 1], title: "click_id đã thấy", rows: [{ l: "trong phút 10:00", c: ["", "", "", ""] }] },
        tb: { w: "table", at: [3, 2, 4, 1], title: "Lúc đóng phút 10:00, ngưỡng bot là 30", cols: ["quảng cáo + ip", "click khác nhau", "hợp lệ", "không hợp lệ"], rows: [["ad-01, ip A", "2", "", ""], ["ad-07, ip A", "1", "", ""], ["ad-07, ip của bot", "31", "", ""]] },
      } },
      lk: { cols: 3, items: {
        old: { k: "worker", at: [1, 1], n: "aggregator-0 cũ" }, neu: { k: "worker", at: [1, 2], n: "aggregator-0 mới" },
        pg: { k: "db", at: [2, 1, 1, 2], n: "PostgreSQL", sub: "khóa 6200", v: "chưa ai giữ" },
        ck: { w: "table", at: [3, 1, 1, 2], title: "checkpoints, phân vùng 0", cols: ["mục", "giá trị"], rows: [["last_id", "3"], ["cửa sổ còn mở", "10:00, đếm 3"]] },
      } },
      rec: { cols: 6, items: {
        pg: { k: "db", at: [1, 1], n: "Postgres", sub: "có mọi click thô" }, calc: { k: "clock", at: [2, 2], n: "Tính lại theo lô", sub: "SQL trên raw_clicks" }, op: { k: "user", at: [3, 3], n: "Người vận hành" },
        tb: { w: "table", at: [3, 1, 4, 2], title: "Phút 06:00, click hợp lệ", cols: ["luồng nhanh", "tính lại", "lệch", "click muộn đã ghi", "nguồn đang dùng"], rows: [["2.819", "", "", "181", "stream"]] },
      } },
      end: { cols: 2, items: {
        l: { w: "table", at: [1, 1], title: "Hai đường cùng đếm", cols: ["", "Luồng nhanh", "Tính lại theo lô"], rows: [["Có số khi nào", "sau mỗi phút", "khi chạy lại"], ["Click muộn", "để riêng", "tính đủ"], ["Dùng để", "xem ngay", "chốt số"]] },
        n: { w: "note", at: [2, 1], t: "**Kết quả và vị trí đọc** phải lưu cùng một lúc. Đó là thứ giữ cho sập rồi chạy lại vẫn đúng.", c: "ok" },
      } },
    },
    steps: [
      { p: 0, b: "why", h: "Đếm click nghe rất dễ", t: "Mỗi lần có người click thì cộng một. Con số này được dùng để tính tiền nhà quảng cáo.", flows: [{ f: "ph", to: "srv", m: "click ad-01" }, { f: "srv", to: "inv", m: "+1", c: "ok", set: { inv: { v: "1 click" } } }] },
      { p: 0, b: "why", h: "Nhưng không phải click nào cũng đáng tin", t: "Click bị gửi trùng, đến muộn, hoặc do bot tạo ra. Cái khó không phải là đếm, mà là đếm **đúng** khi những thứ đó xảy ra cùng lúc.", flows: [
        { f: "ph", to: "srv", m: "cùng click, gửi lại", c: "warn", set: { inv: { v: "2 click" } } }, { f: "bot", to: "srv", m: "ad-07 ×40", n: 9, c: "bad", note: "Bot trong lần đo bắn 40 click mỗi giây.", set: { srv: { s: "hot" }, inv: { v: "42 click", s: "hot" }, say: { hide: false } } }] },

      { p: 1, b: "nv", h: "Ý đầu tiên: nhận click nào, cộng một click đó", t: "Điện thoại không nhận được trả lời nên gửi lại, một việc rất đúng đắn. Máy chủ không biết đó là click cũ nên cộng hai lần.", flows: [
        { f: "ph", to: "srv", m: "click g1" }, { f: "srv", to: "db", m: "đếm + 1", set: { db: { v: "đếm = 1" } } }, { f: "srv", to: "ph", m: "OK", x: true, c: "bad", note: "Rớt mạng, điện thoại không biết đã xong." },
        { f: "ph", to: "srv", m: "click g1", c: "warn" }, { f: "srv", to: "db", m: "đếm + 1", c: "bad", set: { db: { v: "đếm = 2", s: "hot" } } }] },
      { p: 1, b: "nv", h: "Đếm theo giờ máy chủ nhận thì nhầm phút", t: "Click lúc 10:00:59, tới nơi lúc 10:01:02 thì bị tính vào phút sau. Điện thoại mất sóng có thể gửi muộn cả phút.", set: { db: { v: "", s: "" } }, flows: [
        { f: "ph", to: "srv", m: "click lúc 10:00:59", c: "warn", set: { tl: { marks: [{ at: 59, t: "A", c: "ok" }, { at: 62, t: "A", c: "bad", lane: 1 }], spans: [{ a: 0, b: 60, t: "đáng lẽ ở phút này", c: "ok" }, { a: 60, b: 120, t: "bị tính vào đây", c: "bad", lane: 1 }] } } }] },
      { p: 1, b: "ck", h: "Lưu vị trí đọc trước, sập, thì đếm thiếu", t: "Bộ tổng hợp đọc click từ hàng đợi và cần nhớ đã đọc tới đâu. Lưu vị trí xong mới lưu số đếm, mà sập ở giữa thì ba click biến mất.", flows: [
        { f: "rd", to: "ag", m: "click 4, 5, 6", set: { ram: { rows: [{ l: "đếm được, đọc tới", c: [["6", "warn"], ["id 6", "warn"]] }] }, st: { rows: stream(6, 3) } } },
        { f: "ag", to: "pg", m: "vị trí = 6", c: "warn", set: { tb: { rows: [["số đếm", "3"], ["vị trí đọc", "6"]], hl: { 1: "warn" } } } },
        { f: "ag", to: "pg", m: "số đếm = 6", x: true, c: "bad", note: "Chạy lại sẽ đọc từ sau 6, nhưng số đếm vẫn là 3.", set: { ag: { s: "down", v: "sập giữa chừng" }, ram: { rows: [{ l: "đã mất", c: ["", ""] }] }, tb: { hl: { 0: "bad" } } } }] },
      { p: 1, b: "ck", reset: true, h: "Đổi thứ tự thì lại đếm hai lần", t: "Lưu số đếm trước, rồi sập trước khi lưu vị trí. Chạy lại sẽ đọc lại ba click và cộng thêm lần nữa thành 9.", set: { ram: { rows: [{ l: "đếm được, đọc tới", c: [["6", "warn"], ["id 6", "warn"]] }] }, st: { rows: stream(6, 3) } }, flows: [
        { f: "ag", to: "pg", m: "số đếm = 6", c: "warn", set: { tb: { rows: [["số đếm", "6"], ["vị trí đọc", "3"]] } } },
        { f: "ag", to: "pg", m: "vị trí = 6", x: true, c: "bad", set: { ag: { s: "down", v: "sập giữa chừng" } } },
        { f: "rd", to: "ag", m: "click 4, 5, 6", c: "bad", note: "Bản chạy lại bắt đầu từ sau id 3.", set: { ag: { s: "hot", v: "vừa chạy lại" }, tb: { rows: [["số đếm", "9"], ["vị trí đọc", "6"]], hl: { 0: "bad" } }, ram: { rows: [{ l: "đếm được, đọc tới", c: [["9", "bad"], ["id 6", "warn"]] }] } } }] },

      { p: 2, b: "main", h: "Chia click theo quảng cáo", t: "Phân vùng là `fnv32(ad_id) % 2`. Mọi click của một quảng cáo, kể cả lần gửi lại, vào cùng một hàng đợi nên cùng một máy đếm.", flows: [
        { f: "gen", to: "ing", m: "ad-01, ad-02", n: 2, note: "Ingest kiểm tra và ghi thêm giờ nhận, nhưng giữ nguyên giờ click." },
        { f: "ing", to: "s0", m: "ad-01", c: "alt", set: { s0: { v: "ad-01, ad-07" } } }, { f: "ing", to: "s1", m: "ad-02", c: "alt", w: true, set: { s1: { v: "ad-02" } } },
        { f: "s0", to: "a0", m: "ad-01", c: "alt" }, { f: "s1", to: "a1", m: "ad-02", c: "alt", w: true, note: "Mỗi bộ tổng hợp chỉ đọc một phân vùng, không cần hỏi nhau." }] },
      { p: 2, b: "main", h: "Song song đó, chép mọi click thô để dành", t: "Hai bộ tổng hợp ghi số theo phút. Archiver chép nguyên từng click, chậm mà chắc, để sau này đếm lại và so sánh được.", flows: [
        { f: "a0", to: "pg", m: "số theo phút", c: "ok" }, { f: "a1", to: "pg", m: "số theo phút", c: "ok", w: true },
        { f: "s0", to: "arc", m: "click thô", c: "alt" }, { f: "s1", to: "arc", m: "click thô", c: "alt", w: true }, { f: "arc", to: "pg", m: "raw_clicks", c: "alt", note: "Khóa là phân vùng và id trong stream, chép lại cũng không trùng." }] },
      { p: 2, b: "win", h: "Mỗi click rơi vào phút mà nó xảy ra", t: "Bộ tổng hợp giữ các **cửa sổ một phút** trong RAM. Vị trí của click do giờ click quyết định, không phải giờ tới.", flows: [
        { f: "rd", to: "ag", m: "click 1, 2", c: "alt", n: 2, set: { tl: view(2, [["đang mở: 2", "go"]], 25, "tới 10:00:25"), ag: { v: "mở 1 cửa sổ" } } },
        { f: "rd", to: "ag", m: "click 3", c: "alt", note: "Xảy ra lúc 10:01:10 nên mở cửa sổ thứ hai.", set: { tl: view(3, [["đang mở: 2", "go"], ["đang mở: 1", "go"]], 50, "tới 10:00:50"), ag: { v: "mở 2 cửa sổ" } } }] },
      { p: 2, b: "win", h: "Watermark: đã an toàn để đóng tới đâu?", t: "Watermark là giờ click mới nhất trừ **20 giây**. Nó đang ở 10:00:50 nên phút 10:00 còn mở, và click 4 tới sau vẫn được đếm.", flows: [
        { f: "rd", to: "ag", m: "click 4, lúc 10:00:57", c: "alt", note: "Tới sau click 3 nhưng xảy ra trước. Đếm vào phút 10:00.", set: { tl: view(4, [["đang mở: 3", "go"], ["đang mở: 1", "go"]], 50, "tới 10:00:50") } }] },
      { p: 2, b: "win", h: "Watermark đi qua cuối phút thì đóng", t: "Click 5 xảy ra lúc 10:01:25, đẩy watermark lên 10:01:05. Phút 10:00 đóng lại, số được ghi xuống và không đổi nữa.", flows: [
        { f: "rd", to: "ag", m: "click 5, lúc 10:01:25", c: "alt", set: { tl: view(5, [["đã đóng: 3", "ok"], ["đang mở: 2", "go"]], 65, "tới 10:01:05"), ag: { v: "mở 1 cửa sổ" } } },
        { f: "ag", to: "pg", m: "10:00 có 3 click", c: "ok", set: { tb: { rows: [["10:00", "3"], ["", ""]], hl: { 0: "ok" } } } }] },
      { p: 2, b: "win", h: "Click tới sau khi phút đã đóng", t: "Click 6 xảy ra lúc 10:00:32 nhưng giờ mới tới. Không sửa phút đã ghi, mà để riêng nó vào bảng `late_clicks` cho lần tính lại.", flows: [
        { f: "rd", to: "ag", m: "click 6, lúc 10:00:32", c: "bad", set: { tl: view(6, [["đã đóng: 3", "ok"], ["đang mở: 2", "go"]], 65, "tới 10:01:05") } },
        { f: "ag", to: "pg", m: "late_clicks", c: "warn", set: { pg: { v: "1 click muộn" } } }] },
      { p: 2, b: "win", h: "Không còn click nào thì ai đẩy watermark?", t: "Watermark sẽ đứng yên và phút cuối không bao giờ đóng. Vì vậy sau 10 giây im lặng, bộ tổng hợp cho nó chạy theo đồng hồ máy.", flows: [
        { f: "ag", to: "ag", m: "đồng hồ 10:02:30", c: "warn", note: "Trừ 20 giây cho phép muộn và 10 giây im lặng, watermark tới 10:02:00.", set: { tl: view(6, [["đã đóng: 3", "ok"], ["đã đóng: 2", "ok"]], 120, "tới 10:02:00"), ag: { v: "không còn cửa sổ" } } },
        { f: "ag", to: "pg", m: "10:01 có 2 click", c: "ok", set: { tb: { rows: [["10:00", "3"], ["10:01", "2"]], hl: { 0: "ok", 1: "ok" } } } }] },
      { p: 2, b: "filt", h: "Gửi trùng: nhớ mã click trong từng phút", t: "Lần gửi lại mang cùng `click_id`. Thấy rồi thì chỉ tăng bộ đếm trùng. Cửa sổ đóng là xóa danh sách, nên bộ nhớ có giới hạn.", flows: [
        { f: "rd", to: "ag", m: "click g1, g2", n: 2, c: "alt", set: { seen: { rows: [{ l: "trong phút 10:00", c: ["g1", "g2", "", ""] }] } } },
        { f: "rd", to: "ag", m: "click g1 lần nữa", c: "warn", set: { ag: { v: "trùng: 1" }, seen: { rows: [{ l: "trong phút 10:00", c: [["g1", "warn"], "g2", "", ""] }] } } }] },
      { p: 2, b: "filt", h: "Bot: xét lúc đóng phút", t: "Cặp quảng cáo và IP nào có **hơn 30** click trong một phút thì cả số đó là không hợp lệ. Vẫn ghi lại ở cột riêng chứ không vứt đi.", flows: [
        { f: "ag", to: "ag", m: "đóng phút 10:00", c: "warn", set: { tb: { rows: [["ad-01, ip A", "2", "2", "0"], ["ad-07, ip A", "1", "1", "0"], ["ad-07, ip của bot", "31", "0", "31"]], hl: { 0: "ok", 1: "ok", 2: "bad" } } } }] },
      { p: 2, b: "ck", h: "Kết quả và vị trí đọc: cùng thành công hoặc cùng không", t: "Gói cả hai vào **một giao dịch**. Kèm theo ảnh chụp các cửa sổ chưa đóng, vì những click đó đã đọc rồi mà chưa có kết quả.", set: { ram: { rows: [{ l: "đếm được, đọc tới", c: [["5", "warn"], ["id 5", "warn"]] }] }, st: { rows: stream(5, 3) }, tb: { title: "Checkpoint đã lưu", rows: [["cửa sổ còn mở", "10:00, đếm 3"], ["last_id", "3"]] } }, flows: [
        { f: "ag", to: "pg", m: "BEGIN" }, { f: "ag", to: "pg", m: "phút đóng + checkpoint", c: "alt", note: "Ghi khi có phút đóng, hoặc đã 5 giây từ lần trước." },
        { f: "ag", to: "pg", m: "COMMIT", c: "ok", set: { tb: { rows: [["cửa sổ còn mở", "10:00, đếm 5"], ["last_id", "5"]], hl: { 0: "ok", 1: "ok" } }, st: { rows: stream(5, 5) }, ram: { rows: [{ l: "đếm được, đọc tới", c: [["5", "ok"], ["id 5", "ok"]] }] } } }] },

      { p: 3, b: "ck", h: "Sập giữa chừng rồi chạy lại", t: "Click 6 đã đọc nhưng chưa kịp lưu. Bản mới lấy ảnh chụp và `last_id`, rồi đọc lại đúng phần còn thiếu: đếm ra 6, không thừa không thiếu.", set: { ag: { s: "down", v: "sập, mất RAM" }, ram: { rows: [{ l: "đã mất", c: ["", ""] }] }, st: { rows: stream(6, 5) } }, flows: [
        { f: "pg", to: "ag", m: "đếm 5, last_id 5", c: "ok", set: { ag: { s: "good", v: "chạy lại" }, ram: { rows: [{ l: "đếm được, đọc tới", c: [["5", "ok"], ["id 5", "ok"]] }] } } },
        { f: "rd", to: "ag", m: "đọc lại click 6", c: "alt", note: "Lần đo thật đọc lại 2.296 click, không phút nào ghi hai lần.", set: { ram: { rows: [{ l: "đếm được, đọc tới", c: [["6", "ok"], ["id 6", "ok"]] }] } } }] },
      { p: 3, b: "lk", h: "Hai bản cùng đọc một phân vùng thì sao?", t: "Lúc thay máy có thể có hai bản cùng chạy. Chỉ bản giữ khóa trong PostgreSQL mới được đọc và ghi, bản kia đứng chờ.", flows: [
        { f: "old", to: "pg", m: "xin khóa 6200", c: "ok", set: { pg: { v: "bản cũ giữ" }, old: { s: "good", v: "đang đếm" } } }, { f: "neu", to: "pg", m: "xin khóa 6200", c: "warn", set: { neu: { v: "đứng chờ" } } }] },
      { p: 3, b: "lk", h: "Bản cũ chết, khóa tự nhả", t: "Khóa gắn với kết nối, kết nối đóng là khóa mất. Bản mới lấy được khóa, đọc checkpoint rồi đi tiếp.", set: { old: { s: "down", v: "đã chết" }, pg: { v: "khóa đã nhả" } }, flows: [
        { f: "neu", to: "pg", m: "xin khóa 6200", c: "ok", set: { pg: { v: "bản mới giữ" } } }, { f: "pg", to: "neu", m: "last_id 3, đếm 3", c: "ok", set: { neu: { s: "good", v: "đang đếm" }, ck: { hl: { 0: "ok", 1: "ok" } } } }] },
      { p: 3, b: "rec", h: "Đối soát: lệch bao nhiêu, và vì sao?", t: "Đếm lại từ click thô ra 3.000, luồng nhanh ra 2.819. Lệch 181, **đúng bằng** số click muộn đã ghi. Lệch mà giải thích được thì yên tâm.", flows: [
        { f: "pg", to: "calc", m: "click thô", c: "alt" }, { f: "calc", to: "op", m: "lệch 181", c: "warn", note: "Nếu lệch khác số click muộn thì có lỗi thật, cần xem lại.", set: { tb: { rows: [["2.819", "3.000", "181", "181", "stream"]], hl: { 0: "warn" } } } }] },
      { p: 3, b: "rec", h: "Duyệt rồi mới thay số", t: "Người vận hành bấm áp dụng, các dòng của phút đó được thay bằng kết quả tính lại. Bấm lần hai bị từ chối.", flows: [
        { f: "op", to: "calc", m: "áp dụng" }, { f: "calc", to: "pg", m: "thay số", c: "ok", note: "Xóa và ghi lại trong một giao dịch, đánh dấu nguồn là `recalc`.", set: { tb: { rows: [["3.000", "3.000", "0", "181", "recalc"]], hl: { 0: "ok" } } } },
        { f: "op", to: "calc", m: "áp dụng lần nữa", c: "warn" }, { f: "calc", to: "op", m: "409", c: "bad" }] },

      { p: 4, b: "end", h: "Điều cần giữ lại", t: "Luồng nhanh cho số ngay, bản tính lại cho số đủ. Phép đối soát nói cho bạn biết hai bên lệch nhau vì đâu." },
    ],
    book: {
      nums: [["1 phút", "độ dài một cửa sổ đếm"], ["20 giây", "thời gian cho phép muộn trước khi đóng phút"], ["5 giây", "khoảng cách giữa hai lần lưu checkpoint khi có click mới"], ["30", "click của một IP trên một quảng cáo mỗi phút, hơn thì coi là bot"], ["2.000 click/giây", "mức tải đã thử trên một máy, độ trễ 7 tới 8 ms"]],
      ask: ["Đếm click theo phút, theo quảng cáo và quốc gia.", "Gửi trùng chỉ tính một lần.", "Click tính vào phút nó xảy ra, dù tới muộn.", "Tách click bot ra khỏi số tính tiền.", "Bộ đếm sập rồi chạy lại vẫn ra đúng số.", "Kiểm tra được số nào sai và sai vì đâu."],
      naive: [
        ["Nhận click nào cộng một click đó", "Client gửi lại thì đếm hai lần", "Nhớ `click_id` trong cửa sổ"],
        ["Đếm theo giờ máy chủ nhận", "Click 10:00:59 rơi vào phút 10:01", "Đếm theo giờ sự kiện, có watermark"],
        ["Lưu vị trí đọc và kết quả riêng", "Sập ở giữa: thiếu 3 click hoặc thừa 3 click", "Một giao dịch cho cả hai"],
        ["Chỉ lưu vị trí đọc", "Mất phần đang đếm dở của phút chưa đóng", "Lưu kèm ảnh chụp cửa sổ còn mở"],
        ["Sửa số cũ mỗi khi có click muộn", "Số đã công bố cứ đổi, khó kiểm tra", "Để riêng, tính lại theo lô rồi duyệt"],
      ],
      flow: [
        ["Một click bình thường", ["Ingest kiểm tra, thêm giờ nhận, chọn phân vùng theo quảng cáo", "Bộ tổng hợp đọc, xếp vào cửa sổ theo giờ click", "Bỏ nếu `click_id` đã thấy", "Watermark đi qua cuối phút thì lọc bot, ghi kết quả và checkpoint"]],
        ["Sập và chạy lại", ["Lấy khóa của phân vùng", "Đọc checkpoint: `last_id` và các cửa sổ còn mở", "Đọc tiếp trong stream từ sau `last_id`"]],
        ["Đối soát", ["Archiver đã chép mọi click thô", "Đếm lại bằng SQL với cùng luật", "So với luồng nhanh, trừ đi click muộn", "Áp dụng nếu đồng ý"]],
      ],
      why: [
        ["Phân vùng theo `ad_id`", "Một máy giữ trọn số của một quảng cáo và thấy mọi lần gửi trùng", "Quảng cáo nóng làm lệch tải: 66.163 so với 38.367 bản ghi"],
        ["Chờ muộn 20 giây", "Ít click bị bỏ ra ngoài", "Số mỗi phút có chậm hơn, giữ nhiều cửa sổ hơn"],
        ["Phút đã đóng thì không sửa", "Số ổn định, ghi một lần", "Click muộn phải chờ tính lại"],
        ["Kết quả và checkpoint cùng một giao dịch", "Sập lúc nào cũng đúng", "Hai thứ phải nằm chung một database"],
        ["Chạy cả luồng nhanh lẫn tính lại", "Vừa có số ngay, vừa có số đủ", "Hai đoạn code cùng một luật phải giữ khớp nhau"],
      ],
      fail: [
        ["Bộ tổng hợp sập", "Đọc checkpoint, đọc lại phần sau `last_id`; các cửa sổ mở được dựng lại từ ảnh chụp"],
        ["Ghi PostgreSQL thất bại", "Giao dịch hủy, tiến trình tự thoát và bắt đầu lại từ checkpoint"],
        ["Hai bản cùng phân vùng", "Bản không có khóa đứng chờ"],
        ["Một phút lỡ bị ghi lần nữa", "`ON CONFLICT DO NOTHING` giữ dòng cũ và đếm vào `rows_conflicted`"],
        ["Không còn click tới", "Sau 10 giây, watermark chạy theo đồng hồ để đóng phút cuối"],
        ["Archiver chết khi đang chép", "Bản ghi treo quá 30 giây được nhận lại, khóa chính chặn trùng"],
      ],
      terms: [["Event time", "lúc sự kiện thật sự xảy ra"], ["Processing time", "lúc máy chủ nhận hoặc xử lý"], ["Watermark", "mốc mà ta tin là các sự kiện trước đó đã tới gần đủ"], ["Cửa sổ", "khoảng thời gian cố định để gom và đếm"], ["Checkpoint", "trạng thái đã lưu để chạy lại từ đó"], ["Đối soát", "so hai cách đếm độc lập và giải thích phần lệch"]],
      remember: ["Đếm theo giờ sự kiện, không theo giờ nhận.", "Watermark là đánh đổi: chờ lâu thì đủ hơn, chậm hơn.", "Kết quả và vị trí đọc: **một** giao dịch.", "Checkpoint phải gồm cả phần đang đếm dở.", "Luôn giữ dữ liệu thô để đếm lại được.", "Phần lệch phải giải thích được bằng con số."],
      qa: [
        ["Vì sao checkpoint phải chứa cửa sổ chưa đóng?", "Click của các cửa sổ đó đã được đọc, nên `last_id` nằm sau chúng. Không có ảnh chụp thì chạy lại sẽ thiếu những click đó."],
        ["Tăng thời gian cho phép muộn từ 20 lên 120 giây thì sao?", "Click muộn giảm hẳn, nhưng mỗi phút hiện ra chậm hơn khoảng 100 giây và RAM giữ nhiều cửa sổ hơn."],
        ["Một quảng cáo chiếm 40% số click thì làm gì?", "Phân vùng của nó quá tải. Tách nó thành nhiều khóa con rồi gộp ở bước sau; việc lọc trùng phải đảm bảo cùng `click_id` vẫn vào cùng khóa con."],
        ["Vì sao ingest không lọc trùng?", "Lọc trùng cần nhớ trạng thái. Ingest có nhiều bản, lần gửi lại có thể tới bản khác. Bộ tổng hợp thấy trọn một phân vùng nên lọc được."],
        ["Lệch 3 click mà số click muộn là 0 thì nghi gì?", "Archiver và bộ tổng hợp không thấy cùng dữ liệu, một lần lưu bị hỏng, hoặc hai bên áp dụng luật khác nhau. Trùng `click_id` ở hai phút khác nhau cũng đáng xem."],
      ],
    },
  };
})();
