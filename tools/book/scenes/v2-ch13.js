const SCENE = (() => {
  const J = [["101", "nd01 bán 10 giá 25.500"], ["102", "nd02 bán 10 giá 25.500"], ["103", "nd03 mua 15 giá 25.500"]];
  const E3 = ["", ""];
  const acc = (who, free, held, sh) => ({ title: `Tài khoản ${who}`, rows: [["Tự do", free], ["Giữ", held], ["Cổ phiếu", sh]] });
  const O104 = ["104", "nd07 mua 30"], O105 = ["105", "nd12 bán 5"];
  return {
  id: "v2-ch13", vol: 2, ch: 13, title: "Stock exchange", vi: "Sàn giao dịch chứng khoán", folder: "vol2/ch13-stock-exchange",
  one: "Mọi lệnh đi qua **một hàng đợi có đánh số**, ghi nhật ký theo nhóm rồi khớp trong RAM; máy dự phòng chép nhật ký và khớp lại y hệt để thế chỗ khi máy chính sập.",
  search: "Step-by-step animation in Vietnamese of a stock exchange: a single sequencer, order book matching by price then time, group commit to the journal and a hot standby. Shows failover with epochs, safe resends by client id and the market data path.",
  comps: [
    { n: "Gateway", k: "api", on: ["gw"], role: "Cửa duy nhất: chặn lệnh sai giá, giới hạn tốc độ, tìm máy chính, gửi lại bằng mã lệnh cũ, ra quyết định nâng máy dự phòng.", miss: "Thiếu nó: lệnh rác chiếm chỗ trên đường ghi duy nhất." },
    { n: "Bộ đánh số", k: "queue", on: ["sq"], role: "Người ghi **duy nhất**. Gom các lệnh đang chờ, đánh số `seq` liên tiếp, ghi rồi mới khớp.", miss: "Có hai bộ đánh số thì không ai nói được lệnh nào tới trước." },
    { n: "Máy khớp lệnh", k: "worker", on: ["a", "b", "e", "ex", "en", "ea", "eb"], role: "Giữ sổ lệnh trong RAM, khớp theo giá rồi theo thời gian. Cùng nhật ký thì ra cùng kết quả.", miss: "Máy dự phòng không khớp y hệt thì lên thay là sai sổ." },
    { n: "Nhật ký", k: "file", on: ["jr", "ja", "jb", "jt"], role: "Dãy lệnh đầu vào trên đĩa, có `seq` và CRC. Chạy lại là có lại sổ lệnh.", miss: "Thiếu nó: sập là mất hết lệnh đang chờ." },
    { n: "Sổ lệnh", k: "chart", on: ["bk", "sell", "buy", "q"], role: "Hai phía mua và bán, xếp theo giá tốt nhất, cùng giá thì ai tới trước đứng trước.", miss: "Thiếu nó: phải quét cả bảng lệnh mỗi lần khớp." },
    { n: "Reporter", k: "worker", on: ["rp"], role: "Chép sự kiện sang PostgreSQL theo lô, kèm con trỏ. Vẽ nến và tra lịch sử lấy từ đây.", miss: "Thiếu nó: ai xem lịch sử cũng phải hỏi máy khớp lệnh." },
  ],
  boards: {
    bare: { cols: 4, items: {
      a: { k: "user", at: [1, 1], n: "nd01", sub: "tới trước" }, c: { k: "user", at: [1, 2], n: "nd02", sub: "tới sau" }, d: { k: "user", at: [1, 3], n: "nd03", sub: "người mua" },
      ex: { k: "worker", at: [2, 2], n: "Sàn" },
      q: { w: "cells", at: [3, 1, 2, 3], title: "Hàng đợi bán MAY, giá 25.500 ₫", rows: [{ l: "đứng trước thì khớp trước", c: ["", ""] }] },
    } },
    naive: { cols: 4, items: {
      a: { k: "user", at: [1, 1], n: "nd03", sub: "tới trước" }, c: { k: "user", at: [1, 2], n: "nd04", sub: "tới sau" },
      ea: { k: "api", at: [2, 1], n: "Máy khớp 1" }, eb: { k: "api", at: [2, 2], n: "Máy khớp 2" },
      t: { w: "table", at: [3, 1, 2, 1], title: "Cơ sở dữ liệu: lệnh bán", cols: ["Người bán", "Còn lại"], rows: [["nd01", "10"]] },
      r: { w: "table", at: [3, 2, 2, 1], title: "Đã khớp", cols: ["Người mua", "Số lượng"], rows: [E3, E3] },
    } },
    fsync: { cols: 1, items: { tl: { w: "time", at: [1, 1], title: "4 lệnh tới cùng lúc, mỗi lần chờ ghi đĩa khoảng 0,2 ms", label: "Trục thời gian", from: 0, to: 1, ticks: ["0 ms", "0,5 ms", "1 ms"], lanes: ["Mỗi lệnh ghi một lần", "Cả nhóm ghi một lần"], spans: [0, 1, 2, 3].map((i) => ({ a: i * .2, b: i * .2 + .2, t: `lệnh ${i + 1}`, c: "warn" })) } } },
    ram: { cols: 4, items: {
      u: { k: "user", at: [1, 1], n: "Người đặt lệnh" }, e: { k: "worker", at: [2, 1], n: "Máy khớp lệnh", sub: "chỉ giữ trong RAM" },
      bk: { w: "table", at: [3, 1, 2, 1], title: "Sổ lệnh trong RAM", cols: ["Ai", "Lệnh"], rows: [["nd01", "bán 10 giá 25.500"], ["nd07", "mua 30 giá 25.400"]] },
    } },
    path: { cols: 5, items: {
      u: { k: "user", at: [1, 2], n: "Người đặt lệnh" }, gw: { k: "api", at: [2, 2], n: "Gateway" }, sq: { k: "queue", at: [3, 2], n: "Bộ đánh số", sub: "một luồng ghi" },
      jr: { w: "table", at: [4, 1, 2, 1], title: "Nhật ký trên đĩa", cols: ["seq", "Lệnh"], rows: [E3, E3, E3] },
      bk: { w: "table", at: [4, 3, 2, 1], title: "Sổ lệnh trong RAM", cols: ["Bán", "Còn"], rows: [["trống", ""]] },
    } },
    lob: { cols: 4, items: {
      n: { k: "user", at: [1, 1], n: "nd03", sub: "mua 15 giá 25.500" },
      ac: { w: "table", at: [1, 2], ...acc("nd03", "1.000.000", "0", "0") },
      sell: { w: "cells", at: [2, 1, 2, 1], title: "Bên bán: giá thấp nhất trước", rows: [{ l: "25.500", c: ["nd01 10", "nd02 10"] }, { l: "25.600", c: ["nd05 20"] }] },
      buy: { w: "cells", at: [2, 2, 2, 1], title: "Bên mua: giá cao nhất trước", rows: [{ l: "25.400", c: [["nd07 30", "alt"]] }, { l: "25.350", c: [["nd08 5", "alt"], ["nd09 12", "alt"]] }] },
      tr: { w: "table", at: [4, 1], title: "Vừa khớp", cols: ["Với ai", "Giá"], rows: [E3, E3] },
    } },
    rate: { cols: 2, items: {
      t: { w: "bars", at: [1, 1], title: "Lệnh mỗi giây", rows: [["1 luồng, 1,0 lệnh mỗi lần ghi", 7, "723"], ["4 luồng, 2,0 lệnh mỗi lần ghi", 19, "1.845"], ["16 luồng, 7,7 lệnh mỗi lần ghi", 57, "5.542"], ["64 luồng, 23,3 lệnh mỗi lần ghi", 100, "9.677", "ok"]] },
      l: { w: "bars", at: [2, 1], title: "Độ trễ giữa (p50)", rows: [["1 luồng", 20, "1,11 ms"], ["4 luồng", 39, "2,15 ms"], ["16 luồng", 47, "2,56 ms"], ["64 luồng", 100, "5,46 ms", "warn"]] },
    } },
    pair: { cols: 4, items: {
      gw: { k: "api", at: [1, 2], n: "Gateway" },
      a: { k: "worker", at: [2, 1], n: "engine-a", sub: "máy chính, epoch 2", s: "good" }, b: { k: "worker", at: [2, 3], n: "engine-b", sub: "máy dự phòng" },
      ja: { w: "table", at: [3, 1, 2, 1], title: "Nhật ký của A", cols: ["seq", "Lệnh"], rows: [["103", J[2][1]], E3, E3, E3] }, jb: { w: "table", at: [3, 3, 2, 1], title: "Nhật ký của B", cols: ["seq", "Lệnh"], rows: [["103", J[2][1]], E3, E3, E3] },
    } },
    out: { cols: 5, items: {
      en: { k: "worker", at: [1, 2], n: "Máy chính" }, gw: { k: "api", at: [2, 2], n: "Gateway" },
      w: { k: "client", at: [3, 1], n: "Trình duyệt", sub: "bảng giá" }, rp: { k: "worker", at: [3, 3], n: "Reporter", v: "đã chép tới 50" },
      say: { w: "note", at: [4, 1, 2, 1], t: "Đường khớp lệnh **không bao giờ chờ** PostgreSQL.", c: "go" },
      pg: { w: "table", at: [4, 3, 2, 1], title: "PostgreSQL", cols: ["Mục", "Giá trị"], rows: [["Con trỏ eseq", "50"], ["Sự kiện đã lưu", "50"]] },
    } },
    tail: { cols: 4, items: {
      e: { k: "worker", at: [1, 1], n: "Máy khớp lệnh", sub: "vừa khởi động lại" },
      jt: { w: "table", at: [2, 1, 3, 1], title: "Nhật ký trên đĩa", cols: ["seq", "Lệnh", "CRC"], rows: [["101", J[0][1], "đúng"], ["102", J[1][1], "đúng"], ["103", "nd03 mu", "sai"]] },
    } },
    end: { cols: 2, items: {
      l: { w: "table", at: [1, 1], title: "Khi máy chính sập giữa lúc đang bắn lệnh", cols: ["Đo được", "Kết quả"], rows: [["Từ lúc sập tới lúc nhận lệnh lại", "khoảng 1,8 giây"], ["Lệnh phải gửi lại", "8"], ["Trả lời duplicate", "4"], ["Lệnh báo lỗi", "0"]], hl: { 3: "ok" } },
      n: { w: "note", at: [2, 1], t: "**Đánh số, ghi, rồi mới khớp.** Cùng dãy lệnh thì cùng kết quả, nên máy nào cũng dựng lại được.", c: "ok" },
    } },
  },
  steps: [
    { p: 0, b: "bare", h: "Cùng một giá thì ai đặt trước khớp trước", t: "nd01 và nd02 cùng bán 10 cổ phiếu MAY giá 25.500 ₫. Có người mua 15. Công bằng nghĩa là nd01 bán hết trước, nd02 bán phần còn lại.", flows: [
      { f: "a", to: "ex", m: "bán 10" }, { f: "ex", to: "q", m: "xếp hàng", set: { q: { rows: [{ l: "đứng trước thì khớp trước", c: ["nd01 10", ""] }] } } }, { f: "c", to: "ex", m: "bán 10" }, { f: "ex", to: "q", m: "xếp hàng", set: { q: { rows: [{ l: "đứng trước thì khớp trước", c: ["nd01 10", "nd02 10"] }] } } },
      { f: "d", to: "ex", m: "mua 15", c: "ok" }, { f: "ex", to: "q", m: "khớp 10 rồi 5", c: "ok", set: { q: { rows: [{ l: "nd01 đã bán hết 10, nd02 bán 5 và còn 5", c: ["", "nd02 5"] }] } } }] },

    { p: 1, b: "naive", h: "Ý đầu tiên: nhiều máy khớp chung một cơ sở dữ liệu", t: "Đông người thì thêm máy, nghe rất tự nhiên. Nhưng nd03 đặt trước lại rơi vào **máy đang bận**, còn nd04 đặt sau gặp máy rảnh.", set: { ea: { s: "hot", v: "đang bận", load: 95 }, eb: { v: "rảnh", load: 10 } }, flows: [
      { f: "a", to: "ea", m: "mua 10" }, { f: "c", to: "eb", m: "mua 10" }, { f: "eb", to: "t", m: "lấy 10", c: "bad", set: { t: { rows: [["nd01", "0"]] }, r: { rows: [["nd04", "10"], E3] } } }, { f: "ea", to: "t", m: "hết hàng", x: true, c: "bad", note: "Người tới trước lại về tay không." }], keep: ["r"] },
    { p: 1, b: "naive", reset: true, h: "Hai máy cùng đọc thấy còn 10", t: "Nếu không khóa, hai máy cùng lấy một lệnh bán: **bán 20 trong khi chỉ có 10**. Nếu khóa, mọi máy lại đứng chờ nhau ở đúng một dòng.", flows: [
      { f: "t", to: "ea", m: "còn 10", c: "warn" }, { f: "t", to: "eb", m: "còn 10", c: "warn", w: true }, { f: "ea", to: "r", m: "nd03 mua 10", c: "bad", set: { r: { rows: [["nd03", "10"], E3] } } }, { f: "eb", to: "r", m: "nd04 mua 10", c: "bad", w: true, set: { r: { rows: [["nd03", "10"], ["nd04", "10"]], hl: { 0: "bad", 1: "bad" } }, t: { rows: [["nd01", "0, đã bán tới 20"]], hl: { 0: "bad" } } } }] },
    { p: 1, b: "fsync", h: "Một máy thì công bằng, nhưng ghi đĩa từng lệnh quá chậm", t: "Muốn chắc chắn thì phải chờ đĩa xác nhận, gọi là fsync. Mỗi lệnh một lần chờ thì trần chỉ là vài nghìn lệnh mỗi giây.", set: { tl: { lanes: ["Mỗi lệnh ghi một lần", ""] } } },
    { p: 1, b: "ram", h: "Bỏ luôn việc ghi đĩa cho nhanh thì sập là mất sổ", t: "Mọi lệnh đang chờ chỉ nằm trong RAM. Máy khởi động lại với sổ trống, không ai biết ai đứng trước ai.", flows: [
      { f: "u", to: "e", m: "bán 20" }, { f: "e", to: "u", m: "đã nhận", c: "ok" }, { f: "e", to: "bk", m: "chưa lưu đĩa", x: true, c: "bad", set: { e: { s: "down", v: "đã sập" }, bk: { rows: [["trống", ""], E3], hl: { 0: "bad" } } } }] },

    { p: 2, b: "path", h: "Chặn lệnh sai ngay ở cửa", t: "Những kiểm tra rẻ làm ở gateway: bước giá, biên độ ±7%, tối đa 200 lệnh mỗi giây cho mỗi tài khoản. Lệnh rác không được chiếm chỗ trên đường ghi duy nhất.", flows: [
      { f: "u", to: "gw", m: "mua MAY giá 30.000", c: "warn" }, { f: "gw", to: "gw", m: "ngoài biên độ", note: "Giá tham chiếu 25.000, chỉ nhận 23.250 tới 26.750." }, { f: "gw", to: "u", m: "từ chối", c: "bad", note: "Bộ đánh số không hề thấy lệnh này." }], keep: ["sq"] },
    { p: 2, b: "path", h: "Đánh số, ghi nhật ký, rồi mới khớp", t: "Mọi lệnh qua **một** bộ đánh số. Số `seq` chính là thứ tự công bằng. Lệnh nằm trên đĩa trước khi chạm vào sổ lệnh.", flows: [
      { f: "gw", to: "sq", m: "3 lệnh đang chờ", n: 3 }, { f: "sq", to: "jr", m: "101 tới 103, ghi 1 lần", c: "ok", note: "Một lần fsync cho cả nhóm.", set: { jr: { rows: J, hl: { 0: "ok", 1: "ok", 2: "ok" } } } },
      { f: "sq", to: "bk", m: "khớp theo seq", set: { bk: { rows: [["nd02 giá 25.500", "5"]] } } }, { f: "sq", to: "gw", m: "kết quả", c: "ok" }, { f: "gw", to: "u", m: "đã khớp", c: "ok" }] },
    { p: 2, b: "lob", h: "Khớp giá tốt nhất trước, cùng giá thì theo hàng", t: "nd03 mua 15 giá 25.500 ₫. Lệnh mua **giữ tiền ngay**, rồi ăn dần từ đầu hàng cho tới khi đủ.", flows: [
      { f: "n", to: "ac", m: "giữ 382.500 ₫", note: "15 × 25.500.", set: { ac: acc("nd03", "617.500", "382.500", "0") } }, { f: "n", to: "sell", m: "mua 15" },
      { f: "sell", to: "tr", m: "nd01: 10", c: "ok", set: { sell: { rows: [{ l: "25.500", c: ["nd02 10"] }, { l: "25.600", c: ["nd05 20"] }] }, tr: { rows: [["nd01: 10", "25.500"], E3] }, ac: acc("nd03", "617.500", "127.500", "10") } },
      { f: "sell", to: "tr", m: "nd02: 5", c: "ok", note: "nd02 còn 5, vẫn đứng đầu hàng.", set: { sell: { rows: [{ l: "25.500", c: ["nd02 5"] }, { l: "25.600", c: ["nd05 20"] }] }, tr: { rows: [["nd01: 10", "25.500"], ["nd02: 5", "25.500"]] }, ac: acc("nd03", "617.500", "0", "15") } }] },
    { p: 2, b: "lob", h: "Giá khớp là giá của lệnh đang nằm chờ", t: "nd04 chịu mua tới 25.600, nhưng gặp người bán 25.500 thì chỉ trả **25.500**. Phần giữ thừa được trả lại ngay.", set: { n: { n: "nd04", sub: "mua 5 giá 25.600" }, ac: acc("nd04", "1.000.000", "0", "0"), tr: { rows: [E3, E3] } }, flows: [
      { f: "n", to: "ac", m: "giữ 128.000 ₫", note: "5 × 25.600.", set: { ac: acc("nd04", "872.000", "128.000", "0") } }, { f: "n", to: "sell", m: "mua 5" },
      { f: "sell", to: "tr", m: "nd02: 5", c: "ok", note: "Trả 127.500, nhận lại 500 ₫.", set: { sell: { rows: [{ l: "25.500", c: [""] }, { l: "25.600", c: ["nd05 20"] }] }, tr: { rows: [["nd02: 5", "25.500"], E3] }, ac: acc("nd04", "872.500", "0", "5") } }] },
    { p: 2, b: "lob", h: "Không khớp hết thì nằm chờ hoặc hủy, tùy loại lệnh", t: "Lệnh GTC để phần còn lại nằm trong sổ. Lệnh IOC thì **hủy ngay** phần còn lại. nd06 dùng IOC mua 30, mà bên bán chỉ có 20.", set: { n: { n: "nd06", sub: "mua 30 giá 25.600, IOC" }, ac: acc("nd06", "1.000.000", "0", "0"), tr: { rows: [E3, E3] } }, flows: [
      { f: "n", to: "ac", m: "giữ 768.000 ₫", note: "30 × 25.600.", set: { ac: acc("nd06", "232.000", "768.000", "0") } }, { f: "n", to: "sell", m: "mua 30" },
      { f: "sell", to: "tr", m: "nd05: 20", c: "ok", set: { sell: { rows: [{ l: "25.500", c: [""] }, { l: "25.600", c: [""] }] }, tr: { rows: [["nd05: 20", "25.600"], E3] }, ac: acc("nd06", "232.000", "256.000", "20") } },
      { f: "n", to: "ac", m: "hủy 10, trả tiền giữ", c: "warn", note: "10 × 25.600 = 256.000 về lại tiền tự do.", set: { ac: acc("nd06", "488.000", "0", "20") } }] },
    { p: 2, b: "fsync", h: "Gom nhóm: nhiều lệnh dùng chung một lần ghi đĩa", t: "Trong lúc đĩa đang ghi, lệnh mới cứ xếp hàng. Lần ghi sau chở **tất cả** những lệnh đang chờ, tối đa 512.", set: { tl: { spans: [...[0, 1, 2, 3].map((i) => ({ a: i * .2, b: i * .2 + .2, t: `lệnh ${i + 1}`, c: "warn" })), { a: 0, b: .2, t: "4 lệnh", c: "ok", lane: 1 }] } } },
    { p: 2, b: "rate", h: "Càng đông, mỗi lần ghi càng chở được nhiều", t: "Từ 1 lên 64 luồng gửi song song: số lệnh mỗi giây tăng hơn 13 lần, đổi lại mỗi lệnh chờ lâu hơn khoảng 5 lần. Độ trễ này gồm cả HTTP và chờ máy dự phòng." },
    { p: 2, b: "pair", h: "Máy dự phòng nóng chép nhật ký từng nhóm", t: "B liên tục hỏi xin nhật ký tiếp theo. Mỗi câu hỏi cũng là lời báo **đã lưu tới đâu**. A chờ lời báo đó, tối đa 200 ms, rồi mới trả lời khách.", flows: [
      { f: "gw", to: "a", m: "nd07 mua 30" }, { f: "a", to: "ja", m: "104, rồi khớp", c: "ok", set: { ja: { rows: [["103", J[2][1]], O104, E3, E3], hl: { 1: "ok" } } } }, { f: "b", to: "a", m: "cho tôi sau 103", c: "alt" }, { f: "a", to: "b", m: "dòng 104", c: "alt" }, { f: "b", to: "jb", m: "lưu 104", c: "ok", set: { jb: { rows: [["103", J[2][1]], O104, E3, E3], hl: { 1: "ok" } } } },
      { f: "b", to: "a", m: "cho tôi sau 104", c: "alt", note: "Nghĩa là B đã có 104." }, { f: "a", to: "gw", m: "đã nhận lệnh", c: "ok" }] },
    { p: 2, b: "pair", h: "Nhật ký lưu lệnh, không lưu kết quả", t: "Máy khớp lệnh không đọc đồng hồ, mạng hay số ngẫu nhiên. Giờ của lệnh cũng lấy từ nhật ký. Vì vậy **cùng dãy lệnh thì cùng sổ lệnh**.", flows: [
      { f: "ja", to: "a", m: "khớp 104", set: { a: { v: "cùng dấu vân tay" } } }, { f: "jb", to: "b", m: "khớp 104", w: true, note: "B luôn có sẵn sổ lệnh, lên thay là chạy được ngay.", set: { b: { v: "cùng dấu vân tay" } } }] },
    { p: 2, b: "out", h: "Người xem và người tra lịch sử đứng ngoài đường khớp lệnh", t: "Bảng giá nhận một luồng tin mỗi 100 ms. Lịch sử và nến do reporter chép dần sang PostgreSQL.", flows: [
      { f: "en", to: "gw", m: "tin mới, 10 lần mỗi giây" }, { f: "gw", to: "w", m: "10 mức giá, giao dịch", c: "ok" }, { f: "rp", to: "gw", m: "sự kiện sau 50?", c: "alt" }, { f: "gw", to: "rp", m: "51 tới 60", c: "alt" }, { f: "rp", to: "pg", m: "cả lô kèm con trỏ", c: "ok", note: "Trong một giao dịch.", set: { pg: { rows: [["Con trỏ eseq", "60"], ["Sự kiện đã lưu", "60"]], hl: { 0: "ok", 1: "ok" } }, rp: { v: "đã chép tới 60" } } }], keep: ["say"] },

    { p: 3, b: "pair", reset: true, h: "Máy chính sập ngay sau khi ghi thêm một lệnh", t: "A đã ghi 105 nhưng B chưa kịp chép. Gateway hỏi thăm mỗi 0,3 giây, không thấy trả lời quá **1,5 giây** thì nâng B lên và tăng epoch, tức số nhiệm kỳ.", set: { ja: { rows: [["103", J[2][1]], O104, O105, E3], hl: { 2: "warn" } }, jb: { rows: [["103", J[2][1]], O104, E3, E3] }, a: { s: "down", sub: "epoch 2", v: "đã sập" } }, flows: [
      { f: "gw", to: "a", m: "còn sống không?", x: true, c: "bad" }, { f: "gw", to: "gw", m: "chờ quá 1,5 giây", c: "warn" }, { f: "gw", to: "b", m: "lên làm máy chính", c: "ok", set: { b: { sub: "máy chính, epoch 3", s: "good" } } }] },
    { p: 3, b: "pair", h: "Gửi lại những lệnh chưa có trả lời, bằng mã cũ", t: "Gateway không biết A đã kịp làm gì, nên gửi lại hết. Mã lệnh của khách giúp B phân biệt lệnh **đã có** với lệnh thật sự mới.", flows: [
      { f: "gw", to: "b", m: "nd07 mua 30, gửi lại", c: "warn" }, { f: "b", to: "gw", m: "duplicate", c: "ok", note: "Đã chép kịp ở seq 104, không đặt lần hai." }, { f: "gw", to: "b", m: "nd15 mua 3" }, { f: "b", to: "jb", m: "105", c: "ok", note: "Một lệnh mới chen vào trước.", set: { jb: { rows: [["103", J[2][1]], O104, ["105", "nd15 mua 3"], E3], hl: { 2: "ok" } } } },
      { f: "gw", to: "b", m: "nd12 bán 5, gửi lại", c: "warn" }, { f: "b", to: "jb", m: "106", c: "ok", note: "B chưa từng thấy, nên nhận như lệnh mới.", set: { jb: { rows: [["103", J[2][1]], O104, ["105", "nd15 mua 3"], ["106", "nd12 bán 5"]], hl: { 2: "ok", 3: "ok" } } } }] },
    { p: 3, b: "pair", h: "Máy cũ sống lại và vẫn tưởng mình là máy chính", t: "Hai nhật ký đã khác nhau từ dòng 105. Epoch 2 nhỏ hơn 3, nên A phải **xóa nhật ký của mình** và chép lại từ B.", set: { a: { s: "warn", sub: "tưởng là chính, epoch 2", v: "vừa sống lại" }, jb: { hl: {} }, ja: { hl: { 2: "bad" } } }, flows: [
      { f: "gw", to: "a", m: "đi theo B, epoch 3", c: "warn" }, { f: "a", to: "ja", m: "xóa", c: "bad", note: "Dòng 105 của A chưa từng được xác nhận với ai.", set: { ja: { rows: [E3, E3, E3, E3], hl: {} } } }, { f: "a", to: "b", m: "cho tôi từ đầu", c: "alt" }, { f: "b", to: "a", m: "toàn bộ nhật ký", c: "alt" },
      { f: "a", to: "ja", m: "chép lại", c: "ok", set: { ja: { rows: [["103", J[2][1]], O104, ["105", "nd15 mua 3"], ["106", "nd12 bán 5"]], hl: { 2: "ok", 3: "ok" } }, a: { s: "", sub: "máy dự phòng, epoch 3", v: "cùng dấu vân tay" } } }] },
    { p: 3, b: "tail", h: "Mất điện khi đang ghi dở một dòng", t: "Lúc khởi động, máy đọc từ đầu và kiểm từng dòng. Gặp dòng sai CRC hoặc sai số thứ tự thì **cắt bỏ phần đuôi**. Đo thật: chạy lại 17.394 lệnh trong 146 ms.", flows: [
      { f: "e", to: "jt", m: "đọc, kiểm CRC", c: "alt", set: { jt: { hl: { 0: "ok", 1: "ok", 2: "bad" } } } }, { f: "e", to: "jt", m: "cắt từ dòng 103", c: "warn", note: "Khách của lệnh này chưa nhận trả lời, nên sẽ gửi lại.", set: { jt: { hl: { 0: "ok", 1: "ok", 2: "off" } } } }, { f: "jt", to: "e", m: "chạy lại 101, 102", c: "ok", set: { e: { v: "có lại sổ lệnh", s: "good" } } }] },
    { p: 3, b: "out", reset: true, h: "Reporter chết khi đang chép dở một lô", t: "Dữ liệu và con trỏ cùng một giao dịch, nên lô đó coi như chưa từng có. Bật lại thì hỏi tiếp từ 50, **không sót, không đếm hai lần**.", flows: [
      { f: "gw", to: "rp", m: "51 tới 60", c: "alt" }, { f: "rp", to: "pg", m: "cả lô", x: true, c: "bad", note: "Chết trước khi commit. Sàn vẫn khớp lệnh bình thường.", set: { rp: { s: "down", v: "đã chết" } } }, { f: "pg", to: "rp", m: "con trỏ: 50", c: "alt", note: "Reporter bật lại và đọc con trỏ.", set: { rp: { s: "", v: "đọc tiếp từ 50" } } },
      { f: "rp", to: "gw", m: "sự kiện sau 50?", c: "alt" }, { f: "gw", to: "rp", m: "51 tới 60", c: "alt" }, { f: "rp", to: "pg", m: "cả lô kèm con trỏ", c: "ok", set: { pg: { rows: [["Con trỏ eseq", "60"], ["Sự kiện đã lưu", "60"]], hl: { 0: "ok", 1: "ok" } }, rp: { v: "đã chép tới 60" } } }] },

    { p: 4, b: "end", h: "Điều cần giữ lại", t: "Tốc độ không tới từ nhiều máy cùng khớp, mà tới từ **một** người ghi không phải chờ ai." },
  ],
  book: {
    nums: [["723 lên 9.677", "lệnh mỗi giây khi tăng từ 1 lên 64 luồng gửi, nhờ ghi nhóm"], ["0,2 ms", "một lần fsync trên máy thử"], ["200 ms", "máy chính chờ máy dự phòng xác nhận lâu nhất"], ["1,5 giây", "không thấy máy chính quá mức này thì nâng máy dự phòng"], ["±7%", "biên độ giá quanh giá tham chiếu"]],
    ask: ["Khớp theo giá, cùng giá thì theo thời gian đặt.", "Không mất lệnh đã trả lời khách, kể cả khi máy sập.", "Máy chính chết thì có máy khác thay trong vài giây.", "Gửi lại không thành đặt hai lần.", "Bảng giá trực tiếp và lịch sử không làm chậm việc khớp."],
    naive: [
      ["Nhiều máy khớp chung một cơ sở dữ liệu", "Người tới trước rơi vào máy bận, người tới sau khớp mất", "Một bộ đánh số cho mọi lệnh"],
      ["Đọc lệnh bán rồi ghi lại số còn", "Hai máy cùng bán 10 thành 20", "Một luồng ghi, không có hai lệnh chạy song song"],
      ["Ghi đĩa cho từng lệnh", "Trần vài nghìn lệnh mỗi giây", "Gom nhóm, tối đa 512 lệnh một lần fsync"],
      ["Chỉ giữ sổ lệnh trong RAM", "Sập là mất sổ và mất thứ tự", "Ghi nhật ký trước, khớp sau; có máy dự phòng"],
      ["Cứ thấy máy chính im là lên thay", "Máy cũ sống lại, hai máy cùng tự nhận là chính", "Epoch: nhiệm kỳ cao hơn thắng"],
    ],
    flow: [
      ["Một lệnh", ["Gateway kiểm mã, khối lượng, bước giá, biên độ, tốc độ, gán mã lệnh nếu thiếu", "Bộ đánh số gom lệnh đang chờ, gán `seq` và giờ", "Ghi cả nhóm vào nhật ký, một lần fsync", "Khớp từng lệnh theo `seq` trong RAM; ở đây mới xét đủ tiền, đủ cổ phiếu", "Chờ máy dự phòng xác nhận, tối đa 200 ms", "Trả kết quả qua gateway"]],
      ["Khớp", ["Giữ tiền hoặc giữ cổ phiếu", "Lấy giá tốt nhất phía đối diện, trong giá đó lấy lệnh tới trước", "Khớp ở giá của lệnh nằm chờ, trả lại phần tiền giữ thừa", "Còn dư: GTC nằm lại sổ, IOC thì hủy"]],
      ["Chuyển máy chính", ["Gateway không thấy máy chính quá 1,5 giây", "Nâng máy dự phòng có `seq` cao nhất, epoch tăng 1", "Gửi lại lệnh chưa có trả lời, cùng mã", "Máy cũ sống lại với epoch thấp hơn thì xóa nhật ký và chép lại"]],
      ["Báo cáo", ["Reporter hỏi sự kiện sau con trỏ", "Ghi lô sự kiện và con trỏ trong một giao dịch", "Cộng dồn nến 1 phút"]],
    ],
    why: [
      ["Một luồng ghi duy nhất", "Công bằng, không khóa, không tranh chấp", "Không thêm máy để nhanh hơn được; phải chia mã chứng khoán ra nhiều cụm"],
      ["Ghi nhóm", "Thông lượng tăng hơn 13 lần trong lần đo", "Từng lệnh chờ lâu hơn"],
      ["Nhật ký lưu lệnh đầu vào", "Gọn, máy dự phòng tự khớp lại được", "Máy khớp phải tất định tuyệt đối"],
      ["Sao chép nửa đồng bộ", "Lệnh đã trả lời gần như chắc chắn có ở hai máy", "Trả lời chậm hơn; quá 200 ms vẫn trả lời nên không phải tuyệt đối"],
      ["Kiểm tra rẻ ở gateway, xét tiền ở máy khớp", "Đường ghi không tốn chỗ cho lệnh rác", "Hai nơi cùng có luật"],
      ["Báo cáo tách riêng", "PostgreSQL chậm hay chết không ảnh hưởng khớp lệnh", "Lịch sử trễ một chút"],
    ],
    fail: [
      ["Máy chính sập", "Khoảng 1,8 giây sau máy dự phòng nhận lệnh; lệnh chưa có trả lời được gửi lại"],
      ["Máy cũ sống lại", "Epoch thấp hơn nên bị hạ, xóa nhật ký và chép lại"],
      ["Máy dự phòng mất kết nối quá 2 giây", "Máy chính thôi chờ và chạy một mình"],
      ["Ghi dở một dòng nhật ký", "Sai CRC, cắt bỏ phần đuôi khi khởi động"],
      ["Reporter chết", "Sàn vẫn chạy; bật lại đọc tiếp từ con trỏ"],
      ["Mạng chia đôi, máy chính vẫn sống", "Có lúc hai máy cùng là chính; gateway chỉ gửi cho epoch cao, nhưng bản thật cần Raft hoặc khóa có fencing token"],
    ],
    terms: [["Sổ lệnh", "các lệnh đang chờ, xếp theo giá rồi theo thời gian"], ["Bộ đánh số", "nơi duy nhất quyết định lệnh nào trước, còn gọi là sequencer"], ["fsync", "chờ đĩa xác nhận đã ghi thật"], ["Ghi nhóm", "nhiều lệnh dùng chung một lần fsync"], ["Epoch", "số nhiệm kỳ của máy chính, cao hơn thì thắng"], ["Tất định", "cùng đầu vào luôn ra cùng kết quả"], ["IOC và GTC", "khớp được bao nhiêu thì khớp rồi hủy phần dư, và nằm chờ tới khi khớp hoặc hủy"], ["Dự phòng nóng", "máy thứ hai luôn chạy theo, lên thay được ngay"]],
    remember: ["Công bằng cần **một** chỗ đánh số.", "Đánh số, ghi, rồi mới khớp.", "Gom nhóm biến giới hạn của đĩa thành chuyện nhỏ khi đông người.", "Lưu lệnh đầu vào thì máy khớp phải tất định: không đồng hồ, không ngẫu nhiên.", "Giá khớp là giá của lệnh nằm chờ.", "Chuyển máy chính cần ba thứ: nhật ký đã chép, epoch, và mã lệnh để gửi lại.", "Đừng để người xem đứng trên đường của người đặt lệnh."],
    qa: [
      ["Vì sao chỉ được một bộ đánh số cho mỗi mã?", "Hai bộ đánh số sinh ra hai dãy thứ tự, và không có cách nào nói lệnh nào trước giữa hai dãy. Muốn chia tải thì chia theo mã, mỗi mã vẫn chỉ có một bộ."],
      ["Vì sao giờ của lệnh do bộ đánh số gán và ghi vào nhật ký?", "Nếu máy dự phòng tự đọc đồng hồ khi chạy lại thì mỗi máy ra một giờ khác nhau, trạng thái không còn giống nhau."],
      ["Máy chính sập, 3 lệnh đã ghi mà chưa chép thì khách thấy gì?", "Khách chưa nhận được trả lời, gateway gửi lại và máy mới khớp chúng như lệnh mới. Nếu khách đã nhận trả lời vì quá 200 ms chờ thì lệnh đó mất thật; tăng `REPL_WAIT_MS` làm khả năng này nhỏ đi nhưng trả lời chậm hơn."],
      ["Vì sao máy cũ không gửi phần thừa sang máy mới?", "Phần đó chưa được xác nhận, và các lệnh ấy có thể đã được gửi lại rồi khớp ở `seq` khác. Gửi sang sẽ thành khớp hai lần và phá thứ tự."],
      ["Chuyển việc xét đủ tiền ra gateway được không?", "Không an toàn. Số dư đổi sau mỗi lệnh khớp, gateway chỉ thấy số cũ, nên hai lệnh liền nhau có thể cùng được cho qua."],
      ["Ghi con trỏ của reporter ở giao dịch riêng thì sao?", "Chết ở giữa hai giao dịch: dữ liệu đã vào mà con trỏ chưa tăng, bật lại sẽ chép lô đó lần nữa và nến bị cộng hai lần."],
    ],
  },
  };
})();
