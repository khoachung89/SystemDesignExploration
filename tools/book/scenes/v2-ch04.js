const SCENE = (() => {
  // three copies of partition 0: how many records each holds, where the high watermark is, who is in the ISR
  const copies = (n, hw, isr, lead = 1) => [
    ...n.map((leo, i) => ({ l: `broker ${i + 1}${i + 1 === lead ? ", leader" : ""}: LEO ${leo}`, c: [...Array(8)].map((_, k) => k < leo ? [String(k), k < hw ? "ok" : "warn"] : "") })),
    { l: `ISR, HW = ${hw}`, c: isr.map((x) => [`b${x}`, "ok"]) }];
  const lane = (l, at) => ({ l, c: [...Array(9)].map((_, k) => k < at ? [String(k), "ok"] : [String(k), "off"]) });
  const parts = (hot = {}, own = () => "") => [...Array(6)].map((_, p) => ({ l: `p${p}, leader broker ${p % 3 + 1}${own(p)}`, c: [...(hot[p] || []).map((t) => [t, "alt"]), "", ""].slice(0, 3) }));
  return {
    id: "v2-ch04", vol: 2, ch: 4, title: "Message queue", vi: "Hàng đợi tin nhắn phân tán", folder: "vol2/ch04-message-queue",
    one: "Tin được **ghi nối vào log** trên đĩa, chép sang 3 broker, và chỉ được đọc khi đủ bản sao. Mỗi nhóm đọc tự nhớ mình đã tới offset nào.",
    search: "Step-by-step animation in Vietnamese of a distributed message queue: append-only logs, partitions, leader and follower replication, high watermark and in-sync replicas. Shows leader failover with epochs, consumer groups and why duplicates can happen.",
    comps: [
      { n: "Producer (cửa hàng)", k: "api", on: ["shop", "p"], role: "Chọn phân vùng bằng `crc32(khóa) mod số_phân_vùng`, gửi thẳng tới leader, gửi lại khi chưa nhận OK.", miss: "Nếu không gửi lại: tin rơi mỗi khi đổi leader." },
      { n: "Broker", k: "store", on: ["b1", "b2", "b3", "br"], role: "Ghi tin nối vào log trên đĩa. Với mỗi phân vùng, nó là **leader** hoặc **follower**.", miss: "Chỉ có một broker: máy chết là hết tin." },
      { n: "Controller", k: "worker", on: ["ctl"], role: "Nơi duy nhất quyết định ai là leader, ISR gồm ai, ai đọc phân vùng nào. **Không** cho tin nhắn đi qua mình.", miss: "Thiếu nó: hai broker cùng tưởng mình là leader." },
      { n: "Nhóm người đọc", k: "worker", on: ["bill", "mail", "ca", "cb", "cons"], role: "Các thành viên chia nhau phân vùng, xử lý xong mới commit offset.", miss: "Không có nhóm: thêm máy đọc là xử lý trùng nhau." },
      { n: "PostgreSQL", k: "db", on: ["db"], role: "Giữ metadata, offset đã commit, và đơn hàng với `order_id` duy nhất.", miss: "Thiếu khóa duy nhất: nhận trùng là tính tiền hai lần." },
    ],
    boards: {
      why: { cols: 3, items: {
        shop: { k: "api", at: [1, 1, 1, 2], n: "Cửa hàng", sub: "40 đơn mỗi giây" },
        bill: { k: "worker", at: [2, 1], n: "Tính tiền", v: "chạy tốt" }, mail: { k: "worker", at: [2, 2], n: "Gửi email", v: "chạy tốt" },
        say: { w: "note", at: [3, 1, 1, 2], t: "Khâu phụ là email treo, mà **đơn hàng** cũng đứng theo.", c: "bad", hide: true },
      } },
      ram: { cols: 4, items: {
        shop: { k: "api", at: [1, 1, 1, 2], n: "Cửa hàng", sub: "gửi xong là quên" },
        b1: { k: "queue", at: [2, 1, 1, 2], n: "Một máy hàng đợi", v: "giữ tin trong RAM" },
        q: { w: "cells", at: [4, 1], title: "Đang chờ", rows: [{ l: "đơn", c: ["", "", ""] }] },
        bill: { k: "worker", at: [3, 1], n: "Tính tiền" }, mail: { k: "worker", at: [3, 2], n: "Gửi email" },
        say: { w: "note", at: [4, 2], t: "Email không bao giờ thấy đơn 1. Tính tiền không bao giờ thấy đơn 2.", c: "bad", hide: true },
      } },
      log: { cols: 6, items: {
        shop: { k: "api", at: [1, 1, 1, 2], n: "Cửa hàng" },
        br: { k: "store", at: [2, 1, 1, 2], n: "Broker", sub: "giữ log trên đĩa" },
        lg: { w: "cells", at: [4, 1, 3, 1], title: "Log chỉ ghi nối thêm, số trong ô là offset", rows: [{ l: "tin đã ghi", c: ["0", "1", "2", "3", "4", "5", "", "", ""] }, lane("billing đã đọc", 0), lane("email đã đọc", 0)] },
        bill: { k: "worker", at: [3, 1], n: "Tính tiền", sub: "nhóm billing" }, mail: { k: "worker", at: [3, 2], n: "Gửi email", sub: "nhóm email" },
        say: { w: "note", at: [4, 2, 3, 1], t: "Đọc **không xóa**. Mỗi nhóm chỉ nhớ một con số.", c: "ok", hide: true },
      } },
      part: { cols: 6, items: {
        shop: { k: "api", at: [1, 1, 1, 2], n: "Cửa hàng", sub: "khóa = mã khách" },
        br: { k: "store", at: [2, 1, 1, 2], n: "Ba broker" },
        lg: { w: "cells", at: [4, 1, 3, 2], label: "Chủ đề orders", title: "Chủ đề orders: 6 phân vùng", rows: parts() },
        ca: { k: "worker", at: [3, 1], n: "billing A" }, cb: { k: "worker", at: [3, 2], n: "billing B" },
      } },
      disk: { cols: 3, items: {
        br: { k: "store", at: [1, 1, 1, 2], n: "Broker 1", sub: "/data/orders-0/" },
        d: { w: "cells", at: [2, 1, 2, 1], title: "Các file đoạn, tên file là offset đầu tiên", rows: [{ l: "00000000000000000000.log, đã đóng", c: ["0", "1", "2", "…", "2600"] }, { l: "00000000000000002601.log, đang ghi", c: ["2601", "2602", "", "", ""] }] },
        rec: { w: "table", at: [2, 2, 2, 1], title: "Một bản ghi trong file", cols: ["offset", "size", "crc", "time", "key len", "key, value"], rows: [["8 byte", "4 byte", "4 byte", "8 byte", "2 byte", "thay đổi"]] },
      } },
      rep: { cols: 5, items: {
        p: { k: "api", at: [1, 1], n: "Producer", sub: "acks=all" }, cons: { k: "worker", at: [1, 3], n: "Consumer" },
        b1: { k: "store", at: [2, 2], n: "Broker 1", sub: "leader, epoch 1" },
        b2: { k: "store", at: [3, 1], n: "Broker 2", sub: "follower" }, ctl: { k: "worker", at: [1, 2], n: "Controller" }, b3: { k: "store", at: [3, 3], n: "Broker 3", sub: "follower" },
        logs: { w: "cells", at: [4, 1, 2, 3], title: "Ba bản sao của phân vùng 0", rows: copies([4, 4, 4], 4, [1, 2, 3]) },
      } },
      acks: { cols: 2, items: {
        tb: { w: "table", at: [1, 1], title: "Producer chờ tới mức nào", cols: ["acks", "Leader trả lời khi", "Mất tin khi"], rows: [["0", "không chờ gì", "rất dễ"], ["1", "chính nó đã ghi", "nó chết trước khi follower kịp kéo"], ["all", "mọi bản trong ISR đã có", "mọi bản trong ISR cùng mất"]] },
        sp: { w: "bars", at: [2, 1], title: "Tin mỗi giây, đo trên một máy", rows: [["acks=1, từng tin", 12.5, "215", "warn"], ["acks=all, từng tin", 12.7, "219", "warn"], ["acks=1, lô 50 tin", 100, "1.720", "off"], ["acks=all, lô 50 tin", 100, "1.720", "off"]] },
      } },
      grp: { cols: 6, items: {
        br: { k: "store", at: [1, 1], n: "Broker 1", sub: "leader p0" }, db: { k: "db", at: [3, 2], n: "Postgres" },
        lg: { w: "cells", at: [4, 1, 3, 1], title: "Phân vùng 0", label: "Phân vùng 0", rows: [{ l: "đã commit tới offset 5", c: [["4", "ok"], ["5", "warn"], ["6", "warn"], ["7", "warn"], ""] }] },
        ctl: { k: "worker", at: [1, 3], n: "Controller", sub: "giữ offset đã commit", v: "thế hệ 5, p0 = 5" },
        ca: { k: "worker", at: [2, 1], n: "billing A", v: "giữ p0, p1, p2" }, cb: { k: "worker", at: [2, 3], n: "billing B", v: "giữ p3, p4, p5" },
        tb: { w: "table", at: [4, 2, 3, 1], title: "Đơn đã tính tiền", cols: ["order_id", "nhận", "tính tiền"], rows: [["đơn 5", "", ""], ["đơn 6", "", ""], ["đơn 7", "", ""]] },
        dl: { w: "table", at: [4, 3, 3, 1], title: "Hàng chờ lỗi", cols: ["offset", "nội dung"], rows: [["trống", ""]] },
      } },
      end: { cols: 2, items: {
        l: { w: "table", at: [1, 1], title: "Điều sai và thứ chặn nó", cols: ["Điều sai", "Thứ chặn"], rows: [["Đọc tin chưa chắc chắn", "high watermark"], ["Hai leader cùng lúc", "epoch"], ["Hai người đọc cùng phân vùng", "thế hệ của nhóm"], ["Tính tiền hai lần", "order_id duy nhất"]] },
        n: { w: "note", at: [2, 1], t: "**Ghi nối, chép đủ, rồi mới cho đọc.** Người đọc tự nhớ mình ở đâu.", c: "ok" },
      } },
    },
    steps: [
      { p: 0, b: "why", h: "Một đơn hàng, nhiều việc phải làm theo", t: "Đơn vừa đặt xong thì phải tính tiền và gửi email. Cách trực tiếp nhất là cửa hàng gọi lần lượt từng dịch vụ rồi chờ.", flows: [{ f: "shop", to: "bill", m: "đơn 1", c: "ok" }, { f: "shop", to: "mail", m: "đơn 1", c: "ok" }] },
      { p: 0, b: "why", h: "Một dịch vụ treo là cả dây đứng", t: "Email là việc phụ, nhưng cửa hàng đang chờ nó. Cần một chỗ ở giữa giữ hộ tin, để bên gửi và bên nhận không phải cùng sống một lúc.", set: { mail: { s: "down", v: "không trả lời" } }, flows: [
        { f: "shop", to: "bill", m: "đơn 2", c: "ok" }, { f: "shop", to: "mail", m: "đơn 2", c: "bad", x: true, note: "Cửa hàng chờ tới khi hết giờ.", set: { shop: { s: "hot", v: "đang chờ email" }, say: { hide: false } } }] },

      { p: 1, b: "ram", h: "Ý đầu tiên: một máy giữ danh sách, lấy ra là xóa", t: "Hai bên không còn chờ nhau. Nhưng tin lấy ra là mất, nên hai dịch vụ **chia nhau** tin thay vì mỗi bên nhận đủ.", flows: [
        { f: "shop", to: "b1", m: "đơn 1, 2, 3", n: 3, set: { q: { rows: [{ l: "đơn", c: ["1", "2", "3"] }] } } },
        { f: "b1", to: "bill", m: "đơn 1", set: { q: { rows: [{ l: "đơn", c: ["2", "3", ""] }] }, bill: { v: "có đơn 1" } } },
        { f: "b1", to: "mail", m: "đơn 2", c: "bad", note: "Đơn 1 đã bị xóa, email nhận đơn kế tiếp.", set: { q: { rows: [{ l: "đơn", c: ["3", "", ""] }] }, mail: { v: "có đơn 2" }, say: { hide: false } } }] },
      { p: 1, b: "ram", h: "Người nhận chết giữa chừng", t: "Hàng đợi xóa đơn 3 ngay lúc giao. Tính tiền chết trước khi làm xong, không còn ai giữ đơn 3 nữa.", set: { say: { hide: true } }, flows: [
        { f: "b1", to: "bill", m: "đơn 3", set: { q: { rows: [{ l: "đơn", c: ["", "", ""] }] } } },
        { f: "bill", to: "bill", m: "đang tính thì chết", c: "bad", set: { bill: { s: "down", v: "mất đơn 3" }, say: { hide: false, t: "Đơn 3 không còn ở đâu cả." } } }] },
      { p: 1, b: "ram", h: "Hoặc chính máy hàng đợi chết", t: "Cửa hàng đã nhận câu trả lời OK nên không gửi lại. Mọi tin đang chờ nằm trong RAM của đúng một máy.", set: { say: { hide: true }, bill: { s: "", v: "" } }, flows: [
        { f: "shop", to: "b1", m: "đơn 4, 5", n: 2, set: { q: { rows: [{ l: "đơn", c: ["4", "5", ""] }] } } }, { f: "b1", to: "shop", m: "OK", c: "ok" },
        { f: "b1", to: "b1", m: "mất điện", c: "bad", set: { b1: { s: "down", v: "RAM trống" }, q: { rows: [{ l: "đơn", c: ["", "", ""] }] }, say: { hide: false, t: "Đã nói **OK** mà vẫn mất. Đây là lỗi tệ nhất." } } }] },

      { p: 2, b: "log", h: "Đổi cách nghĩ: ghi nối vào log, đọc không xóa", t: "Mỗi tin nhận một số thứ tự gọi là **offset**. Mỗi nhóm đọc theo nhịp của mình và chỉ nhớ đã tới đâu.", flows: [
        { f: "shop", to: "br", m: "tin mới", n: 2, set: { lg: { rows: [{ l: "tin đã ghi", c: ["0", "1", "2", "3", "4", "5", "6", "7", ""] }, lane("billing đã đọc", 0), lane("email đã đọc", 0)] } } },
        { f: "br", to: "bill", m: "0 tới 7", c: "ok", set: { lg: { rows: [{ l: "tin đã ghi", c: ["0", "1", "2", "3", "4", "5", "6", "7", ""] }, lane("billing đã đọc", 8), lane("email đã đọc", 0)] } } },
        { f: "br", to: "mail", m: "0 tới 2", c: "ok", note: "Email chậm hơn, còn 5 tin chưa đọc. Khoảng cách này gọi là lag.", set: { say: { hide: false }, lg: { rows: [{ l: "tin đã ghi", c: ["0", "1", "2", "3", "4", "5", "6", "7", ""] }, lane("billing đã đọc", 8), lane("email đã đọc", 3)] } } }] },
      { p: 2, b: "part", h: "Chia log thành phân vùng để nhiều máy cùng làm", t: "Khóa quyết định phân vùng: `crc32(mã khách) mod 6`. Cùng khách thì cùng phân vùng, nên thứ tự của từng khách được giữ.", flows: [
        { f: "shop", to: "br", m: "kh0001, đơn a", c: "alt", note: "Rơi vào p2.", set: { lg: { rows: parts({ 2: ["1a"] }) } } },
        { f: "shop", to: "br", m: "kh0003, đơn a", c: "alt", note: "Rơi vào p4.", set: { lg: { rows: parts({ 2: ["1a"], 4: ["3a"] }) } } },
        { f: "shop", to: "br", m: "kh0001, đơn b", c: "alt", note: "Lại vào p2, đứng sau đơn a.", set: { lg: { rows: parts({ 2: ["1a", "1b"], 4: ["3a"] }) } } }] },
      { p: 2, b: "part", h: "Một nhóm đọc chia nhau phân vùng", t: "Mỗi phân vùng chỉ có **một** người đọc trong nhóm. Thêm người đọc thì nhanh hơn, tối đa bằng số phân vùng.", flows: [
        { f: "br", to: "ca", m: "p0, p1, p2", c: "ok", set: { ca: { v: "giữ p0, p1, p2" } } }, { f: "br", to: "cb", m: "p3, p4, p5", c: "ok", w: true, note: "Chia theo khoảng liên tiếp.", set: { cb: { v: "giữ p3, p4, p5" }, lg: { rows: parts({ 2: ["1a", "1b"], 4: ["3a"] }, (p) => p < 3 ? ", A đọc" : ", B đọc") } } }] },
      { p: 2, b: "disk", h: "Trên đĩa, log là nhiều file đoạn", t: "Chỉ ghi vào cuối file nên rất nhanh. Đầy một đoạn thì mở đoạn mới. Hết chỗ thì xóa **nguyên đoạn** cũ nhất, không xóa lẻ từng tin.", flows: [
        { f: "br", to: "br", m: "ghi nối 2603", c: "alt", set: { d: { rows: [{ l: "00000000000000000000.log, đã đóng", c: ["0", "1", "2", "…", "2600"] }, { l: "00000000000000002601.log, đang ghi", c: ["2601", "2602", "2603", "", ""] }] } } }] },
      { p: 2, b: "disk", h: "Mất điện khi đang ghi dở một bản ghi", t: "Lúc mở lại, broker đọc từng bản ghi và so mã kiểm tra CRC. Gặp bản hỏng ở cuối thì cắt file tại đó rồi ghi tiếp.", set: { rec: { hl: { 0: "warn" } }, d: { rows: [{ l: "00000000000000000000.log, đã đóng", c: ["0", "1", "2", "…", "2600"] }, { l: "00000000000000002601.log, có nửa bản ghi ở cuối", c: ["2601", "2602", "2603", ["26?", "bad"], ""] }] } }, flows: [
        { f: "br", to: "br", m: "đọc lại, so CRC", c: "warn", note: "Ba bản đầu đúng, bản cuối thiếu byte." }, { f: "br", to: "br", m: "cắt phần dở", c: "ok", set: { d: { rows: [{ l: "00000000000000000000.log, đã đóng", c: ["0", "1", "2", "…", "2600"] }, { l: "00000000000000002601.log, ghi tiếp được", c: [["2601", "ok"], ["2602", "ok"], ["2603", "ok"], "", ""] }] } } }] },
      { p: 2, b: "rep", h: "Leader ghi trước, nhưng chưa nói OK", t: "Mỗi phân vùng có 3 bản sao. Producer chỉ nói chuyện với leader. Hai tin mới còn màu vàng vì mới nằm trên một máy.", flows: [
        { f: "p", to: "b1", m: "2 tin mới", set: { logs: { rows: copies([6, 4, 4], 4, [1, 2, 3]) } }, note: "Leader ghi offset 4 và 5. LEO, tức offset kế tiếp, từ 4 lên 6." }] },
      { p: 2, b: "rep", h: "Follower tự kéo dữ liệu về", t: "Follower gọi đúng API đọc mà consumer dùng. Leader giữ request lại khi chưa có tin, có là trả ngay.", flows: [
        { f: "b2", to: "b1", m: "đọc từ 4" }, { f: "b3", to: "b1", m: "đọc từ 4", w: true },
        { f: "b1", to: "b2", m: "tin 4, 5", c: "alt", set: { logs: { rows: copies([6, 6, 4], 4, [1, 2, 3]) } } }, { f: "b1", to: "b3", m: "tin 4, 5", c: "alt", w: true, set: { logs: { rows: copies([6, 6, 6], 4, [1, 2, 3]) } } }] },
      { p: 2, b: "rep", h: "Lần đọc kế tiếp chính là lời xác nhận", t: "Xin đọc từ 6 nghĩa là đã có tới 6. Mốc mọi bản đồng bộ đều có gọi là **high watermark (HW)**; consumer chỉ được đọc tới đó.", flows: [
        { f: "b2", to: "b1", m: "đọc từ 6" }, { f: "b3", to: "b1", m: "đọc từ 6", w: true, note: "HW là LEO nhỏ nhất trong nhóm đồng bộ, nay bằng 6.", set: { logs: { rows: copies([6, 6, 6], 6, [1, 2, 3]) } } },
        { f: "b1", to: "p", m: "OK", c: "ok" }, { f: "b1", to: "cons", m: "tin 4, 5", c: "ok", w: true, note: "Tin này không thể biến mất vì một máy chết." }] },
      { p: 2, b: "acks", h: "Chọn mức chờ, và đừng gửi từng tin một", t: "`acks=all` an toàn nhất mà ở đây gần như không chậm hơn. Gửi **theo lô** mới là thứ tăng tốc: lô 50 nhanh gấp khoảng 8 lần.", set: { tb: { hl: { 2: "ok" } }, sp: { rows: [["acks=1, từng tin", 12.5, "215", "warn"], ["acks=all, từng tin", 12.7, "219", "warn"], ["acks=1, lô 50 tin", 100, "1.720", "ok"], ["acks=all, lô 50 tin", 100, "1.720", "ok"]] } } },

      { p: 3, b: "rep", h: "Một follower tụt lại thì bị đưa ra khỏi ISR", t: "ISR là tập bản sao đủ gần leader. Broker 3 không bắt kịp trong 10 giây thì bị loại, để nó không kéo cả hệ thống chờ theo.", set: { b3: { s: "warn", v: "kéo không kịp" }, logs: { rows: copies([7, 7, 6], 6, [1, 2, 3]) } }, flows: [
        { f: "b1", to: "b1", m: "10 giây chưa bắt kịp", c: "warn", note: "Leader tính lại ISR mỗi 500 ms." }, { f: "b1", to: "ctl", m: "ISR = [1, 2]", note: "Controller ghi vào PostgreSQL rồi mới coi là thật.", set: { logs: { rows: copies([7, 7, 6], 7, [1, 2]) } } }, { f: "b1", to: "p", m: "OK", c: "ok", note: "Không phải chờ broker 3 nữa, HW lên 7." }] },
      { p: 3, b: "rep", h: "Chỉ còn một bản thì từ chối ghi", t: "`MIN_ISR=2`: thà báo lỗi còn hơn nhận một tin chỉ nằm trên một máy rồi nói là đã an toàn.", set: { b2: { s: "down", v: "bị treo" }, b3: { s: "down", v: "bị treo" }, logs: { rows: copies([7, 7, 6], 7, [1]) } }, flows: [
        { f: "p", to: "b1", m: "tin mới, acks=all" }, { f: "b1", to: "p", m: "503", c: "bad", note: "Không đủ bản sao đồng bộ. Producer giữ tin lại và thử sau." }] },
      { p: 3, b: "rep", reset: true, h: "Leader treo khi còn 2 tin chưa chép kịp", t: "Broker 1 im lặng quá 6 giây. Controller chỉ chọn leader mới **trong ISR**, vì chỉ những bản đó chắc chắn có đủ tin đã xác nhận.", set: { b1: { s: "down", v: "bị treo" }, logs: { rows: copies([8, 6, 6], 6, [1, 2, 3]) } }, flows: [
        { f: "b1", to: "ctl", m: "nhịp tim", x: true, c: "bad", note: "Bình thường mỗi giây một lần." },
        { f: "ctl", to: "b2", m: "leader mới, epoch 2", c: "warn", note: "Nhiệm kỳ (epoch) tăng 1. Đo được 6,1 tới 6,5 giây.", set: { b2: { sub: "leader, epoch 2", s: "good" }, logs: { rows: copies([8, 6, 6], 6, [2, 3], 2) } } },
        { f: "p", to: "b2", m: "gửi lại 2 tin", note: "Producer chưa nhận OK nên hỏi lại leader ở đâu rồi gửi lại." },
        { f: "b3", to: "b3", m: "kéo tin 6, 7", c: "alt", note: "Từ nay broker 3 kéo từ leader mới.", set: { logs: { rows: copies([8, 8, 8], 8, [2, 3], 2) } } }, { f: "b2", to: "p", m: "OK", c: "ok" }] },
      { p: 3, b: "rep", h: "Leader cũ tỉnh dậy, tưởng mình vẫn là leader", t: "Epoch cũ nên lời nó nói bị bỏ qua. Nó cắt log về HW, tức bỏ 2 tin chưa ai xác nhận, rồi kéo lại từ leader mới.", set: { b1: { s: "warn", v: "vừa tỉnh" } }, flows: [
        { f: "b1", to: "ctl", m: "ISR = [1], epoch 1", c: "bad" }, { f: "ctl", to: "b1", m: "409, epoch cũ", c: "bad", note: "Nhịp tim kế tiếp báo: leader là broker 2, epoch 2." },
        { f: "b1", to: "b1", m: "cắt log về 6", c: "warn", set: { b1: { sub: "follower, epoch 2", v: "" }, logs: { rows: copies([6, 8, 8], 8, [2, 3], 2) } } },
        { f: "b2", to: "b1", m: "tin 6, 7", c: "alt", note: "Bắt kịp thì được vào lại ISR.", set: { b1: { s: "" }, logs: { rows: copies([8, 8, 8], 8, [1, 2, 3], 2) } } }] },
      { p: 3, b: "grp", h: "Người đọc chết sau khi xử lý, trước khi commit", t: "Thứ tự là đọc, xử lý, rồi mới commit offset. A đã tính tiền ba đơn nhưng chưa kịp báo là mình đã đọc xong.", flows: [
        { f: "br", to: "ca", m: "tin 5, 6, 7" }, { f: "ca", to: "db", m: "ghi 3 đơn", c: "ok", set: { tb: { rows: [["đơn 5", "1 lần", "1 lần"], ["đơn 6", "1 lần", "1 lần"], ["đơn 7", "1 lần", "1 lần"]] } } },
        { f: "ca", to: "ctl", m: "commit 8", x: true, c: "bad", note: "Chết ở đây. Controller vẫn nhớ offset 5.", set: { ca: { s: "down", v: "đã chết" } } }] },
      { p: 3, b: "grp", h: "Người thay thế đọc lại, đơn đến lần thứ hai", t: "Quá 10 giây im lặng, nhóm chia lại. B bắt đầu từ offset đã commit nên nhận trùng. `order_id` duy nhất giữ cho tiền chỉ tính một lần.", flows: [
        { f: "ctl", to: "cb", m: "thế hệ 6, p0 từ 5", c: "warn", set: { ctl: { v: "thế hệ 6, p0 = 5" }, cb: { v: "giữ p0 tới p5" } } }, { f: "br", to: "cb", m: "tin 5, 6, 7" },
        { f: "cb", to: "db", m: "ghi lại 3 đơn", c: "warn", note: "`ON CONFLICT` chỉ tăng số lần nhận.", set: { tb: { rows: [["đơn 5", "2 lần", "1 lần"], ["đơn 6", "2 lần", "1 lần"], ["đơn 7", "2 lần", "1 lần"]], hl: { 0: "ok", 1: "ok", 2: "ok" } } } },
        { f: "cb", to: "ctl", m: "commit 8", c: "ok", set: { ctl: { v: "thế hệ 6, p0 = 8" }, lg: { rows: [{ l: "đã commit tới offset 8", c: [["4", "ok"], ["5", "ok"], ["6", "ok"], ["7", "ok"], ""] }] } } }] },
      { p: 3, b: "grp", h: "A sống lại và commit bằng thế hệ cũ", t: "Mỗi lần chia lại, thế hệ của nhóm tăng 1. Lời commit mang thế hệ cũ bị từ chối, nên không ai kéo lùi offset của B được.", set: { ca: { s: "warn", v: "vẫn nhớ thế hệ 5" } }, flows: [
        { f: "ca", to: "ctl", m: "commit p0, thế hệ 5", c: "bad" }, { f: "ctl", to: "ca", m: "409", c: "bad" },
        { f: "ctl", to: "ca", m: "thế hệ 7, p0 tới p2", c: "ok", note: "Nhận 409 thì A xin vào nhóm lại ngay, và nhóm chia lại.", set: { ctl: { v: "thế hệ 7, p0 = 8" }, ca: { s: "", v: "giữ p0, p1, p2" }, cb: { v: "giữ p3, p4, p5" } } }] },
      { p: 3, b: "grp", h: "Một tin hỏng không được chặn cả hàng", t: "Nếu gặp lỗi mà bỏ dở cả lô, A sẽ đọc lại lô đó mãi và cả ba phân vùng của nó đứng im. Cách chữa: cất riêng tin hỏng rồi đi tiếp.", set: { lg: { rows: [{ l: "đã commit tới offset 8", c: [["7", "ok"], ["8", "warn"], ["9 hỏng", "bad"], ["10", "warn"], ""] }] }, tb: { rows: [["đơn 7", "2 lần", "1 lần"], ["đơn 8", "", ""], ["đơn 10", "", ""]], hl: {} } }, flows: [
        { f: "br", to: "ca", m: "tin 8, 9, 10" }, { f: "ca", to: "db", m: "tin 9 không phải JSON", c: "warn", set: { dl: { rows: [["9", "x"]], hl: { 0: "warn" } } } },
        { f: "ca", to: "db", m: "đơn 8, 10", c: "ok", w: true, set: { tb: { rows: [["đơn 7", "2 lần", "1 lần"], ["đơn 8", "1 lần", "1 lần"], ["đơn 10", "1 lần", "1 lần"]], hl: { 1: "ok", 2: "ok" } } } },
        { f: "ca", to: "ctl", m: "commit 11", c: "ok", set: { ctl: { v: "thế hệ 7, p0 = 11" }, lg: { rows: [{ l: "đã commit tới offset 11", c: [["7", "ok"], ["8", "ok"], ["9 hỏng", "off"], ["10", "ok"], ""] }] } } }] },

      { p: 4, b: "end", h: "Điều cần giữ lại", t: "Mỗi lớp bảo vệ là **một con số** đi kèm mọi lời nói: offset, HW, epoch, thế hệ, mã đơn. Ai cầm số cũ thì bị từ chối." },
    ],
    book: {
      nums: [["6 × 3", "chủ đề `orders` có 6 phân vùng, mỗi phân vùng 3 bản sao"], ["2", "`MIN_ISR`: ít hơn 2 bản đồng bộ thì `acks=all` bị từ chối"], ["6,1 tới 6,5 giây", "để có leader mới, vì chờ nhịp tim 6 giây"], ["10 giây", "follower không bắt kịp thì rời ISR; thành viên im lặng cũng rời nhóm"], ["khoảng 8 lần", "gửi lô 50 tin nhanh hơn gửi từng tin"]],
      ask: ["Bên gửi và bên nhận không phải cùng sống, cùng nhanh.", "Nhiều nhóm đọc cùng một tin, mỗi nhóm theo nhịp riêng.", "Đã trả lời OK thì một máy chết cũng không mất tin.", "Các tin cùng khóa giữ đúng thứ tự.", "Thêm máy thì chịu được nhiều tin hơn."],
      naive: [
        ["Lấy tin ra là xóa", "Nhóm thứ hai không thấy tin; người nhận chết là mất", "Log giữ nguyên tin, mỗi nhóm tự nhớ offset"],
        ["Một máy giữ tin trong RAM", "Đã nói OK mà máy chết là mất hết", "Ghi đĩa và chép sang 3 broker"],
        ["Ghi xong ở leader là cho đọc ngay", "Leader chết, consumer đã đọc một tin không còn tồn tại", "Chỉ cho đọc tới high watermark"],
        ["Leader chết thì chọn bừa một bản sao", "Bản tụt lại thiếu tin đã xác nhận", "Chỉ chọn trong ISR, tăng epoch"],
        ["Tin rằng mỗi tin chỉ tới một lần", "Chết giữa xử lý và commit thì nhận lại", "Xử lý chịu được trùng, khóa `order_id`"],
      ],
      flow: [
        ["Gửi một tin", ["Producer hỏi controller leader ở đâu, rồi nhớ lại", "Chọn phân vùng theo khóa, gửi một lô tới leader", "Leader ghi nối vào log", "Follower kéo về; lần kéo sau báo đã có tới đâu", "HW tiến lên, leader trả OK"]],
        ["Đọc một tin", ["Thành viên xin vào nhóm, nhận phân vùng và offset", "Đọc từ leader, chỉ tới HW", "Xử lý, ghi kết quả", "Commit offset kèm thế hệ"]],
        ["Đổi leader", ["Broker im quá 6 giây", "Controller chọn bản còn sống trong ISR, epoch cộng 1", "Broker biết vai trò mới qua câu trả lời nhịp tim", "Leader cũ quay lại thì cắt log về HW và làm follower"]],
      ],
      why: [
        ["Follower kéo, không phải leader đẩy", "Vị trí xin đọc cũng là lời xác nhận, dùng chung API với consumer", "Leader phải giữ request chờ dài"],
        ["Phân vùng theo khóa", "Giữ thứ tự từng khách, chạy song song", "Không có thứ tự toàn cục; khóa nóng làm lệch tải"],
        ["`acks=all` với `MIN_ISR=2`", "Chịu một broker chết mà không mất tin", "Còn một bản thì ngừng nhận ghi"],
        ["fsync mỗi giây, không theo từng tin", "Ghi nhanh", "Máy mất điện có thể mất 1 giây trên đĩa của nó; dựa vào bản sao khác"],
        ["Tin không đi qua controller", "Controller chậm thì tin vẫn chạy", "Lúc nó chết thì chưa chọn được leader mới"],
        ["Chờ 6 giây mới coi là chết", "Ít đổi leader nhầm vì mạng chập chờn", "Mất chừng đó thời gian không ghi được"],
      ],
      fail: [
        ["Leader chết", "Leader mới sau khoảng 6 giây; producer nhận 421 hoặc lỗi kết nối, hỏi lại và gửi lại, tối đa 8 lần"],
        ["Leader cũ quay lại", "Báo cáo mang epoch cũ bị 409; nó cắt log về HW rồi kéo lại"],
        ["Hai broker cùng treo", "`acks=all` nhận 503, `acks=1` vẫn ghi được nhưng không an toàn"],
        ["Mọi bản trong ISR đều chết", "Phân vùng ngừng hẳn cho tới khi một bản quay lại, trừ khi bật `UNCLEAN_ELECTION`"],
        ["Consumer chết trước khi commit", "Người khác đọc lại từ offset cũ; đơn trùng bị bỏ nhờ `order_id`"],
        ["Hai thành viên vào nhóm cùng lúc", "Từng gây 4.186 tin xử lý hai lần; sửa bằng khóa theo tên nhóm khi chia"],
        ["Tin không đọc được", "Ghi vào hàng chờ lỗi, rồi đi tiếp"],
      ],
      terms: [["Offset", "số thứ tự của tin trong một phân vùng"], ["LEO", "offset kế tiếp sẽ được ghi, tức cuối log của một bản sao"], ["ISR", "tập bản sao đủ gần leader để được tính khi xác nhận"], ["High watermark (HW)", "mốc mà mọi bản trong ISR đều đã có"], ["Epoch", "nhiệm kỳ của leader, tăng mỗi lần đổi"], ["Thế hệ", "số lần nhóm đọc đã chia lại phân vùng"], ["At-least-once", "mỗi tin tới ít nhất một lần, có thể trùng"], ["Lag", "số tin đã ghi mà nhóm chưa đọc"]],
      remember: ["Đọc không xóa: **log** là chung, **offset** là của từng nhóm.", "Consumer dừng ở HW, follower đọc tới LEO.", "OK chỉ có nghĩa khi đủ bản sao: `acks=all` đi cùng `MIN_ISR`.", "Chỉ chọn leader trong ISR, và epoch chặn leader cũ.", "Thứ tự chỉ có trong một phân vùng.", "Commit sau khi xử lý thì có thể trùng; commit trước thì có thể mất."],
      qa: [
        ["Vì sao consumer chỉ đọc tới HW mà follower đọc tới LEO?", "Tin trên HW có thể biến mất nếu leader chết, nên consumer không được thấy. Follower thì phải lấy chính những tin đó để HW tiến lên."],
        ["`MIN_ISR=2` với 3 bản sao chịu được mấy broker chết?", "Một broker chết thì vẫn ghi `acks=all`. Hai broker chết thì ngừng ghi, nhưng vẫn đọc được tin đã xác nhận nếu bản còn lại nằm trong ISR."],
        ["Vì sao một tin hỏng làm kẹt 3 phân vùng?", "Một consumer giữ 3 phân vùng và xử lý lần lượt. Nó lỗi ở p0 thì không bao giờ đi tới p1, p2."],
        ["Bật `UNCLEAN_ELECTION` thì mất tin thế nào?", "Broker 3 rớt khỏi ISR khi thiếu tin 100. Broker 1 và 2 xác nhận tin 100 rồi cùng chết. Broker 3 lên làm leader, tin 100 không còn."],
        ["Muốn thật sự đúng một lần thì làm gì?", "Ghi kết quả và offset trong cùng một giao dịch, ví dụ cùng một PostgreSQL. Ở đây offset do controller giữ nên không làm được."],
      ],
    },
  };
})();
