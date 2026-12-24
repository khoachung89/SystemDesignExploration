const SCENE = {
  id: "v1-ch05", vol: 1, ch: 5, title: "Consistent hashing", vi: "Băm nhất quán", folder: "vol1/ch05-consistent-hashing",
  one: "Đặt cả node lẫn key lên **một vòng tròn**; key thuộc về node đầu tiên gặp theo chiều kim đồng hồ. Thêm hay bớt một node chỉ làm **khoảng 1/N số key** đổi chỗ.",
  search: "Step-by-step animation in Vietnamese of consistent hashing: why hash modulo N moves about 80 percent of keys when a node is added, and how a hash ring with virtual nodes moves only about 1/N. Covers replicas, rebalancing and node failure.",
  comps: [
    { n: "Router", k: "lb", on: ["ro"], role: "Giữ vòng băm, tính ra key thuộc node nào, chuyển đọc ghi tới đó và dời dữ liệu khi vòng đổi.", miss: "Thiếu nó: client nào cũng phải tự giữ một bản vòng đúng và mới." },
    { n: "Vòng băm", k: "chart", on: ["rg"], role: "Danh sách các điểm đã sắp xếp. Tìm chủ của key là **một lần tìm nhị phân**.", miss: "Thiếu nó: dùng `hash % N`, đổi số node là xáo trộn gần hết." },
    { n: "Cache node", k: "store", on: ["n1", "n2", "n3", "n5", "old", "ca"], role: "Giữ các key thuộc đoạn vòng của mình, kèm số phiên bản để từ chối bản cũ.", miss: "Mất một node thì bản sao ở node kế tiếp trả lời thay." },
    { n: "Database", k: "db", on: ["db"], role: "Nơi cache phải hỏi lại mỗi khi trượt.", miss: "Đây là thứ sập khi quá nhiều key đổi chỗ cùng lúc." },
  ],
  boards: {
    split: { cols: 4, items: {
      c: { k: "client", at: [1, 1, 1, 3], n: "Client" }, ro: { k: "lb", at: [2, 1, 1, 3], n: "Router", v: "?" },
      n1: { k: "store", at: [3, 1], n: "node-1" }, n2: { k: "store", at: [3, 2], n: "node-2" }, n3: { k: "store", at: [3, 3], n: "node-3" },
      say: { w: "note", at: [4, 1, 1, 3], t: "Router phải biết **ngay** key nằm ở đâu, không tra bảng khổng lồ, không hỏi từng node.", c: "go" },
    } },
    mod: { cols: 3, items: {
      tb: { w: "cells", at: [1, 1, 2, 2], title: "20 key có hash từ 0 tới 19, node = hash % 4", rows: [{ l: "node 0", c: ["0", "4", "8", "12", "16"] }, { l: "node 1", c: ["1", "5", "9", "13", "17"] }, { l: "node 2", c: ["2", "6", "10", "14", "18"] }, { l: "node 3", c: ["3", "7", "11", "15", "19"] }] },
      br: { w: "bars", at: [3, 1], title: "Key phải đổi chỗ", rows: [["Chưa đổi node", 1, "0"]] },
      say: { w: "note", at: [3, 2], t: "Chia đều tuyệt đối, tính một phép là ra.", c: "ok" },
    } },
    miss: { cols: 4, items: {
      c: { k: "client", at: [1, 1], n: "Người dùng" }, ro: { k: "lb", at: [2, 1], n: "Router", sub: "vừa đổi % 4 thành % 5" }, ca: { k: "store", at: [3, 1], n: "5 cache node", v: "đầy dữ liệu" },
      db: { k: "db", at: [4, 1], n: "Database", v: "nhàn nhờ có cache", load: 12 },
      say: { w: "note", at: [4, 2], t: "Dữ liệu vẫn nằm trong cache, nhưng ở node **khác** nơi router đang tìm.", c: "bad", hide: true },
    } },
    ring: { cols: 3, items: {
      rg: { w: "ring", at: [1, 1, 2, 2], title: "Vòng băm", nodes: [], keys: [] },
      br: { w: "bars", at: [3, 1], title: "Key của mỗi node", rows: [["node-1", 1, "", "off"], ["node-2", 1, "", "off"], ["node-3", 1, "", "off"], ["node-4", 1, "", "off"]] },
      say: { w: "note", at: [3, 2], t: "Hàm băm cho ra một số từ 0 tới 2⁶⁴ trừ 1. Uốn trục số đó thành vòng tròn.", c: "go" },
    } },
    vn: { cols: 3, items: {
      rg: { w: "ring", at: [1, 1, 2, 2], title: "Mỗi node một điểm", nodes: [{ t: "n1", a: 45 }, { t: "n4", a: 83, c: "alt" }, { t: "n3", a: 116, c: "ok" }, { t: "n2", a: 360, c: "bad" }], arcs: [{ a: 0, b: 45 }, { a: 45, b: 83, c: "alt" }, { a: 83, b: 116, c: "ok" }, { a: 116, b: 360, c: "bad" }] },
      br: { w: "bars", at: [3, 1], title: "Phần vòng của mỗi node", rows: [["node-1", 13, "12,5%"], ["node-2", 68, "67,7%", "bad"], ["node-3", 9, "9,2%", "ok"], ["node-4", 11, "10,5%", "alt"]] },
      sd: { w: "bars", at: [3, 2], title: "Độ lệch giữa các node", rows: [["1 điểm", 100, "80%", "bad"]] },
    } },
    rep: { cols: 3, items: {
      rg: { w: "ring", at: [1, 1, 2, 2], title: "Tìm 2 chủ cho user:00042", nodes: [{ t: "n2", a: 100, c: "off" }, { t: "n3", a: 164 }, { t: "n3", a: 190 }, { t: "n1", a: 225, c: "alt" }, { t: "n4", a: 285, c: "off" }, { t: "n1", a: 330, c: "off" }, { t: "n2", a: 30, c: "off" }], keys: [{ t: "key", a: 151 }] },
      ow: { w: "cells", at: [3, 1], title: "Danh sách chủ", rows: [{ l: "Chủ chính", c: [""] }, { l: "Bản sao", c: [""] }] },
      say: { w: "note", at: [3, 2], t: "Hai điểm liền nhau của **cùng một máy** không được tính là hai bản.", c: "warn", hide: true },
    } },
    io: { cols: 4, items: {
      c: { k: "client", at: [1, 1, 1, 2], n: "Client" }, ro: { k: "lb", at: [2, 1, 1, 2], n: "Router", sub: "giữ vòng băm" },
      n3: { k: "store", at: [3, 1], n: "node-3", sub: "chủ chính", v: "chưa có" }, n1: { k: "store", at: [3, 2], n: "node-1", sub: "bản sao", v: "chưa có" },
      say: { w: "note", at: [4, 1, 1, 2], t: "Ghi song song vào cả hai. Chỉ cần **một** node nhận là trả 200.", c: "go" },
    } },
    move: { cols: 4, items: {
      ro: { k: "lb", at: [1, 1, 1, 2], n: "Router", v: "vòng 4 node" }, old: { k: "store", at: [2, 1], n: "4 node cũ", v: "4.000 key, mỗi key 2 bản" }, n5: { k: "store", at: [2, 2], n: "node-5", v: "trống" },
      br: { w: "bars", at: [3, 1, 2, 2], title: "Báo cáo lần cân bằng lại", rows: [["Key đổi chủ chính", 1, "0 / 4.000", "off"], ["Bản đã chép", 1, "0 / 8.000", "off"], ["Bản cũ đã xóa", 1, "0 / 8.000", "off"]] },
    } },
    three: { cols: 1, items: {
      tb: { w: "table", at: [1, 1], title: "4 node, 20.000 key", cols: ["Cách chia", "Lệch tải", "Đổi chủ khi thêm 1 node", "Tra 1 key", "Dùng khi"], rows: [["hash % N", "≈ 0,7%", "≈ 80%", "1 phép tính", "số node không bao giờ đổi"], ["Vòng băm, 100 vnode", "≈ 8 tới 11%", "≈ 21%", "≈ 80 ns", "cụm lớn, hay thêm bớt node"], ["Rendezvous", "≈ 1%", "≈ 20%", "≈ 275 ns, tăng theo số node", "vài chục node trở xuống"]], hl: { 0: "bad", 1: "ok" } },
      n: { w: "note", at: [1, 2], t: "**Rendezvous**: mỗi node tự chấm điểm `hash(node + key)`, node điểm cao nhất giữ key. Không cần vòng, nhưng phải tính cho mọi node.", c: "go" },
    } },
    fail: { cols: 4, items: {
      ro: { k: "lb", at: [1, 1, 1, 3], n: "Router", sub: "gọi /healthz mỗi 2 giây" },
      n1: { k: "store", at: [2, 1], n: "node-1", v: "giữ B, C" }, n2: { k: "store", at: [2, 2], n: "node-2", v: "giữ A, B" }, n3: { k: "store", at: [2, 3], n: "node-3", v: "giữ A, C" },
      tb: { w: "table", at: [3, 1, 2, 3], title: "Ai giữ key nào (rút gọn còn 3 node)", cols: ["Key", "Chủ chính", "Bản sao"], rows: [["A", "node-2", "node-3"], ["B", "node-1", "node-2"], ["C", "node-3", "node-1"]] },
    } },
    end: { cols: 2, items: {
      l: { w: "bars", at: [1, 1], title: "Key phải dời khi thêm node thứ 5", rows: [["hash % N", 80, "≈ 80%", "bad"], ["Vòng băm, 100 vnode", 21, "≈ 21%", "ok"], ["Mức lý tưởng", 20, "20%", "off"]] },
      n: { w: "note", at: [2, 1], t: "**Vị trí của key không phụ thuộc vào số node.** Mọi lợi ích đều từ đây mà ra.", c: "ok" },
    } },
  },
  steps: [
    { p: 0, b: "split", h: "Dữ liệu không còn vừa một máy", t: "Ta chia key ra nhiều node. Câu hỏi đầu tiên của mỗi request: key này nằm ở node nào?", flows: [
      { f: "c", to: "ro", m: "GET user:00042" }, { f: "ro", to: "n1", m: "ở đây?", c: "warn" }, { f: "ro", to: "n2", m: "hay ở đây?", c: "warn", w: true }, { f: "ro", to: "n3", m: "hay ở đây?", c: "warn", w: true, note: "Hỏi từng node thì mỗi lần đọc tốn bằng cả cụm." }] },

    { p: 1, b: "mod", h: "Ý đầu tiên: lấy phần dư", t: "Băm key ra một số rồi chia cho số node, phần dư là node. Ví dụ hash 13 chia 4 dư 1, vào node 1.", set: { tb: { rows: [{ l: "node 0", c: ["0", "4", "8", "12", "16"] }, { l: "node 1", c: ["1", "5", "9", ["13", "ok"], "17"] }, { l: "node 2", c: ["2", "6", "10", "14", "18"] }, { l: "node 3", c: ["3", "7", "11", "15", "19"] }] } } },
    { p: 1, b: "mod", h: "Thêm một node: phép chia đổi, gần hết key đổi chỗ", t: "Giờ là `hash % 5`. Hash 13 chia 5 dư 3, sang node 3. Chỉ 4 key màu xanh lá còn ở chỗ cũ.", flows: [
      { f: "tb", to: "tb", m: "% 4 thành % 5", c: "bad", set: { tb: { title: "Vẫn 20 key đó, node = hash % 5", rows: [{ l: "node 0", c: [["0", "ok"], ["5", "bad"], ["10", "bad"], ["15", "bad"]] }, { l: "node 1", c: [["1", "ok"], ["6", "bad"], ["11", "bad"], ["16", "bad"]] }, { l: "node 2", c: [["2", "ok"], ["7", "bad"], ["12", "bad"], ["17", "bad"]] }, { l: "node 3", c: [["3", "ok"], ["8", "bad"], ["13", "bad"], ["18", "bad"]] }, { l: "node 4", c: [["4", "bad"], ["9", "bad"], ["14", "bad"], ["19", "bad"]] }] }, br: { rows: [["Chưa đổi node", 1, "0"], ["Thêm 1 node", 80, "16 / 20", "bad"]] }, say: { t: "80% key phải dời, chỉ vì thêm **một** máy.", c: "bad" } } }] },
    { p: 1, b: "miss", h: "Với cache, đó là một trận trượt hàng loạt", t: "Ta thêm máy để đỡ tải, kết quả là cứ 5 lượt đọc thì 4 lượt tìm nhầm chỗ và đổ xuống database.", flows: [
      { f: "c", to: "ro", m: "đọc như mọi khi", n: 5 }, { f: "ro", to: "ca", m: "tìm ở node mới tính", n: 5 },
      { f: "ca", to: "ro", m: "4 trên 5: không có", c: "bad", note: "Key vẫn còn, nhưng ở node cũ." , set: { ca: { v: "trượt 80%", s: "warn" }, say: { hide: false } } },
      { f: "ca", to: "db", m: "hỏi lại từ đầu", n: 9, c: "bad", set: { db: { v: "quá tải", load: 100, s: "hot" } } }] },

    { p: 2, b: "ring", h: "Đặt node lên một vòng tròn", t: "Thay vì chia cho số node, ta băm **tên node** ra một vị trí. Vị trí này chỉ phụ thuộc cái tên.", flows: [
      { f: "rg", to: "rg", m: "hash(tên node)", set: { rg: { nodes: [{ t: "n1", a: 60 }, { t: "n2", a: 150 }, { t: "n3", a: 240 }, { t: "n4", a: 330 }] } } }] },
    { p: 2, b: "ring", h: "Đặt key lên cùng vòng, đi theo chiều kim đồng hồ", t: "Key thuộc về node **đầu tiên gặp được**. Key E đi tới gặp n3, vậy n3 giữ E.", set: { rg: { keys: [["A", 20], ["B", 42], ["C", 95], ["D", 128], ["E", 185], ["F", 215], ["G", 270], ["H", 305]].map(([t, a]) => ({ t, a })) } }, flows: [
      { f: "rg", to: "rg", m: "E đi tới n3", c: "ok", note: "Trong máy tính, vòng là danh sách đã sắp xếp nên chỉ cần tìm nhị phân.", set: { rg: { arcs: [{ a: 185, b: 240, c: "ok" }] }, br: { rows: [["node-1", 50, "A, B"], ["node-2", 50, "C, D"], ["node-3", 50, "E, F"], ["node-4", 50, "G, H"]] }, say: { t: "Mỗi node giữ đoạn vòng nằm **ngay trước** nó.", c: "go" } } }] },
    { p: 2, b: "ring", h: "Thêm n5: chỉ một đoạn vòng bị cắt", t: "n5 rơi vào giữa n2 và n3. Nó chỉ lấy đoạn ngay trước mình, từ đúng một láng giềng. Bảy key còn lại không hề động đậy.", flows: [
      { f: "rg", to: "rg", m: "hash(node-5)", c: "ok", set: { rg: { nodes: [{ t: "n1", a: 60 }, { t: "n2", a: 150 }, { t: "n3", a: 240 }, { t: "n4", a: 330 }, { t: "n5", a: 200, c: "ok" }], arcs: [{ a: 150, b: 200, c: "ok" }], keys: [["A", 20], ["B", 42], ["C", 95], ["D", 128], ["E", 185, "ok"], ["F", 215], ["G", 270], ["H", 305]].map(([t, a, c]) => ({ t, a, c })) } } },
      { f: "rg", to: "br", m: "E về n5", c: "ok", set: { br: { rows: [["node-1", 50, "A, B"], ["node-2", 50, "C, D"], ["node-3", 25, "F", "warn"], ["node-4", 50, "G, H"], ["node-5", 25, "E", "ok"]] }, say: { t: "Chỉ **1 trên 8** key đổi chủ, và chủ mới luôn là n5.", c: "ok" } } }] },
    { p: 2, b: "ring", h: "Bớt một node cũng vậy", t: "n2 rời vòng thì đoạn của nó nhập vào node kế tiếp. Key của các node khác vẫn nguyên.", flows: [
      { f: "rg", to: "rg", m: "n2 rời vòng", c: "warn", set: { rg: { nodes: [{ t: "n1", a: 60 }, { t: "n2", a: 150, c: "off" }, { t: "n3", a: 240 }, { t: "n4", a: 330 }, { t: "n5", a: 200 }], arcs: [{ a: 60, b: 200, c: "warn" }], keys: [["A", 20], ["B", 42], ["C", 95, "warn"], ["D", 128, "warn"], ["E", 185], ["F", 215], ["G", 270], ["H", 305]].map(([t, a, c]) => ({ t, a, c })) } } },
      { f: "rg", to: "br", m: "C, D về n5", c: "warn", set: { br: { rows: [["node-1", 50, "A, B"], ["node-2", 1, "đã rời", "off"], ["node-3", 25, "F"], ["node-4", 50, "G, H"], ["node-5", 75, "E, C, D", "warn"]] }, say: { t: "Nhưng n5 giờ ôm nhiều hơn hẳn. Đây là điều vnode sẽ chữa.", c: "warn" } } }] },
    { p: 2, b: "vn", h: "Một điểm mỗi node thì lệch rất nặng", t: "Hàm băm rải ngẫu nhiên nên đoạn dài đoạn ngắn. Số đo thật với bốn cái tên này: node-2 ôm hơn hai phần ba vòng." },
    { p: 2, b: "vn", h: "Node ảo: mỗi máy đứng ở nhiều chỗ", t: "Băm `node-1#0`, `node-1#1`... để mỗi máy có nhiều điểm nhỏ. Cộng nhiều đoạn ngắn lại thì các máy gần bằng nhau.", flows: [
      { f: "rg", to: "rg", m: "thêm nhiều điểm", c: "ok", set: { rg: { title: "Mỗi node nhiều điểm (vẽ 4, thật dùng 100)", nodes: [[8, 1], [33, 3], [52, 2], [78, 4], [99, 2], [121, 1], [146, 4], [168, 3], [187, 1], [214, 2], [236, 3], [259, 4], [283, 3], [301, 1], [327, 4], [346, 2]].map(([a, n]) => ({ t: String(n), a, c: ["", "go", "bad", "ok", "alt"][n] })), arcs: [[8, 1], [33, 3], [52, 2], [78, 4], [99, 2], [121, 1], [146, 4], [168, 3], [187, 1], [214, 2], [236, 3], [259, 4], [283, 3], [301, 1], [327, 4], [346, 2]].map(([b, n], i, all) => ({ a: all[(i + 15) % 16][0], b, c: ["", "go", "bad", "ok", "alt"][n] })) } } },
      { f: "rg", to: "br", m: "với 100 điểm", c: "ok", set: { br: { rows: [["node-1", 25, "24,7%"], ["node-2", 28, "27,7%", "bad"], ["node-3", 21, "20,6%", "ok"], ["node-4", 27, "26,9%", "alt"]] }, sd: { rows: [["1 điểm", 100, "80%", "bad"], ["10 điểm", 31, "25%", "warn"], ["100 điểm", 11, "8,5%", "ok"], ["500 điểm", 4, "3,5%", "ok"]] } } }] },
    { p: 2, b: "vn", h: "Máy mạnh gấp đôi thì cho gấp đôi số điểm", t: "Đó là trọng số. Không cần luật riêng nào: nhiều điểm hơn thì đoạn vòng cộng lại dài hơn.", set: { rg: { title: "node-1 có gấp đôi số điểm", nodes: [[8, 1], [33, 3], [52, 2], [78, 1], [99, 4], [121, 1], [146, 4], [168, 3], [187, 1], [214, 2], [236, 1], [259, 4], [283, 3], [306, 1], [340, 2]].map(([a, n]) => ({ t: String(n), a, c: n === 1 ? "go" : "off" })), arcs: [[340, 8], [52, 78], [99, 121], [168, 187], [214, 236], [283, 306]].map(([a, b]) => ({ a, b })) }, br: { title: "Phần vòng mong đợi", rows: [["node-1 (×2)", 40, "40%"], ["node-2", 20, "20%", "off"], ["node-3", 20, "20%", "off"], ["node-4", 20, "20%", "off"]] } } },
    { p: 2, b: "rep", h: "Bản sao: cứ đi tiếp trên vòng", t: "Mỗi key ở 2 node. Gặp n3 là chủ chính, đi tiếp, gặp lại n3 thì **bỏ qua**, tới n1 mới lấy làm bản sao.", flows: [
      { f: "rg", to: "ow", m: "điểm đầu: n3", set: { rg: { arcs: [{ a: 151, b: 164 }] }, ow: { rows: [{ l: "Chủ chính", c: ["node-3"] }, { l: "Bản sao", c: [""] }] } } },
      { f: "rg", to: "rg", m: "lại n3, bỏ qua", c: "warn", set: { rg: { arcs: [{ a: 151, b: 164 }, { a: 164, b: 190, c: "warn" }] }, say: { hide: false } } },
      { f: "rg", to: "ow", m: "kế tiếp: n1", c: "alt", set: { rg: { arcs: [{ a: 151, b: 164 }, { a: 164, b: 190, c: "warn" }, { a: 190, b: 225, c: "alt" }] }, ow: { rows: [{ l: "Chủ chính", c: ["node-3"] }, { l: "Bản sao", c: [["node-1", "alt"]] }] } } }] },
    { p: 2, b: "io", h: "Một lần ghi đi tới cả hai chủ", t: "Router tra vòng ra node-3 và node-1, gắn số phiên bản bằng giờ hiện tại, rồi ghi song song.", flows: [
      { f: "c", to: "ro", m: "PUT user:00042" }, { f: "ro", to: "n3", m: "PUT + phiên bản", c: "alt", set: { n3: { v: "có bản mới", s: "good" } } }, { f: "ro", to: "n1", m: "PUT + phiên bản", c: "alt", w: true, set: { n1: { v: "có bản mới", s: "good" } } },
      { f: "n3", to: "ro", m: "đã nhận", c: "ok" }, { f: "n1", to: "ro", m: "đã nhận", c: "ok", w: true }, { f: "ro", to: "c", m: "200", c: "ok" }] },
    { p: 2, b: "move", h: "Thêm node thật: đổi vòng trước, dời dữ liệu sau", t: "Đổi vòng trước để lần ghi mới đi đúng chỗ ngay. Sau đó router mới chép các key có chủ thay đổi.", flows: [
      { f: "ro", to: "ro", m: "vòng mới = cũ + 100 điểm", set: { ro: { v: "vòng 5 node" }, br: { rows: [["Key đổi chủ chính", 20, "807 / 4.000", "ok"], ["Bản đã chép", 1, "0 / 8.000", "off"], ["Bản cũ đã xóa", 1, "0 / 8.000", "off"]] } } },
      { f: "ro", to: "old", m: "GET /keys", note: "Hỏi mỗi node đang giữ key nào, phiên bản mấy." }, { f: "old", to: "ro", m: "bản mới nhất", c: "alt" },
      { f: "ro", to: "n5", m: "PUT", n: 5, c: "alt", set: { n5: { v: "nhận dữ liệu của mình", s: "good" }, br: { rows: [["Key đổi chủ chính", 20, "807 / 4.000", "ok"], ["Bản đã chép", 19, "1.558 / 8.000", "alt"], ["Bản cũ đã xóa", 1, "0 / 8.000", "off"]] } } },
      { f: "ro", to: "old", m: "DELETE bản thừa", c: "warn", note: "Chỉ xóa khi chủ mới đã có. Cả lượt mất khoảng 0,25 giây.", set: { old: { v: "đã nhường phần của node-5" }, br: { rows: [["Key đổi chủ chính", 20, "807 / 4.000", "ok"], ["Bản đã chép", 19, "1.558 / 8.000", "alt"], ["Bản cũ đã xóa", 19, "1.558 / 8.000", "warn"]] } } }] },
    { p: 2, b: "three", h: "Ba cách chia, chọn theo số node và tần suất đổi", t: "Phần dư đều nhất nhưng không chịu được thay đổi. Vòng băm chấp nhận lệch một chút để đổi node thoải mái." },

    { p: 3, b: "fail", h: "node-2 sập: đọc vẫn được ngay", t: "Router chưa kịp biết node-2 chết. Đọc A không thấy node-2 trả lời thì thử bản sao ở node-3.", set: { n2: { s: "down", v: "không trả lời" }, tb: { hl: { 0: "warn", 1: "warn" } } }, flows: [
      { f: "ro", to: "n2", m: "GET A", x: true, c: "bad" }, { f: "ro", to: "n3", m: "GET A", c: "warn" }, { f: "n3", to: "ro", m: "giá trị của A", c: "ok" }] },
    { p: 3, b: "fail", h: "Sau 3 lần gọi hỏng: bỏ khỏi vòng, chép bù", t: "Khoảng 6 giây sau, node-2 bị loại. Key của nó có chủ mới, và router chép từ bản còn sống để lại đủ 2 bản.", flows: [
      { f: "ro", to: "n2", m: "lần 3", x: true, c: "bad", note: "Gọi `/healthz` hỏng ba lần liên tiếp.", set: { n2: { v: "đã ra khỏi vòng" } } },
      { f: "n3", to: "ro", m: "bản của A", c: "alt" }, { f: "ro", to: "n1", m: "chép A", c: "ok", set: { n1: { v: "giữ A, B, C", s: "good" }, tb: { rows: [["A", "node-3", "node-1"], ["B", "node-1", "(đang thiếu)"], ["C", "node-3", "node-1"]], hl: { 0: "ok", 1: "warn" } } } },
      { f: "n1", to: "ro", m: "bản của B", c: "alt" }, { f: "ro", to: "n3", m: "chép B", c: "ok", set: { n3: { v: "giữ A, B, C", s: "good" }, tb: { rows: [["A", "node-3", "node-1"], ["B", "node-1", "node-3"], ["C", "node-3", "node-1"]], hl: { 0: "ok", 1: "ok" } } } }] },
    { p: 3, b: "move", h: "Đang chép thì có người ghi bản mới", t: "Vòng đã đổi nên lần ghi mới vào thẳng node-5. Bản cũ chép tới sau bị từ chối nhờ số phiên bản.", set: { ro: { v: "vòng 5 node" }, br: { title: "Phiên bản của key A trên node-5", rows: [["Đang có", 1, "chưa có", "off"], ["Bản chép tới", 1, "", "off"]] } }, flows: [
      { f: "ro", to: "n5", m: "ghi mới, phiên bản 9", c: "ok", set: { n5: { v: "A: phiên bản 9", s: "good" }, br: { rows: [["Đang có", 90, "9", "ok"], ["Bản chép tới", 1, "", "off"]] } } }, { f: "old", to: "ro", m: "bản cũ, phiên bản 7", c: "alt" },
      { f: "ro", to: "n5", m: "bản 7", x: true, c: "bad", note: "7 nhỏ hơn 9 nên node-5 không nhận. Dữ liệu mới không bị đè.", set: { br: { rows: [["Đang có", 90, "9", "ok"], ["Bản chép tới", 70, "7, bị từ chối", "bad"]] } } }] },

    { p: 4, b: "end", h: "Điều cần giữ lại", t: "Mục tiêu không phải là chia đều nhất, mà là **xáo trộn ít nhất** khi cụm thay đổi." },
  ],
  book: {
    nums: [["≈ 80% và ≈ 21%", "key đổi chủ khi từ 4 lên 5 node: phần dư so với vòng băm"], ["100 tới 200", "số vnode mỗi node hay dùng"], ["80% xuống 8,5%", "độ lệch tải khi từ 1 lên 100 vnode"], ["2 bản", "số node giữ mỗi key trong mẫu"], ["~6 giây", "3 lần gọi `/healthz` hỏng, cách nhau 2 giây, thì loại node"]],
    ask: ["Biết ngay key nằm ở node nào, không tra bảng lớn.", "Thêm hoặc bớt node chỉ dời khoảng 1/N dữ liệu.", "Tải chia tương đối đều, máy mạnh nhận nhiều hơn.", "Một node sập không mất key nào."],
    naive: [
      ["`hash(key) % N`", "Từ 4 lên 5 node, khoảng 80% key đổi chỗ, database chịu trận", "Vòng băm: chỉ một đoạn vòng đổi chủ"],
      ["Giữ bảng key nào ở node nào", "Bảng to bằng số key, phải đồng bộ cho mọi router", "Tính ra từ tên node và key, không cần lưu"],
      ["Mỗi node một điểm trên vòng", "Có node ôm 67,7% vòng", "100 vnode mỗi node"],
      ["Lấy hai điểm kế tiếp làm hai bản sao", "Hai điểm có thể cùng một máy, máy chết mất cả hai", "Bỏ qua các điểm của node đã chọn"],
      ["Chép dữ liệu xong mới đổi vòng", "Ghi mới trong lúc chép rơi vào node cũ", "Đổi vòng trước, dùng số phiên bản để bản cũ không đè bản mới"],
    ],
    flow: [
      ["Tìm chủ của một key", ["Băm key ra một số 64 bit", "Tìm nhị phân điểm đầu tiên có số lớn hơn hoặc bằng", "Vượt cuối danh sách thì quay về điểm đầu", "Đi tiếp, bỏ qua node đã lấy, cho tới khi đủ số bản sao"]],
      ["Thêm một node", ["Router đưa 100 điểm của node mới vào vòng", "Hỏi mọi node danh sách key và phiên bản", "Chép bản mới nhất tới chủ còn thiếu", "Chủ mới đã có thì mới xóa bản thừa"]],
      ["Một node sập", ["Đọc hỏng thì thử bản sao", "3 lần `/healthz` hỏng thì bỏ node khỏi vòng", "Chép từ bản còn sống để lại đủ 2 bản"]],
    ],
    why: [
      ["Vòng băm thay cho phần dư", "Đổi node chỉ dời khoảng 1/N key", "Router phải giữ danh sách điểm, tải lệch hơn một chút"],
      ["100 vnode mỗi node", "Độ lệch còn khoảng 8,5%", "Vòng nhiều điểm hơn, tốn RAM và lâu dựng lại hơn"],
      ["Trả 200 khi một node đã nhận", "Vẫn ghi được khi một node sập", "Có lúc chỉ có một bản; chương 6 dùng quorum"],
      ["So dữ liệu thật khi cân bằng lại", "Một thủ tục dùng cho cả thêm, bớt và chữa node sập", "Phải liệt kê mọi key, chỉ hợp cụm nhỏ"],
      ["StatefulSet trên Kubernetes", "Tên pod cố định nên vị trí trên vòng không đổi", "Triển khai, thu nhỏ theo thứ tự nên chậm hơn"],
    ],
    fail: [["Một node sập", "Đọc từ bản sao; sau khoảng 6 giây loại khỏi vòng và chép bù"], ["Hai node giữ cùng key sập cùng lúc", "Mất key đó; muốn chịu được thì tăng `REPLICAS`"], ["Bản cũ chép tới sau bản mới", "Node từ chối vì phiên bản nhỏ hơn"], ["Hai router lệch giờ", "Bản ghi sau có thể thua bản ghi trước; chương 6 dùng vector clock"], ["Xóa key đúng lúc đang cân bằng lại", "Bản cũ có thể sống lại vì mẫu không có dấu xóa (tombstone)"]],
    terms: [["Vòng băm", "trục số từ 0 tới 2⁶⁴ trừ 1 uốn thành vòng tròn"], ["Vnode", "node ảo: một trong nhiều điểm của cùng một máy trên vòng"], ["Cân bằng lại", "chép và xóa để dữ liệu nằm đúng chủ theo vòng mới"], ["Rendezvous", "mỗi node chấm điểm cho key, điểm cao nhất thắng"], ["Phân mảnh (shard)", "phần dữ liệu một node chịu trách nhiệm"]],
    remember: ["Đừng để công thức chia phụ thuộc vào **số node**.", "Key thuộc node đầu tiên gặp theo chiều kim đồng hồ.", "Thêm node chỉ lấy key từ láng giềng, và chủ mới luôn là node vừa thêm.", "Vnode để chia đều, và để một node chết thì nhiều node cùng gánh phần của nó.", "Bản sao phải nằm trên **các máy khác nhau**.", "Đổi vòng trước, chép sau, xóa cuối cùng."],
    qa: [
      ["Có 10 node, thêm node thứ 11 thì bao nhiêu key đổi chủ?", "Với `hash % N` là khoảng 10/11, tức 91%. Với vòng băm là khoảng 1/11, tức 9%."],
      ["Vì sao chỉ xóa bản ở node cũ sau khi chủ mới đã có dữ liệu?", "Để lúc nào cũng còn ít nhất một bản. Nếu chép hỏng giữa chừng, bản cũ vẫn ở đó và lượt sau làm lại."],
      ["Một node có ổ cứng gấp 3 node khác, cấu hình thế nào?", "Đặt trọng số 3: nó có 300 điểm trong khi node khác có 100, nên nhận khoảng gấp ba dữ liệu. Nhớ rằng tải đọc cũng tăng theo."],
      ["Rendezvous không cần vòng, sao không dùng cho cụm 1.000 node?", "Vì mỗi lần tra phải tính điểm cho cả 1.000 node. Vòng băm chỉ cần một lần tìm nhị phân."],
      ["Một key quá nóng thì vòng băm có giúp không?", "Không. Vòng chỉ chia đều **số key**. Key nóng vẫn dồn vào đúng một node; phải thêm bản sao để đọc, cache phía trước, hoặc tách key đó ra."],
    ],
  },
};
