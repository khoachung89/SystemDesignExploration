const SCENE = {
  id: "v2-ch09", vol: 2, ch: 9, title: "Object storage", vi: "Lưu trữ đối tượng", folder: "vol2/ch09-object-storage",
  one: "Cắt file thành chunk 4 MB, biến mỗi chunk thành **6 mảnh trên 6 máy** sao cho 4 mảnh bất kỳ là đủ dựng lại; database chỉ nhớ mảnh nào nằm ở đâu.",
  search: "Step-by-step animation in Vietnamese of an object store like S3: metadata split from data, 4 MB chunks, replication versus 4+2 erasure coding, append-only pack files, checksums and repair. Shows how data survives two dead nodes and silent corruption.",
  comps: [
    { n: "API", k: "api", on: ["srv", "api"], role: "Cắt byte thành chunk khi đang nhận, chọn node, tính mảnh chẵn lẻ, ghi metadata sau cùng.", miss: "Thiếu nó: client phải tự biết mảnh nào ở node nào." },
    { n: "Node dữ liệu", k: "store", on: ["d1", "d2", "d3", "d4", "d5", "d6", "nd"], role: "Ghi nối đuôi chunk vào **file pack**, kiểm CRC mỗi lần đọc.", miss: "Mất một node là chuyện thường ngày, thiết kế phải chịu được." },
    { n: "PostgreSQL", k: "db", on: ["pg"], role: "Giữ **metadata**: khóa, phiên bản, chunk và `placement` (mảnh nào ở node nào).", miss: "Thiếu nó: byte vẫn còn nhưng không ai biết ghép thế nào." },
    { n: "Vòng sửa", k: "worker", on: ["fix"], role: "Đọc lại chunk bị nghi, dựng bản hỏng từ bản tốt. Dọn chunk không ai trỏ tới.", miss: "Thiếu nó: hỏng hóc cộng dồn tới khi không cứu được." },
  ],
  boards: {
    naive: { cols: 4, items: {
      c: { k: "client", at: [1, 1, 1, 2], n: "Client", sub: "hoa.jpg, 20 MB" }, srv: { k: "api", at: [2, 1, 1, 2], n: "Máy chủ" },
      d1: { k: "store", at: [3, 1], n: "Ổ đĩa 1", v: "trống" }, d2: { k: "store", at: [3, 2], n: "Ổ đĩa 2", hide: true, v: "trống" }, d3: { k: "store", at: [4, 2], n: "Ổ đĩa 3", hide: true, v: "trống" },
      b: { w: "bars", at: [4, 1], title: "Đĩa tốn cho 20 MB", rows: [["một bản", 33, "20 MB", "go"]] },
    } },
    order: { cols: 4, items: {
      c: { k: "client", at: [1, 1], n: "Client" }, api: { k: "api", at: [2, 1], n: "API" },
      pg: { w: "table", at: [3, 1, 2, 1], title: "Database: file nằm ở đâu", cols: ["Khóa", "Chunk ở"], rows: [["(trống)", ""]] },
      nd: { k: "store", at: [3, 2], n: "Node dữ liệu", v: "trống" }, say: { w: "note", at: [4, 2], t: "Danh sách nói có file, mà mở ra thì không có byte nào.", c: "bad", hide: true },
    } },
    write: { cols: 3, items: {
      d1: { k: "store", at: [1, 1], n: "dn1" }, d2: { k: "store", at: [1, 2], n: "dn2" }, d3: { k: "store", at: [1, 3], n: "dn3" },
      api: { k: "api", at: [2, 1, 1, 2], n: "API", sub: "RAM chỉ giữ vài chunk", v: "chờ file" }, c: { k: "client", at: [2, 3], n: "Client", sub: "hoa.jpg, 20 MB" },
      d4: { k: "store", at: [3, 1], n: "dn4" }, d5: { k: "store", at: [3, 2], n: "dn5" }, d6: { k: "store", at: [3, 3], n: "dn6" },
    } },
    meta: { cols: 4, items: {
      c: { k: "client", at: [1, 1, 1, 2], n: "Client", v: "đang chờ" }, api: { k: "api", at: [2, 1, 1, 2], n: "API", v: "5 chunk đã ghi xong" },
      pg: { w: "table", at: [3, 1, 2, 1], title: "PostgreSQL: placement", cols: ["Chunk", "Mảnh 0 tới 5 nằm ở"], rows: [["(chưa có)", ""]] },
      ck: { w: "cells", at: [3, 2, 2, 1], title: "hoa.jpg nhìn từ bên ngoài", rows: [{ l: "chưa ai thấy file này", c: ["", "", "", "", ""] }] },
    } },
    math: { cols: 2, items: {
      s: { w: "cells", at: [1, 1], title: "Sáu mảnh trên sáu node", rows: [{ l: "4 mảnh dữ liệu: chính là dữ liệu gốc", c: ["3", "5", "2", "7"] }, { l: "2 mảnh chẵn lẻ: tính ra từ 4 mảnh trên", c: ["", ""] }] },
      k: { w: "code", at: [2, 1], title: "Phép tính, ví dụ bằng số nhỏ", t: "tổng thường  P = a + b + c + d\ntổng có hệ số Q = 1a + 2b + 3c + 4d" },
      say: { w: "note", at: [1, 2, 2, 1], t: "Hệ thống thật tính trên từng byte (Reed-Solomon), kết quả không tràn khỏi một byte. Ý tưởng thì y hệt: hai phương trình, tìm hai số bị mất.", c: "go" },
    } },
    cmp: { cols: 1, items: { tb: { w: "table", at: [1, 1], title: "Cùng chịu mất 2 node", cols: ["", "3 bản sao", "Mã xóa 4+2"], rows: [["20 MB chiếm", "60 MB (×3)", "30 MB (×1,5)"], ["Đọc bình thường", "hỏi 1 node", "hỏi 4 node"], ["Đọc 20 MB khi tắt 2 node", "114 ms", "281 ms, phải tính lại"], ["Ghi được khi có ít nhất", "2 bản trong 3", "5 mảnh trong 6"], ["Hợp với", "dữ liệu nóng, file nhỏ", "file lớn, ít đọc"]] } } },
    range: { cols: 4, items: {
      c: { k: "client", at: [1, 1], n: "Client", sub: "chỉ cần 100 byte" }, api: { k: "api", at: [2, 1], n: "API" },
      ck: { w: "cells", at: [3, 1, 2, 1], title: "5 chunk của file 20 MB", rows: [{ l: "tô màu là chunk phải đọc", c: [["0-4 MB", "off"], ["4-8", "off"], ["8-12", "off"], ["12-16", "off"], ["16-20", "off"]] }] },
    } },
    pack: { cols: 3, items: {
      nd: { k: "store", at: [2, 1], n: "Node dn1", v: "ghi nối đuôi" }, ix: { w: "table", at: [1, 1], title: "Chỉ mục trong bộ nhớ", cols: ["Chunk", "Nằm ở"], rows: [["A", "pack-1, đầu file"], ["B", "pack-1, sau A"]] },
      p: { w: "cells", at: [3, 1], title: "File pack trên đĩa", rows: [{ l: "pack-1", c: ["A", "B", "", "", ""] }, { l: "pack-2", c: ["", "", "", "", ""] }] },
    } },
    rot: { cols: 4, items: {
      c: { k: "client", at: [1, 1], n: "Client" }, api: { k: "api", at: [2, 1], n: "API", v: "" }, fix: { k: "worker", at: [2, 3], n: "Vòng sửa", sub: "chạy mỗi 3 giây" },
      d5: { k: "store", at: [3, 1], n: "dn5", sub: "bản sao thứ nhất", v: "CRC đúng" }, d2: { k: "store", at: [3, 2], n: "dn2", sub: "bản sao thứ hai", v: "CRC đúng" }, d1: { k: "store", at: [3, 3], n: "dn1", sub: "bản sao thứ ba", v: "CRC đúng" },
      say: { w: "note", at: [4, 1, 1, 3], t: "**CRC** là một số tính từ nội dung, cất cạnh dữ liệu. Tính lại mà khác là dữ liệu đã đổi.", c: "go" },
    } },
    end: { cols: 2, items: {
      l: { w: "bars", at: [1, 1], title: "Đĩa tốn cho 20 MB, đều chịu mất 2 node", rows: [["3 bản sao", 100, "60 MB", "warn"], ["Mã xóa 4+2", 50, "30 MB", "ok"], ["Dữ liệu gốc", 33, "20 MB", "off"]] },
      n: { w: "note", at: [2, 1], t: "**Byte trước, metadata sau.** Hỏng giữa chừng chỉ để lại rác, không để lại lời hứa suông.", c: "ok" },
    } },
  },
  steps: [
    { p: 0, b: "naive", h: "Cất file theo tên, đọc lại đúng từng byte", t: "Nghe như một ổ đĩa. Khác ở chỗ ổ đĩa và máy **chắc chắn** sẽ hỏng, còn file thì không được mất.", flows: [
      { f: "c", to: "srv", m: "PUT hoa.jpg", c: "alt" }, { f: "srv", to: "d1", m: "20 MB", c: "alt", set: { d1: { v: "hoa.jpg" } } }, { f: "srv", to: "c", m: "200", c: "ok" }] },

    { p: 1, b: "naive", h: "Ý đầu tiên: để file trên một máy", t: "Ghi vào thư mục là xong. Ổ hỏng một lần thì mọi file trên đó mất hẳn.", set: { d1: { v: "đã hỏng", s: "down" } }, flows: [
      { f: "c", to: "srv", m: "GET hoa.jpg" }, { f: "srv", to: "d1", m: "đọc", x: true, c: "bad" }, { f: "srv", to: "c", m: "mất rồi", c: "bad" }] },
    { p: 1, b: "naive", h: "Vậy chép nguyên ra ba máy", t: "Mất hai ổ vẫn còn một. Đúng, nhưng mỗi 20 MB tốn 60 MB đĩa, và cả kho lớn lên gấp ba.", reset: true, set: { d2: { hide: false }, d3: { hide: false } }, flows: [
      { f: "c", to: "srv", m: "PUT hoa.jpg", c: "alt" }, { f: "srv", to: "d1", m: "20 MB", c: "warn", set: { d1: { v: "hoa.jpg" } } }, { f: "srv", to: "d2", m: "20 MB", c: "warn", w: true, set: { d2: { v: "hoa.jpg" } } }, { f: "srv", to: "d3", m: "20 MB", c: "warn", w: true, set: { d3: { v: "hoa.jpg" }, b: { rows: [["ba bản", 100, "60 MB", "bad"]] } } }] },
    { p: 1, b: "order", h: "Ghi tên vào database trước cũng là cái bẫy", t: "Ghi sổ trước, ghi byte sau. Máy chết ở giữa thì database trỏ tới một thứ chưa từng tồn tại.", flows: [
      { f: "c", to: "api", m: "PUT hoa.jpg" }, { f: "api", to: "pg", m: "INSERT", c: "warn", set: { pg: { rows: [["hoa.jpg", "node dữ liệu"]], hl: { 0: "warn" } } } },
      { f: "api", to: "nd", m: "byte", x: true, c: "bad", note: "API chết đúng lúc này.", set: { api: { s: "down", v: "đã chết" }, pg: { hl: { 0: "bad" } }, say: { hide: false } } }] },

    { p: 2, b: "write", h: "Cắt file ngay khi byte đang chảy vào", t: "API gom đủ 4 MB thì đẩy đi, nên file 2 GB cũng chỉ chiếm vài chunk trong RAM. Mỗi chunk tự chọn node của nó.", flows: [
      { f: "c", to: "api", m: "4 MB đầu tiên", c: "alt", set: { api: { v: "chunk 0 trong RAM" } } },
      { f: "api", to: "api", m: "xếp hạng node", note: "Điểm = `sha1(chunk + node)`, lấy điểm cao nhất. Không cần bảng phân công." }] },
    { p: 2, b: "math", h: "Mã xóa: thêm hai mảnh tính ra từ bốn mảnh", t: "Chia chunk làm 4 mảnh dữ liệu, rồi tính thêm 2 mảnh **chẵn lẻ**. Sáu mảnh chỉ to gấp rưỡi bản gốc.", set: { s: { rows: [{ l: "4 mảnh dữ liệu: chính là dữ liệu gốc", c: ["3", "5", "2", "7"] }, { l: "2 mảnh chẵn lẻ: tính ra từ 4 mảnh trên", c: [["17", "alt"], ["47", "alt"]] }] }, k: { t: "P = 3 + 5 + 2 + 7 = 17\nQ = 1×3 + 2×5 + 3×2 + 4×7 = 47" } } },
    { p: 2, b: "math", h: "Mất hai mảnh bất kỳ vẫn tính lại được", t: "Hai node chết, mất số 5 và số 2. Bốn mảnh còn lại cho hai phương trình, giải ra đúng hai số đã mất.", set: { s: { rows: [{ l: "mất mảnh thứ 2 và thứ 3", c: ["3", ["b?", "bad"], ["c?", "bad"], "7"] }, { l: "2 mảnh chẵn lẻ còn nguyên", c: [["17", "alt"], ["47", "alt"]] }] }, k: { t: "b + c = 17 - 3 - 7 = 7\n2b + 3c = 47 - 3 - 28 = 16\nsuy ra c = 16 - 2×7 = 2, b = 5" } } },
    { p: 2, b: "write", h: "Sáu mảnh đi tới sáu máy cùng lúc", t: "Mỗi mảnh 1 MB. Node chỉ trả lời sau khi đã ghi chắc xuống đĩa. Đủ **5 trên 6** là coi như ghi được chunk.", set: { api: { v: "chunk 0 trong RAM" } }, flows: [
      { f: "api", to: "d1", m: "mảnh 0", c: "alt", set: { d1: { v: "mảnh 0" } } }, { f: "api", to: "d2", m: "mảnh 1", c: "alt", w: true, set: { d2: { v: "mảnh 1" } } }, { f: "api", to: "d3", m: "mảnh 2", c: "alt", w: true, set: { d3: { v: "mảnh 2" } } },
      { f: "api", to: "d4", m: "mảnh 3", c: "alt", w: true, set: { d4: { v: "mảnh 3" } } }, { f: "api", to: "d5", m: "chẵn lẻ 4", c: "alt", w: true, set: { d5: { v: "chẵn lẻ 4" } } }, { f: "api", to: "d6", m: "chẵn lẻ 5", c: "alt", w: true, set: { d6: { v: "chẵn lẻ 5" }, api: { v: "chunk 0 xong, tới chunk 1", s: "good" } } }] },
    { p: 2, b: "meta", h: "Metadata ghi sau cùng, trong một giao dịch", t: "Cả 5 chunk đã nằm trên node thì mới thêm dòng vào database. Chỉ từ lúc đó file mới tồn tại với mọi người.", flows: [
      { f: "api", to: "pg", m: "1 dòng file, 5 dòng chunk", c: "ok", note: "Thứ tự node của mỗi chunk một khác, đây là ví dụ.", set: { pg: { rows: [["0", "dn1, dn2, dn3, dn4, dn5, dn6"], ["1", "dn4, dn1, dn6, dn2, dn3, dn5"], ["2, 3, 4", "mỗi chunk một thứ tự"]], hl: { 0: "ok", 1: "ok", 2: "ok" } }, ck: { rows: [{ l: "hiện ra trọn vẹn", c: [["0", "ok"], ["1", "ok"], ["2", "ok"], ["3", "ok"], ["4", "ok"]] }] } } },
      { f: "api", to: "c", m: "200", c: "ok", set: { c: { v: "đã lưu xong", s: "good" } } }] },
    { p: 2, b: "cmp", h: "Rẻ một nửa, đổi lại đọc phức tạp hơn", t: "Hai cách chịu mất như nhau. Mã xóa tốn ít đĩa, nhưng đọc phải hỏi nhiều máy, và thiếu mảnh thì phải tính.", set: { tb: { hl: { 0: "ok" } } } },
    { p: 2, b: "range", h: "Đọc 100 byte thì chỉ chạm một chunk", t: "Client có thể xin một khoảng byte, gọi là Range. API tra metadata, thấy khoảng đó nằm trong chunk thứ ba.", flows: [
      { f: "c", to: "api", m: "100 byte ở giữa" }, { f: "api", to: "ck", m: "chỉ chunk 8-12 MB", set: { ck: { rows: [{ l: "tô màu là chunk phải đọc", c: [["0-4 MB", "off"], ["4-8", "off"], ["8-12", "ok"], ["12-16", "off"], ["16-20", "off"]] }] } } }, { f: "ck", to: "api", m: "chunk", c: "alt" }, { f: "api", to: "c", m: "đúng 100 byte", c: "ok" }] },
    { p: 2, b: "pack", h: "Trên node: gom nhiều chunk vào một file lớn", t: "Mười triệu chunk là mười triệu file thì hệ thống file kiệt sức. Node chỉ ghi nối vào cuối **file pack** và nhớ vị trí.", flows: [
      { f: "nd", to: "p", m: "ghi C", c: "alt", set: { p: { rows: [{ l: "pack-1", c: ["A", "B", ["C", "ok"], "", ""] }, { l: "pack-2", c: ["", "", "", "", ""] }] } } }, { f: "nd", to: "ix", m: "C ở đâu", set: { ix: { rows: [["A", "pack-1, đầu file"], ["B", "pack-1, sau A"], ["C", "pack-1, sau B"]], hl: { 2: "ok" } } } }] },
    { p: 2, b: "pack", h: "Xóa chỉ là ghi thêm một dấu, nén mới lấy lại chỗ", t: "Xóa B thì ghi **bia mộ** B vào cuối file; byte cũ thành rác. Lúc nén, node chép phần còn sống sang file mới rồi bỏ file cũ.", flows: [
      { f: "nd", to: "p", m: "bia mộ B", c: "warn", set: { p: { rows: [{ l: "pack-1", c: ["A", ["B rác", "bad"], "C", ["xóa B", "warn"], ""] }, { l: "pack-2", c: ["", "", "", "", ""] }] }, ix: { rows: [["A", "pack-1, đầu file"], ["B", "đã xóa"], ["C", "pack-1, sau B"]], hl: { 1: "off" } } } },
      { f: "nd", to: "p", m: "nén: chép A, C", c: "ok", note: "Đo thật: 62,6 MB rác trên 6 node về 0.", set: { p: { rows: [{ l: "pack-1 (đã xóa)", c: ["", "", "", "", ""] }, { l: "pack-2", c: [["A", "ok"], ["C", "ok"], "", "", ""] }] }, ix: { rows: [["A", "pack-2, đầu file"], ["C", "pack-2, sau A"]], hl: {} } } }] },

    { p: 3, b: "write", h: "Hai node chết, file vẫn đọc được", t: "dn1 và dn2 tắt, chunk 0 mất mảnh 0 và 1. API đọc thêm hai mảnh chẵn lẻ rồi tính ra phần thiếu. File 20 MB về đủ sau 281 ms.", set: { api: { v: "đọc chunk 0, thiếu 2 mảnh", s: "warn" }, d1: { s: "down", v: "tắt" }, d2: { s: "down", v: "tắt" }, d3: { v: "mảnh 2" }, d4: { v: "mảnh 3" }, d5: { v: "chẵn lẻ 4" }, d6: { v: "chẵn lẻ 5" } }, flows: [
      { f: "d3", to: "api", m: "mảnh 2", c: "alt" }, { f: "d4", to: "api", m: "mảnh 3", c: "alt", w: true }, { f: "d5", to: "api", m: "chẵn lẻ 4", c: "warn", note: "Thiếu mảnh dữ liệu nên mới cần tới chẵn lẻ." }, { f: "d6", to: "api", m: "chẵn lẻ 5", c: "warn", w: true },
      { f: "api", to: "api", m: "giải ra mảnh 0, 1", c: "ok", set: { api: { v: "chunk 0 đủ byte", s: "good" } } }, { f: "api", to: "c", m: "đúng từng byte", c: "ok" }] },
    { p: 3, b: "write", h: "Nhưng lúc đó không ghi thêm được bằng mã xóa", t: "Chỉ còn 4 node sống mà cần ít nhất 5 mảnh. API thà từ chối còn hơn nhận file rồi giữ mong manh.", set: { api: { v: "", s: "" }, c: { sub: "file mới" }, d3: { v: "sống" }, d4: { v: "sống" }, d5: { v: "sống" }, d6: { v: "sống" } }, flows: [
      { f: "c", to: "api", m: "PUT file mới" }, { f: "api", to: "d1", m: "mảnh", x: true, c: "bad" }, { f: "api", to: "d2", m: "mảnh", x: true, w: true, c: "bad", set: { api: { v: "chỉ 4 mảnh, cần 5", s: "hot" } } }, { f: "api", to: "c", m: "503", c: "bad", note: "Chỉ ghi được 4/6. Bucket 3 bản sao thì vẫn ghi được, vì cần 2 trên 3." }] },
    { p: 3, b: "rot", h: "Đĩa trả về byte sai mà không báo lỗi", t: "Bản trên dn5 hỏng âm thầm. Node tính lại CRC khi đọc, thấy lệch nên từ chối, và API lấy bản khác.", set: { d5: { v: "một byte đã đổi", s: "warn" } }, flows: [
      { f: "c", to: "api", m: "GET" }, { f: "api", to: "d5", m: "đọc bản 1" }, { f: "d5", to: "api", m: "CRC sai", c: "bad", set: { d5: { v: "CRC sai", s: "hot" }, api: { v: "ghi chunk vào sổ nghi" } } },
      { f: "api", to: "d2", m: "đọc bản 2" }, { f: "d2", to: "api", m: "CRC đúng", c: "ok" }, { f: "api", to: "c", m: "đúng từng byte", c: "ok" }] },
    { p: 3, b: "rot", h: "Vòng sửa chép bản tốt đè lên bản hỏng", t: "Khoảng 3 giây sau, dn5 lành lại. Bản hỏng mà không ai đọc tới thì chỉ lần **quét sâu**, tức là đọc hết mọi chunk, mới tìm ra.", flows: [
      { f: "api", to: "fix", m: "chunk bị nghi", c: "warn", set: { api: { v: "" } } }, { f: "d2", to: "fix", m: "bản tốt", c: "alt" }, { f: "fix", to: "d5", m: "ghi đè", c: "ok", set: { d5: { v: "CRC đúng", s: "good" } } }] },
    { p: 3, b: "order", h: "API chết giữa chừng chỉ để lại rác", t: "Byte ghi trước, tên ghi sau. Chết ở giữa thì có mảnh **mồ côi** không ai trỏ tới, còn database vẫn đúng. Lần dọn sẽ xóa mảnh lạ đã quá 10 phút.", set: { say: { hide: true } }, flows: [
      { f: "c", to: "api", m: "PUT hoa.jpg" }, { f: "api", to: "nd", m: "byte", c: "alt", set: { nd: { v: "chunk mồ côi", s: "warn" } } },
      { f: "api", to: "pg", m: "INSERT", x: true, c: "bad", note: "API chết. Client không nhận được 200 nên biết phải gửi lại.", set: { api: { s: "down", v: "đã chết" }, say: { hide: false, t: "Danh sách không hứa điều gì sai. Chỉ tốn ít chỗ cho tới lần dọn.", c: "ok" } } }] },

    { p: 4, b: "end", h: "Điều cần giữ lại", t: "Bền không phải là không hỏng, mà là hỏng thì **phát hiện được** và **dựng lại được** trước khi hỏng thêm." },
  ],
  book: {
    nums: [["×1,5 so với ×3", "đĩa tốn cho mã xóa 4+2 và cho 3 bản sao, cùng chịu mất 2 node"], ["4 MB", "một chunk; mã xóa chia nó thành 6 mảnh 1 MB"], ["5 / 6 và 2 / 3", "số mảnh, số bản tối thiểu để tính là ghi được"], ["281 so với 114 ms", "đọc 20 MB khi tắt 2 node: mã xóa và 3 bản sao"], ["3 giây", "nhịp của vòng sửa chunk bị nghi"]],
    ask: ["Ghi và đọc file theo khóa, cỡ từ 1 KB tới nhiều GB.", "Chịu được mất 2 node mà không mất dữ liệu.", "Phát hiện và sửa dữ liệu hỏng âm thầm.", "Liệt kê như thư mục, giữ phiên bản, tải nhiều phần, chia sẻ bằng link có hạn."],
    naive: [
      ["File nằm trên một ổ đĩa", "Ổ hỏng là mất hết", "Rải mảnh lên 6 node"],
      ["Chép nguyên ba bản", "Tốn gấp ba đĩa", "Mã xóa 4+2: gấp rưỡi, cùng độ bền"],
      ["Ghi database trước, byte sau", "Chết ở giữa: tên có mà byte không", "Byte trước, metadata sau cùng"],
      ["Mỗi chunk một file trên đĩa", "10 triệu file, tốn inode, liệt kê chậm", "Nối đuôi vào file pack, chỉ mục trong bộ nhớ"],
      ["Tin rằng đĩa trả đúng byte", "Hỏng âm thầm nhiều năm mới biết", "CRC mỗi lần đọc, thêm quét sâu đọc hết mọi chunk"],
    ],
    flow: [
      ["Ghi", ["Đọc dòng byte, đủ 4 MB thì cắt một chunk", "Xếp hạng node bằng rendezvous hash", "Gửi 3 bản hoặc 6 mảnh song song, node `fsync` rồi trả lời", "Đủ số tối thiểu thì sang chunk kế", "Một giao dịch ghi dòng file và các dòng chunk"]],
      ["Đọc", ["Tra metadata, chọn chunk chồng lên khoảng cần", "Đọc 1 bản hoặc 4 mảnh dữ liệu, node kiểm CRC", "Thiếu thì đọc bản khác hoặc mảnh chẵn lẻ, rồi tính lại", "Ghi chunk vào danh sách bị nghi"]],
      ["Xóa", ["Đổi metadata và thêm vào `gc_queue` trong một giao dịch", "Vòng dọn mỗi 5 giây xóa trên node, tức là ghi bia mộ", "Nén file pack để lấy lại chỗ"]],
    ],
    why: [
      ["Tách metadata khỏi dữ liệu", "Mỗi bên dùng kho hợp với nó", "Phải giữ hai bên khớp nhau"],
      ["Mã xóa 4+2", "Một nửa chỗ so với 3 bản sao", "Đọc 4 node, thiếu mảnh phải tính, cần 5 node sống để ghi"],
      ["3 bản sao cho dữ liệu nóng", "Đọc một node là xong, sửa chỉ là chép", "Đĩa gấp ba"],
      ["File pack nối đuôi", "Ghi tuần tự, ít file", "Phải nén; lúc nén node ở đây chặn ghi"],
      ["Rendezvous hash", "Thêm node chỉ dời chunk mà node mới thắng", "Mỗi lần chọn phải tính điểm mọi node"],
    ],
    fail: [["Hai node chết", "Mã xóa dựng lại từ 4 mảnh còn lại; 3 bản sao đọc bản thứ ba"], ["Ba node chết", "Mã xóa trả 503, chỉ còn 3/4 mảnh cần có"], ["Còn 4 node khi ghi", "Mã xóa trả 503; 3 bản sao vẫn ghi được"], ["Byte hỏng âm thầm", "CRC sai: đọc bản khác, vòng sửa ghi lại trong khoảng 3 giây"], ["API chết khi đang ghi", "Chỉ còn mảnh mồ côi, bị dọn khi đã quá 10 phút"], ["Node chết hẳn", "Bản sao được dời sang node khác; mã xóa cần có node trống ngoài 6 node đang giữ"]],
    terms: [["Mã xóa (erasure coding)", "thêm mảnh tính ra từ dữ liệu, để mất vài mảnh vẫn dựng lại được"], ["Placement", "danh sách node giữ từng mảnh của một chunk"], ["Bit rot", "dữ liệu tự hỏng trên đĩa mà không có lỗi nào"], ["Bia mộ", "bản ghi nói rằng một chunk đã bị xóa"], ["Dấu xóa", "phiên bản đặc biệt làm khóa trông như đã xóa, bản cũ vẫn còn"], ["Rendezvous hash", "mỗi node có một điểm cho mỗi chunk, điểm cao nhất thì giữ"]],
    remember: ["Byte trước, metadata **sau cùng**.", "4+2: bất kỳ 4 trong 6 mảnh là đủ.", "Mã xóa đổi đĩa lấy CPU và số lần gọi mạng.", "Xóa là đánh dấu, nén mới lấy lại chỗ.", "Không kiểm CRC thì không biết mình đã mất dữ liệu.", "Thư mục không có thật: khóa chỉ là một chuỗi."],
    qa: [
      ["Mã xóa 6+3 chịu mất mấy node, tốn bao nhiêu, cần mấy node để ghi?", "Mất 3 node, tốn 9/6 = 1,5 lần. Theo cách tính k+1 ở đây thì cần ít nhất 7 node sống."],
      ["Vì sao chunk bị nghi phải đọc hết, còn quét nhanh chỉ hỏi có hay không?", "Bản hỏng vẫn đang tồn tại nên câu hỏi có không sẽ luôn trả lời có. Đọc hết thì đắt, chỉ đáng cho chunk đã có dấu hiệu."],
      ["Dọn mồ côi mà không đợi 10 phút thì sao?", "Sẽ xóa nhầm chunk của lượt ghi đang chạy: byte đã trên node nhưng metadata chưa kịp ghi."],
      ["File 1 KB và file 1 GB chậm ở đâu?", "1 KB: số vòng gọi mạng, `fsync` và một giao dịch metadata. 1 GB: băng thông mạng và đĩa cho khoảng 256 chunk."],
      ["Link ký sẵn có thu hồi trước hạn được không?", "Không, vì máy chủ không lưu link nào. Muốn thu hồi thì phải lưu danh sách link hoặc đổi khóa ký, đổi khóa thì hỏng mọi link khác."],
    ],
  },
};
