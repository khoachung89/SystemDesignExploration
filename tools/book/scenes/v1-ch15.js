const SCENE = {
  id: "v1-ch15", vol: 1, ch: 15, title: "File sync", vi: "Lưu trữ và đồng bộ file", folder: "vol1/ch15-file-sync",
  one: "Cắt file **theo nội dung**, đặt tên mỗi mảnh bằng chính mã băm của nó, chỉ gửi mảnh máy chủ chưa có; một **nhật ký thay đổi** giúp mọi máy đuổi kịp nhau.",
  search: "Step-by-step animation in Vietnamese of a file sync service like Dropbox: content-defined chunking, content-addressed blocks, a change log with long polling, and conflict copies. Shows why fixed blocks and last-write-wins fail.",
  comps: [
    { n: "Máy khách", k: "client", on: ["m1", "m2", "c", "m3", "m4"], role: "Cắt file, băm từng chunk, gửi chunk thiếu. Nhớ **cursor** và phiên bản đã thấy.", miss: "Nếu nó không cắt: sửa một chữ cũng phải gửi cả file." },
    { n: "API", k: "api", on: ["srv", "api", "a1", "a2"], role: "Trả lời thiếu chunk nào, ký link, kiểm phiên bản khi lưu, giữ các yêu cầu đang chờ tin.", miss: "Thiếu nó: không ai phân xử khi hai máy cùng sửa." },
    { n: "Kho block", k: "store", on: ["bs", "gs"], role: "Giữ byte, tên là SHA-256 của nội dung. **Tự băm lại** khi nhận.", miss: "Thiếu nó: byte phải nằm trong database hoặc chảy qua API." },
    { n: "PostgreSQL", k: "db", on: ["pg"], role: "Biết file nào, phiên bản nào, gồm những block nào. Giữ nhật ký `changes`.", miss: "Thiếu nó: chỉ còn một đống block không biết thuộc file nào." },
    { n: "Redis", k: "bell", on: ["rd"], role: "Đánh thức API đang giữ kết nối của người dùng. Chỉ là **chuông**, không giữ dữ liệu.", miss: "Thiếu nó: vẫn đúng, nhưng chậm tới 25 giây." },
    { n: "Bộ dọn rác", k: "worker", on: ["gc"], role: "Xóa block không còn phiên bản nào trỏ tới, sau một thời gian chờ.", miss: "Thiếu nó: kho chỉ có phình ra." },
  ],
  boards: {
    naive: { cols: 4, items: {
      m1: { k: "client", at: [1, 1], n: "Máy 1", v: "file 4 MB" }, m2: { k: "client", at: [1, 3], n: "Máy 2", v: "file 4 MB" },
      srv: { k: "api", at: [2, 1, 1, 3], n: "Máy chủ", sub: "giữ nguyên cả file", v: "bản đầu" },
      sent: { w: "bars", at: [3, 1, 2, 1], title: "Byte đã đi qua mạng", rows: [["sửa thật sự", 1, "0", "ok"], ["phải gửi", 1, "0", "off"]] },
      fl: { w: "table", at: [3, 2, 2, 2], title: "chung.txt trên máy chủ", cols: ["Nội dung", "Của ai"], rows: [["bản đầu", "cả hai máy"]] },
    } },
    cut: { cols: 2, items: {
      a: { w: "cells", at: [1, 1], title: "Cắt cố định: cứ 4 chữ một khối", rows: [{ l: "bản cũ", c: ["abcd", "efgh", "ijkl"] }, { l: "sau khi chèn X ở đầu", c: ["", "", "", ""] }] },
      b: { w: "cells", at: [2, 1], title: "Cắt theo nội dung: cắt sau chữ d và chữ h", rows: [{ l: "bản cũ", c: ["abcd", "efgh", "ijkl"] }, { l: "sau khi chèn X ở đầu", c: ["", "", ""] }] },
      r: { w: "bars", at: [1, 2, 2, 1], title: "Đo thật: chèn 1 byte vào đầu file 4 MB", rows: [["Khối cố định 64 KB", 100, "65 / 65 khối phải gửi lại", "bad"], ["Cắt theo nội dung", 2, "1 / 54 chunk phải gửi lại", "ok"]], hide: true },
    } },
    up: { cols: 4, items: {
      c: { k: "client", at: [1, 1, 1, 3], n: "Máy 1", sub: "bao-cao.bin" },
      api: { k: "api", at: [2, 1], n: "API", sub: "không nhận byte" }, bs: { k: "store", at: [3, 3], n: "Kho block" },
      pg: { w: "table", at: [3, 1, 2, 2], title: "PostgreSQL: bảng versions", cols: ["Phiên bản", "Gồm các block"], rows: [["v1", "3f, a7, c2"]] },
      f: { w: "cells", at: [4, 3], title: "Block trong kho", rows: [{ l: "tên là mã băm", c: ["3f", "a7", "c2"] }] },
    } },
    sync: { cols: 5, items: {
      m1: { k: "client", at: [1, 1], n: "Máy 1", v: "vừa sửa file" }, m2: { k: "client", at: [1, 3], n: "Máy 2", v: "cursor 41" },
      a1: { k: "api", at: [2, 1], n: "API 1" }, a2: { k: "api", at: [2, 3], n: "API 2" },
      rd: { k: "bell", at: [3, 3], n: "Redis", sub: "chuông báo" },
      pg: { w: "table", at: [3, 1, 3, 1], title: "PostgreSQL: nhật ký changes của An", cols: ["seq", "Việc", "File", "Bản"], rows: [["40", "put", "/anh.jpg", "v1"], ["41", "delete", "/cu.txt", "v3"]] },
      say: { w: "note", at: [4, 3, 2, 1], t: "Chuông có thể mất tiếng. **Nhật ký** thì không: hỏi lại từ cursor là thấy đủ.", c: "go", hide: true },
    } },
    war: { cols: 5, items: {
      m3: { k: "client", at: [1, 1], n: "Máy 3", v: "đã thấy v1" }, m4: { k: "client", at: [1, 3], n: "Máy 4", v: "đã thấy v1" },
      api: { k: "api", at: [2, 1, 1, 3], n: "API", sub: "so base_version" },
      pg: { w: "table", at: [3, 1, 3, 1], title: "File trên máy chủ", cols: ["Đường dẫn", "Bản", "Của"], rows: [["chung.txt", "v1", "chung"]] },
      f3: { w: "table", at: [3, 2, 3, 1], title: "Thư mục trên máy 3", rows: [["chung.txt", "bản v1"]] },
      f4: { w: "table", at: [3, 3, 3, 1], title: "Thư mục trên máy 4", rows: [["chung.txt", "bản v1"]] },
    } },
    gcb: { cols: 4, items: {
      c: { k: "client", at: [1, 1], n: "Máy 1", v: "đang tải lên" }, gc: { k: "worker", at: [1, 2], n: "Bộ dọn rác" },
      gs: { w: "table", at: [2, 1, 3, 2], title: "Block trong kho", cols: ["Block", "Phiên bản trỏ tới", "Tuổi", "Quyết định"], rows: [["3f", "v3, v4", "cũ", ""], ["a7", "không còn", "cũ", ""]] },
    } },
    end: { cols: 2, items: {
      l: { w: "table", at: [1, 1], title: "Ai giữ sự thật nào", cols: ["Thứ", "Nằm ở"], rows: [["byte của file", "kho block, tên = mã băm"], ["file gồm block nào", "bảng versions"], ["có gì mới", "bảng changes, theo seq"], ["đã xem tới đâu", "cursor trên từng máy"]] },
      n: { w: "note", at: [2, 1], t: "Không mất dữ liệu đứng trên mọi thứ: hai máy sửa cùng lúc thì **giữ cả hai bản**.", c: "ok" },
    } },
  },
  steps: [
    { p: 0, b: "naive", h: "Lưu ở máy này, thấy ở máy kia", t: "Người dùng chỉ muốn một thư mục giống nhau trên mọi máy, sau vài giây, và không bao giờ mất bản nào.", flows: [
      { f: "m1", to: "srv", m: "file 4 MB", c: "alt" }, { f: "srv", to: "m2", m: "file 4 MB", c: "alt" }] },

    { p: 1, b: "naive", h: "Ý đầu tiên: có sửa thì gửi lại cả file", t: "Dễ viết và chạy đúng. Nhưng thêm **một** byte cũng phải gửi 4 MB lên, rồi 4 MB xuống từng máy khác.", flows: [
      { f: "m1", to: "m1", m: "chèn 1 byte", c: "alt" },
      { f: "m1", to: "srv", m: "cả file 4 MB", n: 5, c: "bad", set: { sent: { rows: [["sửa thật sự", 1, "1 byte", "ok"], ["phải gửi", 50, "4 MB", "bad"]] } } },
      { f: "srv", to: "m2", m: "cả file 4 MB", n: 5, c: "bad", set: { sent: { rows: [["sửa thật sự", 1, "1 byte", "ok"], ["phải gửi", 100, "8 MB", "bad"]] } } }] },
    { p: 1, b: "naive", h: "Hai máy cùng sửa: người lưu sau xóa bài người trước", t: "Máy 2 mất mạng nên không biết máy 1 đã sửa. Có mạng lại, nó gửi bản của mình và đè lên.", set: { sent: { hide: true }, fl: { rows: [["bản đầu", "cả hai máy"]] } }, flows: [
      { f: "m1", to: "srv", m: "sửa của máy 1", c: "ok", set: { fl: { rows: [["sửa của máy 1", "máy 1"]] }, srv: { v: "bản của máy 1" } } },
      { f: "m2", to: "srv", m: "sửa của máy 2", c: "bad", note: "Máy chủ không hỏi gì, cứ ghi đè.", set: { fl: { rows: [["sửa của máy 1", "đã mất"], ["sửa của máy 2", "máy 2"]], hl: { 0: "off", 1: "bad" } }, srv: { v: "bản của máy 2", s: "hot" } } }] },
    { p: 1, b: "cut", h: "Cắt khối cố định cũng chưa cứu được", t: "Chia file thành khối bằng nhau rồi chỉ gửi khối đổi. Nhưng chèn một chữ ở đầu làm **mọi** khối sau lệch đi một chữ.", set: { a: { rows: [{ l: "bản cũ", c: ["abcd", "efgh", "ijkl"] }, { l: "sau khi chèn X ở đầu: cả 4 khối đều mới", c: [["Xabc", "bad"], ["defg", "bad"], ["hijk", "bad"], ["l", "bad"]] }] } } },

    { p: 2, b: "cut", h: "Hãy để nội dung quyết định chỗ cắt", t: "Chỗ cắt đi theo chữ đứng quanh nó, không theo vị trí. Chèn X thì chỉ mảnh đầu đổi. Thật ra luật cắt dựa trên mã băm của khoảng 32 byte gần nhất.", set: { b: { rows: [{ l: "bản cũ", c: ["abcd", "efgh", "ijkl"] }, { l: "sau khi chèn X ở đầu: chỉ 1 mảnh mới", c: [["Xabcd", "bad"], ["efgh", "ok"], ["ijkl", "ok"]] }] } } },
    { p: 2, b: "cut", h: "Kết quả đo: 1 mảnh thay vì cả file", t: "Mảnh trung bình khoảng 64 KB, tối thiểu 16 KB, tối đa 256 KB. Mảnh này gọi là **chunk**, khi nằm trong kho gọi là block.", set: { r: { hide: false } } },
    { p: 2, b: "up", h: "Hỏi trước khi gửi: bạn thiếu mảnh nào?", t: "Máy khách băm từng chunk rồi gửi danh sách mã băm. API hỏi kho và trả về mã còn thiếu, kèm link đã ký để ghi.", flows: [
      { f: "c", to: "c", m: "cắt và băm SHA-256", c: "alt" },
      { f: "c", to: "api", m: "e9, a7, c2", note: "Chỉ mã băm, chưa có byte nào." }, { f: "api", to: "bs", m: "có chưa?" }, { f: "bs", to: "api", m: "thiếu e9", c: "warn" },
      { f: "api", to: "c", m: "thiếu e9 + link", c: "ok", note: "Link ký cho đúng PUT, đúng block e9, hết hạn sau 15 phút." }] },
    { p: 2, b: "up", h: "Chỉ một chunk phải lên mạng", t: "Byte đi thẳng tới kho, không qua API. Kho **băm lại** những gì nhận được: khác tên thì từ chối, nên không ai ghi đè được block của người khác.", flows: [
      { f: "c", to: "bs", m: "PUT e9", c: "alt" }, { f: "bs", to: "bs", m: "băm lại, khớp", c: "ok" },
      { f: "bs", to: "f", m: "lưu e9", c: "alt", set: { f: { rows: [{ l: "tên là mã băm", c: ["3f", "a7", "c2", ["e9", "ok"]] }] } } }] },
    { p: 2, b: "up", h: "Lưu phiên bản là ghi một danh sách mã băm", t: "Khi mọi block đã nằm trong kho, máy khách mới xin lưu. Bản v2 dùng chung a7 và c2 với v1, chỉ thêm e9.", flows: [
      { f: "c", to: "api", m: "commit, base = 1", note: "`base_version`: phiên bản mình thấy trước khi sửa." }, { f: "api", to: "bs", m: "đủ block chưa?" },
      { f: "api", to: "pg", m: "INSERT v2", c: "ok", note: "File không bao giờ trỏ tới byte chưa có.", set: { pg: { rows: [["v1", "3f, a7, c2"], ["v2", "e9, a7, c2"]], hl: { 1: "ok" } } } }] },
    { p: 2, b: "sync", h: "Máy 2 hỏi một câu rồi ngồi chờ", t: "Máy 2 nhớ con số cuối đã xem, gọi là **cursor**. Chưa có gì mới thì API giữ yêu cầu lại tối đa 25 giây. Đó là long poll.", flows: [
      { f: "m2", to: "a2", m: "sau 41 có gì?" }, { f: "a2", to: "pg", m: "seq > 41" }, { f: "pg", to: "a2", m: "không có", c: "off", set: { a2: { v: "giữ yêu cầu của máy 2", s: "warn" } } }] },
    { p: 2, b: "sync", h: "Máy 1 lưu: phiên bản và nhật ký ghi cùng lúc", t: "Dòng 42 nằm trong **cùng giao dịch** với phiên bản mới, nên không thể có phiên bản mà thiếu dòng báo. Sau đó mới rung chuông.", flows: [
      { f: "m1", to: "a1", m: "commit" }, { f: "a1", to: "pg", m: "v2 + seq 42", c: "ok", set: { pg: { rows: [["40", "put", "/anh.jpg", "v1"], ["41", "delete", "/cu.txt", "v3"], ["42", "put", "/bao-cao.bin", "v2"]], hl: { 2: "ok" } } } },
      { f: "a1", to: "rd", m: "an có tin", note: "Chỉ mang tên người dùng, không mang nội dung." }] },
    { p: 2, b: "sync", h: "Chuông reo, máy 2 nhận tin ngay", t: "API 2 đọc lại nhật ký rồi trả lời yêu cầu đang giữ. Đo được **18 ms** từ lúc lưu tới lúc máy chờ nhận tin.", flows: [
      { f: "rd", to: "a2", m: "an có tin", c: "warn" }, { f: "a2", to: "pg", m: "seq > 41" }, { f: "pg", to: "a2", m: "42", c: "ok" },
      { f: "a2", to: "m2", m: "42: bao-cao.bin v2", c: "ok", set: { a2: { v: "", s: "" }, m2: { v: "tải v2, cursor 42", s: "good" } } }] },
    { p: 2, b: "war", h: "Hai máy cùng sửa khi một máy mất mạng", t: "Cả hai bắt đầu từ v1. Máy 3 còn mạng nên lưu trước. Máy 4 sửa trong lúc ngoại tuyến và không hay biết.", set: { m4: { s: "off", v: "mất mạng, đã sửa" }, f4: { rows: [["chung.txt", "sửa của máy 4"]], hl: { 0: "warn" } } }, flows: [
      { f: "m3", to: "api", m: "commit, base = 1", c: "ok", set: { m3: { v: "đã thấy v2" }, f3: { rows: [["chung.txt", "sửa của máy 3"]] } } },
      { f: "api", to: "pg", m: "1 = 1, lưu v2", c: "ok", set: { pg: { rows: [["chung.txt", "v2", "máy 3"]], hl: { 0: "ok" } } } }] },
    { p: 2, b: "war", h: "Phiên bản không khớp thì giữ cả hai", t: "Máy 4 có mạng lại và gửi `base = 1`, nhưng máy chủ đã ở v2. Bản của máy 4 được lưu thành **file mới**, không đè lên ai.", set: { m4: { s: "", v: "có mạng lại" } }, flows: [
      { f: "m4", to: "api", m: "commit, base = 1", c: "warn" },
      { f: "api", to: "pg", m: "1 khác 2", c: "warn", note: "Máy chủ khóa hàng file rồi mới so, nên hai lần lưu không chen nhau.", set: { pg: { rows: [["chung.txt", "v2", "máy 3"], ["chung (bản xung đột từ máy 4).txt", "v1", "máy 4"]], hl: { 1: "warn" } } } },
      { f: "api", to: "m4", m: "đổi tên bản của bạn", c: "warn", set: { m4: { v: "đã thấy v2" }, f4: { rows: [["chung.txt", "sửa của máy 3"], ["chung (bản xung đột từ máy 4).txt", "sửa của máy 4"]], hl: { 1: "ok" } } } },
      { f: "api", to: "m3", m: "có file mới", c: "ok", set: { f3: { rows: [["chung.txt", "sửa của máy 3"], ["chung (bản xung đột từ máy 4).txt", "sửa của máy 4"]], hl: { 1: "ok" } } } }] },

    { p: 3, b: "up", h: "Đứt mạng giữa lúc tải lên", t: "Cứ làm lại từ đầu, và việc làm lại gần như miễn phí: câu hỏi thiếu mảnh nào chỉ trả về những mảnh chưa kịp gửi.", set: { pg: { rows: [["v1", "3f, a7, c2"]], hl: {} } }, flows: [
      { f: "c", to: "bs", m: "PUT e9", c: "alt", set: { f: { rows: [{ l: "tên là mã băm", c: ["3f", "a7", "c2", ["e9", "ok"]] }] } } },
      { f: "c", to: "bs", m: "PUT 5d", x: true, c: "bad", note: "Mạng đứt. Chưa commit nên file vẫn là v1." },
      { f: "c", to: "api", m: "e9, 5d, c2", note: "Hỏi lại từ đầu." }, { f: "api", to: "c", m: "chỉ thiếu 5d", c: "ok" },
      { f: "c", to: "bs", m: "PUT 5d", c: "alt", set: { f: { rows: [{ l: "tên là mã băm", c: ["3f", "a7", "c2", "e9", ["5d", "ok"]] }] } } }] },
    { p: 3, b: "sync", h: "Redis chết: chậm hơn, không sai", t: "Không ai rung chuông. Yêu cầu của máy 2 hết hạn sau 25 giây, máy 2 hỏi lại, và nhật ký vẫn còn đó.", keep: ["say"], set: { say: { hide: false }, rd: { s: "down", v: "không trả lời" }, a2: { v: "giữ yêu cầu của máy 2", s: "warn" } }, flows: [
      { f: "a1", to: "pg", m: "v2 + seq 42", c: "ok", set: { pg: { rows: [["40", "put", "/anh.jpg", "v1"], ["41", "delete", "/cu.txt", "v3"], ["42", "put", "/bao-cao.bin", "v2"]], hl: { 2: "ok" } } } },
      { f: "a1", to: "rd", m: "an có tin", x: true, c: "bad" },
      { f: "a2", to: "pg", m: "hết 25 giây, đọc lại", c: "warn" }, { f: "a2", to: "m2", m: "42: bao-cao.bin v2", c: "ok", set: { a2: { v: "", s: "" }, m2: { v: "tải v2, cursor 42", s: "good" } } }] },
    { p: 3, b: "gcb", h: "Dọn rác nhầm block vừa tải lên thì sao?", t: "Block `e9` vừa lên mà file chưa kịp lưu, nên trông giống hệt rác. Bộ dọn chỉ xóa block **vừa không ai trỏ tới, vừa đủ già**.", flows: [
      { f: "c", to: "gs", m: "PUT e9", c: "alt", set: { gs: { rows: [["3f", "v3, v4", "cũ", ""], ["a7", "không còn", "cũ", ""], ["e9", "chưa có", "vừa lên", ""]], hl: { 2: "alt" } } } },
      { f: "gc", to: "gs", m: "1. liệt kê kho", note: "Liệt kê kho trước, đọc tham chiếu sau, để không lỡ block chen vào giữa." },
      { f: "gc", to: "gs", m: "2. xét từng block", c: "warn", set: { gs: { rows: [["3f", "v3, v4", "cũ", "giữ, còn dùng"], ["a7", "không còn", "cũ", "xóa"], ["e9", "chưa có", "vừa lên", "giữ, còn trẻ"]], hl: { 0: "ok", 1: "off", 2: "ok" } } } }] },

    { p: 4, b: "end", h: "Điều cần giữ lại", t: "Tách file thành hai thứ: byte không bao giờ đổi, và một danh sách nhỏ nói file gồm những byte nào." },
  ],
  book: {
    nums: [["1 / 54", "chunk phải gửi lại khi chèn 1 byte vào đầu file 4 MB (cắt cố định: 65 / 65)"], ["64 KB", "cỡ chunk trung bình, từ 16 tới 256 KB"], ["25 giây", "thời gian giữ một long poll"], ["18 ms", "từ lúc lưu tới lúc máy đang chờ nhận tin"], ["10 bản, 30 ngày", "số phiên bản giữ lại và hạn thùng rác"]],
    ask: ["Lưu ở máy A, vài giây sau thấy ở máy B.", "Sửa file lớn không phải tải lại cả file.", "Lấy lại được bản cũ và file đã xóa.", "Hai máy cùng sửa thì không bản nào mất.", "Trên hết: **không mất dữ liệu**."],
    naive: [
      ["Có sửa thì gửi cả file", "Đổi 1 byte tốn 4 MB cho mỗi máy", "Cắt chunk, chỉ gửi chunk máy chủ chưa có"],
      ["Cắt khối 64 KB cố định", "Chèn 1 byte ở đầu làm lệch mọi khối: 65 / 65 khối mới", "Cắt theo nội dung: 1 / 54"],
      ["Ai lưu sau thì thắng", "Bản lưu trước biến mất không lời báo", "So `base_version`, không khớp thì tạo bản xung đột"],
      ["Cứ vài giây hỏi máy chủ một lần", "15 triệu máy hỏi, gần như lần nào cũng không có gì", "Long poll: hỏi một lần, giữ tới khi có tin"],
      ["Đẩy tin thay đổi qua Redis là đủ", "Mất tin hoặc tắt máy là lỡ luôn", "Nhật ký có số thứ tự, Redis chỉ là chuông"],
    ],
    flow: [
      ["Tải lên", ["Cắt file, băm SHA-256 từng chunk", "Hỏi API thiếu chunk nào, nhận link ký 15 phút", "Gửi chunk thiếu thẳng tới kho, 4 luồng", "Commit danh sách băm kèm `base_version`", "Ghi phiên bản và dòng `changes` trong một giao dịch"]],
      ["Nhận thay đổi", ["Hỏi `changes` sau cursor, chờ tối đa 25 giây", "Redis đánh thức API đang giữ yêu cầu", "Đọc lại nhật ký, tải file mới", "Ghi nhớ cursor mới rồi hỏi tiếp"]],
      ["Xung đột", ["Khóa hàng file, so `base_version`", "Khác nhau thì lưu thành file có tên bản xung đột", "Máy gửi đổi tên file của mình, tải bản máy chủ về tên cũ"]],
    ],
    why: [
      ["Block đặt tên bằng mã băm", "Trùng nội dung chỉ lưu một lần, tự kiểm được hỏng", "Phải dọn rác; bỏ trùng giữa người dùng có thể lộ ai đã có file"],
      ["Tách metadata khỏi byte", "Metadata nhỏ và nhất quán, byte ở kho rẻ", "Hai kho phải khớp nhau, thứ tự ghi rất quan trọng"],
      ["Nhật ký thay đổi theo người dùng", "Tắt máy một tuần vẫn đuổi kịp", "Nhật ký dài dần"],
      ["Long poll thay vì hỏi định kỳ", "Rẻ khi không có gì mới, tin tới trong mili giây", "Mỗi máy giữ một kết nối mở"],
      ["Giữ cả hai bản khi xung đột", "Không bao giờ mất bài", "Người dùng phải tự gộp"],
    ],
    fail: [["Đứt mạng khi tải lên", "Hỏi lại, chỉ gửi chunk chưa có; file vẫn là bản cũ tới khi commit"], ["Redis chết", "Đồng bộ chậm tới 25 giây, không mất thay đổi"], ["Block gửi lên sai nội dung", "Kho băm lại, khác tên thì trả 400"], ["Máy tắt cả tuần", "Bật lên hỏi từ cursor cũ"], ["Hai bộ dọn rác chạy cùng lúc", "Khóa advisory: chỉ một bộ chạy"]],
    terms: [["CDC", "cắt theo nội dung: điểm cắt phụ thuộc byte xung quanh, không phụ thuộc vị trí"], ["Cursor", "số thứ tự cuối cùng một máy đã xử lý"], ["Long poll", "máy chủ giữ yêu cầu lại tới khi có tin hoặc hết hạn"], ["Content-addressed", "tên của dữ liệu là mã băm của chính nó"], ["Đánh dấu và quét", "tìm mọi thứ còn được trỏ tới, rồi xóa phần còn lại"]],
    remember: ["Cắt theo **nội dung**, không theo vị trí.", "Hỏi thiếu gì rồi mới gửi.", "Block lên kho trước, phiên bản ghi sau.", "Nhật ký là sự thật, thông báo chỉ là chuông.", "`base_version` không khớp thì giữ cả hai bản.", "Dọn rác phải có thời gian chờ."],
    qa: [
      ["Vì sao cắt theo nội dung vẫn cần cỡ tối thiểu và tối đa?", "Nội dung có thể sinh điểm cắt quá dày hoặc không có điểm nào. Tối thiểu tránh hàng nghìn mảnh vụn, tối đa tránh một mảnh bằng cả file."],
      ["Máy khách đọc phiên bản mới nhất ngay trước khi commit rồi gửi số đó thì sao?", "Kiểm tra luôn khớp, nên bản của người khác bị đè. `base_version` phải là bản đã thấy **trước khi sửa**."],
      ["Bỏ bước kho băm lại thì nguy hiểm gì?", "Người có link hợp lệ gửi nội dung sai dưới tên một mã băm. Mọi file chứa block đó, của mọi người, đều hỏng."],
      ["Long poll khác WebSocket ở đâu?", "Long poll là HTTP bình thường, một chiều, mỗi tin một lượt hỏi lại. WebSocket giữ đường hai chiều. Cả hai đều bị giới hạn bởi số kết nối mở, không phải CPU."],
      ["PostgreSQL chết thì sao?", "Không lưu được và không thấy thay đổi mới. File trên từng máy vẫn dùng được, có lại database thì đồng bộ tiếp từ cursor."],
    ],
  },
};
