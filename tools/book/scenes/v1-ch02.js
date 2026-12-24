const SCENE = {
  id: "v1-ch02", vol: 1, ch: 2, title: "Back-of-the-envelope estimation", vi: "Ước lượng nhanh", folder: "vol1/ch02-back-of-the-envelope-estimation",
  one: "Từ **số người dùng mỗi ngày**, vài phép nhân chia số tròn cho ra request mỗi giây, dung lượng, băng thông và số máy, đủ để chọn đúng kiến trúc.",
  search: "Step-by-step animation in Vietnamese of back-of-the-envelope estimation: from daily active users to peak QPS, storage, bandwidth, cache and servers, plus the latency ladder and availability in series and in parallel.",
  comps: [
    { n: "DAU", k: "user", on: ["dau"], role: "Số người dùng mỗi ngày. **Mọi con số khác** đều xuất phát từ đây.", miss: "Thiếu nó: mọi con số sau chỉ là đoán." },
    { n: "Lượt ghi, đọc mỗi ngày", k: "file", on: ["wd", "rd"], role: "DAU nhân số lần mỗi người làm. Tách ghi và đọc vì hai bên chọn giải pháp khác nhau.", miss: "Gộp chung thì không thấy tỉ lệ đọc/ghi, tức không biết cache có đáng không." },
    { n: "QPS", k: "chart", on: ["wq", "rq"], role: "Lượt mỗi ngày chia cho 86.400 giây, nhẩm là 10⁵.", miss: "Thiếu nó: không so được với sức của một máy." },
    { n: "QPS cao điểm", k: "chart", on: ["pk"], role: "QPS trung bình nhân hệ số cao điểm. Đây mới là con số để mua máy.", miss: "Thiếu nó: hệ thống đủ sức cả ngày, trừ đúng giờ đông khách." },
    { n: "Số server", k: "api", on: ["sv"], role: "QPS cao điểm chia cho sức **an toàn** của một máy, làm tròn lên, tối thiểu 2.", miss: "Chạy sát 100% sức thì một máy hỏng là cả nhóm quá tải." },
    { n: "Lưu trữ", k: "db", on: ["dy", "yr", "tt"], role: "Dữ liệu mỗi ngày nhân số ngày, số năm, số bản sao.", miss: "Quên bản sao là thiếu 3 lần, quên media có thể thiếu hàng chục nghìn lần." },
    { n: "Băng thông và cache", k: "cache", on: ["eg", "cc"], role: "Băng thông ra tính từ QPS đọc; cache tính từ phần dữ liệu nóng trong ngày.", miss: "Bỏ qua thì không biết khi nào cần CDN." },
    { n: "Chuỗi thành phần", k: "lb", on: ["lb", "a1", "a2", "db"], role: "Request đi qua nối tiếp thì **nhân** độ sẵn sàng; có bản dự phòng thì nhân xác suất hỏng.", miss: "Chỉ nhìn từng món 99,9% thì tưởng cả hệ thống cũng 99,9%." },
  ],
  boards: {
    ask: { cols: 3, items: {
      dau: { k: "user", at: [1, 1, 1, 2], n: "5 triệu người mỗi ngày", sub: "dịch vụ rút gọn URL" },
      q: { w: "table", at: [2, 1, 1, 2], title: "Phải trả lời trước khi vẽ", cols: ["Câu hỏi", "Trả lời"], rows: [["Bao nhiêu request mỗi giây?", "?"], ["Lưu bao nhiêu dữ liệu?", "?"], ["Cần mấy máy?", "?"], ["Có cần cache, shard?", "?"]] },
      say: { w: "note", at: [3, 1, 1, 2], t: "Chỉ cần đúng **bậc độ lớn**: 10, 1.000 hay 100.000.", c: "go" },
    } },
    guess: { cols: 4, items: {
      dau: { k: "user", at: [1, 1, 1, 2], n: "5 triệu người mỗi ngày" }, lb: { k: "lb", at: [2, 1, 1, 2], n: "Load balancer" },
      sv: { k: "api", at: [3, 1, 1, 2], n: "30 server", sub: "đoán cho chắc", v: "chưa có tải", load: 0 }, db: { k: "db", at: [4, 1, 1, 2], n: "20 shard", sub: "đoán cho chắc", v: "chưa có tải", load: 0 },
      say: { w: "note", at: [4, 3], t: "Nghe 5 triệu thấy to, thật ra chỉ cần **2 server** và **1 PostgreSQL**.", c: "bad", hide: true },
    } },
    avg: { cols: 3, items: {
      ln: { w: "line", at: [1, 1, 2, 2], title: "Request mỗi giây trong một ngày (minh họa)", max: 1100, series: [{ pts: [243, 243, 243, 243, 243, 243, 243, 243, 243, 243, 243, 243, 243], c: "off", t: "trung bình 243" }], mark: { y: 243, t: "mức 243" } },
      say: { w: "note", at: [3, 1, 1, 2], t: "Chia đều cho cả ngày: 21 triệu lượt ÷ 86.400 giây = 243.", c: "go" },
    } },
    assume: { cols: 2, items: {
      tb: { w: "table", at: [1, 1], title: "Giả định, viết ra giấy trước", cols: ["Đại lượng", "Giá trị"], rows: [["Người dùng mỗi ngày", "5 triệu"], ["Tạo link mỗi người", "0,2 mỗi ngày"], ["Mở link mỗi người", "4 mỗi ngày"], ["Một bản ghi", "300 B"], ["Giữ trong", "10 năm, 3 bản sao"], ["Giờ cao điểm", "gấp 4 trung bình"]] },
      n: { w: "note", at: [2, 1], t: "Người nghe sẽ tranh luận **giả định**, không tranh luận phép nhân. Vì vậy phải ghi ra.", c: "go" },
    } },
    round: { cols: 2, items: {
      ex: { w: "cells", at: [1, 1], title: "Tính đúng", rows: [{ l: "Lượt đọc mỗi ngày", c: [["20.000.000", "ink"]] }, { l: "chia cho số giây", c: [["86.400", "ink"]] }, { l: "được", c: [["231", "go"]] }] },
      np: { w: "cells", at: [2, 1], title: "Tính nhẩm", rows: [{ l: "Lượt đọc mỗi ngày", c: ["", ""] }, { l: "chia cho số giây", c: ["", ""] }, { l: "được", c: [""] }] },
      say: { w: "note", at: [2, 2], t: "Nhẩm thấp hơn thật khoảng **14%**. Dưới 15% là dùng tốt, tới 40% vẫn đúng bậc.", c: "ok", hide: true },
    } },
    calc: { cols: 5, items: {
      dau: { k: "user", at: [1, 2], n: "DAU", v: "5 triệu" },
      wd: { k: "file", at: [2, 1], n: "Ghi mỗi ngày", v: "?" }, rd: { k: "file", at: [2, 3], n: "Đọc mỗi ngày", v: "?" },
      wq: { k: "chart", at: [3, 1], n: "QPS ghi", v: "?" }, rq: { k: "chart", at: [3, 3], n: "QPS đọc", v: "?" },
      pk: { k: "chart", at: [4, 2], n: "QPS cao điểm", v: "?" }, sv: { k: "api", at: [5, 2], n: "Số server", v: "?" },
    } },
    keep: { cols: 6, items: {
      wd: { k: "file", at: [1, 1], n: "Ghi mỗi ngày", v: "1 triệu" }, dy: { k: "db", at: [2, 1], n: "Mỗi ngày", v: "?" }, yr: { k: "db", at: [3, 1], n: "Mỗi năm", v: "?" }, tt: { k: "db", at: [4, 1], n: "10 năm, 3 bản", v: "?" },
      br: { w: "bars", at: [5, 1, 2, 1], title: "Phình dần", rows: [["1 năm", 1, "", "off"], ["10 năm", 1, "", "off"], ["3 bản sao", 1, "", "off"]] },
      rd: { k: "file", at: [1, 2], n: "Đọc mỗi ngày", v: "20 triệu" }, rq: { k: "chart", at: [2, 2], n: "QPS đọc", v: "231" }, eg: { k: "cdn", at: [3, 2], n: "Băng thông ra", v: "?" }, cc: { k: "cache", at: [4, 2], n: "Cache phần nóng", v: "?" },
      say: { w: "note", at: [5, 2, 2, 1], t: "Cache 1,2 GB nằm gọn trong RAM một máy.", c: "ok", hide: true },
    } },
    read: { cols: 1, items: {
      tb: { w: "table", at: [1, 1], title: "Đọc con số thành quyết định", cols: ["Con số", "Kết quả", "Nghĩa là"], rows: [["QPS cao điểm", "~1.000", "một PostgreSQL và Redis là đủ"], ["Đọc / ghi", "20 : 1", "cache rất đáng giá"], ["Lưu trữ 10 năm", "3,3 TB", "chưa cần chia shard"], ["Băng thông ra", "vài Mbps", "không phải chi phí chính"], ["Điểm khó thật", "mã ngắn không trùng", "dồn công sức vào đây"]] },
    } },
    lat: { cols: 3, items: {
      br: { w: "bars", at: [1, 1, 2, 2], title: "Một lần gọi mất bao lâu", rows: [["Đọc RAM", 14, "~100 ns", "ok"], ["Redis GET qua mạng", 1, "", "off"], ["PostgreSQL theo khóa chính", 1, "", "off"], ["Quét bảng 100.000 dòng", 1, "", "off"]] },
      say: { w: "note", at: [3, 1, 1, 2], t: "Đo trên máy của bạn thay vì học thuộc. Cái cần nhớ là **khoảng cách** giữa các bậc.", c: "go" },
    } },
    loop: { cols: 1, items: {
      tl: { w: "time", at: [1, 1], title: "Một trang cần 200 giá trị từ Redis, mỗi lượt gọi ~50 µs", from: 0, to: 12, ticks: ["0", "3 ms", "6 ms", "9 ms", "12 ms"], lanes: ["Gọi lần lượt 200 lần", "Gom thành một lượt"], spans: [] },
      say: { w: "note", at: [1, 2], t: "Giảm **số lượt đi mạng** lợi hơn làm nhanh từng lượt.", c: "ok", hide: true },
    } },
    avail: { cols: 4, items: {
      u: { k: "user", at: [1, 1, 1, 2], n: "Người dùng" }, lb: { k: "lb", at: [2, 1, 1, 2], n: "Load balancer", v: "99,99%" },
      a1: { k: "api", at: [3, 1], n: "API bản 1", v: "99,9%" }, a2: { k: "api", at: [3, 2], n: "API bản 2", v: "99,9%", hide: true }, db: { k: "db", at: [4, 1], n: "Database", v: "99,95%" },
      br: { w: "bars", at: [4, 2], title: "Giờ chết mỗi năm", rows: [["99,99%", 1, "", "off"], ["", 1, "", "off"], ["", 1, "", "off"]] },
    } },
    nine: { cols: 2, items: {
      tb: { w: "table", at: [1, 1], title: "Mỗi số 9 cắt thời gian chết đi 10 lần", cols: ["Sẵn sàng", "Được chết mỗi năm"], rows: [["99%", "3,65 ngày"], ["99,9%", "8,8 giờ"], ["99,99%", "53 phút"], ["99,999%", "5,3 phút"]], hl: { 1: "warn", 2: "ok" } },
      n: { w: "note", at: [2, 1], t: "Mục tiêu 99,99% nghĩa là **cả năm** chỉ được hỏng chưa tới một giờ, kể cả lúc nâng cấp.", c: "go" },
    } },
    same: { cols: 3, items: {
      u: { k: "user", at: [1, 1, 1, 2], n: "Người dùng" }, a1: { k: "api", at: [2, 1], n: "API bản 1", sub: "máy vật lý X" }, a2: { k: "api", at: [2, 2], n: "API bản 2", sub: "cũng máy vật lý X" },
      say: { w: "note", at: [3, 1, 1, 2], t: "Công thức nói 99,9999%. Thực tế không hơn gì **một** bản.", c: "bad", hide: true },
    } },
    wrong: { cols: 2, items: {
      br: { w: "bars", at: [1, 1], title: "Số server cho 500 triệu DAU", rows: [["Tính đúng, cao điểm ×4", 40, "33", "ok"], ["Tính nhẩm, cao điểm ×4", 1, "", "off"], ["Tính đúng, cao điểm ×10", 1, "", "off"]] },
      n: { w: "note", at: [2, 1], t: "Làm tròn lệch vài máy. Đoán sai **giờ cao điểm** lệch gấp hơn hai lần.", c: "warn", hide: true },
    } },
    media: { cols: 2, items: {
      br: { w: "bars", at: [1, 1], title: "Chia sẻ video: dữ liệu mới mỗi ngày", rows: [["Thông tin video, 1 KB mỗi cái", 1, "80 MB", "go"], ["File video, 80 MB mỗi cái", 1, "chưa tính", "off"]] },
      n: { w: "note", at: [2, 1], t: "8 triệu DAU × 0,01 = 80.000 video mỗi ngày.", c: "go" },
    } },
    end: { cols: 3, items: {
      a: { w: "note", at: [1, 1], t: "**DAU × lượt ÷ 10⁵** = QPS, rồi nhân hệ số cao điểm.", c: "go" }, b: { w: "note", at: [2, 1], t: "**Lượt ghi × byte × ngày × bản sao** = lưu trữ.", c: "go" }, c: { w: "note", at: [3, 1], t: "**Nối tiếp thì nhân** độ sẵn sàng, song song thì nhân xác suất hỏng.", c: "go" },
      d: { w: "note", at: [1, 2, 3, 1], t: "Cuối cùng luôn hỏi: con số này làm **thay đổi quyết định nào**? Nếu không, đừng tính kỹ hơn.", c: "ok" },
    } },
  },
  steps: [
    { p: 0, b: "ask", h: "5 triệu người mỗi ngày là to hay nhỏ?", t: "Trước khi vẽ kiến trúc phải biết hệ thống lớn cỡ nào. Con số nghe ghê gớm này chưa trả lời được câu nào.", flows: [{ f: "dau", to: "q", m: "5 triệu DAU", note: "DAU là số người dùng hoạt động mỗi ngày." }] },

    { p: 1, b: "guess", h: "Cách thường gặp: thấy to thì dựng to", t: "Nghe 5 triệu, ta vẽ ngay 30 server và 20 shard cho chắc. Rồi giờ cao điểm tới.", flows: [
      { f: "dau", to: "lb", m: "giờ đông nhất: ~970/giây", n: 4 }, { f: "lb", to: "sv", m: "mỗi máy ~32/giây", c: "warn", note: "Một máy chịu được 5.000 request mỗi giây.", set: { sv: { v: "chưa tới 1% sức", load: 1, s: "warn" } } },
      { f: "sv", to: "db", m: "ghi ~46/giây", c: "warn", set: { db: { v: "chưa đầy 3 lần ghi/giây mỗi nơi", load: 1, s: "warn" }, say: { hide: false } } }] },
    { p: 1, b: "avg", h: "Hoặc: tính trung bình rồi mua vừa đủ", t: "21 triệu lượt mỗi ngày, chia đều ra là 243 request mỗi giây. Mua máy chịu được đúng ngần ấy." },
    { p: 1, b: "avg", h: "Người dùng không đến đều cả ngày", t: "Giờ cao điểm đông gấp 4 trung bình. Hệ thống đủ sức vào lúc vắng và sập đúng lúc đông khách nhất.", set: { ln: { series: [{ pts: [30, 40, 90, 180, 330, 700, 972, 480, 200, 150, 100, 60, 40], c: "bad", t: "thực tế, đỉnh 972" }] }, say: { t: "Phần nằm trên vạch là khách bị từ chối. Phải tính theo **cao điểm**.", c: "bad" } } },

    { p: 2, b: "assume", h: "Bước 1: viết giả định ra trước", t: "Sáu dòng này là toàn bộ đầu vào. Sai ở đâu thì sửa ở đó, mọi con số phía sau tính lại được ngay.", set: { tb: { hl: { 0: "go", 1: "go", 2: "go" } } } },
    { p: 2, b: "round", h: "Bước 2: làm tròn cho dễ nhẩm", t: "Giữ một chữ số, còn lại viết thành lũy thừa của 10. Một ngày có 86.400 giây, coi như 10⁵.", flows: [
      { f: "ex", to: "np", m: "20.000.000 = 2 × 10⁷", set: { np: { rows: [{ l: "Lượt đọc mỗi ngày", c: [["2", "alt"], ["10⁷", "go"]] }, { l: "chia cho số giây", c: ["", ""] }, { l: "được", c: [""] }] } } },
      { f: "ex", to: "np", m: "86.400 ≈ 10⁵", set: { np: { rows: [{ l: "Lượt đọc mỗi ngày", c: [["2", "alt"], ["10⁷", "go"]] }, { l: "chia cho số giây", c: [["1", "alt"], ["10⁵", "go"]] }, { l: "được", c: [""] }] } } },
      { f: "np", to: "np", m: "7 trừ 5 còn 2", c: "ok", note: "Chia thì trừ số mũ, nhân thì cộng số mũ: 2 × 10².", set: { np: { rows: [{ l: "Lượt đọc mỗi ngày", c: [["2", "alt"], ["10⁷", "go"]] }, { l: "chia cho số giây", c: [["1", "alt"], ["10⁵", "go"]] }, { l: "được 2 × 10²", c: [["200", "ok"]] }] }, say: { hide: false } } }] },
    { p: 2, b: "calc", h: "Bước 3: từ người dùng ra request mỗi giây", t: "Nhân với số lần mỗi người làm, rồi chia cho số giây. Tách riêng ghi và đọc ngay từ đầu.", flows: [
      { f: "dau", to: "wd", m: "× 0,2", set: { wd: { v: "1 triệu" } } }, { f: "dau", to: "rd", m: "× 4", w: true, set: { rd: { v: "20 triệu" } } },
      { f: "wd", to: "wq", m: "÷ 86.400", set: { wq: { v: "12 mỗi giây" } } }, { f: "rd", to: "rq", m: "÷ 86.400", w: true, note: "Đọc gấp 20 lần ghi: dấu hiệu nên có cache.", set: { rq: { v: "231 mỗi giây" } } }] },
    { p: 2, b: "calc", h: "Bước 4: nhân cao điểm, ra số máy", t: "Một máy chịu 5.000, nhưng chỉ dùng 60% để còn dư địa. Kết quả nhỏ hơn 1, vẫn chọn 2 để một máy chết còn máy kia.", flows: [
      { f: "wq", to: "pk", m: "× 4 = 46" }, { f: "rq", to: "pk", m: "× 4 = 926", w: true, set: { pk: { v: "~970 mỗi giây", s: "hot" } } },
      { f: "pk", to: "sv", m: "÷ (5.000 × 0,6)", c: "ok", note: "970 ÷ 3.000 = 0,3.", set: { sv: { v: "0,3, lấy 2 máy", s: "good" } } }] },
    { p: 2, b: "keep", h: "Bước 5: dữ liệu phình ra thế nào", t: "Mỗi ngày chỉ 300 MB. Nhân 365 ngày, 10 năm và 3 bản sao thì thành 3,3 TB.", flows: [
      { f: "wd", to: "dy", m: "× 300 B", c: "alt", set: { dy: { v: "300 MB" } } }, { f: "dy", to: "yr", m: "× 365", c: "alt", set: { yr: { v: "~110 GB" }, br: { rows: [["1 năm", 3, "0,11 TB", "alt"], ["10 năm", 1, "", "off"], ["3 bản sao", 1, "", "off"]] } } },
      { f: "yr", to: "tt", m: "× 10 × 3", c: "alt", set: { tt: { v: "3,3 TB", s: "good" }, br: { rows: [["1 năm", 3, "0,11 TB", "alt"], ["10 năm", 33, "1,1 TB", "alt"], ["3 bản sao", 100, "3,3 TB", "alt"]] } } }] },
    { p: 2, b: "keep", h: "Bước 6: băng thông và cache", t: "Băng thông ra tính từ QPS đọc. Cache chỉ cần chứa phần nóng, lấy 20% lượng đọc trong ngày.", flows: [
      { f: "rd", to: "rq", m: "÷ 86.400" }, { f: "rq", to: "eg", m: "× 300 B", note: "~70 KB mỗi giây, giờ cao điểm gấp 4 là khoảng 2,2 Mbps.", set: { eg: { v: "~70 KB mỗi giây" } } },
      { f: "rd", to: "cc", m: "cả ngày × 20%", c: "alt", note: "20 triệu × 300 B × 0,2.", set: { cc: { v: "1,2 GB", s: "good" }, say: { hide: false } } }] },
    { p: 2, b: "read", h: "Bước 7: đổi con số thành quyết định", t: "Đây mới là mục đích. Hạ tầng nhỏ, vậy đừng tốn thời gian bàn shard, hãy bàn cách sinh mã.", set: { tb: { hl: { 0: "ok", 4: "warn" } } } },
    { p: 2, b: "calc", h: "Cùng công thức, người dùng gấp 100", t: "500 triệu DAU: mọi ô cùng nhân 100, trừ số máy. Lưu trữ thành khoảng 330 TB. Lúc này bàn shard mới có lý.", set: { dau: { v: "500 triệu", s: "hot" } }, flows: [
      { f: "dau", to: "wd", m: "× 0,2", n: 5, set: { wd: { v: "100 triệu" } } }, { f: "dau", to: "rd", m: "× 4", n: 5, w: true, set: { rd: { v: "2 tỉ" } } },
      { f: "wd", to: "wq", m: "÷ 86.400", set: { wq: { v: "1.157 mỗi giây" } } }, { f: "rd", to: "rq", m: "÷ 86.400", w: true, set: { rq: { v: "23.148 mỗi giây" } } },
      { f: "wq", to: "pk", m: "× 4" }, { f: "rq", to: "pk", m: "× 4", w: true, set: { pk: { v: "~97.000 mỗi giây", s: "hot" } } }, { f: "pk", to: "sv", m: "÷ 3.000", c: "ok", set: { sv: { v: "33 máy", s: "good" } } }] },
    { p: 2, b: "lat", h: "Độ trễ: mỗi bậc cách nhau rất xa", t: "Mỗi lần thanh dài thêm một đoạn bằng thanh RAM là chậm hơn 10 lần. Redis cũng để dữ liệu trong RAM, vậy mà chậm hơn RAM cả trăm lần: đó là giá của một lượt đi mạng.", flows: [{ f: "br", to: "br", m: "đo thật", set: { br: { rows: [["Đọc RAM", 14, "~100 ns", "ok"], ["Redis GET qua mạng", 53, "hàng chục µs", "go"], ["PostgreSQL theo khóa chính", 55, "vài chục µs", "go"], ["Quét bảng 100.000 dòng", 93, "hàng chục ms", "bad"]] }, say: { t: "Có index hay không cách nhau cỡ **nghìn lần**. Có Redis hay không thì ít hơn nhiều.", c: "warn" } } }] },
    { p: 2, b: "loop", h: "Dùng độ trễ để tính một trang web", t: "50 µs nghe như không. Gọi lần lượt 200 lần thì thành 10 ms, chưa làm được việc gì.", set: { tl: { spans: [{ a: 0, b: 10, t: "200 × 50 µs = 10 ms", c: "bad" }] } }, flows: [
      { f: "tl", to: "tl", m: "gom 200 khóa một lần", c: "ok", note: "Dùng MGET hoặc pipeline: chỉ còn một lượt đi mạng.", set: { tl: { spans: [{ a: 0, b: 10, t: "200 × 50 µs = 10 ms", c: "bad" }, { a: 0, b: 1, t: "", c: "ok", lane: 1 }] }, say: { hide: false } } }] },
    { p: 2, b: "avail", h: "Nối tiếp: càng nhiều mắt xích càng yếu", t: "Request phải qua cả ba, hỏng một là hỏng hết. Nhân ba con số lại, tổng thấp hơn cả món yếu nhất.", flows: [
      { f: "u", to: "lb", m: "99,99%", set: { br: { rows: [["99,99%", 6, "0,9", "ok"], ["", 1, "", "off"], ["", 1, "", "off"]] } } }, { f: "lb", to: "a1", m: "× 99,9%", set: { br: { rows: [["99,99%", 6, "0,9", "ok"], ["99,89%", 69, "9,6", "warn"], ["", 1, "", "off"]] } } },
      { f: "a1", to: "db", m: "× 99,95%", c: "warn", note: "Khoảng 14 giờ chết mỗi năm.", set: { br: { rows: [["99,99%", 6, "0,9", "ok"], ["99,89%", 69, "9,6", "warn"], ["99,84%", 100, "14", "bad"]] } } }] },
    { p: 2, b: "avail", h: "Song song: chỉ chết khi cả hai cùng chết", t: "Thêm một bản API. Xác suất cả hai cùng hỏng là 0,1% × 0,1%, tức một phần triệu.", set: { a2: { hide: false } }, flows: [
      { f: "lb", to: "a1", m: "hỏng 0,1%", x: true, c: "bad" }, { f: "lb", to: "a2", m: "còn bản này", c: "ok", note: "1 trừ 0,001² = 99,9999% cho riêng tầng API.", set: { a2: { s: "good" }, br: { title: "Tầng API, chết mỗi năm", rows: [["1 bản", 100, "8,8 giờ", "bad"], ["2 bản", 1, "~32 giây", "ok"]] } } }, { f: "a2", to: "db", m: "đi tiếp", c: "ok" }] },
    { p: 2, b: "nine", h: "Đổi phần trăm ra thời gian cho dễ hình dung", t: "99,9% nghe gần như hoàn hảo, nhưng là gần chín giờ chết mỗi năm. Hãy nói bằng giờ, đừng nói bằng phần trăm." },

    { p: 3, b: "same", h: "Hai bản dự phòng nằm chung một máy vật lý", t: "Công thức song song chỉ đúng khi các bản hỏng **độc lập**. Chung máy, chung ổ điện thì một sự cố lấy đi cả hai.", flows: [
      { f: "a1", to: "a1", m: "máy X mất điện", c: "bad", set: { a1: { s: "down", v: "tắt" }, a2: { s: "down", v: "tắt" } } }, { f: "u", to: "a1", m: "GET /", x: true, c: "bad" }, { f: "u", to: "a2", m: "thử bản 2", x: true, c: "bad", set: { say: { hide: false } } }] },
    { p: 3, b: "wrong", h: "Kết quả sai thường do giả định, không do phép tính", t: "Làm tròn hết cỡ cho 28 máy thay vì 33. Còn đoán cao điểm gấp 4 trong khi thật là gấp 10 thì thiếu tới 49 máy.", flows: [{ f: "br", to: "br", m: "tính lại hai cách", set: { br: { rows: [["Tính đúng, cao điểm ×4", 40, "33", "ok"], ["Tính nhẩm, cao điểm ×4", 34, "28", "go"], ["Tính đúng, cao điểm ×10", 100, "82", "bad"]] }, n: { hide: false } } }] },
    { p: 3, b: "media", h: "Quên media là sai cả chục nghìn lần", t: "Chỉ đếm thông tin video thì mỗi ngày 80 MB, một ổ cứng là xong. Cộng cả file thì cần object storage và CDN.", flows: [{ f: "br", to: "br", m: "80.000 × 80 MB", c: "bad", set: { br: { rows: [["Thông tin video, 1 KB mỗi cái", 1, "80 MB", "go"], ["File video, 80 MB mỗi cái", 100, "6,4 TB", "bad"]] }, n: { t: "Gấp **80.000 lần**. Giữ 5 năm với 3 bản sao là khoảng 35 PB.", c: "bad" } } }] },

    { p: 4, b: "end", h: "Điều cần giữ lại", t: "Ước lượng không để có con số đẹp, mà để loại nhanh những thiết kế quá to hoặc quá nhỏ." },
  ],
  book: {
    nums: [["10⁵ giây", "một ngày khi tính nhẩm (thật là 86.400), kết quả thấp hơn thật ~14%"], ["×4", "hệ số cao điểm trong ví dụ, giả định quan trọng nhất"], ["8,8 giờ", "thời gian chết mỗi năm của 99,9%"], ["53 phút", "thời gian chết mỗi năm của 99,99%"], ["~100 lần", "Redis qua mạng chậm hơn đọc RAM"]],
    ask: ["Bao nhiêu request mỗi giây, lúc đông nhất?", "Lưu bao nhiêu dữ liệu sau vài năm?", "Băng thông ra có phải chi phí chính không?", "Cần mấy máy, có cần cache hay shard không?", "Chỉ cần đúng bậc độ lớn, tính trong vài phút."],
    naive: [
      ["Thấy nhiều người dùng thì dựng to", "30 server chạy chưa tới 1% sức", "Tính QPS trước: hóa ra chỉ cần 2 máy"],
      ["Mua máy theo QPS trung bình", "Sập đúng giờ đông khách", "Nhân hệ số cao điểm, chỉ dùng 60% sức máy"],
      ["Tính chính xác từng số lẻ", "Chậm, dễ sai, mà giả định vốn đã sai số lớn hơn", "Làm tròn 1 chữ số, dùng lũy thừa của 10"],
      ["Chỉ đếm bản ghi, quên media", "80 MB mỗi ngày hóa ra 6,4 TB", "Tính riêng phần file, đưa sang object storage và CDN"],
      ["Mọi món 99,9% thì hệ thống 99,9%", "Nối tiếp ba món còn 99,84%", "Nhân độ sẵn sàng, thêm bản dự phòng độc lập"],
    ],
    flow: [
      ["Từ người dùng ra số máy", ["DAU × số lượt mỗi người = lượt mỗi ngày", "÷ 10⁵ = QPS trung bình", "× hệ số cao điểm = QPS cao điểm", "÷ (sức một máy × 0,6), làm tròn lên, tối thiểu 2"]],
      ["Từ lượt ghi ra dung lượng", ["Lượt ghi mỗi ngày × byte mỗi lượt", "× 365 × số năm", "× số bản sao"]],
      ["Từ lượt đọc ra băng thông và cache", ["QPS đọc × byte mỗi phản hồi = băng thông ra", "Lượt đọc mỗi ngày × byte × phần nóng (20%) = cache"]],
    ],
    why: [
      ["Làm tròn 1 ngày thành 10⁵ giây", "Chia nhẩm chỉ là trừ số mũ", "Kết quả thấp hơn thật khoảng 14%"],
      ["Dùng 60% sức máy", "Còn chỗ khi một máy chết hoặc tải vọt", "Mua nhiều máy hơn mức tối thiểu"],
      ["Tối thiểu 2 máy", "Một máy chết vẫn chạy", "Máy thứ hai rảnh phần lớn thời gian"],
      ["Cache 20% lượng đọc trong ngày", "Ước nhanh, không cần dữ liệu thật", "Thường cao hơn cần, vì chưa trừ phần đọc trùng"],
      ["Đo độ trễ thay vì học thuộc", "Đúng với máy của mình", "Phải tự chạy, kết quả mỗi máy mỗi khác"],
    ],
    fail: [["Hệ số cao điểm đoán thấp", "Thiếu máy đúng giờ đông; theo dõi tải thật rồi tính lại"], ["Dự phòng chung một máy vật lý", "Hỏng cùng lúc; tách máy, ổ điện, vùng"], ["Gọi mạng lần lượt trong vòng lặp", "200 lượt × 50 µs = 10 ms; gom thành một lượt"], ["Truy vấn không dùng được index", "Từ vài chục µs thành hàng chục ms; index phải khớp cách truy vấn"]],
    terms: [["DAU", "số người dùng hoạt động mỗi ngày"], ["QPS", "số request mỗi giây"], ["Hệ số cao điểm", "giờ đông nhất gấp mấy lần trung bình"], ["p50, p99", "mức mà 50% và 99% số lần gọi nhanh hơn"], ["Số 9", "cách gọi độ sẵn sàng: 99,9% là ba số 9"], ["Phần nóng", "phần dữ liệu nhỏ nhưng được đọc nhiều nhất"]],
    remember: ["Viết **giả định** ra trước, tính sau.", "Một ngày ≈ 10⁵ giây: 1 triệu lượt mỗi ngày ≈ 10 lượt mỗi giây.", "Mua máy theo **cao điểm**, không theo trung bình.", "Nhớ nhân số bản sao, và nhớ phần media.", "Nối tiếp làm yếu đi, dự phòng **độc lập** làm mạnh lên.", "Con số nào không đổi được quyết định thì không cần tính kỹ."],
    qa: [
      ["Một lần gọi Redis ~50 µs, trang gọi lần lượt 200 lần mất bao lâu? Giảm thế nào?", "Khoảng 10 ms. Gom khóa bằng MGET hoặc pipeline, gọi song song những việc không phụ thuộc nhau, hoặc giữ bản sao trong RAM của ứng dụng."],
      ["Sai lệch 14% do lấy một ngày bằng 10⁵ giây có đổi quyết định nào không?", "Hầu như không: 200 hay 231 QPS đều là một database. Chỉ cần để ý khi kết quả nằm sát ngưỡng, và nhớ rằng mình đang ước thấp."],
      ["Hai bản API chung một máy vật lý, công thức song song còn đúng không?", "Không. Công thức cần các bản hỏng độc lập. Chung máy thì độ sẵn sàng bị chặn bởi chính máy đó."],
      ["Khi nào ước lượng cache 20% là quá cao hoặc quá thấp?", "Quá cao khi nhiều người đọc cùng vài mục, vì phần trùng bị đếm nhiều lần. Quá thấp khi mỗi người đọc thứ khác nhau, không có phần nóng rõ rệt."],
      ["Vì sao băng thông ra lớn thì nghĩ tới CDN?", "Nhà cung cấp đám mây thường tính tiền dữ liệu đi ra. File tĩnh và media giống nhau với mọi người nên để CDN trả, máy gốc chỉ gửi vài lần."],
    ],
  },
};
