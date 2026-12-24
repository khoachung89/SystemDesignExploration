const SCENE = (() => {
  const _ = ["", "off"];
  const skip = (a, b, c, l) => [{ l: l || "tầng 3: đi thưa", c: [["9000", a[0]], _, _, _, ["4200", a[1]]] }, { l: "tầng 2", c: [["9000", b[0]], _, ["7100", b[1]], _, ["4200", b[2]]] }, { l: "tầng 1: đủ mọi người", c: ["9000", "8800", "7100", "5600", "4200"].map((x, i) => [x, c[i]]) }];
  const O = "off", W = "warn", G = "go";
  const board = [["1", "Mai", "2.400"], ["2", "Bình", "1.800"], ["3", "An", "1.750"], ["4", "Chi", "900"]];
  const after = [["1", "Mai", "2.400"], ["2", "An", "1.850"], ["3", "Bình", "1.800"], ["4", "Chi", "900"]];
  const wins = [...Array(16)].map((_x, i) => ({ at: 30 + i * 62, t: "", c: "alt", lane: 0 }));

  return {
    id: "v2-ch10", vol: 2, ch: 10, title: "Game leaderboard", vi: "Bảng xếp hạng game", folder: "vol2/ch10-game-leaderboard",
    one: "Ghi mọi trận vào sổ PostgreSQL, giữ thứ hạng trong **sorted set** của Redis luôn xếp sẵn, rồi đẩy top 10 mới tới mọi người đang xem.",
    search: "Step-by-step animation in Vietnamese of a real-time game leaderboard: why counting ranks in SQL is slow, how a Redis sorted set and its skip list find a rank in a few hops, how ties are broken inside one score, and how the board is rebuilt from PostgreSQL after Redis loses it.",
    comps: [
      { n: "Game server", k: "client", on: ["gs", "gs2", "gs3"], role: "Báo kết quả trận kèm `match_id`, và gửi lại nếu không nhận được trả lời.", miss: "Để người chơi tự báo điểm thì ai cũng thành hạng 1." },
      { n: "API", k: "api", on: ["a1", "a2", "n1", "n2", "ap", "mg", "ar"], role: "Ghi trận vào sổ, cập nhật hạng, đẩy top 10 tới trình duyệt. Không giữ dữ liệu gì riêng.", miss: "Thiếu nó: không ai chặn trận gửi trùng trước khi cộng điểm." },
      { n: "PostgreSQL", k: "db", on: ["pg", "sq", "pr"], role: "Sổ ghi mọi trận, khóa chính `match_id`. Nguồn sự thật để dựng lại bảng.", miss: "Thiếu nó: Redis mất là mất cả mùa giải." },
      { n: "Redis", k: "cache", on: ["rd", "rn", "rr", "s0", "s1", "s2", "s3"], role: "Giữ sorted set `lb:{tháng}` luôn xếp sẵn, và kênh `lb:changed` báo có thay đổi.", miss: "Thiếu nó: mỗi lần hỏi hạng là một lần đếm lại cả bảng." },
      { n: "Người xem", k: "phone", on: ["v1"], role: "Mở một kết nối SSE và ngồi chờ top 10 mới được đẩy tới.", miss: "Không có luồng đẩy thì trình duyệt phải hỏi đi hỏi lại." },
    ],
    boards: {
      ask: { cols: 4, items: {
        gs: { k: "client", at: [1, 1], n: "Game server", sub: "vừa xong một trận" }, v1: { k: "phone", at: [1, 2], n: "An", sub: "tôi đứng thứ mấy?" },
        ap: { k: "api", at: [2, 1, 1, 2], n: "Đỉnh Bảng" },
        tb: { w: "table", at: [3, 1, 2, 2], title: "Bảng tháng 12", cols: ["Hạng", "Tên", "Điểm"], rows: board },
      } },
      sql: { cols: 4, items: {
        v1: { k: "phone", at: [1, 1, 1, 2], n: "An", sub: "tôi đứng thứ mấy?" },
        sq: { k: "db", at: [2, 1, 1, 2], n: "PostgreSQL", sub: "500.000 trận", v: "rảnh", load: 5 },
        ct: { w: "cells", at: [3, 1, 2, 1], title: "Người chơi, chưa xếp hạng", rows: [{ l: "mỗi ô là tổng điểm một người", c: ["900", "2400", "300", "1800", "1200", "2100", "600", "1500", "1750", "450"].map((x) => [x, "ink"]) }] },
        say: { w: "note", at: [3, 2, 2, 1], t: "Hỏi hạng một người mà phải đọc **tất cả** mọi người.", c: "bad", hide: true },
      } },
      naive: { cols: 4, items: {
        gs2: { k: "client", at: [1, 1, 1, 2], n: "Game server" },
        n1: { k: "api", at: [2, 1], n: "API 1" }, n2: { k: "api", at: [2, 2], n: "API 2" },
        rn: { k: "cache", at: [3, 1, 1, 2], n: "Redis", v: "An: 1.700 điểm" },
        out: { w: "note", at: [4, 1, 1, 2], t: "", c: "bad", hide: true },
      } },
      zset: { cols: 4, items: {
        a1: { k: "api", at: [1, 1, 1, 2], n: "API" },
        rd: { k: "cache", at: [2, 1, 1, 2], n: "Redis", sub: "khóa lb:2026-12" },
        tb: { w: "table", at: [3, 1, 2, 1], title: "Sorted set, luôn xếp sẵn", cols: ["Hạng", "Người", "Điểm"], rows: board },
        cm: { w: "table", at: [3, 2, 2, 1], title: "Ba lệnh là đủ", cols: ["Việc", "Lệnh", "Số bước"], rows: [["Cập nhật điểm", "ZADD", "O(log n)"], ["Top 10", "ZREVRANGE", "O(log n + 10)"], ["Hạng của tôi", "ZREVRANK", "O(log n)"]] },
      } },
      skip: { cols: 3, items: {
        sk: { w: "cells", at: [1, 1, 2, 1], title: "Skip list: điểm cao đứng trước", rows: skip([O, O], [O, O, O], [O, O, O, O, O]) },
        hop: { w: "cells", at: [3, 1], title: "Đếm hạng khi nhảy", rows: [{ l: "đi tìm 5600", c: [""] }] },
        no: { w: "note", at: [3, 2], t: "Mỗi mũi nhảy ghi sẵn nó bỏ qua bao nhiêu người. Cộng các mũi nhảy lại là ra hạng.", c: "ok", hide: true },
      } },
      score: { cols: 3, items: {
        inp: { w: "table", at: [1, 1], title: "Cùng 1.800 điểm, ngày 3", cols: ["Người", "Lúc", "ticks"], rows: [["Bình", "14:05", "?"], ["An", "14:06", "?"]] },
        fm: { w: "code", at: [2, 1, 2, 1], title: "Một số chứa cả hai ý", t: "score = điểm × 100.000.000\n      + (99.999.999 - ticks)\nticks = số phần mười giây từ đầu tháng" },
        cal: { w: "table", at: [1, 2, 3, 1], title: "Tính ra", cols: ["Người", "Phần đuôi", "score"], rows: [["Bình", "?", "?"], ["An", "?", "?"]] },
      } },
      main: { cols: 5, items: {
        gs3: { k: "client", at: [1, 2], n: "Game server" },
        a1: { k: "api", at: [2, 1], n: "API 1" }, a2: { k: "api", at: [2, 3], n: "API 2" },
        pg: { k: "db", at: [3, 1], n: "PostgreSQL", sub: "bảng matches", v: "500.000 trận" }, rd: { k: "cache", at: [3, 2], n: "Redis", sub: "lb:2026-12", v: "An: 1.750 điểm" },
        v1: { k: "phone", at: [3, 3], n: "Người xem", sub: "nối vào API 2" },
        tb: { w: "table", at: [4, 1, 2, 3], title: "Top trên màn hình người xem", cols: ["Hạng", "Tên", "Điểm"], rows: board },
      } },
      fan: { cols: 4, items: {
        rd: { k: "cache", at: [1, 1], n: "Redis", sub: "kênh lb:changed" }, a1: { k: "api", at: [2, 1], n: "API", v: "gộp mỗi 250 ms" }, v1: { k: "phone", at: [3, 1, 2, 1], n: "1.000 người xem", sub: "mỗi người một luồng SSE" },
        tm: { w: "time", at: [3, 2, 2, 1], title: "Trong một giây", label: "Trục thời gian", from: 0, to: 1000, ticks: ["0", "250 ms", "500 ms", "750 ms", "1 s"], lanes: ["Tin báo có trận mới", "Lần đẩy top 10"], marks: [] },
      } },
      month: { cols: 4, items: {
        gs3: { k: "client", at: [1, 1, 1, 2], n: "Game server" }, a1: { k: "api", at: [2, 1, 1, 2], n: "API" },
        k: { w: "table", at: [3, 1, 2, 2], title: "Khóa trong Redis", cols: ["Khóa", "Tình trạng"], rows: [["lb:2026-11", "tháng trước, chỉ để xem"], ["lb:2026-12", "đang chơi"], ["lb:2027-01", "chưa có"]], hl: { 1: "ok" } },
      } },
      shard: { cols: 3, items: {
        s0: { k: "cache", at: [1, 1], n: "Mảnh 0", v: "9000, 4200" }, s1: { k: "cache", at: [1, 2], n: "Mảnh 1", v: "8800, 3100" }, s2: { k: "cache", at: [1, 3], n: "Mảnh 2", v: "7100, 5600" }, s3: { k: "cache", at: [1, 4], n: "Mảnh 3", v: "5000, 2000" },
        mg: { k: "api", at: [2, 1, 1, 4], n: "API", sub: "hỏi đủ 4 mảnh rồi gộp", v: "chờ hỏi" },
        rs: { w: "cells", at: [3, 1, 1, 4], title: "Kết quả gộp", rows: [{ l: "chưa có", c: [""] }] },
      } },
      two: { cols: 2, items: {
        tb: { w: "table", at: [1, 1, 2, 1], title: "Hai cách chia mảnh", cols: ["", "Theo khoảng điểm", "Theo băm id"], rows: [["Người lên điểm", "có lúc phải chuyển mảnh", "ở yên một chỗ"], ["Tải ghi", "dồn vào vài mảnh", "rải đều"], ["Top 10", "hỏi mảnh cao nhất", "hỏi mọi mảnh, gộp"], ["Hạng của tôi", "hạng trong mảnh + số người mảnh trên", "đếm ở mọi mảnh"]] },
        ms: { w: "table", at: [1, 2, 2, 1], title: "Đo thật: 92.328 người chơi", cols: ["Câu hỏi", "1 sorted set", "4 mảnh, gộp", "PostgreSQL"], rows: [["Top 10", "87 µs", "121 µs", "213 ms"], ["Hạng một người", "34 µs", "88 µs", "217 ms"]] },
      } },
      lost: { cols: 4, items: {
        pr: { k: "db", at: [1, 1], n: "PostgreSQL", sub: "đủ mọi trận" }, ar: { k: "api", at: [2, 1], n: "API", v: "bình thường" },
        rr: { k: "cache", at: [3, 1, 2, 1], n: "Redis", v: "92.328 người" },
        tmp: { w: "cells", at: [3, 2], title: "lb:2026-12:rebuild", rows: [{ l: "khóa tạm", c: ["", "", "", ""] }] },
        tb: { w: "table", at: [4, 2], title: "lb:2026-12", cols: ["Hạng", "Điểm"], rows: [["1", "..."], ["2", "93.950"], ["3", "..."]] },
      } },
      end: { cols: 2, items: {
        l: { w: "bars", at: [1, 1], title: "Hỏi hạng của một người, 92.328 người chơi", rows: [["PostgreSQL đếm lại", 100, "217 ms", "bad"], ["4 mảnh, gộp", 1, "0,088 ms", "ok"], ["1 sorted set", 1, "0,034 ms", "ok"]] },
        n: { w: "note", at: [2, 1], t: "Sổ để **đúng**, sorted set để **nhanh**. Mất cái nhanh thì dựng lại từ cái đúng.", c: "ok" },
      } },
    },
    steps: [
      { p: 0, b: "ask", h: "Thắng một trận, bảng phải đổi ngay", t: "An thắng thêm 100 điểm và vượt Bình. Mọi người đang xem phải thấy điều đó, còn An muốn biết mình đang đứng thứ mấy.", flows: [
        { f: "gs", to: "ap", m: "An +100 điểm" },
        { f: "ap", to: "tb", m: "xếp lại", c: "alt", set: { tb: { rows: after, hl: { 1: "ok" } } } },
        { f: "v1", to: "ap", m: "tôi hạng mấy?" }, { f: "ap", to: "v1", m: "hạng 2", c: "ok" }] },

      { p: 1, b: "sql", h: "Ý đầu tiên: hỏi SQL xem bao nhiêu người hơn điểm mình", t: "Cộng điểm mọi trận của từng người, rồi đếm ai cao hơn 1.750. Muốn chắc chắn thì không được bỏ sót ai.", flows: [
        { f: "v1", to: "sq", m: "tôi hạng mấy?" },
        { f: "sq", to: "ct", m: "đọc hết, so từng người", c: "warn", n: 5, set: { ct: { title: "Đã đọc cả 10 người, 3 người hơn", rows: [{ l: "đỏ là cao hơn 1.750", c: [["900", "off"], ["2400", "bad"], ["300", "off"], ["1800", "bad"], ["1200", "off"], ["2100", "bad"], ["600", "off"], ["1500", "off"], ["1750", "ok"], ["450", "off"]] }] }, say: { hide: false } } },
        { f: "sq", to: "v1", m: "hạng 4", c: "ok", note: "Với 10 người thì nhanh. Người thật thì có hàng triệu." }] },
      { p: 1, b: "sql", h: "92 nghìn người: 217 ms cho mỗi lần hỏi", t: "Càng đông người chơi càng chậm. Mà cứ mỗi trận xong lại có người hỏi, nên database suốt ngày chỉ đếm đi đếm lại.", flows: [
        { f: "v1", to: "sq", m: "ai cũng hỏi hạng", n: 9, c: "bad", set: { sq: { v: "217 ms mỗi lần hỏi", s: "hot", load: 100 } } }] },
      { p: 1, b: "naive", h: "Game server gửi lại, điểm cộng hai lần", t: "Trận đã được cộng, nhưng câu trả lời rớt giữa đường. Game server tưởng thất bại nên gửi lại, và An được **thêm 100 điểm** từ hư không.", flows: [
        { f: "gs2", to: "n1", m: "An thắng +100" }, { f: "n1", to: "rn", m: "+100", set: { rn: { v: "An: 1.800 điểm" } } },
        { f: "n1", to: "gs2", m: "xong", x: true, c: "bad", note: "Mạng chập chờn, trả lời bị mất." },
        { f: "gs2", to: "n1", m: "An thắng +100 (gửi lại)", c: "warn" }, { f: "n1", to: "rn", m: "+100", c: "bad", set: { rn: { v: "An: 1.900 điểm", s: "hot" }, out: { hide: false, t: "Đúng ra là 1.800. **Một trận cộng hai lần.**" } } }] },
      { p: 1, b: "naive", reset: true, h: "Hai trận tới cùng lúc, mất một trận", t: "Đọc tổng cũ, cộng trong API, rồi ghi lại. Hai API cùng đọc 1.700 thì người ghi sau **đè mất** phần của người ghi trước.", flows: [
        { f: "n1", to: "rn", m: "đọc: 1.700" }, { f: "n2", to: "rn", m: "đọc: 1.700", w: true, set: { n1: { v: "1.700 + 100" }, n2: { v: "1.700 + 50" } } },
        { f: "n1", to: "rn", m: "ghi 1.800", c: "warn", set: { rn: { v: "An: 1.800 điểm" } } },
        { f: "n2", to: "rn", m: "ghi 1.750", c: "bad", set: { rn: { v: "An: 1.750 điểm", s: "hot" }, out: { hide: false, t: "Đúng ra là 1.850. **Trận 100 điểm biến mất.**" } } }] },

      { p: 2, b: "zset", h: "Sorted set: xếp sẵn ngay lúc ghi", t: "Redis giữ danh sách luôn đúng thứ tự. Điểm mới tới thì chỉ **một người** đổi chỗ, không ai phải xếp lại cả bảng.", flows: [
        { f: "a1", to: "rd", m: "ZADD An 1.850", note: "Hình ghi điểm cho dễ đọc, hai bước nữa mới tới score thật." },
        { f: "rd", to: "tb", m: "An vượt Bình", c: "ok", set: { tb: { rows: after, hl: { 1: "ok" } }, cm: { hl: { 0: "ok" } } } },
        { f: "a1", to: "rd", m: "ZREVRANK An" }, { f: "rd", to: "a1", m: "hạng 2, sau 34 µs", c: "ok", note: "ZREVRANK đếm từ 0, API cộng 1 trước khi trả.", set: { cm: { hl: { 0: "ok", 2: "ok" } } } }] },
      { p: 2, b: "skip", h: "Tìm trong danh sách mà không đọc từng người", t: "Bên trong là **skip list**: tầng dưới đủ mọi người, tầng trên bỏ bớt. Tìm 5600 thì đi từ tầng cao nhất, sắp vượt quá thì xuống một tầng.", flows: [
        { f: "sk", to: "sk", m: "tầng 3: kế là 4200", c: "warn", note: "4200 thấp hơn 5600, nhảy là quá. Xuống tầng 2.", set: { sk: { rows: skip([W, "bad"], [O, O, O], [O, O, O, O, O]) } } },
        { f: "sk", to: "hop", m: "tầng 2: nhảy tới 7100", note: "Mũi nhảy này bỏ qua 8800, tính là 2 người.", set: { sk: { rows: skip([W, "bad"], [W, G, "bad"], [O, O, O, O, O]) }, hop: { rows: [{ l: "đứng ở 9000, hạng 1", c: ["1"] }, { l: "nhảy tới 7100", c: ["+2"] }] } } }] },
      { p: 2, b: "skip", h: "Cộng các mũi nhảy lại là ra hạng", t: "Còn một mũi ở tầng 1 là tới. Thêm gấp đôi người thì chỉ tốn thêm khoảng một mũi nhảy, nên triệu người vẫn nhanh.", flows: [
        { f: "sk", to: "hop", m: "tầng 1: tới 5600", c: "ok", set: { sk: { rows: skip([W, "bad"], [W, G, "bad"], [O, O, G, "ok", O]) }, hop: { title: "Hạng 4", rows: [{ l: "đứng ở 9000, hạng 1", c: ["1"] }, { l: "nhảy tới 7100", c: ["+2"] }, { l: "nhảy tới 5600", c: [["+1", "ok"]] }] }, no: { hide: false } } }] },
      { p: 2, b: "score", h: "Bằng điểm thì ai đạt trước đứng trên", t: "Sorted set chỉ nhận **một** số cho mỗi người. Vậy gộp hai ý vào một số: điểm nằm ở phần đầu, độ sớm nằm ở phần đuôi.", flows: [
        { f: "inp", to: "inp", m: "đổi giờ ra ticks", c: "alt", set: { inp: { rows: [["Bình", "14:05", "2.235.000"], ["An", "14:06", "2.235.600"]] } } },
        { f: "fm", to: "cal", m: "99.999.999 - ticks", note: "Đạt càng sớm thì số còn lại càng lớn.", set: { cal: { rows: [["Bình", "97.764.999", "?"], ["An", "97.764.399", "?"]] } } },
        { f: "fm", to: "cal", m: "ghép vào sau 1.800", c: "ok", note: "Số của Bình lớn hơn, Bình đứng trên. Lấy lại điểm: chia cho 100.000.000 rồi bỏ phần lẻ.", set: { cal: { rows: [["Bình", "97.764.999", "180.097.764.999"], ["An", "97.764.399", "180.097.764.399"]], hl: { 0: "ok" } } } }] },
      { p: 2, b: "main", h: "Một trận thắng: ghi sổ trước, đổi hạng sau", t: "PostgreSQL là nơi quyết định trận này có mới hay không. Chỉ trận mới được phép chạm vào bảng xếp hạng.", flows: [
        { f: "gs3", to: "a1", m: "trận m1: An +100" },
        { f: "a1", to: "pg", m: "INSERT m1", c: "alt", note: "Khóa chính là `match_id`.", set: { pg: { v: "500.001 trận" } } }, { f: "pg", to: "a1", m: "trận mới, lúc 14:05", c: "ok" },
        { f: "a1", to: "rd", m: "chạy script win", note: "Cộng điểm, tính score, ZADD, lấy hạng: liền một mạch.", set: { rd: { v: "An: 1.850 điểm", s: "good" } } },
        { f: "rd", to: "a1", m: "1.850 điểm, hạng 2", c: "ok" }, { f: "a1", to: "gs3", m: "điểm, hạng", c: "ok" }] },
      { p: 2, b: "main", h: "Báo cho người đang xem, dù họ nối vào API nào", t: "API 1 nhận trận, còn người xem lại nối vào API 2. Kênh `lb:changed` của Redis nối hai bên: có tin thì mỗi API tự lấy top 10 và đẩy cho người của mình.", flows: [
        { f: "a1", to: "rd", m: "PUBLISH lb:changed" }, { f: "rd", to: "a2", m: "có thay đổi", c: "alt" },
        { f: "a2", to: "rd", m: "ZREVRANGE 0 9", note: "Mười người đầu, kèm điểm." }, { f: "rd", to: "a2", m: "top 10", c: "alt" },
        { f: "a2", to: "v1", m: "SSE: top mới", c: "ok", note: "SSE là kết nối mở sẵn, server muốn đẩy lúc nào cũng được.", set: { tb: { rows: after, hl: { 1: "ok" } } } }] },
      { p: 2, b: "fan", h: "Nghìn trận mỗi giây không thành nghìn lần đẩy", t: "Mắt người không đọc kịp bảng nháy nghìn lần mỗi giây. API gộp các tin tới sát nhau, đẩy tối đa **4 lần mỗi giây**.", flows: [
        { f: "rd", to: "a1", m: "1.000 tin mỗi giây", n: 9, c: "alt", set: { tm: { marks: wins } } },
        { f: "a1", to: "v1", m: "4 lần, chỉ bản mới nhất", c: "ok", set: { tm: { marks: [...wins, ...[125, 375, 625, 875].map((x) => ({ at: x, t: "", c: "ok", lane: 1 }))] } } }] },
      { p: 2, b: "main", h: "Gửi lại cùng một trận thì không cộng nữa", t: "Trận `m1` đã có trong sổ, nên `ON CONFLICT DO NOTHING` không thêm dòng nào. API dừng ở đó và chỉ trả hạng hiện tại.", set: { pg: { v: "500.001 trận" }, rd: { v: "An: 1.850 điểm" }, tb: { rows: after } }, flows: [
        { f: "gs3", to: "a2", m: "trận m1 (gửi lại)", c: "warn" }, { f: "a2", to: "pg", m: "INSERT m1", c: "alt" },
        { f: "pg", to: "a2", m: "đã có, 0 dòng", c: "warn", set: { pg: { v: "vẫn 500.001 trận", s: "good" } } },
        { f: "a2", to: "rd", m: "chỉ hỏi hạng", set: { rd: { v: "An: vẫn 1.850 điểm", s: "good" } } }, { f: "rd", to: "a2", m: "hạng 2", c: "ok" }, { f: "a2", to: "gs3", m: "duplicate: true, hạng 2", c: "ok" }] },
      { p: 2, b: "month", h: "Sang tháng mới, không cần xóa bảng", t: "Tên khóa có sẵn tháng. Trận đầu tiên của tháng Một tự tạo khóa mới. Khóa cũ hết hạn sau **100 ngày**, muốn xem lại nữa thì dựng từ PostgreSQL.", flows: [
        { f: "gs3", to: "a1", m: "trận đầu năm" }, { f: "a1", to: "k", m: "ZADD lb:2027-01", c: "ok", set: { k: { rows: [["lb:2026-11", "chờ hết hạn"], ["lb:2026-12", "tháng trước, chỉ để xem"], ["lb:2027-01", "đang chơi"]], hl: { 2: "ok" } } } }] },
      { p: 2, b: "shard", h: "Khi một Redis không gánh nổi: chia mảnh theo id", t: "25 triệu người mới cỡ 2,4 GB, nên thường hết sức xử lý lệnh trước khi hết RAM. Mảnh nào cũng có thể giữ người đứng đầu, nên phải hỏi **đủ mọi mảnh**. Ví dụ lấy top 3.", flows: [
        { f: "s0", to: "mg", m: "9000, 4200", c: "alt" }, { f: "s1", to: "mg", m: "8800, 3100", c: "alt", w: true }, { f: "s2", to: "mg", m: "7100, 5600", c: "alt", w: true }, { f: "s3", to: "mg", m: "5000, 2000", c: "alt", w: true },
        { f: "mg", to: "rs", m: "trộn, cắt lấy 3", c: "ok", set: { rs: { rows: [{ l: "top 3", c: [["9000", "ok"], ["8800", "ok"], ["7100", "ok"]] }] }, mg: { v: "đã gộp 4 danh sách" } } }] },
      { p: 2, b: "shard", h: "Hạng khi chia mảnh: đếm ở từng nơi rồi cộng", t: "Người 5600 điểm đứng thứ mấy? Mỗi mảnh trả lời một câu ngắn: chỗ tôi có bao nhiêu người cao hơn 5600?", set: { rs: { rows: [{ l: "chưa có", c: [""] }] }, mg: { v: "đi tìm hạng của 5600" } }, flows: [
        { f: "s0", to: "mg", m: "1 người", c: "alt", set: { s0: { s: "warn" } } }, { f: "s1", to: "mg", m: "1 người", c: "alt", w: true, set: { s1: { s: "warn" } } },
        { f: "s2", to: "mg", m: "1 người", c: "alt", w: true, set: { s2: { s: "good" } } }, { f: "s3", to: "mg", m: "0 người", c: "off", w: true, set: { s3: { s: "off" } } },
        { f: "mg", to: "rs", m: "1 + 1 + 1 + 0 = 3", c: "ok", note: "Ai bằng đúng score cũng phải so thêm, theo cùng luật Redis dùng.", set: { rs: { rows: [{ l: "3 người đứng trên", c: [["hạng 4", "ok"]] }] }, mg: { v: "đếm xong 4 mảnh" } } }] },
      { p: 2, b: "two", h: "Chia theo khoảng điểm hay theo băm?", t: "Chia theo khoảng thì hỏi hạng rẻ hơn, nhưng người chơi cứ lên điểm là có lúc phải dọn sang mảnh khác. Chương này chọn băm, và cả hai kiểu Redis đều nhanh hơn SQL rất xa.", set: { tb: { hl: { 0: "warn", 1: "warn" } }, ms: { hl: { 0: "ok", 1: "ok" } } } },

      { p: 3, b: "lost", h: "Redis mất sạch, một trận thắng nhỏ thành hạng 1", t: "Ai đó lỡ xóa hết. Bảng mới bắt đầu từ con số không, nên người vừa thắng 10 điểm đứng một mình trên đỉnh. Sổ PostgreSQL thì vẫn đủ.", set: { rr: { v: "trống trơn", s: "down" }, tb: { rows: [["", ""], ["", ""], ["", ""]] } }, flows: [
        { f: "ar", to: "pr", m: "ghi trận +10", c: "alt" }, { f: "ar", to: "rr", m: "cộng 10 điểm", c: "bad", set: { rr: { v: "1 người", s: "hot" }, tb: { rows: [["1", "10"], ["", ""], ["", ""]], hl: { 0: "bad" } }, ar: { v: "trả hạng sai" } } }] },
      { p: 3, b: "lost", h: "Dựng lại vào khóa tạm, xong mới tráo", t: "Cộng lại từ sổ, xếp vào khóa `:rebuild`, đủ rồi mới `RENAME` một phát. Người đang xem không bao giờ thấy bảng nửa vời.", flows: [
        { f: "pr", to: "ar", m: "tổng điểm từng người", c: "alt", n: 5, note: "GROUP BY player, mất 581 ms.", set: { ar: { v: "đang dựng lại" } } },
        { f: "ar", to: "tmp", m: "ZADD từng mẻ", c: "alt", n: 5, note: "Bảng thật vẫn để nguyên.", set: { tmp: { rows: [{ l: "đủ 92.328 người", c: [["●", "alt"], ["●", "alt"], ["●", "alt"], ["●", "alt"]] }] } } },
        { f: "tmp", to: "tb", m: "RENAME", c: "ok", note: "Tổng cộng khoảng 1,5 giây.", set: { tmp: { rows: [{ l: "đã tráo", c: ["", "", "", ""] }] }, tb: { rows: [["1", "..."], ["2", "93.960"], ["3", "..."]], hl: { 0: "", 1: "ok" } }, rr: { v: "92.328 người", s: "good" }, ar: { v: "hạng đúng trở lại" } } }] },
      { p: 3, b: "main", h: "Redis lỗi ngay sau khi đã ghi sổ", t: "Trận đã nằm trong sổ mà bảng chưa đổi. Gửi lại cũng chỉ nhận trả lời trùng. Hạng tạm thiếu trận này, nhưng **không mất**: lần dựng lại sau sẽ có nó.", flows: [
        { f: "gs3", to: "a1", m: "trận m2: An +100" }, { f: "a1", to: "pg", m: "INSERT m2", c: "alt", set: { pg: { v: "có m2", s: "good" } } },
        { f: "a1", to: "rd", m: "chạy script win", x: true, c: "bad", set: { rd: { s: "down", v: "An: vẫn 1.750 điểm" } } },
        { f: "a1", to: "gs3", m: "lỗi 500", c: "bad", note: "Nếu ghi Redis trước, hỏng ở giữa sẽ thành điểm có mà không có trận nào chứng minh." }] },
      { p: 3, b: "main", reset: true, h: "Một API chết, người xem tự nối lại", t: "API không giữ gì riêng, nên trình duyệt nối sang bản còn lại là xong. Vừa nối, nó nhận ngay top 10 hiện tại, khỏi lo đã lỡ tin nào.", set: { a2: { s: "down", v: "đã chết" } }, flows: [
        { f: "a2", to: "v1", m: "luồng SSE đứt", x: true, c: "bad" }, { f: "v1", to: "a1", m: "nối lại", c: "warn", note: "nginx đưa sang bản còn sống." },
        { f: "a1", to: "rd", m: "ZREVRANGE 0 9" }, { f: "rd", to: "a1", m: "top 10", c: "alt" }, { f: "a1", to: "v1", m: "top 10 hiện tại", c: "ok", set: { v1: { sub: "nối vào API 1", s: "good" }, tb: { rows: board, hl: { 0: "ok", 1: "ok", 2: "ok", 3: "ok" } } } }] },

      { p: 4, b: "end", h: "Điều cần giữ lại", t: "Đừng đếm lại từ đầu mỗi lần có người hỏi. Giữ sẵn thứ tự, và mỗi trận chỉ sửa đúng một chỗ." },
    ],
    book: {
      nums: [["34 µs", "hỏi hạng trong sorted set, so với 217 ms bằng SQL"], ["8,9 MB", "một sorted set cho 92 nghìn người"], ["4 lần/giây", "số lần đẩy top 10 tối đa của mỗi API"], ["1,5 giây", "dựng lại bảng 92 nghìn người từ sổ"], ["90 triệu", "điểm tối đa mỗi tháng trước khi score mất chính xác"]],
      ask: ["Top 10 cập nhật trực tiếp.", "Hạng của một người giữa hàng triệu người, trả trong vài ms.", "Bằng điểm thì ai đạt trước đứng trên.", "Gửi lại một trận không cộng hai lần.", "Mỗi tháng một bảng mới, xem lại được bảng cũ."],
      naive: [
        ["Đếm hạng bằng SQL", "Mỗi lần hỏi phải tính lại mọi người, 217 ms với 92 nghìn người", "Sorted set luôn xếp sẵn"],
        ["Có tin thắng là cộng", "Mạng rớt, game server gửi lại, điểm cộng đôi", "Khóa chính `match_id` trong sổ"],
        ["Đọc tổng, cộng trong API, ghi lại", "Hai API cùng đọc 1.700, một trận bị đè mất", "Script Lua chạy liền một mạch"],
        ["Trận nào cũng đẩy bảng mới", "1.000 trận là 1.000 lần gửi cho từng người", "Gộp, tối đa 4 lần mỗi giây"],
      ],
      flow: [
        ["Một trận thắng", ["Game server gửi `match_id`, người chơi, điểm", "API ghi vào `matches`, trùng thì dừng và trả hạng hiện tại", "Script Lua: cộng điểm, tính score, ZADD, lấy hạng", "PUBLISH `lb:changed`, trả điểm và hạng"]],
        ["Đẩy top 10", ["Mỗi API nghe kênh `lb:changed`", "Gộp trong 250 ms, lấy top 10 một lần", "Đẩy qua SSE cho người đang nối vào mình"]],
        ["Dựng lại bảng", ["Cộng điểm theo người từ `matches`", "ZADD vào khóa `:rebuild`", "RENAME đè lên bảng thật"]],
      ],
      why: [
        ["PostgreSQL trước, Redis sau", "Trận trùng bị chặn, bảng luôn dựng lại được", "Mỗi trận tốn thêm một lần ghi, đây là phần chậm nhất"],
        ["Sorted set cho thứ hạng", "Ghi, top 10, hỏi hạng đều rất nhanh", "Nằm trong RAM của một Redis"],
        ["Gộp điểm và thời gian vào một số", "Luật bằng điểm giống nhau ở mọi câu hỏi", "Điểm mỗi tháng phải dưới khoảng 90 triệu"],
        ["Mỗi tháng một khóa", "Sang tháng không phải xóa gì", "Xem tháng quá cũ thì phải dựng lại"],
        ["Chia mảnh theo băm id", "Ghi rải đều, không ai phải chuyển mảnh", "Top 10 và hạng đều phải hỏi mọi mảnh"],
      ],
      fail: [["Redis mất sạch", "Dựng lại từ `matches` vào khóa tạm rồi RENAME"], ["Redis lỗi sau khi đã ghi sổ", "Hạng tạm thiếu trận đó, lần dựng lại sau sẽ có"], ["Game server gửi lại", "`ON CONFLICT DO NOTHING`, trả `duplicate: true`"], ["Một API chết", "Trình duyệt nối lại, nhận ngay top 10 hiện tại"], ["Redis hết RAM", "`noeviction`: từ chối ghi, không lặng lẽ bỏ người chơi khỏi bảng"]],
      terms: [["Sorted set", "tập hợp trong Redis, mỗi phần tử kèm một score và luôn được xếp theo score"], ["Skip list", "danh sách nhiều tầng, tầng trên thưa hơn để nhảy nhanh"], ["Idempotent", "làm lặp lại nhiều lần vẫn ra một kết quả"], ["SSE", "kết nối HTTP mở sẵn để server đẩy tin xuống trình duyệt"], ["Pub/Sub", "phát một tin cho mọi bên đang nghe, ai vắng thì lỡ"]],
      remember: ["Sổ để đúng, sorted set để nhanh.", "Hạng là tổng các mũi nhảy trong skip list.", "score = điểm ở đầu, **độ sớm** ở đuôi.", "`match_id` là chìa khóa chống cộng đôi.", "Đọc, cộng, ghi phải nằm trong một script.", "Dựng vào khóa tạm rồi RENAME."],
      qa: [
        ["Vì sao hỏi hạng bằng SQL chậm dần, còn sorted set thì không?", "SQL phải cộng điểm và so với mọi người. Skip list chỉ đi vài mũi nhảy, số người gấp đôi thì thêm khoảng một mũi."],
        ["Ghi Redis trước rồi PostgreSQL lỗi thì sao?", "Bảng có điểm mà sổ không có trận. Game server gửi lại thì trận lại được cộng lần nữa, và lần dựng lại sau thì điểm biến mất."],
        ["50 triệu người chơi mỗi tháng thì cần bao nhiêu RAM?", "Khoảng 4,8 GB, tính theo 8,9 MB cho 92 nghìn người. Vẫn vừa một máy. Nếu chia vì tải ghi thì chia theo băm id để ghi rải đều."],
        ["Chia 4 mảnh theo băm, hỏi hạng tốn mấy lệnh?", "Một lệnh lấy score, rồi mỗi mảnh hai lệnh: đếm người cao hơn và lấy người bằng score. Tổng cộng 9, gửi gộp trong 2 lượt."],
        ["100 nghìn người đang xem, làm sao Redis không sập?", "Mỗi API lấy top 10 tối đa 4 lần mỗi giây rồi phát cho mọi người nối vào nó. Tải của Redis theo số API, không theo số người xem."],
      ],
    },
  };
})();
