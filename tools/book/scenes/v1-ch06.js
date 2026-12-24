const SCENE = {
  id: "v1-ch06", vol: 1, ch: 6, title: "Key-value store", vi: "Kho key-value phân tán", folder: "vol1/ch06-key-value-store",
  one: "Mỗi key nằm ở **3 node ngang hàng**; ghi chờ 2 nơi, đọc hỏi 2 nơi nên luôn gặp nhau. Node chết thì có node giữ hộ, dữ liệu lệch thì tự khớp lại.",
  search: "Step-by-step animation in Vietnamese of a Dynamo-style distributed key-value store: quorum reads and writes, vector clocks, sloppy quorum with hinted handoff, gossip, read repair, Merkle tree anti-entropy and LSM storage.",
  comps: [
    { n: "Coordinator", k: "api", on: ["co"], role: "Node **nào nhận request thì làm vai này**: tính ra 3 node phụ trách, gửi đi, đếm đủ số rồi trả lời.", miss: "Nếu chỉ một máy cố định làm vai này, nó là điểm chết của cả cụm." },
    { n: "Node bản sao", k: "store", on: ["n1", "n2", "n3", "n4", "r1", "r2", "m"], role: "Giữ dữ liệu của key mình phụ trách, so phiên bản khi nhận ghi.", miss: "Một bản duy nhất thì máy hỏng là mất dữ liệu." },
    { n: "Phiên bản", k: "file", on: ["v0", "v1", "v2", "v3"], role: "Giá trị kèm **vector clock**: node nào đã nhận ghi mấy lần.", miss: "Thiếu nó: không phân biệt được bản mới hơn với hai bản song song." },
    { n: "Node giữ hộ", k: "store", on: ["st"], role: "Nhận thay node đang chết, để riêng với ghi chú của ai, trả lại khi chủ sống dậy.", miss: "Thiếu nó: vài node chết là không ghi được." },
    { n: "WAL", k: "file", on: ["wal"], role: "File nhật ký, ghi nối đuôi **trước** khi trả lời.", miss: "Thiếu nó: node bị tắt ngang là mất những gì còn trong RAM." },
    { n: "Memtable", k: "cache", on: ["mem"], role: "Bảng trong RAM nhận mọi lần ghi mới.", miss: "Thiếu nó: mỗi lần ghi phải sửa file ở vị trí ngẫu nhiên." },
  ],
  boards: {
    one: { cols: 3, items: {
      c: { k: "client", at: [1, 1, 1, 2], n: "Client" }, m: { k: "store", at: [2, 1, 1, 2], n: "1 máy", sub: "HashMap và file log", v: "trống" },
      ask: { w: "note", at: [3, 1, 1, 2], t: "Rất nhanh, rất đơn giản. Cho tới khi máy này đầy, hoặc chết.", c: "go" },
    } },
    lead: { cols: 4, items: {
      c: { k: "client", at: [1, 1, 1, 2], n: "Client" }, m: { k: "store", at: [2, 1, 1, 2], n: "Máy chính", sub: "nơi duy nhất nhận ghi", v: "apple" },
      r1: { k: "store", at: [3, 1], n: "Bản sao 1", v: "apple" }, r2: { k: "store", at: [3, 2], n: "Bản sao 2", v: "apple" },
      say: { w: "note", at: [4, 1, 1, 2], t: "Khách đã thấy OK, nhưng **banana** đã mất, và không ai nhận ghi nữa.", c: "bad", hide: true },
    } },
    clk: { cols: 3, items: {
      p1: { k: "phone", at: [1, 1], n: "Điện thoại", sub: "ghi trước" }, p2: { k: "client", at: [1, 2], n: "Máy tính", sub: "ghi sau" },
      n1: { k: "store", at: [2, 1], n: "node-1", sub: "đồng hồ đúng" }, n2: { k: "store", at: [2, 2], n: "node-2", sub: "đồng hồ chậm 5 giây" },
      say: { w: "table", at: [3, 1, 1, 2], title: "Khi hai bên gặp lại nhau", cols: ["Giờ ghi", "Giỏ hàng"], rows: [["?", "?"], ["?", "?"]] },
    } },
    ring: { cols: 3, items: {
      rg: { w: "ring", at: [1, 1, 2, 2], title: "Vòng băm, 5 node (vẽ bớt điểm)", nodes: [{ t: "n4", a: 105 }, { t: "n4", a: 135 }, { t: "n1", a: 170 }, { t: "n2", a: 215 }, { t: "n3", a: 260, c: "off" }, { t: "n5", a: 305, c: "off" }, { t: "n3", a: 350, c: "off" }, { t: "n5", a: 35, c: "off" }], keys: [{ t: "key", a: 78 }] },
      pl: { w: "cells", at: [3, 1], title: "Danh sách phụ trách cart:alice", rows: [{ l: "3 node khác nhau", c: ["", "", ""] }] },
      say: { w: "note", at: [3, 2], t: "Mọi node đều biết vòng này, nên **node nào** nhận request cũng tự tính ra được.", c: "go" },
    } },
    quo: { cols: 4, items: {
      c: { k: "client", at: [1, 1, 1, 3], n: "Client" }, co: { k: "api", at: [2, 1, 1, 3], n: "node-3", sub: "coordinator lần này" },
      n4: { k: "store", at: [3, 1], n: "node-4", v: "{node-3:1} apple" }, n1: { k: "store", at: [3, 2], n: "node-1", v: "{node-3:1} apple" }, n2: { k: "store", at: [3, 3], n: "node-2", v: "{node-3:1} apple" },
      ak: { w: "cells", at: [4, 1, 1, 3], title: "Coordinator đang đếm", rows: [{ l: "cần 2, đã có 0", c: ["", ""] }] },
    } },
    over: { cols: 2, items: {
      ov: { w: "cells", at: [1, 1], title: "N = 3, W = 2, R = 2", rows: [{ l: "Ghi đã tới", c: [["node-4", "ok"], ["node-1", "ok"], ""] }, { l: "Đọc hỏi được", c: ["", "", ""] }] },
      say: { w: "note", at: [2, 1], t: "Có 3 node, chọn 2 rồi lại chọn 2: **không thể không trùng**.", c: "go" },
      tb: { w: "table", at: [1, 2, 2, 1], title: "Chỉnh theo từng request", cols: ["Chọn", "Được gì", "Mất gì"], rows: [["W=2, R=2", "đọc gặp bản mới nhất", "chờ 2 nơi cho cả ghi và đọc"], ["W=1, R=3", "ghi rất nhanh", "đọc phải chờ đủ cả 3"], ["W=3, R=1", "đọc rất nhanh", "một node chết là ghi thất bại"], ["W=1, R=1", "nhanh nhất", "có lúc đọc phải bản cũ"]] },
    } },
    fork: { cols: 4, items: {
      v0: { k: "file", at: [1, 1, 1, 2], n: "{node-1:2}", sub: "apple, banana" },
      v1: { k: "file", at: [2, 1], n: "?", hide: true }, v2: { k: "file", at: [2, 2], n: "?", hide: true }, v3: { k: "file", at: [3, 1, 1, 2], n: "?", hide: true },
      say: { w: "note", at: [4, 1, 1, 2], t: "Mạng đứt: node-1 và node-2 không thấy nhau, nhưng **cả hai vẫn nhận ghi**.", c: "warn" },
    } },
    lsm: { cols: 4, items: {
      n1: { k: "store", at: [1, 1, 1, 2], n: "Trong node-1" }, wal: { k: "file", at: [2, 1], n: "WAL", sub: "trên đĩa, ghi nối đuôi", v: "49 dòng" }, mem: { k: "cache", at: [2, 2], n: "Memtable", sub: "trong RAM", v: "49 / 50 key" },
      ss: { w: "cells", at: [3, 1, 2, 2], title: "Các SSTable trên đĩa", rows: [{ l: "bảng 2", c: [["a", "off"], ["g", "off"], ["m", "off"]] }, { l: "bảng 1", c: [["b", "off"], ["k", "off"], ["z", "off"]] }] },
    } },
    gos: { cols: 4, items: {
      n1: { k: "store", at: [1, 1], n: "node-1", v: "nhịp 81" }, n2: { k: "store", at: [1, 2], n: "node-2", v: "nhịp 80" }, n3: { k: "store", at: [2, 1, 1, 2], n: "node-3", v: "nhịp 79" },
      tb: { w: "table", at: [3, 1, 2, 2], title: "Bảng thành viên ở node-3", cols: ["Node", "Nhịp", "Tăng lần cuối"], rows: [["node-1", "80", "1 giây trước"], ["node-2", "79", "1 giây trước"]] },
    } },
    hint: { cols: 4, items: {
      c: { k: "client", at: [1, 1, 1, 3], n: "Client" }, co: { k: "api", at: [2, 1, 1, 3], n: "node-1", sub: "coordinator, cũng giữ 1 bản" },
      n4: { k: "store", at: [3, 1], n: "node-4", v: "bản cũ" }, st: { k: "store", at: [3, 3], n: "node-3", sub: "không phụ trách key này", v: "ngăn giữ hộ: trống" },
      n2: { k: "store", at: [4, 3], n: "node-2", s: "down", v: "đang chết" },
      ak: { w: "cells", at: [4, 1, 1, 2], title: "Ghi cần W = 2", rows: [{ l: "đã nhận", c: ["", ""] }] },
    } },
    mk: { cols: 4, items: {
      ta: { w: "tree", at: [1, 1, 2, 1], title: "Cây băm ở node-1", nodes: [{ id: "r", t: "gốc 7f" }, { id: "l", p: "r", t: "3a" }, { id: "q", p: "r", t: "c4" }, { id: "a", p: "l", t: "0..15" }, { id: "b", p: "l", t: "16..31" }, { id: "c", p: "q", t: "32..47" }, { id: "d", p: "q", t: "48..63" }] },
      tb: { w: "tree", at: [3, 1, 2, 1], title: "Cây băm ở node-5", nodes: [{ id: "r", t: "gốc e2" }, { id: "l", p: "r", t: "3a" }, { id: "q", p: "r", t: "91" }, { id: "a", p: "l", t: "0..15" }, { id: "b", p: "l", t: "16..31" }, { id: "c", p: "q", t: "32..47" }, { id: "d", p: "q", t: "48..63" }] },
      say: { w: "note", at: [3, 2, 2, 1], t: "Mỗi lá là mã băm của một nhóm key. Hai cây giống nhau ở gốc thì **mọi key** đều giống nhau.", c: "go" },
    } },
    end: { cols: 1, items: {
      tb: { w: "table", at: [1, 1], title: "Lo chuyện gì thì dùng gì", cols: ["Chuyện có thể xảy ra", "Cơ chế", "Nhớ một câu"], rows: [["Dữ liệu quá một máy", "Vòng băm", "node nào cũng tự tính được chủ"], ["Đọc phải bản cũ", "Quorum", "R + W > N thì luôn giao nhau"], ["Hai người ghi cùng lúc", "Vector clock", "giữ cả hai, ứng dụng gộp"], ["Node chết một lúc", "Giữ hộ", "ghi vẫn đủ số, trả lại sau"], ["Bản sao lệch nhau", "Read repair, cây Merkle", "sửa lúc đọc, và quét định kỳ"], ["Node bị tắt ngang", "WAL", "ghi nhật ký trước, trả lời sau"]] },
    } },
  },
  steps: [
    { p: 0, b: "one", h: "Trên một máy, việc này quá dễ", t: "Một HashMap trong RAM và một file log. Ghi `cart:alice = apple`, đọc lại, xong.", flows: [
      { f: "c", to: "m", m: "PUT cart:alice = apple", set: { m: { v: "apple" } } }, { f: "m", to: "c", m: "OK", c: "ok" }] },
    { p: 0, b: "one", h: "Khó là khi máy nào cũng có thể chết", t: "Cần nhiều máy để chứa hết, nhiều bản sao để không mất, và vẫn phải nhận ghi khi vài máy đang hỏng.", flows: [
      { f: "m", to: "m", m: "hỏng đĩa", c: "bad", set: { m: { s: "down", v: "mất hết" } } }, { f: "c", to: "m", m: "GET", x: true, c: "bad", set: { ask: { t: "Mục tiêu: **luôn ghi được**, không máy nào là không thể thiếu, dữ liệu tự khớp lại.", c: "warn" } } }] },

    { p: 1, b: "lead", h: "Ý đầu tiên: một máy chính, chép dần sang máy phụ", t: "Máy chính trả lời ngay rồi mới chép. Nó chết đúng lúc chưa kịp chép thì lần ghi vừa báo OK biến mất.", flows: [
      { f: "c", to: "m", m: "thêm banana", set: { m: { v: "apple, banana" } } }, { f: "m", to: "c", m: "OK", c: "ok" },
      { f: "m", to: "r1", m: "chép", x: true, c: "bad", note: "Máy chính chết trước khi gói này tới nơi.", set: { m: { s: "down", v: "chết" } } }, { f: "c", to: "m", m: "thêm cherry", x: true, c: "bad", set: { say: { hide: false } } }] },
    { p: 1, b: "lead", reset: true, h: "Vậy chờ mọi bản sao xác nhận rồi mới trả lời?", t: "Không mất dữ liệu nữa. Nhưng càng nhiều bản sao thì càng dễ có một máy đang chết, và chỉ một máy chết là không ghi được.", set: { r2: { s: "down", v: "đang chết" } }, flows: [
      { f: "c", to: "m", m: "thêm banana" }, { f: "m", to: "r1", m: "chép" }, { f: "m", to: "r2", m: "chép", x: true, w: true, c: "bad" }, { f: "r1", to: "m", m: "xong", c: "ok" },
      { f: "m", to: "c", m: "lỗi, chưa đủ 3", c: "bad", set: { say: { hide: false, t: "Thêm bản sao để bền hơn, hóa ra lại **dễ ngừng** hơn." } } }] },
    { p: 1, b: "clk", h: "Cho nhiều máy cùng nhận ghi, bản có giờ muộn hơn thắng?", t: "Mạng giữa hai node đang đứt. Lần ghi sau rơi vào máy có đồng hồ chậm, nên mang giờ sớm hơn và bị vứt đi.", flows: [
      { f: "p1", to: "n1", m: "thêm cherry", set: { n1: { v: "apple, cherry" }, say: { rows: [["10:00:05", "apple, cherry"], ["?", "?"]] } } },
      { f: "p2", to: "n2", m: "thêm durian", note: "Thật ra là 10:00:07, nhưng máy này ghi 10:00:02.", set: { n2: { v: "apple, durian" }, say: { rows: [["10:00:05", "apple, cherry"], ["10:00:02", "apple, durian"]] } } },
      { f: "n2", to: "say", m: "nối lại mạng, so giờ", c: "bad", set: { n2: { v: "durian bị mất", s: "warn" }, say: { rows: [["10:00:05", "apple, cherry (giữ)"], ["10:00:02", "apple, durian (vứt)"]], hl: { 0: "ok", 1: "bad" } } } }] },

    { p: 2, b: "ring", h: "Mỗi key có 3 node phụ trách, không ai là sếp", t: "Từ vị trí của key đi theo chiều kim đồng hồ, lấy 3 node **khác nhau** đầu tiên. Gặp lại node-4 thì bỏ qua.", flows: [
      { f: "rg", to: "pl", m: "node-4", set: { rg: { arcs: [{ a: 78, b: 105 }] }, pl: { rows: [{ l: "3 node khác nhau", c: ["node-4", "", ""] }] } } },
      { f: "rg", to: "pl", m: "node-1", set: { rg: { arcs: [{ a: 78, b: 105 }, { a: 105, b: 135, c: "warn" }, { a: 135, b: 170 }] }, pl: { rows: [{ l: "3 node khác nhau", c: ["node-4", "node-1", ""] }] } } },
      { f: "rg", to: "pl", m: "node-2", set: { rg: { arcs: [{ a: 78, b: 105 }, { a: 105, b: 135, c: "warn" }, { a: 135, b: 215 }] }, pl: { rows: [{ l: "3 node khác nhau", c: ["node-4", "node-1", "node-2"] }] } } }] },
    { p: 2, b: "quo", h: "Ghi: gửi cả 3, chờ 2", t: "Client gọi node nào cũng được, node đó làm coordinator. Đủ 2 xác nhận (W = 2) là trả lời, không chờ máy chậm nhất.", flows: [
      { f: "c", to: "co", m: "PUT apple,banana" }, { f: "co", to: "n4", m: "/internal/put", c: "alt", set: { n4: { v: "{node-3:2} apple,banana", s: "good" } } }, { f: "co", to: "n1", m: "/internal/put", c: "alt", w: true, set: { n1: { v: "{node-3:2} apple,banana", s: "good" } } },
      { f: "n4", to: "co", m: "ok", c: "ok", set: { ak: { rows: [{ l: "cần 2, đã có 1", c: [["node-4", "ok"], ""] }] } } }, { f: "n1", to: "co", m: "ok", c: "ok", set: { ak: { rows: [{ l: "cần 2, đủ rồi", c: [["node-4", "ok"], ["node-1", "ok"]] }] } } },
      { f: "co", to: "c", m: "200", c: "ok" }, { f: "co", to: "n2", m: "vẫn đang đi", c: "warn", note: "Gửi cùng lúc với hai node kia nhưng mạng chậm. Không ai phải chờ nó.", set: { n2: { v: "chưa nhận, còn bản cũ", s: "warn" } } }] },
    { p: 2, b: "quo", h: "Đọc: hỏi cả 3, chờ 2, lấy bản mới nhất", t: "node-2 trả bản cũ, node-4 trả bản mới. Coordinator so phiên bản và chọn đúng, dù có một bản sao đang lạc hậu.", set: { n2: { v: "{node-3:1} apple" }, ak: { title: "Coordinator gộp câu trả lời", rows: [{ l: "cần 2, đã có 0", c: ["", ""] }] } }, flows: [
      { f: "c", to: "co", m: "GET cart:alice" }, { f: "co", to: "n4", m: "/internal/get" }, { f: "co", to: "n2", m: "/internal/get", w: true, note: "Cũng hỏi node-1, nhưng nó trả lời sau." },
      { f: "n2", to: "co", m: "{node-3:1}", c: "warn", set: { ak: { rows: [{ l: "cần 2, đã có 1", c: [["{node-3:1}", "warn"], ""] }] } } }, { f: "n4", to: "co", m: "{node-3:2}", c: "ok", set: { ak: { rows: [{ l: "2 lớn hơn 1: chọn bản này", c: [["{node-3:1}", "off"], ["{node-3:2}", "ok"]] }] } } },
      { f: "co", to: "c", m: "apple,banana", c: "ok", note: "Kèm context là vector clock, để lần ghi sau gửi lại." }] },
    { p: 2, b: "over", h: "Vì sao luôn gặp bản mới: R + W > N", t: "Lần ghi đã nằm ở 2 trong 3 node. Đọc 2 node bất kỳ thì ít nhất một node nằm trong cả hai nhóm.", flows: [
      { f: "ov", to: "ov", m: "đọc node-1, node-2", c: "ok", set: { ov: { rows: [{ l: "Ghi đã tới", c: [["node-4", "ok"], ["node-1", "alt"], ""] }, { l: "Đọc hỏi được", c: ["", ["node-1", "alt"], ["node-2", "go"]] }] }, say: { t: "**node-1** nằm trong cả hai nhóm, nên đọc chắc chắn thấy bản mới.", c: "ok" }, tb: { hl: { 0: "ok" } } } }] },
    { p: 2, b: "fork", h: "Mạng đứt, hai bên cùng nhận ghi", t: "Mỗi phiên bản mang vector clock: mỗi node đã nhận ghi mấy lần. Ghi qua node nào thì số của node đó tăng 1.", flows: [
      { f: "v0", to: "v1", m: "ghi qua node-1", set: { v1: { hide: false, n: "{node-1:3}", sub: "apple, banana, cherry" } } }, { f: "v0", to: "v2", m: "ghi qua node-2", c: "alt", set: { v2: { hide: false, n: "{node-1:2, node-2:1}", sub: "apple, banana, durian" } } }] },
    { p: 2, b: "fork", h: "So hai bản: không bên nào mới hơn", t: "Bên trên lớn hơn ở node-1, bên dưới lớn hơn ở node-2. Vậy là song song: giữ **cả hai**, để ứng dụng gộp.", set: { v1: { s: "warn" }, v2: { s: "warn" }, say: { t: "Bản A chỉ cũ hơn B khi **mọi** con số của A đều không lớn hơn B.", c: "go" } }, flows: [
      { f: "v1", to: "v3", m: "client đọc cả hai", c: "warn", set: { v3: { hide: false, n: "client gộp giỏ hàng", sub: "hợp các món lại" } } }, { f: "v2", to: "v3", m: "client đọc cả hai", c: "warn", w: true },
      { f: "v3", to: "v3", m: "ghi lại qua node-3", c: "ok", note: "Clock mới là {node-1:3, node-2:1, node-3:1}, lớn hơn cả hai nên thay được cả hai.", set: { v3: { n: "gộp, thêm node-3:1", sub: "apple, banana, cherry, durian", s: "good" }, v1: { s: "off" }, v2: { s: "off" }, say: { t: "Không món nào bị mất, và không cần tin đồng hồ của máy nào.", c: "ok" } } }] },
    { p: 2, b: "lsm", h: "Trong mỗi node: ghi nối đuôi, không sửa tại chỗ", t: "Ghi vào nhật ký WAL cho chắc, rồi vào bảng trong RAM. Bảng đầy thì đổ ra một file mới đã sắp xếp.", flows: [
      { f: "n1", to: "wal", m: "nối 1 dòng", c: "alt", note: "fsync rồi mới trả lời: tắt ngang hay mất điện thì đọc lại file này.", set: { wal: { v: "50 dòng" } } }, { f: "n1", to: "mem", m: "key d", c: "alt", set: { mem: { v: "50 / 50 key, đầy", s: "warn" } } },
      { f: "mem", to: "ss", m: "đổ ra file", c: "ok", set: { mem: { v: "trống", s: "" }, wal: { v: "bắt đầu lại" }, ss: { rows: [{ l: "bảng 3 (mới)", c: [["d", "ok"], ["k", "ok"], ["p", "ok"]] }, { l: "bảng 2", c: [["a", "off"], ["g", "off"], ["m", "off"]] }, { l: "bảng 1", c: [["b", "off"], ["k", "off"], ["z", "off"]] }] } } }] },
    { p: 2, b: "lsm", h: "Đọc phải xem nhiều nơi, nên cần Bloom filter", t: "Mỗi bảng có một bộ lọc nhỏ trả lời: chắc chắn không có, hoặc có thể có. Tìm key `g` chỉ phải mở một bảng.", flows: [
      { f: "n1", to: "mem", m: "có g không?" }, { f: "mem", to: "ss", m: "hỏi bộ lọc từng bảng", set: { ss: { rows: [{ l: "bảng 3: chắc chắn không, bỏ qua", c: [["d", "off"], ["k", "off"], ["p", "off"]] }, { l: "bảng 2: có thể có, mở ra đọc", c: ["a", ["g", "ok"], "m"] }, { l: "bảng 1: chắc chắn không, bỏ qua", c: [["b", "off"], ["k", "off"], ["z", "off"]] }] } } },
      { f: "ss", to: "ss", m: "compaction khi đủ 4 bảng", c: "warn", note: "Chạy nền: gộp các bảng thành một, bỏ bản cũ của k và rác hết hạn." }] },

    { p: 3, b: "gos", h: "Biết ai chết mà không cần máy giám sát", t: "Mỗi giây, mỗi node tăng nhịp tim của mình rồi kể bảng của nó cho 2 node ngẫu nhiên. Tin lan như tin đồn (gossip).", flows: [
      { f: "n1", to: "n3", m: "node-1: nhịp 81", c: "ok", set: { tb: { rows: [["node-1", "81", "vừa xong"], ["node-2", "79", "2 giây trước"]] } } },
      { f: "n2", to: "n2", m: "sập", c: "bad", set: { n2: { s: "down", v: "im lặng" } } },
      { f: "n3", to: "n3", m: "quá 4 giây không tăng", c: "warn", note: "Các node khác cũng tự rút ra kết luận này, không ai ra lệnh.", set: { tb: { rows: [["node-1", "85", "vừa xong"], ["node-2", "79", "hơn 4 giây: coi là chết"]], hl: { 1: "bad" } }, n1: { v: "nhịp 85" } } }] },
    { p: 3, b: "hint", h: "Chủ đang chết: nhờ node kế tiếp giữ hộ", t: "node-2 chết nên bản của nó gửi sang node-3, kèm ghi chú giữ hộ ai. Lần ghi vẫn đủ số, khách không thấy lỗi.", flows: [
      { f: "c", to: "co", m: "PUT cart:alice" }, { f: "co", to: "co", m: "tự ghi 1 bản", c: "alt", set: { ak: { rows: [{ l: "đã nhận", c: [["node-1", "ok"], ""] }] } } }, { f: "co", to: "n4", m: "/internal/put", c: "alt", set: { n4: { v: "bản mới", s: "good" }, ak: { rows: [{ l: "đủ 2", c: [["node-1", "ok"], ["node-4", "ok"]] }] } } },
      { f: "co", to: "st", m: "hint_for = node-2", c: "warn", w: true, note: "Để riêng một ngăn, không trộn vào dữ liệu của mình. Cũng được tính vào W.", set: { st: { v: "giữ hộ node-2: 1 key", s: "warn" } } }, { f: "co", to: "c", m: "200", c: "ok" }] },
    { p: 3, b: "hint", h: "node-2 sống lại, node-3 trả đồ", t: "Gossip báo node-2 có nhịp tim. node-3 gửi trả những gì đã giữ, nhận được xác nhận rồi mới xóa ghi chú.", set: { n2: { s: "", v: "vừa sống lại, bản cũ" } }, flows: [
      { f: "st", to: "n2", m: "/internal/putmany", c: "alt", set: { n2: { v: "bản mới", s: "good" } } }, { f: "n2", to: "st", m: "ok", c: "ok", note: "Hint chỉ nằm trong RAM: nếu node-3 cũng chết thì phải chờ cơ chế quét định kỳ.", set: { st: { v: "ngăn giữ hộ: trống", s: "" } } }] },
    { p: 3, b: "quo", h: "Read repair: tiện tay sửa lúc đọc", t: "Trả lời client xong, coordinator thấy node-2 còn bản cũ nên gửi bản đúng sang. Rẻ, nhưng chỉ sửa key có người đọc.", set: { n4: { v: "{node-3:2} apple,banana" }, n1: { v: "{node-3:2} apple,banana" }, n2: { v: "{node-3:1} apple", s: "warn" }, ak: { title: "Đã nghe đủ 3 nơi", rows: [{ l: "node-4 và node-1", c: [["{node-3:2}", "ok"], ["{node-3:2}", "ok"]] }, { l: "node-2 đang cũ", c: [["{node-3:1}", "warn"]] }] } }, flows: [
      { f: "co", to: "c", m: "apple,banana", c: "ok" }, { f: "co", to: "n2", m: "gửi {node-3:2}", c: "alt", set: { n2: { v: "{node-3:2} apple,banana", s: "good" }, ak: { rows: [{ l: "node-4 và node-1", c: [["{node-3:2}", "ok"], ["{node-3:2}", "ok"]] }, { l: "node-2 đã khớp", c: [["{node-3:2}", "ok"]] }] } } }] },
    { p: 3, b: "mk", h: "Cây Merkle: tìm chỗ lệch mà không so từng key", t: "Mỗi 30 giây, một node so cây băm với một node khác. So từ gốc xuống, chỉ đi vào nhánh khác nhau.", flows: [
      { f: "ta", to: "tb", m: "so gốc: khác", c: "warn", set: { ta: { nodes: [{ id: "r", t: "gốc 7f", c: "bad" }, { id: "l", p: "r", t: "3a" }, { id: "q", p: "r", t: "c4" }, { id: "a", p: "l", t: "0..15" }, { id: "b", p: "l", t: "16..31" }, { id: "c", p: "q", t: "32..47" }, { id: "d", p: "q", t: "48..63" }] }, tb: { nodes: [{ id: "r", t: "gốc e2", c: "bad" }, { id: "l", p: "r", t: "3a" }, { id: "q", p: "r", t: "91" }, { id: "a", p: "l", t: "0..15" }, { id: "b", p: "l", t: "16..31" }, { id: "c", p: "q", t: "32..47" }, { id: "d", p: "q", t: "48..63" }] } } },
      { f: "ta", to: "tb", m: "trái giống, phải khác", c: "warn", note: "Cả nửa trái được bỏ qua, không cần nhìn tới key nào.", set: { ta: { nodes: [{ id: "r", t: "gốc 7f", c: "bad" }, { id: "l", p: "r", t: "3a", c: "ok" }, { id: "q", p: "r", t: "c4", c: "bad" }, { id: "a", p: "l", t: "0..15" }, { id: "b", p: "l", t: "16..31" }, { id: "c", p: "q", t: "32..47", c: "ok" }, { id: "d", p: "q", t: "48..63", c: "bad" }] }, tb: { nodes: [{ id: "r", t: "gốc e2", c: "bad" }, { id: "l", p: "r", t: "3a", c: "ok" }, { id: "q", p: "r", t: "91", c: "bad" }, { id: "a", p: "l", t: "0..15" }, { id: "b", p: "l", t: "16..31" }, { id: "c", p: "q", t: "32..47", c: "ok" }, { id: "d", p: "q", t: "48..63", c: "bad" }] } } },
      { f: "ta", to: "tb", m: "chỉ trao đổi nhóm 48..63", c: "ok", set: { say: { t: "Hình vẽ gọn, cây thật có 64 lá. Lúc đã khớp, mỗi lượt chỉ tốn **một** phép so ở gốc.", c: "ok" } } }] },
    { p: 3, b: "quo", h: "Xóa cũng phải là một lần ghi", t: "Xóa thẳng thì bản cũ ở node-2 sẽ được chép ngược lại và key sống dậy. Vì vậy phải để lại dấu xóa (tombstone) có phiên bản.", set: { n4: { v: "{node-3:3} đã xóa" }, n1: { v: "{node-3:3} đã xóa" }, n2: { v: "{node-3:2} apple,banana", s: "warn" }, ak: { title: "Gộp hai câu trả lời", rows: [{ l: "", c: ["", ""] }] } }, flows: [
      { f: "c", to: "co", m: "GET cart:alice" }, { f: "n2", to: "co", m: "apple,banana", c: "warn" }, { f: "n4", to: "co", m: "dấu xóa", c: "ok", w: true, set: { ak: { rows: [{ l: "dấu xóa mới hơn, thắng", c: [["{node-3:2}", "off"], ["{node-3:3}", "ok"]] }] } } },
      { f: "co", to: "c", m: "không có", c: "ok" }, { f: "co", to: "n2", m: "chép dấu xóa sang", c: "alt", note: "Dấu xóa đủ cũ (5 phút trong mẫu) mới được dọn khi compaction.", set: { n2: { v: "{node-3:3} đã xóa", s: "good" } } }] },

    { p: 4, b: "end", h: "Điều cần giữ lại", t: "Thiết kế này chọn **luôn phục vụ** và chấp nhận lệch nhau một lúc, rồi có nhiều lớp để tự khớp lại." },
  ],
  book: {
    nums: [["N=3, W=2, R=2", "cấu hình mặc định: 2 + 2 > 3"], ["4 giây", "nhịp tim không tăng quá mức này thì coi là chết"], ["30 giây", "chu kỳ so cây Merkle với một node khác"], ["64 lá", "số nhóm key của cây Merkle"], ["~10 bit mỗi key", "kích thước Bloom filter, 7 hàm băm"]],
    ask: ["Chứa nhiều hơn một máy, thêm node là thêm sức chứa.", "Vài node chết vẫn đọc và ghi được, không mất dữ liệu.", "Chọn được mức nhất quán cho từng request.", "Không có leader, node nào cũng nhận request.", "Dữ liệu lệch thì tự khớp lại."],
    naive: [
      ["Một máy chính, chép dần sang máy phụ", "Máy chính chết là mất lần ghi vừa báo OK và ngừng nhận ghi", "Mọi node ngang hàng, chờ W node xác nhận"],
      ["Chờ đủ mọi bản sao", "Một máy chết là không ghi được", "Chỉ chờ 2 trong 3, thêm node giữ hộ"],
      ["Bản có giờ muộn hơn thắng", "Đồng hồ lệch thì lần ghi mới bị vứt", "Vector clock: phát hiện song song, giữ cả hai"],
      ["Xóa thẳng key", "Bản sao cũ chép ngược lại, key sống dậy", "Tombstone có phiên bản"],
      ["So từng key để tìm chỗ lệch", "Phải gửi cả danh sách key mỗi lần", "Cây Merkle: so từ gốc, bỏ qua nhánh giống"],
    ],
    flow: [
      ["Ghi", ["Client gọi node bất kỳ, node đó là coordinator", "Tính 3 node phụ trách từ vòng băm", "Tăng số của mình trong vector clock", "Gửi cả 3 node, đủ W xác nhận thì trả 200", "Node đang chết thì gửi cho node kế tiếp giữ hộ"]],
      ["Đọc", ["Coordinator hỏi cả 3 node, chờ R câu trả lời", "Bỏ bản cũ hơn; nếu song song thì trả cả hai", "Trả giá trị kèm context", "Chạy nền: gửi bản đúng cho node còn cũ"]],
      ["Trong một node", ["Nối một dòng vào WAL", "Đưa vào memtable", "Đủ 50 key thì đổ ra SSTable mới", "Đủ 4 bảng thì gộp lại, bỏ bản cũ và rác hết hạn"]],
    ],
    why: [
      ["Không có leader", "Không điểm chết duy nhất, node nào cũng nhận ghi", "Có thể sinh hai phiên bản song song"],
      ["W = 2, R = 2 trên 3 bản", "Đọc gặp bản mới, chịu được một node chết", "Mỗi lần đọc, ghi phải chờ 2 nơi"],
      ["Sloppy quorum và giữ hộ", "Ghi được cả khi chủ của key đang chết", "R + W > N không còn chắc chắn trong lúc đó"],
      ["Vector clock thay cho đồng hồ", "Biết chắc bản nào mới hơn, bản nào song song", "Ứng dụng phải tự gộp; clock có thể dài dần"],
      ["Lưu kiểu LSM", "Ghi luôn tuần tự nên nhanh", "Đọc phải xem nhiều bảng, cần Bloom filter và compaction"],
    ],
    fail: [["Một node chết một lúc", "Node kế tiếp giữ hộ, trả lại khi nó sống dậy"], ["Node giữ hộ cũng chết", "Hint trong RAM mất; cây Merkle sẽ khớp lại sau"], ["Mạng chia đôi", "Cả hai bên vẫn nhận ghi, nối lại thì phát hiện xung đột và gộp"], ["Mất sạch dữ liệu một node", "Anti-entropy kéo về; lần thử trong README: đủ 164 key"], ["3 trên 5 node chết", "Ghi W=3 trả 503; W=2 vẫn được nhờ hai node còn lại"], ["Node bị tắt ngang hay mất điện", "Khởi động lại, cắt dòng ghi dở ở cuối WAL rồi đọc vào memtable"]],
    fixed: ["README nói mỗi lần ghi WAL đều fsync, nhưng code chỉ ghi vào bộ đệm của hệ điều hành. Tắt tiến trình thì không sao, **mất điện** thì mất lần ghi đã báo OK.", "fsync sau mỗi dòng WAL, và fsync thư mục sau khi đổi tên SSTable. Lúc khởi động cắt bỏ dòng cuối bị ghi dở, để lần ghi kế tiếp không dính vào nó.", "**Chưa chạy thử**: máy viết sách không có Go. Đã thêm test cho dòng ghi dở, hãy chạy `go test ./...` trong thư mục `server`.", "`write` xong chưa phải là đã nằm trên đĩa. Cái giá là mỗi lần ghi chờ đĩa một lần; hệ thật gom nhiều lần ghi vào một fsync."],
    terms: [["Quorum", "số node phải trả lời trước khi coi là xong"], ["Coordinator", "node nhận request và lo việc hỏi các bản sao"], ["Vector clock", "bộ đếm theo từng node, để biết bản nào mới hơn"], ["Siblings", "các phiên bản song song cùng được giữ lại"], ["Hinted handoff", "node khác giữ hộ rồi trả lại"], ["Tombstone", "dấu xóa có phiên bản"], ["Anti-entropy", "quét nền để các bản sao khớp nhau"], ["CAP", "khi mạng đứt chỉ chọn được một: luôn đúng, hoặc luôn phục vụ"]],
    remember: ["**R + W > N** thì nhóm đọc và nhóm ghi luôn giao nhau.", "R và W chỉ là số nơi phải **chờ**; coordinator luôn gửi tới cả N.", "Vector clock không chọn người thắng khi song song, nó chỉ nói thật là song song.", "Giữ hộ giúp luôn ghi được, đổi lại đảm bảo của quorum yếu đi.", "Read repair sửa key có người đọc, cây Merkle lo phần còn lại.", "Bloom filter có thể báo nhầm **có**, không bao giờ báo nhầm **không**."],
    qa: [
      ["`{a:2, b:1}` và `{a:1, b:2}`: bản nào mới hơn? Còn `{a:2, b:1}` với `{a:3, b:1}`?", "Cặp đầu song song, vì mỗi bên lớn hơn ở một số. Cặp sau thì `{a:3, b:1}` mới hơn, vì không số nào nhỏ hơn."],
      ["N=3, R=2, W=2: khi nào đọc vẫn có thể không thấy bản mới nhất?", "Khi có node giữ hộ: hai nơi đã xác nhận ghi có thể gồm một node ngoài danh sách phụ trách, nên nhóm đọc không chắc chạm tới."],
      ["Có read repair rồi, sao vẫn cần anti-entropy?", "Vì read repair chỉ chạy khi có người đọc. Key lâu không ai đọc sẽ lệch mãi, tới khi các node còn bản đúng cũng chết."],
      ["Bloom filter nói sai theo chiều nào, vì sao chấp nhận được?", "Chỉ sai kiểu có thể có trong khi không có. Hậu quả là đọc thừa một bảng, chậm hơn chút nhưng kết quả vẫn đúng."],
      ["Hệ thống tồn kho, không được bán quá số hàng, dùng kho kiểu này được không?", "Không hợp. Hai bên có thể cùng bán món cuối khi mạng đứt, và quorum không cho phép kiểm tra rồi trừ trong một bước. Nên dùng database có giao dịch hoặc một leader cho mỗi món hàng."],
    ],
  },
};
