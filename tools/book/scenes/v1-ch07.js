const SCENE = {
  id: "v1-ch07", vol: 1, ch: 7, title: "Unique ID generator", vi: "Sinh ID duy nhất", folder: "vol1/ch07-unique-id-generator",
  one: "Mỗi máy tự ghép ID từ **giờ hiện tại, số hiệu của mình và một bộ đếm**, nên không cần hỏi ai mà vẫn không trùng.",
  search: "Step-by-step animation in Vietnamese of distributed unique ID generation: Snowflake IDs built from time, worker number and a counter. Shows why SERIAL, one ticket database and random UUIDs fall short, how worker IDs are leased, and what happens when a clock runs backwards.",
  comps: [
    { n: "nginx", k: "lb", on: ["ng"], role: "Chia request cho các replica; gặp 503 thì **thử replica khác**.", miss: "Thiếu nó: một replica tự ngừng cấp là người dùng thấy lỗi ngay." },
    { n: "idgen", k: "api", on: ["i1", "i2", "i3", "r", "ck"], role: "Tự sinh ID trong RAM: giữ ms đã cấp gần nhất, bộ đếm và số worker đang thuê.", miss: "Thiếu nó: mỗi ID lại là một lần hỏi database." },
    { n: "PostgreSQL", k: "db", on: ["pg", "db"], role: "Cho thuê số worker có thời hạn và cấp khối số cho cách segment. **Không nằm trên đường cấp** Snowflake.", miss: "Thiếu nó: hai máy có thể tự nhận cùng một số worker và sinh ID trùng." },
    { n: "Một DB cấp mọi số", k: "db", on: ["t"], role: "Cách ticket: một sequence cấp từng ID, tăng tuyệt đối.", miss: "Có nó mà chết thì không ai tạo được bản ghi nào." },
    { n: "Các shard và server", k: "api", on: ["a", "s1", "s2", "d0", "d1", "d2", "p1", "p2", "p3", "w"], role: "Phía cần ID: tạo đơn hàng, ghi bản ghi mới.", miss: "Chỉ có một máy thì `SERIAL` là đủ, không cần chương này." },
  ],
  boards: {
    solo: { cols: 3, items: {
      a: { k: "api", at: [1, 1], n: "Server" }, d0: { k: "db", at: [2, 1], n: "Database", sub: "id SERIAL", v: "số kế tiếp: 7" },
      o: { w: "cells", at: [3, 1], title: "Bảng orders", rows: [{ l: "id đã cấp", c: ["5", "6", ""] }] },
      q: { w: "note", at: [3, 2], t: "Nhiều máy cùng tạo thì cần: **không trùng, vừa 64 bit, tăng theo thời gian, nhanh và không có điểm chết**.", hide: true },
    } },
    shard: { cols: 3, items: {
      s1: { k: "api", at: [1, 1], n: "Server A" }, s2: { k: "api", at: [1, 2], n: "Server B" },
      d1: { k: "db", at: [2, 1], n: "Shard 1", v: "số kế tiếp: 7" }, d2: { k: "db", at: [2, 2], n: "Shard 2", v: "số kế tiếp: 7" },
      o: { w: "cells", at: [3, 1, 1, 2], title: "Gộp hai shard lại", rows: [{ l: "từ shard 1", c: ["5", "6", ""] }, { l: "từ shard 2", c: ["", "", ""] }] },
    } },
    ticket: { cols: 3, items: {
      p1: { k: "api", at: [1, 1], n: "Server A" }, p2: { k: "api", at: [1, 2], n: "Server B" }, p3: { k: "api", at: [1, 3], n: "Server C" },
      t: { k: "db", at: [2, 2], n: "DB cấp số", sub: "một sequence", v: "số kế tiếp: 100", load: 10 },
      b: { w: "bars", at: [3, 1, 1, 3], title: "Thời gian cho mỗi ID, đo trong repo", rows: [["hỏi DB từng ID", 100, "85 µs", "bad"], ["tự sinh trong RAM", 1, "0,22 µs", "ok"]] },
    } },
    index: { cols: 3, items: {
      w: { k: "api", at: [2, 1], n: "Server", sub: "ghi bản ghi mới" },
      up: { w: "cells", at: [1, 1], title: "Index, ID tăng dần", rows: [{ l: "trang 1", c: ["10", "20", "30", "40"] }, { l: "trang 2", c: ["50", "60", "70", "80"] }, { l: "trang 3", c: ["90", "", "", ""] }] },
      rd: { w: "cells", at: [3, 1], title: "Index, UUID v4", rows: [{ l: "trang 1", c: ["10", "20", "30", "40"] }, { l: "trang 2", c: ["50", "60", "70", "80"] }, { l: "trang 3", c: ["90", "", "", ""] }] },
    } },
    bits: { cols: 1, items: {
      f: { w: "time", at: [1, 1], title: "64 bit của một Snowflake ID", from: 0, to: 64, ticks: ["bit cao", "bit thấp"], lanes: ["Chia chỗ", "Ví dụ"], spans: [{ a: 0, b: 64, t: "một số nguyên 64 bit", c: "off" }] },
      e: { w: "code", at: [1, 2], title: "Ghép lại thành một số", t: " \n \n \n \n ", hide: true },
    } },
    main: { cols: 5, items: {
      c: { k: "client", at: [1, 2], n: "Dịch vụ gọi" }, ng: { k: "lb", at: [2, 2], n: "nginx" },
      i1: { k: "api", at: [3, 1], n: "idgen-1", v: "chưa có số", s: "off" }, i2: { k: "api", at: [3, 2], n: "idgen-2", v: "chưa có số", s: "off" }, i3: { k: "api", at: [3, 3], n: "idgen-3", v: "chưa có số", s: "off" },
      pg: { k: "db", at: [4, 2], n: "PostgreSQL" },
      ls: { w: "cells", at: [5, 1, 1, 3], title: "Ai đang thuê", rows: [{ l: "worker 0", c: [""] }, { l: "worker 1", c: [""] }, { l: "worker 2", c: [""] }, { l: "worker 3", c: [""] }] },
    } },
    ms: { cols: 2, items: {
      tl: { w: "time", at: [1, 1, 2, 1], title: "Số trong ô tròn là bộ đếm", label: "Trục thời gian", from: 0, to: 3, ticks: ["ms 5.000", "ms 5.001", "ms 5.002", "ms 5.003"], lanes: ["idgen-1, worker 0", "idgen-2, worker 1"], spans: [], marks: [] },
      id: { w: "table", at: [1, 2, 2, 1], title: "ID sinh ra, xếp theo giá trị", cols: ["ms", "worker", "bộ đếm", "ID"], rows: [["5.000", "0", "0", "20971651072"], ["5.000", "0", "1", "20971651073"], ["5.001", "0", "0", "20975845376"]] },
    } },
    seg: { cols: 3, items: {
      c: { k: "client", at: [1, 1], n: "Người gọi" }, r: { k: "api", at: [2, 1, 1, 2], n: "idgen-1" }, db: { k: "db", at: [1, 2], n: "PostgreSQL", sub: "id_segments", v: "max = 5000" },
      ram: { w: "cells", at: [3, 1, 1, 2], title: "Trong RAM của idgen-1", rows: [{ l: "khối đang dùng", c: ["1001", "1002", "...", "2000"] }, { l: "khối dự phòng", c: ["", "", "", ""] }] },
    } },
    algo: { cols: 1, items: { tb: { w: "table", at: [1, 1], title: "Sáu cách, cùng một cụm 3 replica", cols: ["Cách", "Tăng dần", "Điểm yếu"], rows: [["ticket", "tuyệt đối", "DB là điểm chết"], ["ticket_pair", "trong một bên", "khó thêm máy"], ["segment", "trong một replica", "có lỗ hổng số"], ["uuid4", "không", "128 bit, index phân mảnh"], ["uuid7", "theo ms", "vẫn 128 bit"], ["snowflake", "theo ms", "lo số worker, đồng hồ"]] } } },
    back: { cols: 3, items: {
      ck: { k: "api", at: [1, 1], n: "idgen-2", v: "đang cấp" },
      tl: { w: "time", at: [2, 1, 2, 1], title: "Giờ máy so với ID đã cấp", label: "Đồng hồ", from: 0, to: 10, ticks: ["ms 100", "ms 105", "ms 110"], lanes: ["Giờ máy đang chỉ", "Đã cấp ID tới"], spans: [{ a: 0, b: 8, t: "ms 108", lane: 0 }, { a: 0, b: 8, t: "ms 108", c: "alt", lane: 1 }] },
    } },
    end: { cols: 2, items: {
      l: { w: "bars", at: [1, 1], title: "ID mỗi giây, một replica", rows: [["snowflake", 100, "4,58 triệu", "ok"], ["uuid4", 59, "2,69 triệu"], ["uuid7", 53, "2,42 triệu"], ["segment", 29, "1,31 triệu"], ["ticket", 1, "11,7 nghìn", "bad"]] },
      n: { w: "note", at: [2, 1], t: "Không trùng nhờ **số worker riêng** và **đồng hồ không lùi**. Mất một trong hai thì máy phải tự ngừng.", c: "ok" },
    } },
  },
  steps: [
    { p: 0, b: "solo", h: "Một máy thì quá dễ", t: "Database tự đếm: 5, 6, rồi 7. Không trùng, luôn tăng, không phải nghĩ gì thêm.", flows: [
      { f: "a", to: "d0", m: "INSERT đơn hàng" }, { f: "d0", to: "o", m: "id = 7", c: "ok", set: { o: { rows: [{ l: "id đã cấp", c: ["5", "6", ["7", "ok"]] }] }, d0: { v: "số kế tiếp: 8" } } }] },
    { p: 0, b: "solo", h: "Nhiều máy cùng tạo bản ghi thì cần bốn điều", t: "Khi dữ liệu nằm trên nhiều database, không còn ai đếm chung. ID vẫn phải duy nhất và gọn, mà cấp được hàng chục nghìn số mỗi giây.", set: { q: { hide: false } } },

    { p: 1, b: "shard", h: "Ý đầu tiên: để mỗi database tự đếm", t: "Mỗi shard có `SERIAL` riêng. Không shard nào biết shard kia đã đếm tới đâu.", flows: [
      { f: "s1", to: "d1", m: "đơn của An" }, { f: "s2", to: "d2", m: "đơn của Bình", w: true },
      { f: "d1", to: "o", m: "id = 7", c: "bad", set: { d1: { v: "số kế tiếp: 8" }, o: { rows: [{ l: "từ shard 1", c: ["5", "6", ["7", "bad"]] }, { l: "từ shard 2", c: ["", "", ""] }] } } },
      { f: "d2", to: "o", m: "id = 7", c: "bad", w: true, note: "Hai đơn hàng khác nhau mang cùng một số.", set: { d2: { v: "số kế tiếp: 8" }, o: { rows: [{ l: "từ shard 1", c: ["5", "6", ["7", "bad"]] }, { l: "từ shard 2", c: ["5", "6", ["7", "bad"]] }] } } }] },
    { p: 1, b: "ticket", h: "Vậy dồn việc đếm về một database", t: "Hết trùng. Nhưng mỗi ID là một chuyến đi về qua mạng, và mọi server xếp hàng ở cùng một chỗ.", flows: [
      { f: "p1", to: "t", m: "xin 1 số", n: 5 }, { f: "p2", to: "t", m: "xin 1 số", n: 5, w: true }, { f: "p3", to: "t", m: "xin 1 số", n: 5, w: true, note: "Chậm hơn tự sinh trong RAM khoảng 400 lần.", set: { t: { v: "11,7 nghìn ID/giây là hết", load: 100, s: "hot" } } }] },
    { p: 1, b: "ticket", h: "Database đó chết, cả hệ thống ngừng ghi", t: "Các server vẫn khỏe, nhưng không ai có số để tạo bản ghi mới.", set: { t: { s: "down", v: "không trả lời", load: 0 } }, flows: [
      { f: "p1", to: "t", m: "xin 1 số", c: "bad", x: true, set: { p1: { s: "warn" } } }, { f: "p2", to: "t", m: "xin 1 số", c: "bad", x: true, w: true }, { f: "p3", to: "t", m: "xin 1 số", c: "bad", x: true, w: true }] },
    { p: 1, b: "index", h: "Lấy số ngẫu nhiên thì khỏi hỏi ai, nhưng index trả giá", t: "UUID v4 không trùng, không cần DB. Nhưng nó 128 bit và rơi lung tung: chèn vào trang đã đầy thì trang đó phải tách đôi.", flows: [
      { f: "w", to: "up", m: "ID mới: 100", c: "ok", note: "ID tăng dần luôn vào cuối trang cuối.", set: { up: { rows: [{ l: "trang 1", c: ["10", "20", "30", "40"] }, { l: "trang 2", c: ["50", "60", "70", "80"] }, { l: "trang 3", c: ["90", ["100", "ok"], "", ""] }] } } },
      { f: "w", to: "rd", m: "ID mới: 55", c: "bad", note: "Trang 2 đầy, tách thành hai trang vơi.", set: { rd: { rows: [{ l: "trang 1", c: ["10", "20", "30", "40"] }, { l: "trang 2", c: ["50", ["55", "bad"], ["60", "warn"], ""] }, { l: "trang 2b", c: [["70", "warn"], ["80", "warn"], "", ""] }, { l: "trang 3", c: ["90", "", "", ""] }] } } }] },

    { p: 2, b: "bits", h: "Snowflake: cắt 64 bit thành từng phần có nghĩa", t: "Phần đầu là **lúc nào**, phần giữa là **máy nào**, phần cuối là **thứ mấy** trong mili giây đó.", set: { f: { spans: [{ a: 0, b: 1, t: "", c: "off" }, { a: 1, b: 42, t: "thời gian: 41 bit" }, { a: 42, b: 47, t: "dc", c: "alt" }, { a: 47, b: 52, t: "wk", c: "warn" }, { a: 52, b: 64, t: "đếm: 12", c: "ok" }] } } },
    { p: 2, b: "bits", h: "Ghép thử một ID bằng tay", t: "Datacenter 1, worker 2, đúng 5 giây sau mốc 2026-01-01, ID thứ tám trong mili giây đó (bộ đếm đếm từ 0).", set: { e: { hide: false }, f: { spans: [{ a: 0, b: 1, t: "", c: "off" }, { a: 1, b: 42, t: "thời gian: 41 bit" }, { a: 42, b: 47, t: "dc", c: "alt" }, { a: 47, b: 52, t: "wk", c: "warn" }, { a: 52, b: 64, t: "đếm: 12", c: "ok" }, { a: 1, b: 42, t: "5.000 ms", lane: 1 }, { a: 42, b: 47, t: "1", c: "alt", lane: 1 }, { a: 47, b: 52, t: "2", c: "warn", lane: 1 }, { a: 52, b: 64, t: "7", c: "ok", lane: 1 }] } }, flows: [
      { f: "f", to: "e", m: "dời bit rồi cộng", set: { e: { t: "5.000 × 2²² = 20.971.520.000\n    1 × 2¹⁷ =        131.072\n    2 × 2¹² =          8.192\n          7 =              7\n     tổng = 20.971.659.271" } } }] },
    { p: 2, b: "main", h: "Trước khi cấp ID, mỗi máy phải thuê một số worker", t: "Hai máy trùng số worker là ID sẽ trùng. Postgres cho thuê từng số, có thời hạn 10 giây.", flows: [
      { f: "i1", to: "pg", m: "cho xin số trống" }, { f: "i2", to: "pg", m: "cho xin số trống", w: true, note: "`FOR UPDATE SKIP LOCKED`: xin cùng lúc cũng không giành một dòng." }, { f: "i3", to: "pg", m: "cho xin số trống", w: true },
      { f: "pg", to: "ls", m: "ghi tên người thuê", c: "alt", set: { ls: { rows: [{ l: "worker 0", c: ["idgen-1"] }, { l: "worker 1", c: ["idgen-2"] }, { l: "worker 2", c: ["idgen-3"] }, { l: "worker 3", c: [""] }] }, i1: { v: "worker 0", s: "" }, i2: { v: "worker 1", s: "" }, i3: { v: "worker 2", s: "" } } }] },
    { p: 2, b: "main", h: "Có số rồi thì cấp ID mà không chạm database", t: "Replica đọc giờ của mình, tăng bộ đếm trong RAM, ghép lại và trả lời. Mất khoảng 0,22 µs mỗi ID.", set: { i1: { v: "worker 0", s: "" }, i2: { v: "worker 1", s: "" }, i3: { v: "worker 2", s: "" } }, flows: [
      { f: "c", to: "ng", m: "xin 4 ID" }, { f: "ng", to: "i2", m: "xin 4 ID", note: "nginx chia lần lượt cho các replica." },
      { f: "i2", to: "i2", m: "giờ + worker 1 + đếm", c: "ok", set: { i2: { v: "đã cấp 4 ID", s: "good" } } }, { f: "i2", to: "ng", m: "4 ID", c: "ok" }, { f: "ng", to: "c", m: "4 ID", c: "ok", note: "Postgres không hề tham gia." }] },
    { p: 2, b: "ms", h: "Trong cùng một mili giây, bộ đếm giữ cho khác nhau", t: "idgen-1 cấp hai ID trong ms 5.000: bộ đếm 0 rồi 1. Sang ms 5.001, bộ đếm về 0 nhưng phần thời gian đã khác.", set: { tl: { marks: [{ at: .25, t: "0" }, { at: .6, t: "1" }, { at: 1.4, t: "0" }] }, id: { hl: { 0: "go", 1: "go", 2: "go" } } } },
    { p: 2, b: "ms", h: "Hai máy cùng mili giây, cùng bộ đếm vẫn không trùng", t: "Phần worker khác nhau nên ID khác nhau. Nhưng ID của worker 1 lớn hơn **không có nghĩa** là nó ra sau.", set: { tl: { marks: [{ at: .25, t: "0" }, { at: .6, t: "1" }, { at: 1.4, t: "0" }, { at: .12, t: "0", lane: 1, c: "warn" }, { at: .4, t: "1", lane: 1, c: "warn" }] }, id: { rows: [["5.000", "0", "0", "20971651072"], ["5.000", "0", "1", "20971651073"], ["5.000", "1", "0", "20971655168"], ["5.000", "1", "1", "20971655169"], ["5.001", "0", "0", "20975845376"]], hl: { 2: "warn", 3: "warn" } } } },
    { p: 2, b: "ms", h: "Dùng hết 4.096 số trong một mili giây thì chờ", t: "12 bit đếm được từ 0 tới 4.095. Hết số, replica quay chờ sang mili giây sau rồi đếm lại từ 0.", set: { tl: { spans: [{ a: 1, b: 1.7, t: "4.096 ID", c: "alt" }, { a: 1.7, b: 2, t: "chờ", c: "off" }], marks: [{ at: .25, t: "0" }, { at: .6, t: "1" }, { at: 2.12, t: "0", c: "ok" }, { at: .12, t: "0", lane: 1, c: "warn" }, { at: .4, t: "1", lane: 1, c: "warn" }] }, id: { rows: [["5.001", "0", "0", "20975845376"], ["...", "0", "...", "..."], ["5.001", "0", "4.095", "20975849471"], ["5.002", "0", "0", "20980039680"]], hl: { 3: "ok" } } } },
    { p: 2, b: "seg", h: "Cách khác: xin database cả một khối số", t: "Segment lấy một lần 1.000 số rồi cấp dần từ RAM. Cứ 1.000 ID mới phải hỏi DB một lần.", flows: [
      { f: "c", to: "r", m: "xin ID" }, { f: "r", to: "ram", m: "lấy 1001", c: "alt", set: { ram: { rows: [{ l: "khối đang dùng", c: ["", "1002", "...", "2000"] }, { l: "khối dự phòng", c: ["", "", "", ""] }] } } }, { f: "r", to: "c", m: "1001", c: "ok" }] },
    { p: 2, b: "seg", h: "Còn dưới 20% thì lấy trước khối dự phòng", t: "Việc xin khối chạy nền, nên người gọi không phải chờ. Khối mới nhảy tới 5001 vì các replica khác đã lấy phần giữa.", set: { ram: { rows: [{ l: "khối đang dùng", c: ["", "", "1802...", "2000"] }, { l: "khối dự phòng", c: ["", "", "", ""] }] } }, flows: [
      { f: "r", to: "db", m: "max = max + 1000", note: "Một câu `UPDATE ... RETURNING` nên hai máy không nhận cùng khối.", set: { db: { v: "max = 6000" } } },
      { f: "db", to: "r", m: "khối 5001..6000", c: "ok", set: { ram: { rows: [{ l: "khối đang dùng", c: ["", "", "1802...", "2000"] }, { l: "khối dự phòng", c: [["5001", "ok"], ["5002", "ok"], ["...", "ok"], ["6000", "ok"]] }] } } }] },
    { p: 2, b: "algo", h: "Sáu cách, mỗi cách hỏng một kiểu", t: "Snowflake đạt cả bốn yêu cầu. Cái giá là hai việc phải trông: số worker và đồng hồ.", set: { tb: { hl: { 5: "ok" } } } },

    { p: 3, b: "back", h: "Đồng hồ lùi 3 ms: đợi cho qua", t: "Cấp tiếp ở ms 105 thì bộ đếm có thể lặp lại số cũ. Lùi không quá 5 ms thì replica đứng chờ đồng hồ đuổi kịp.", set: { ck: { v: "đang chờ", s: "warn" }, tl: { spans: [{ a: 0, b: 5, t: "ms 105", c: "bad", lane: 0 }, { a: 0, b: 8, t: "ms 108", c: "alt", lane: 1 }] } }, flows: [
      { f: "ck", to: "tl", m: "chờ 3 ms", c: "warn", set: { ck: { v: "cấp tiếp", s: "good" }, tl: { spans: [{ a: 0, b: 8, t: "ms 108", c: "ok", lane: 0 }, { a: 0, b: 8, t: "ms 108", c: "alt", lane: 1 }] } } }] },
    { p: 3, b: "main", h: "Đồng hồ lùi 60 giây: từ chối thẳng", t: "Không thể bắt người gọi đợi một phút. idgen-2 trả 503, nginx hỏi máy khác, người gọi vẫn có ID.", reset: true, set: { i1: { v: "worker 0", s: "" }, i2: { v: "đồng hồ lùi 60 s", s: "warn" }, i3: { v: "worker 2", s: "" }, ls: { rows: [{ l: "worker 0", c: ["idgen-1"] }, { l: "worker 1", c: ["idgen-2"] }, { l: "worker 2", c: ["idgen-3"] }, { l: "worker 3", c: [""] }] } }, flows: [
      { f: "c", to: "ng", m: "xin ID" }, { f: "ng", to: "i2", m: "xin ID" }, { f: "i2", to: "ng", m: "503", c: "bad", note: "`clock moved backwards`: thà báo lỗi còn hơn cấp trùng." },
      { f: "ng", to: "i3", m: "thử máy khác", c: "warn" }, { f: "i3", to: "ng", m: "ID", c: "ok", set: { i3: { v: "đã cấp thay", s: "good" } } }, { f: "ng", to: "c", m: "ID", c: "ok" }] },
    { p: 3, b: "main", h: "Một máy chết đột ngột: số worker tự hết hạn", t: "idgen-2 bị `kill -9` nên không kịp trả số. Sau 10 giây không ai gia hạn, dòng đó trở thành trống và máy mới thuê lại được.", set: { i2: { v: "đã chết", s: "down" }, i3: { v: "worker 2", s: "" }, ls: { rows: [{ l: "worker 0", c: ["idgen-1"] }, { l: "worker 1", c: [["idgen-2", "warn"]] }, { l: "worker 2", c: ["idgen-3"] }, { l: "worker 3", c: [""] }] } }, flows: [
      { f: "i1", to: "pg", m: "gia hạn 10 giây", c: "ok" }, { f: "i3", to: "pg", m: "gia hạn 10 giây", c: "ok", w: true, note: "Máy còn sống gia hạn mỗi 2 giây." },
      { f: "pg", to: "ls", m: "worker 1 hết hạn", c: "warn", set: { ls: { rows: [{ l: "worker 0", c: ["idgen-1"] }, { l: "worker 1", c: [["trống", "off"]] }, { l: "worker 2", c: ["idgen-3"] }, { l: "worker 3", c: [""] }] } } }] },
    { p: 3, b: "main", h: "Mất database: replica tự ngừng trước khi hết hạn", t: "Không gia hạn được thì vẫn cấp thêm vài giây. Còn khoảng 2 giây là phải dừng, vì sau đó số worker có thể đã về tay máy khác.", set: { pg: { s: "down", v: "không trả lời" }, i1: { v: "lease còn 8 giây", s: "" } }, flows: [
      { f: "i1", to: "pg", m: "gia hạn", c: "bad", x: true }, { f: "i1", to: "i1", m: "lease sắp hết, dừng", c: "warn", set: { i1: { v: "ngừng cấp Snowflake", s: "warn" }, i3: { v: "ngừng cấp Snowflake", s: "warn" } } },
      { f: "i1", to: "ng", m: "503", c: "bad", note: "UUID vẫn cấp được, segment chạy tới hết khối trong RAM." }] },

    { p: 4, b: "end", h: "Điều cần giữ lại", t: "Đừng hỏi một máy trung tâm cho từng ID. Hãy chia trước phần của mỗi máy, rồi để máy tự cấp." },
  ],
  book: {
    nums: [["41 / 5 / 5 / 12", "bit cho thời gian, datacenter, worker, bộ đếm"], ["4.096", "ID mỗi ms mỗi worker, khoảng 4 triệu mỗi giây"], ["69,7 năm", "tuổi thọ của 41 bit mili giây"], ["~400 lần", "hỏi DB từng ID chậm hơn sinh trong RAM"], ["10 giây, 2 giây", "hạn thuê worker ID và nhịp gia hạn"]],
    ask: ["Hai máy không bao giờ cấp cùng một số.", "Vừa 64 bit để làm khóa chính gọn.", "Sắp theo ID gần bằng sắp theo thời điểm tạo.", "Cấp rất nhanh, không phụ thuộc một điểm chết."],
    naive: [
      ["Mỗi shard dùng `SERIAL` riêng", "Shard nào cũng có đơn số 7", "Nhúng số worker vào ID"],
      ["Một sequence chung cấp từng ID", "11,7 nghìn ID/giây là hết, DB chết thì ngừng ghi", "Sinh trong RAM, hoặc xin cả khối 1.000 số"],
      ["UUID v4", "128 bit, rơi ngẫu nhiên, index tách trang liên tục", "Đặt thời gian ở các bit cao"],
      ["Băm tên pod lấy 5 bit làm worker ID", "Chỉ 32 giá trị, vài chục pod là va nhau", "Thuê số có thời hạn trong Postgres"],
    ],
    flow: [
      ["Cấp một Snowflake ID", ["nginx chọn một replica", "Replica kiểm tra còn giữ số worker và giờ không lùi", "Cùng ms thì tăng bộ đếm, sang ms mới thì về 0", "Ghép thời gian, datacenter, worker, bộ đếm thành 64 bit"]],
      ["Thuê số worker", ["Lấy dòng đang của mình, không có thì dòng trống nhỏ nhất, hạn 10 giây", "Gia hạn mỗi 2 giây", "Dừng êm thì trả lại ngay; chết đột ngột thì chờ hết hạn"]],
      ["Segment", ["Xin khối 1.000 số bằng một câu `UPDATE ... RETURNING`", "Cấp dần từ RAM", "Còn dưới 20% thì xin trước khối dự phòng"]],
    ],
    why: [
      ["Snowflake thay vì sequence chung", "Mỗi máy cấp độc lập, hàng triệu ID mỗi giây", "Phải quản lý worker ID và đồng hồ; thứ tự chỉ gần đúng"],
      ["Thuê worker ID thay vì ghi cứng", "Thêm bớt máy tự do, máy chết thì số được thu hồi", "Cần một nơi giữ bảng thuê, và một khoảng hở nhỏ khi máy bị treo"],
      ["Mốc thời gian 2026 thay vì 1970", "Không phí sẵn mấy chục năm, dùng tới khoảng 2095", "Phải nhớ mốc này mới giải mã được ID"],
      ["Segment", "Vẫn là số 64 bit đơn giản, hỏi DB khoảng 1/1.000 lần", "Khởi động lại thì bỏ phần còn lại, dãy số có lỗ hổng"],
    ],
    fail: [["Đồng hồ lùi không quá 5 ms", "Đợi đồng hồ đuổi kịp rồi cấp tiếp"], ["Đồng hồ lùi nhiều hơn", "Trả 503; nginx chuyển sang replica khác"], ["Replica bị `kill -9`", "Số worker tự hết hạn sau 10 giây"], ["Mất Postgres", "Snowflake chạy thêm vài giây rồi tự ngừng; ticket lỗi ngay; UUID không ảnh hưởng"], ["Bộ đếm hết 4.096 số", "Quay chờ sang mili giây sau"]],
    terms: [["Epoch", "mốc 0 để đếm thời gian, ở đây là 2026-01-01"], ["Lease", "quyền dùng có thời hạn, không gia hạn thì tự mất"], ["Sequence", "bộ đếm có sẵn trong database, mỗi lần gọi ra một số mới"], ["Fencing token", "số tăng dần đi kèm quyền thuê, để nơi nhận từ chối người giữ quyền cũ"]],
    remember: ["ID = **lúc nào + máy nào + thứ mấy**.", "Trùng worker ID là trùng ID. Đây là chỗ hay làm ẩu nhất.", "Đồng hồ lùi ít thì đợi, lùi nhiều thì từ chối.", "Không chắc còn giữ số worker thì phải tự ngừng.", "Thứ tự giữa hai máy trong cùng một ms không có nghĩa.", "Cần số liên tục không lỗ hổng (như số hóa đơn) thì đừng dùng segment hay Snowflake."],
    qa: [
      ["ID A nhỏ hơn ID B, từ hai máy khác nhau. A chắc chắn được tạo trước?", "Không. Cùng ms thì worker nhỏ hơn đứng trước, dù ra sau. Đồng hồ hai máy cũng có thể lệch nhau vài ms."],
      ["Có 50 pod cùng cấp ID, bố cục 5/5/12 còn dùng được không?", "Trong một datacenter chỉ có 32 số worker nên không đủ. Dời ranh giới: ví dụ 4 bit datacenter và 6 bit worker cho 64 máy."],
      ["Bỏ bước tự ngừng khi lease sắp hết thì sao?", "Máy A mất kết nối DB nhưng vẫn cấp. Lease hết hạn, máy B thuê đúng số đó. Cùng ms, cùng bộ đếm là ra hai ID giống nhau."],
      ["Segment tăng từ 1.000 lên 100.000 số mỗi lần?", "Hỏi DB ít hơn 100 lần và sống lâu hơn khi DB chết. Đổi lại lỗ hổng lớn hơn khi khởi động lại, và các replica lệch nhau xa hơn."],
      ["Khi nào vẫn chọn một sequence?", "Khi chỉ có một database, lượng ghi thấp và cần thứ tự tuyệt đối. Đơn giản nhất thường là tốt nhất."],
    ],
  },
};
