const SCENE = {
  id: "v1-ch09", vol: 1, ch: 9, title: "Web crawler", vi: "Bò web", folder: "vol1/ch09-web-crawler",
  one: "Mỗi website có **hàng đợi riêng và giờ được tải tiếp riêng**; nhiều máy cùng lấy việc mà không website nào bị dội.",
  search: "Step-by-step animation in Vietnamese of a polite distributed web crawler: a URL frontier with one queue per host, crawl delays, a Bloom filter for seen URLs and content deduplication. Shows how a naive queue hammers one site, how traps are capped and how a dead crawler's host is taken over.",
  comps: [
    { n: "Crawler", k: "worker", on: ["w", "w1", "w2", "w3"], role: "Lấy một host tới giờ, tải một trang, rút link, đẩy link mới. Không giữ trạng thái riêng nên thêm bao nhiêu bản cũng được.", miss: "Đây là phần làm việc; một bản chết thì bản khác làm tiếp." },
    { n: "Frontier (Redis)", k: "cache", on: ["fr", "q"], role: "Mỗi host một hàng đợi, kèm **thời điểm sớm nhất** được tải tiếp. Lấy việc bằng một Lua script.", miss: "Thiếu nó: các máy cùng lao vào một website." },
    { n: "Cache robots.txt", k: "cache", on: ["rb"], role: "Nhớ luật của từng website trong 1 giờ: được vào đâu, phải cách nhau bao lâu.", miss: "Thiếu nó: hoặc không tuân luật, hoặc tải lại robots.txt cho mỗi trang." },
    { n: "Bloom filter", k: "cache", on: ["bf"], role: "Trả lời “đã thấy URL này chưa” bằng một dãy bit cố định, 2 MB.", miss: "Thiếu nó: lưu 10 tỉ URL dạng chuỗi tốn khoảng 800 GB." },
    { n: "PostgreSQL", k: "db", on: ["pg"], role: "Lưu kết quả từng trang, nội dung đã tách chữ và đồ thị link.", miss: "Thiếu nó: bò xong không còn gì để dùng." },
  ],
  boards: {
    grow: { cols: 3, items: {
      w: { k: "worker", at: [1, 1], n: "Crawler", v: "có 1 URL gốc" },
      tr: { w: "tree", at: [2, 1, 2, 1], title: "Trang đã biết", nodes: [{ id: "r", t: "news.test/", c: "go" }] },
      b: { w: "bars", at: [2, 2, 2, 1], title: "Mục tiêu 1 tỉ trang mỗi tháng (ước lượng)", rows: [["trang mỗi giây", 40, "~400"], ["lúc cao điểm", 80, "~800", "warn"], ["HTML mỗi tháng", 100, "~500 TB", "alt"]], hide: true },
    } },
    one: { cols: 4, items: {
      q: { w: "cells", at: [1, 1, 1, 3], title: "Một hàng đợi chung", rows: [{ l: "đầu hàng", c: ["news/1", "news/2", "news/3", "news/4", "news/5"] }, { l: "cuối hàng", c: [["shop/1", "alt"], ["blog/1", "warn"]] }] },
      w1: { k: "worker", at: [2, 1], n: "crawler-1" }, w2: { k: "worker", at: [2, 2], n: "crawler-2" }, w3: { k: "worker", at: [2, 3], n: "crawler-3" },
      s1: { k: "ext", at: [3, 2, 2, 1], n: "news.test", v: "bình thường", load: 10 }, s2: { k: "ext", at: [3, 1, 2, 1], n: "shop.test", v: "không ai tải", s: "off" }, s3: { k: "ext", at: [3, 3, 2, 1], n: "blog.test", v: "không ai tải", s: "off" },
    } },
    trap: { cols: 3, items: {
      w: { k: "worker", at: [1, 1], n: "Crawler" },
      c: { w: "cells", at: [2, 1, 2, 1], title: "Cuốn lịch trap.test", rows: [{ l: "trang đã tải", c: ["/", "1/2026"] }] },
      say: { w: "note", at: [2, 2, 2, 1], t: "Mọi link đều mới, mọi trang đều khác nhau. Không có gì báo là phải dừng.", c: "bad", hide: true },
    } },
    mem: { cols: 2, items: {
      b: { w: "bars", at: [1, 1], title: "Nhớ 10 tỉ URL đã thấy", rows: [["lưu nguyên chuỗi, ~80 byte", 100, "~800 GB", "bad"]] },
      t: { w: "table", at: [2, 1], title: "Năm địa chỉ, một trang", cols: ["Link gặp trên web", "Tải?"], rows: [["http://shop.test/p?id=3", "có"], ["HTTP://Shop.TEST:80/p?id=3", "có"], ["/p?id=3#reviews", "có"], ["/p?id=3&utm_source=mail", "có"], ["/a/../p?id=3", "có"]] },
    } },
    front: { cols: 4, items: {
      fr: { w: "table", at: [1, 1, 2, 3], title: "Frontier", cols: ["Host", "Được tải từ", "URL chờ"], rows: [["news.test", "ngay", "40"], ["shop.test", "ngay", "12"], ["slow.test", "ngay", "9"]] },
      w1: { k: "worker", at: [3, 1], n: "crawler-1", v: "rảnh" }, rb: { k: "cache", at: [3, 2], n: "Cache robots.txt", v: "news, shop: đã có" }, w2: { k: "worker", at: [3, 3], n: "crawler-2", v: "rảnh" },
      s1: { k: "ext", at: [4, 1], n: "news.test" }, s2: { k: "ext", at: [4, 3], n: "shop.test" }, s3: { k: "ext", at: [4, 2], n: "slow.test" },
    } },
    pace: { cols: 1, items: {
      tl: { w: "time", at: [1, 1], title: "Mỗi host một nhịp riêng, R là lượt tải robots.txt", label: "Trục thời gian", from: 0, to: 3, ticks: ["0 giây", "1 giây", "2 giây", "3 giây"], lanes: ["news.test, cách 200 ms", "shop.test, cách 200 ms", "slow.test, Crawl-delay: 1"], marks: [], spans: [] },
      m: { w: "table", at: [1, 2], title: "Website tự đo khoảng cách giữa hai request", cols: ["Host", "Ngắn nhất", "Yêu cầu", "Quá nhanh"], rows: [["news.test", "203 ms", "200 ms", "0"], ["shop.test", "204 ms", "200 ms", "0"], ["slow.test", "1004 ms", "1000 ms", "0"]], hide: true },
    } },
    norm: { cols: 1, items: { t: { w: "table", at: [1, 1], title: "Hàm normalize()", cols: ["Link gặp trên web", "Sau khi chuẩn hóa"], rows: [["HTTP://Shop.TEST:80/a", "?"], ["http://shop.test/a/./b/../c", "?"], ["http://shop.test/p?b=2&a=1", "?"], ["http://shop.test/p?id=3&utm_source=mail", "?"], ["http://shop.test/p#reviews", "?"], ["mailto:..., javascript:...", "?"]] } } },
    bloom: { cols: 3, items: {
      w1: { k: "worker", at: [1, 1], n: "crawler-1" }, w2: { k: "worker", at: [1, 2], n: "crawler-2" },
      bf: { w: "cells", at: [2, 1, 2, 1], title: "Bloom filter 16 bit", rows: [0, 8].map((k) => ({ l: `bit ${k} tới ${k + 7}`, c: [...Array(8)].map((_, i) => [String(i + k), "off"]) })) },
      r: { w: "table", at: [2, 2, 2, 1], title: "Các URL đã hỏi", cols: ["URL", "3 bit", "Kết luận"], rows: [["/a", "2, 7, 11", ""], ["/b", "4, 7, 13", ""], ["/a lần nữa", "2, 7, 11", ""], ["/c", "2, 4, 11", ""]] },
    } },
    dup: { cols: 4, items: {
      s1: { k: "ext", at: [1, 1], n: "blog.test", sub: "bài gốc" }, s2: { k: "ext", at: [1, 2], n: "mirror.test", sub: "chép lại, menu khác" },
      w: { k: "worker", at: [2, 1, 1, 2], n: "Crawler" },
      pg: { w: "table", at: [3, 1, 2, 2], title: "Bảng pages", cols: ["URL", "SHA-256 của chữ", "Kết quả"], rows: [["", "", ""], ["", "", ""]] },
    } },
    cap: { cols: 1, items: {
      c: { w: "cells", at: [1, 1], title: "trap.test với max_depth = 6", rows: [{ l: "độ sâu 0 tới 6: được tải", c: ["/", "1/2026", "2/2026", "3/2026", "4/2026", "5/2026", "6/2026"] }, { l: "độ sâu 7", c: [""] }] },
      t: { w: "table", at: [1, 2], title: "Hai lớp chặn, đo trong repo", cols: ["Cấu hình", "Dừng ở", "Cái giá"], rows: [["độ sâu tối đa 6", "7 trang", "cắt cả website sâu thật"], ["tối đa 50 trang mỗi host", "50 trang", "cắt cả website lớn"]] },
    } },
    end: { cols: 2, items: {
      l: { w: "bars", at: [1, 1], title: "Nhớ 10 tỉ URL đã thấy", rows: [["lưu nguyên chuỗi", 100, "~800 GB", "bad"], ["Bloom filter, sai 1%", 2, "~12 GB", "ok"]] },
      n: { w: "note", at: [2, 1], t: "Chạy song song trên **nhiều host**, không phải nhiều request vào **một host**.", c: "ok" },
    } },
  },
  steps: [
    { p: 0, b: "grow", h: "Tải trang, rút link, rồi lặp lại", t: "Crawler bắt đầu từ vài URL gốc. Mỗi trang tải xong lại lộ ra thêm link để đi tiếp.", flows: [
      { f: "w", to: "tr", m: "tải news.test/", set: { tr: { nodes: [{ id: "r", t: "news.test/", c: "ok" }, { id: "a", p: "r", t: "/article/1" }, { id: "b", p: "r", t: "/article/2" }] }, w: { v: "thêm 2 link" } } },
      { f: "w", to: "tr", m: "tải /article/1", set: { tr: { nodes: [{ id: "r", t: "news.test/", c: "ok" }, { id: "a", p: "r", t: "/article/1", c: "ok" }, { id: "b", p: "r", t: "/article/2" }, { id: "c", p: "a", t: "shop.test/" }, { id: "d", p: "a", t: "/article/7" }] }, w: { v: "còn 3 link chờ" } } }] },
    { p: 0, b: "grow", h: "Mười trang thì dễ, một tỉ trang thì khác", t: "Một vòng lặp trên một máy không đủ. Cần nhiều máy cùng làm, mà không giẫm chân nhau và không làm phiền website.", set: { b: { hide: false } } },

    { p: 1, b: "one", h: "Ý đầu tiên: một hàng đợi chung", t: "Trang chủ của news.test có hàng trăm link nội bộ, nên đầu hàng toàn là news.test. Ba máy lấy liền nhau thì cùng dội vào một chỗ.", flows: [
      { f: "q", to: "w1", m: "news/1" }, { f: "q", to: "w2", m: "news/2", w: true }, { f: "q", to: "w3", m: "news/3", w: true, set: { q: { rows: [{ l: "đầu hàng", c: ["news/4", "news/5"] }, { l: "cuối hàng", c: [["shop/1", "alt"], ["blog/1", "warn"]] }] } } },
      { f: "w1", to: "s1", m: "GET", n: 6, c: "bad" }, { f: "w2", to: "s1", m: "GET", n: 6, c: "bad", w: true }, { f: "w3", to: "s1", m: "GET", n: 6, c: "bad", w: true, note: "Website nhỏ có thể sập, hoặc chặn IP của ta.", set: { s1: { v: "quá tải", load: 100, s: "hot" } } }] },
    { p: 1, b: "trap", h: "Có những website không bao giờ hết trang", t: "Cuốn lịch này có link “tháng sau” ở mọi trang. Crawler cứ đi theo, tưởng mình đang tìm được trang mới.", flows: [
      { f: "w", to: "c", m: "tháng sau", n: 3, c: "bad", set: { c: { rows: [{ l: "trang đã tải", c: ["/", "1/2026", "2/2026", "3/2026", ["...", "warn"]] }] } } },
      { f: "w", to: "c", m: "tháng sau nữa", n: 9, c: "bad", set: { c: { rows: [{ l: "trang đã tải", c: ["/", "1/2026", "2/2026", "3/2026", ["...", "warn"], ["12/2099", "bad"], ["1/2100", "bad"], ["...", "bad"]] }] }, say: { hide: false } } }] },
    { p: 1, b: "mem", h: "Ghi lại mọi URL đã thấy thì không đủ chỗ", t: "Muốn khỏi tải lại phải nhớ URL đã gặp. Nhưng 10 tỉ chuỗi là quá lớn, mà một trang lại mang nhiều địa chỉ nên vẫn bị tải nhiều lần.", set: { t: { hl: { 1: "bad", 2: "bad", 3: "bad", 4: "bad" } } } },

    { p: 2, b: "front", h: "Mỗi host một hàng đợi, kèm giờ được tải tiếp", t: "Bảng này gọi là frontier. Crawler không xin một URL, mà xin **một host đã tới giờ**. Lua script chọn host và đánh dấu bận trong một bước.", flows: [
      { f: "w1", to: "fr", m: "TAKE", note: "Xin host nào có giờ không muộn hơn bây giờ.", set: { fr: { rows: [["news.test", "crawler-1 giữ", "39"], ["shop.test", "ngay", "12"], ["slow.test", "ngay", "9"]], hl: { 0: "go" } }, w1: { v: "giữ news.test" } } },
      { f: "w2", to: "fr", m: "TAKE", note: "news.test đã có người giữ, nên nhận shop.test.", set: { fr: { rows: [["news.test", "crawler-1 giữ", "39"], ["shop.test", "crawler-2 giữ", "11"], ["slow.test", "ngay", "9"]], hl: { 0: "go", 1: "go" } }, w2: { v: "giữ shop.test" } } },
      { f: "w1", to: "s1", m: "GET", c: "ok" }, { f: "w2", to: "s2", m: "GET", c: "ok", w: true, note: "Mỗi website chỉ có một request tại một thời điểm." }] },
    { p: 2, b: "front", h: "Trả host lại, nhưng hẹn 200 ms sau mới được tải tiếp", t: "Tải xong, crawler trả host về bảng với giờ mới. Trong lúc host đó nghỉ, crawler đi làm việc khác.", flows: [
      { f: "w1", to: "fr", m: "RELEASE news.test", c: "ok", set: { fr: { rows: [["news.test", "200 ms nữa", "45"], ["shop.test", "crawler-2 giữ", "11"], ["slow.test", "ngay", "9"]], hl: { 0: "warn", 1: "go" } }, w1: { v: "rảnh" } } },
      { f: "w1", to: "fr", m: "TAKE", note: "news.test chưa tới giờ, nên nhận slow.test.", set: { fr: { rows: [["news.test", "200 ms nữa", "45"], ["shop.test", "crawler-2 giữ", "11"], ["slow.test", "crawler-1 giữ", "8"]], hl: { 0: "warn", 1: "go", 2: "go" } }, w1: { v: "giữ slow.test" } } }] },
    { p: 2, b: "front", h: "Lần đầu tới một website: đọc robots.txt trước", t: "slow.test yêu cầu mỗi lần tải cách nhau 1 giây. Đọc robots.txt cũng là một request, nên phải chờ 1 giây rồi mới tải trang đầu.", flows: [
      { f: "w1", to: "rb", m: "có luật slow.test?", c: "warn", note: "Chưa có trong cache." }, { f: "w1", to: "s3", m: "GET /robots.txt" }, { f: "s3", to: "w1", m: "Crawl-delay: 1", c: "alt", set: { w1: { v: "chờ 1 giây" } } },
      { f: "w1", to: "rb", m: "nhớ 1 giờ", c: "alt", set: { rb: { v: "news, shop, slow: đã có" } } }, { f: "w1", to: "s3", m: "GET /page/0", c: "ok" },
      { f: "w1", to: "fr", m: "RELEASE slow.test", c: "ok", set: { w1: { v: "rảnh" }, fr: { rows: [["news.test", "ngay", "45"], ["shop.test", "crawler-2 giữ", "11"], ["slow.test", "1 giây nữa", "8"]], hl: { 1: "go", 2: "warn" } } } }] },
    { p: 2, b: "pace", h: "Nhiều host chạy song song, mỗi host vẫn thong thả", t: "news và shop cách nhau 200 ms, slow cách 1 giây. Muốn nhanh hơn thì thêm host, không phải dồn thêm vào một host.", set: { tl: {
      marks: [...[0, .22, .44, .66, .88, 1.1, 1.32, 1.54, 1.76, 1.98, 2.2, 2.42, 2.64, 2.86].flatMap((x, i) => [{ at: x + .04, t: i ? "" : "R" }, { at: x + .08, t: i ? "" : "R", lane: 1, c: "alt" }]), { at: .05, t: "R", lane: 2, c: "warn" }],
      spans: [{ a: 1.07, b: 1.47, t: "/0", c: "warn", lane: 2 }, { a: 2.48, b: 2.88, t: "/1", c: "warn", lane: 2 }] }, m: { hide: false } } },
    { p: 2, b: "norm", h: "Trước khi hỏi đã thấy chưa, viết URL về một dạng", t: "Hạ chữ hoa, bỏ cổng mặc định, rút gọn đường dẫn, sắp tham số, bỏ mã theo dõi và phần sau dấu #.", flows: [
      { f: "t", to: "t", m: "viết lại", c: "ok", set: { t: { rows: [["HTTP://Shop.TEST:80/a", "http://shop.test/a"], ["http://shop.test/a/./b/../c", "http://shop.test/a/c"], ["http://shop.test/p?b=2&a=1", "http://shop.test/p?a=1&b=2"], ["http://shop.test/p?id=3&utm_source=mail", "http://shop.test/p?id=3"], ["http://shop.test/p#reviews", "http://shop.test/p"], ["mailto:..., javascript:...", "bỏ, không phải trang web"]], hl: { 5: "off" } } } }] },
    { p: 2, b: "bloom", h: "Bloom filter: mỗi URL bật vài bit", t: "Bản thu nhỏ: 16 bit, hàm băm chỉ ra 3 vị trí cho mỗi URL. Còn bit nào đang tắt thì **chắc chắn** chưa thấy URL này: bật lên rồi đưa vào hàng đợi.", flows: [
      { f: "w1", to: "bf", m: "/a: bit 2, 7, 11", c: "ok", set: { bf: { rows: [0, 8].map((k) => ({ l: `bit ${k} tới ${k + 7}`, c: [...Array(8)].map((_, i) => [String(i + k), [2, 7, 11].includes(i + k) ? "ok" : "off"]) })) }, r: { rows: [["/a", "2, 7, 11", "mới"], ["/b", "4, 7, 13", ""], ["/a lần nữa", "2, 7, 11", ""], ["/c", "2, 4, 11", ""]], hl: { 0: "ok" } } } },
      { f: "w2", to: "bf", m: "/b: bit 4, 7, 13", c: "ok", note: "Bit 7 đã bật sẵn, nhưng 4 và 13 thì chưa.", set: { bf: { rows: [0, 8].map((k) => ({ l: `bit ${k} tới ${k + 7}`, c: [...Array(8)].map((_, i) => [String(i + k), [2, 4, 7, 11, 13].includes(i + k) ? "ok" : "off"]) })) }, r: { rows: [["/a", "2, 7, 11", "mới"], ["/b", "4, 7, 13", "mới"], ["/a lần nữa", "2, 7, 11", ""], ["/c", "2, 4, 11", ""]], hl: { 0: "ok", 1: "ok" } } } }] },
    { p: 2, b: "bloom", h: "Gặp lại thì cả ba bit đã bật", t: "crawler-2 gặp lại /a: ba bit đều bật, bỏ qua. Kiểm tra và bật bit nằm trong một Lua script, nên hai máy không cùng nhận một URL.", flows: [
      { f: "w2", to: "bf", m: "/a: bit 2, 7, 11", c: "warn", set: { bf: { rows: [0, 8].map((k) => ({ l: `bit ${k} tới ${k + 7}`, c: [...Array(8)].map((_, i) => [String(i + k), [2, 7, 11].includes(i + k) ? "warn" : [4, 13].includes(i + k) ? "ok" : "off"]) })) }, r: { rows: [["/a", "2, 7, 11", "mới"], ["/b", "4, 7, 13", "mới"], ["/a lần nữa", "2, 7, 11", "đã thấy, bỏ"], ["/c", "2, 4, 11", ""]], hl: { 2: "warn" } } } }] },
    { p: 2, b: "bloom", h: "Đôi khi nó nhầm, nhưng chỉ nhầm một chiều", t: "/c chưa từng gặp, mà ba bit của nó đã do /a và /b bật. Ta **bỏ sót** một trang, chứ không bao giờ tải trùng. Với crawler, đó là cái giá rẻ.", flows: [
      { f: "w1", to: "bf", m: "/c: bit 2, 4, 11", c: "bad", note: "Bản thật có 2²⁴ bit và 7 vị trí: tới 1 triệu URL chỉ nhầm khoảng 0,2%.", set: { bf: { rows: [0, 8].map((k) => ({ l: `bit ${k} tới ${k + 7}`, c: [...Array(8)].map((_, i) => [String(i + k), [2, 4, 11].includes(i + k) ? "bad" : [7, 13].includes(i + k) ? "ok" : "off"]) })) }, r: { rows: [["/a", "2, 7, 11", "mới"], ["/b", "4, 7, 13", "mới"], ["/a lần nữa", "2, 7, 11", "đã thấy, bỏ"], ["/c", "2, 4, 11", "đã thấy (nhầm)"]], hl: { 3: "bad" } } } }] },
    { p: 2, b: "dup", h: "URL khác nhau, nội dung giống nhau", t: "mirror.test chép lại bài của blog.test. Crawler băm phần chữ, bỏ chữ trong link vì menu mỗi nơi một khác, rồi so dấu vân tay.", flows: [
      { f: "s1", to: "w", m: "bài 1" }, { f: "w", to: "w", m: "băm chữ: 9f3c...", c: "alt", note: "Redis: `SET content:<hash> <url> NX`, ai đặt được trước là bản gốc." }, { f: "w", to: "pg", m: "chưa có, lưu", c: "ok", set: { pg: { rows: [["blog.test/post/1", "9f3c...", "stored"], ["", "", ""]] } } },
      { f: "s2", to: "w", m: "bài 1 chép lại" }, { f: "w", to: "pg", m: "9f3c... đã có", c: "warn", note: "Trỏ về bản gốc và không rút link nữa.", set: { pg: { rows: [["blog.test/post/1", "9f3c...", "stored"], ["mirror.test/post/1", "9f3c...", "duplicate"]], hl: { 1: "warn" } } } }] },

    { p: 3, b: "cap", h: "Rơi vào bẫy lịch: chặn theo độ sâu và số trang", t: "Độ sâu là số lần bấm link tính từ URL gốc. Quá 6 thì không đưa vào hàng đợi, nên cuốn lịch vô tận dừng ở 7 trang.", keep: ["t"], flows: [
      { f: "c", to: "c", m: "tháng 7: độ sâu 7", c: "bad", set: { c: { rows: [{ l: "độ sâu 0 tới 6: được tải", c: ["/", "1/2026", "2/2026", "3/2026", "4/2026", "5/2026", "6/2026"].map((x) => [x, "ok"]) }, { l: "độ sâu 7: bỏ", c: [["7/2026", "bad"]] }] } } }] },
    { p: 3, b: "front", h: "Một crawler chết khi đang giữ host", t: "Giữ host là **thuê** 30 giây, không phải giữ mãi. Hết hạn mà không ai trả, crawler khác nhận lại **đúng URL đang tải dở**, rồi làm tiếp hàng đợi.", set: { w1: { s: "down", v: "đã chết" }, w2: { v: "đã làm xong news, shop" }, rb: { v: "news, shop, slow: đã có" }, fr: { rows: [["news.test", "hết việc", "0"], ["shop.test", "hết việc", "0"], ["slow.test", "crawler-1 giữ", "8"]], hl: { 2: "bad" } } }, flows: [
      { f: "fr", to: "fr", m: "hết hạn 30 giây", c: "warn", set: { fr: { rows: [["news.test", "hết việc", "0"], ["shop.test", "hết việc", "0"], ["slow.test", "ngay (hết hạn thuê)", "8"]], hl: { 2: "warn" } } } },
      { f: "w2", to: "fr", m: "TAKE", note: "Nhận lại URL dở từ `hosts:inflight`; 8 URL còn chờ vẫn nguyên.", set: { w2: { v: "giữ slow.test" }, fr: { rows: [["news.test", "hết việc", "0"], ["shop.test", "hết việc", "0"], ["slow.test", "crawler-2 giữ", "8"]], hl: { 2: "ok" } } } }, { f: "w2", to: "s3", m: "GET", c: "ok" }] },
    { p: 3, b: "front", h: "Website trả lỗi 5xx ở robots.txt", t: "Không đọc được luật thì coi như **cấm hết** trong 60 giây rồi thử lại. Website đang trục trặc thì càng không nên tải thêm. Còn 404 nghĩa là không có luật.", reset: true, set: { rb: { v: "chưa có shop.test" }, w2: { v: "giữ shop.test" } }, flows: [
      { f: "w2", to: "rb", m: "có luật shop.test?", c: "warn" }, { f: "w2", to: "s2", m: "GET /robots.txt" }, { f: "s2", to: "w2", m: "503", c: "bad", set: { s2: { s: "warn", v: "đang trục trặc" } } }, { f: "w2", to: "rb", m: "cấm hết, 60 giây", c: "warn", set: { rb: { v: "shop: cấm 60 giây", s: "warn" }, w2: { v: "không tải trang nào" } } }] },

    { p: 4, b: "end", h: "Điều cần giữ lại", t: "Crawler giỏi không phải là crawler nhanh nhất, mà là crawler biết chỗ nào đã tới, chỗ nào phải chờ và chỗ nào nên bỏ." },
  ],
  book: {
    nums: [["~400 trang/giây", "để đạt 1 tỉ trang mỗi tháng"], ["~12 GB so với ~800 GB", "Bloom filter so với lưu nguyên 10 tỉ URL"], ["200 ms", "khoảng cách mặc định giữa hai lần tải một host"], ["30 giây", "hạn thuê một host"], ["1 request", "tối đa đang chạy vào một host"]],
    ask: ["Nhiều máy cùng làm mà không giẫm chân nhau.", "Không dội request vào một website, tuân theo `robots.txt`.", "Không tải lại URL đã thấy, không lưu nội dung trùng.", "Không sa vào bẫy sinh link vô tận.", "Một máy chết thì máy khác làm tiếp."],
    naive: [
      ["Một hàng đợi chung", "Đầu hàng toàn một host, mọi máy dội vào đó", "Mỗi host một hàng đợi và một giờ được tải tiếp"],
      ["Lưu mọi URL trong một tập", "10 tỉ URL tốn khoảng 800 GB", "Bloom filter khoảng 12 GB, chấp nhận bỏ sót một ít"],
      ["So URL như hai chuỗi chữ", "Hoa thường, `utm_*`, `#` làm một trang thành nhiều URL", "Chuẩn hóa trước khi hỏi Bloom filter"],
      ["Có link là đi theo", "Cuốn lịch vô tận không bao giờ xong", "Chặn theo độ sâu và số trang mỗi host"],
    ],
    flow: [
      ["Một URL được đưa vào hàng đợi", ["Chuẩn hóa URL", "Quá độ sâu cho phép thì bỏ", "Hỏi Bloom filter: có lẽ đã thấy thì bỏ", "Host đã đủ số trang thì bỏ", "Vào hàng đợi của host"]],
      ["Một URL được tải", ["TAKE một host đã tới giờ, thuê 30 giây", "Kiểm tra robots.txt", "GET, tối đa 5 giây và 1 MB", "Băm phần chữ; trùng thì ghi `duplicate` và dừng", "Mới thì lưu, rút link, đưa link vào hàng đợi", "RELEASE host kèm khoảng nghỉ"]],
    ],
    why: [
      ["Frontier chia theo host", "Lịch sự có sẵn trong cấu trúc, không cần các máy bàn nhau", "Ít host thì thêm máy cũng không nhanh hơn"],
      ["Lấy việc bằng một Lua script", "Không bao giờ hai máy cùng giữ một host", "Redis thành điểm nghẽn; lớn lên phải chia theo host"],
      ["Bloom filter", "Bộ nhớ cố định, nhỏ", "Bỏ sót một ít trang, không xóa được phần tử"],
      ["Không tự đi theo redirect", "URL đích cũng được kiểm tra robots và giãn cách", "Thêm một vòng qua hàng đợi"],
      ["SHA-256 trên phần chữ", "Bắt được bản sao y hệt, rẻ", "Khác một chữ là lọt; bản gần giống cần SimHash"],
    ],
    fail: [["Crawler chết khi đang giữ host", "Hết 30 giây thì máy khác nhận lại đúng URL đang tải dở, tối đa 3 lần giao"], ["robots.txt trả 5xx", "Cấm hết trong 60 giây rồi thử lại"], ["Trang không trả lời hoặc quá lớn", "Cắt sau 5 giây hoặc 1 MB, ghi `error` hay `too_big`"], ["Bẫy sinh link vô tận", "Dừng ở `max_depth` hoặc `max_pages_per_host`"], ["Redis chết", "Cả hệ thống dừng: đây là điểm hỏng duy nhất của bản mẫu"]],
    fixed: ["URL rời hàng đợi ngay khi được lấy. Crawler chết lúc đang tải thì URL đó **mất hẳn**, kéo theo mọi link bên trong. README cũng ghi nhầm hàng đợi là list, trong khi code dùng sorted set.", "Chép URL sang `hosts:inflight` cho tới khi tải xong; hết hạn thuê thì giao lại, tối đa 3 lần. Mỗi lượt thuê có mã riêng để máy chậm không nhả nhầm host. README đã sửa.", "Đã chạy crawler thật với Redis giả lập và PostgreSQL bản WASM, cho nó chết giữa chừng: code cũ lưu 0 trang, code mới lưu đủ 3 trên 3. Chưa chạy cả hệ thống bằng Docker.", "Lấy việc ra khỏi hàng đợi chưa phải là làm xong. Còn một khe nhỏ: chết đúng giữa lúc ghi Bloom filter và lúc đẩy link mới vào hàng đợi thì vẫn mất link đó."],
    terms: [["Frontier", "tập URL đang chờ tải, kèm luật ai được tải trước"], ["Politeness", "giữ khoảng cách giữa các lần tải để không làm phiền website"], ["Crawl-delay", "khoảng cách website yêu cầu, ghi trong robots.txt"], ["Bloom filter", "dãy bit trả lời “chắc chắn chưa” hoặc “có lẽ rồi”"], ["SimHash", "dấu vân tay mà hai văn bản gần giống sẽ ra gần giống"]],
    remember: ["Song song theo **số host**, mỗi host một request.", "robots.txt cũng là một request: nghỉ rồi mới tải trang đầu.", "Bloom filter chỉ nhầm một chiều: bỏ sót, không tải trùng.", "Chuẩn hóa URL **trước** khi kiểm tra đã thấy.", "Hai tầng chống trùng: theo URL và theo nội dung.", "Giữ việc bằng hạn thuê, để máy chết không giữ mãi."],
    qa: [
      ["Chỉ có 1 host và 12 task thì sao?", "Mỗi lúc chỉ một task làm việc, 11 task còn lại chờ. Tốc độ bị chặn bởi khoảng nghỉ của host đó."],
      ["Cần bao nhiêu bit cho 1 tỉ URL, sai 1%?", "Khoảng 9,6 bit mỗi URL, tức 9,6 tỉ bit, xấp xỉ 1,2 GB."],
      ["Vì sao không tự đi theo redirect?", "Đích có thể ở host khác, bị robots cấm hoặc đã tải rồi. Đưa lại vào đầu quy trình thì mọi kiểm tra đều được làm."],
      ["Đặt hạn thuê 1 giây thay vì 30 giây?", "Trang tải lâu tới 5 giây, nên host bị giao cho máy khác khi máy đầu còn đang tải. Hai request cùng vào một host, mất lịch sự."],
      ["Tin tức tải lại mỗi giờ, trang giới thiệu mỗi tháng thì đổi gì?", "Thêm thời điểm tải lại cho từng URL, xếp hàng theo thời điểm đó, và rút ngắn hay kéo dài tùy trang có thay đổi không."],
    ],
  },
};
