const SCENE = {
  id: "v2-ch11", vol: 2, ch: 11, title: "Payment system", vi: "Hệ thống thanh toán", folder: "vol2/ch11-payment-system",
  one: "Mỗi việc liên quan tới tiền có **một mã duy nhất** và được lưu trước khi gọi ra ngoài; tiền chỉ đi vào sổ cái kép, rồi mỗi ngày đối soát với file của cổng thanh toán.",
  search: "Step-by-step animation in Vietnamese of a payment system: checkout, signed webhooks, inbox and outbox tables, double-entry ledger, refunds and daily reconciliation. Shows how lost, duplicated and late webhooks are handled without losing or double counting money.",
  comps: [
    { n: "API", k: "api", on: ["api"], role: "Nhận đơn, tự tính số tiền, gọi cổng thanh toán, nhận webhook và đổi trạng thái đơn.", miss: "Thiếu nó: trình duyệt phải tự báo giá và tự báo đã trả, không tin được." },
    { n: "Cổng thanh toán", k: "money", on: ["psp"], role: "Bên ngoài, giữ trang trả tiền và thu tiền thật. Báo kết quả bằng webhook có chữ ký.", miss: "Ta không kiểm soát được nó: nó có thể lỗi, báo trễ, báo hai lần hoặc im lặng." },
    { n: "Bảng đơn", k: "db", on: ["co"], role: "Trạng thái của từng đơn. Chỉ đổi theo mũi tên hợp lệ, và dòng bị khóa trong lúc đổi.", miss: "Thiếu nó: máy chết giữa lúc gọi ra ngoài là mất dấu đơn." },
    { n: "Inbox", k: "mail", on: ["ib"], role: "Sổ các sự kiện đã nhận, khóa chính là mã sự kiện.", miss: "Thiếu nó: webhook gửi hai lần thì xử lý hai lần." },
    { n: "Outbox", k: "queue", on: ["ob"], role: "Danh sách việc phải làm tiếp, ghi **cùng giao dịch** với việc đổi trạng thái.", miss: "Thiếu nó: đơn đã trả tiền nhưng máy chết, không ai ghi sổ." },
    { n: "Vòng lặp nền", k: "worker", on: ["wk"], role: "Lấy việc từ outbox để ghi sổ, tạo lại phiên bị lỗi, tự hỏi những đơn chờ quá lâu.", miss: "Thiếu nó: mọi trục trặc phải chờ người sửa tay." },
    { n: "Sổ cái kép", k: "db", on: ["lg", "lt", "wl", "led"], role: "Mỗi khoản tiền ghi ít nhất hai dòng, tổng Nợ bằng tổng Có. Chỉ ghi thêm, không sửa.", miss: "Thiếu nó: số dư sai mà không ai chỉ ra được sai từ đâu." },
    { n: "Đối soát", k: "search", on: ["rec"], role: "Mỗi ngày so từng dòng trong file của cổng với sổ của ta.", miss: "Thiếu nó: hai bên lệch nhau mà cả hai đều tưởng mình đúng." },
    { n: "Ngân hàng", k: "money", on: ["bank"], role: "Tiền thật về tài khoản của sàn, chỉ ghi nhận khi đối soát khớp hết.", miss: "Ghi nhận sớm thì che mất chỗ lệch." },
  ],
  boards: {
    bare: { cols: 5, items: {
      b: { k: "client", at: [1, 1], n: "Người mua", sub: "giỏ 790.000 ₫" }, api: { k: "api", at: [2, 1], n: "Sàn bán hàng" }, psp: { k: "money", at: [3, 1], n: "Cổng thanh toán", sub: "thu phí 1,5%" },
      t: { w: "table", at: [4, 1, 2, 1], title: "790.000 ₫ thuộc về ai", cols: ["Bên nhận", "Số tiền"], rows: [["Gốm Bến Nước", ""], ["Trà Đồi Mây", ""], ["Hoa hồng của sàn", ""], ["Tổng", "790.000"]] },
    } },
    naive: { cols: 5, items: {
      b: { k: "client", at: [1, 1, 1, 2], n: "Người mua" }, api: { k: "api", at: [2, 1, 1, 2], n: "API" }, psp: { k: "money", at: [3, 1], n: "Cổng thanh toán" },
      pt: { w: "table", at: [4, 1, 2, 1], title: "Tiền cổng đã thu", cols: ["Của ai", "Số tiền"], rows: [["", ""], ["", ""]] },
      od: { w: "table", at: [4, 2, 2, 1], title: "Đơn trong sổ ta", cols: ["Đơn", "Trạng thái"], rows: [["chưa có", ""]] },
    } },
    bal: { cols: 4, items: {
      psp: { k: "money", at: [1, 1], n: "Cổng thanh toán" }, api: { k: "api", at: [2, 1], n: "API", sub: "cứ nhận là cộng" },
      t: { w: "table", at: [3, 1, 2, 1], title: "Cột số dư", cols: ["Người bán", "Số dư"], rows: [["Gốm Bến Nước", "0"]] },
      say: { w: "note", at: [3, 2, 2, 1], t: "Dư ra **399.000 ₫**, và cột số dư không kể được vì sao.", c: "bad", hide: true },
    } },
    main: { cols: 5, items: {
      b: { k: "client", at: [1, 1, 1, 2], n: "Người mua", sub: "khóa k9" }, api: { k: "api", at: [2, 1, 1, 2], n: "API" }, psp: { k: "money", at: [3, 1], n: "Cổng thanh toán" },
      ss: { w: "table", at: [4, 1, 2, 1], title: "Phiên ở cổng thanh toán", cols: ["merchant_ref", "Phiên", "Kết quả"], rows: [["", "", ""]] },
      co: { w: "table", at: [4, 2, 2, 1], title: "Đơn của ta", cols: ["Đơn", "Khóa", "Trạng thái"], rows: [["", "", ""]] },
    } },
    hook: { cols: 5, items: {
      psp: { k: "money", at: [1, 2], n: "Cổng thanh toán" }, api: { k: "api", at: [2, 2], n: "API" },
      co: { w: "table", at: [3, 1, 2, 1], title: "Đơn", cols: ["Đơn", "Trạng thái"], rows: [["d1", "pending"]] },
      ib: { w: "table", at: [3, 2, 2, 1], title: "Inbox: sự kiện đã nhận", cols: ["Mã sự kiện", "Hiệu lực"], rows: [["", ""], ["", ""]] },
      ob: { w: "table", at: [3, 3, 2, 1], title: "Outbox: việc phải làm", cols: ["Việc", "Tình trạng"], rows: [["", ""]] },
      lg: { k: "db", at: [5, 2], n: "Sổ cái kép", v: "chưa ghi gì" }, wk: { k: "worker", at: [5, 3], n: "Vòng lặp nền" },
    } },
    book: { cols: 2, items: {
      lt: { w: "table", at: [1, 1], title: "Bút toán pay:d1", cols: ["Tài khoản", "Nợ", "Có"], rows: [["Cổng thanh toán còn giữ", "778.150", ""], ["Phí cổng 1,5%", "11.850", ""], ["Người bán Gốm Bến Nước", "", "399.000"], ["Người bán Trà Đồi Mây", "", "351.500"], ["Hoa hồng sàn 5%", "", "39.500"], ["Tổng", "790.000", "790.000"]] },
      wl: { w: "table", at: [2, 1], title: "Số dư các tài khoản", cols: ["Tài khoản", "Số dư"], rows: [["Cổng thanh toán còn giữ", "0"], ["Phí cổng", "0"], ["Ví Gốm Bến Nước", "0"], ["Ví Trà Đồi Mây", "0"], ["Hoa hồng sàn", "0"]] },
    } },
    keys: { cols: 1, items: { t: { w: "table", at: [1, 1], title: "Mỗi chỗ có thể trùng có một khóa riêng", cols: ["Việc bị làm hai lần", "Khóa chặn", "Lần thứ hai thì sao"], rows: [["Người mua bấm hai lần", "Idempotency-Key của đơn", "nhận lại đơn cũ; khác giỏ thì 409"], ["API gọi lại cổng", "merchant_ref = mã đơn", "cổng trả lại phiên cũ"], ["Webhook gửi lại", "mã sự kiện trong inbox", "trả 200, không làm gì"], ["Một dòng outbox xử lý lại", "ref của bút toán, như pay:d1", "bỏ qua, không ghi lần hai"], ["Hoàn tiền gửi lại", "khóa riêng của lần hoàn", "nhận lại lần hoàn cũ"]] } } },
    recon: { cols: 5, items: {
      f: { w: "table", at: [1, 1, 2, 1], title: "File của cổng thanh toán", cols: ["Dòng", "Số tiền", "Phí"], rows: [["thu d1", "790.000", "11.850"], ["hoàn h1", "-395.000", "0"]] },
      o: { w: "table", at: [1, 2, 2, 1], title: "Sổ của ta", cols: ["Dòng", "Số tiền", "Phí"], rows: [["thu d1", "790.000", "11.850"], ["hoàn h1", "-395.000", "0"]] },
      rec: { k: "search", at: [3, 1, 1, 2], n: "Đối soát", sub: "mỗi ngày một lần" },
      is: { w: "table", at: [4, 1, 2, 1], title: "Kết quả", cols: ["Dòng", "Kết luận"], rows: [["thu d1", ""], ["hoàn h1", ""]] },
      bank: { k: "money", at: [4, 2, 2, 1], n: "Ngân hàng của sàn", v: "chưa ghi nhận" },
    } },
    guard: { cols: 3, items: {
      x: { k: "client", at: [1, 1], n: "Ai đó mở SQL" }, led: { k: "db", at: [2, 1], n: "Sổ cái kép", sub: "có trigger canh", v: "Nợ = Có" },
      say: { w: "note", at: [3, 1], t: "Ghi nhầm thì ghi thêm **bút toán đảo**, không xóa dòng cũ.", c: "ok", hide: true },
    } },
    end: { cols: 2, items: {
      l: { w: "bars", at: [1, 1], title: "300 lần trả khi cổng trục trặc nặng", rows: [["Webhook bị mất", 100, "64", "bad"], ["Tìm lại nhờ tự hỏi", 100, "64", "ok"], ["Webhook gửi hai lần", 72, "46", "warn"], ["Đơn bị ghi sổ hai lần", 0, "0", "ok"]] },
      n: { w: "note", at: [2, 1], t: "**Lưu trước, gọi sau.** Mọi việc có mã riêng. Tiền vào sổ kép. Cuối ngày vẫn phải đối soát.", c: "ok" },
    } },
  },
  steps: [
    { p: 0, b: "bare", h: "Trả một lần, tiền chia cho nhiều người", t: "Giỏ hàng có đồ của hai người bán. Sàn giữ 5% hoa hồng của mỗi người. Từng đồng phải có chủ, cộng lại đúng bằng số khách trả.", flows: [
      { f: "b", to: "api", m: "trả 790.000 ₫" }, { f: "api", to: "psp", m: "nhờ thu hộ", note: "Sàn không chạm vào thẻ của khách." }, { f: "psp", to: "api", m: "đã thu", c: "ok" },
      { f: "api", to: "t", m: "chia tiền", c: "alt", note: "420.000 và 370.000, mỗi phần trừ 5%.", set: { t: { rows: [["Gốm Bến Nước", "399.000"], ["Trà Đồi Mây", "351.500"], ["Hoa hồng của sàn", "39.500"], ["Tổng", "790.000"]], hl: { 3: "ok" } } } }] },

    { p: 1, b: "naive", h: "Ý đầu tiên: thu tiền xong rồi mới lưu đơn", t: "Nghe hợp lý: chưa có tiền thì chưa có đơn. Nhưng API có thể chết đúng lúc **đã thu mà chưa lưu**.", flows: [
      { f: "b", to: "api", m: "trả 790.000 ₫" }, { f: "api", to: "psp", m: "thu tiền", set: { pt: { rows: [["người mua", "790.000"], ["", ""]] } } }, { f: "psp", to: "api", m: "đã thu", c: "ok", set: { api: { s: "down", v: "chết trước khi lưu" } } },
      { f: "api", to: "od", m: "lưu đơn", x: true, c: "bad", note: "Khách mất tiền, sàn không có dấu vết gì.", set: { od: { rows: [["không có đơn nào", ""]], hl: { 0: "bad" } } } }] },
    { p: 1, b: "naive", h: "Khách bấm lại, và bị thu lần hai", t: "Không có mã chung giữa hai lần gọi, nên cổng thanh toán coi đây là một khoản hoàn toàn mới.", set: { api: { s: "", v: "vừa sống lại" } }, flows: [
      { f: "b", to: "api", m: "bấm trả lần nữa" }, { f: "api", to: "psp", m: "thu tiền", c: "bad", set: { pt: { rows: [["người mua", "790.000"], ["người mua", "790.000"]], hl: { 0: "bad", 1: "bad" } } } }, { f: "api", to: "od", m: "lưu đơn", set: { od: { rows: [["d1", "đã trả"]], hl: {} } } }] },
    { p: 1, b: "naive", reset: true, h: "Tin trình duyệt quay về là đã trả tiền", t: "Trả xong, cổng đưa khách về trang kết quả. Nếu lấy việc đó làm bằng chứng thì chỉ cần **gõ thẳng địa chỉ** là có hàng.", set: { b: { n: "Kẻ gian" }, od: { rows: [["d2", "chờ trả"]] } }, flows: [
      { f: "b", to: "api", m: "mở /ket-qua/d2", c: "bad", note: "Chưa hề ghé qua cổng thanh toán." }, { f: "api", to: "od", m: "đã trả", c: "bad", set: { od: { rows: [["d2", "đã trả"]], hl: { 0: "bad" } } } }], keep: ["pt"] },
    { p: 1, b: "bal", h: "Cộng thẳng vào cột số dư mỗi khi có webhook", t: "Webhook là lời báo cổng gửi về máy chủ ta. Nó có thể tới **hai lần**, và lần nào cột số dư cũng tăng.", flows: [
      { f: "psp", to: "api", m: "đã trả d1" }, { f: "api", to: "t", m: "+399.000", set: { t: { rows: [["Gốm Bến Nước", "399.000"]] } } },
      { f: "psp", to: "api", m: "đã trả d1 (gửi lại)", c: "bad" }, { f: "api", to: "t", m: "+399.000", c: "bad", set: { t: { rows: [["Gốm Bến Nước", "798.000"]], hl: { 0: "bad" } }, say: { hide: false } } }] },

    { p: 2, b: "main", h: "Lưu đơn trước, rồi mới gọi ra ngoài", t: "Trình duyệt gửi kèm một khóa. Đơn có mặt trong sổ với trạng thái `created`, nên API chết lúc nào cũng còn dấu vết để làm tiếp.", flows: [
      { f: "b", to: "api", m: "tạo đơn, khóa k9", note: "Chỉ gửi mã hàng và số lượng. Giá do máy chủ tính." }, { f: "api", to: "co", m: "INSERT d1", c: "ok", note: "Cùng khóa k9 gửi lại thì nhận lại đơn d1.", set: { co: { rows: [["d1", "k9", "created"]], hl: { 0: "ok" } } } }] },
    { p: 2, b: "main", h: "Đưa mã đơn cho cổng thanh toán làm mã chống trùng", t: "`merchant_ref` là mã đơn. Gọi lại bao nhiêu lần, cổng thấy mã cũ thì trả về **đúng phiên cũ**.", flows: [
      { f: "api", to: "psp", m: "tạo phiên cho d1" }, { f: "psp", to: "ss", m: "phiên mới", c: "alt", set: { ss: { rows: [["d1", "ss_1", "chờ trả"]] } } }, { f: "psp", to: "api", m: "ss_1 và địa chỉ trả", c: "ok" },
      { f: "api", to: "co", m: "pending", set: { co: { rows: [["d1", "k9", "pending"]], hl: {} } } }, { f: "api", to: "b", m: "địa chỉ trang trả tiền" }] },
    { p: 2, b: "main", h: "Khách trả xong và quay về, nhưng đơn vẫn đang chờ", t: "Trang kết quả chỉ để **xem**. Sự thật chỉ tới từ máy chủ của cổng, không tới từ trình duyệt.", flows: [
      { f: "b", to: "psp", m: "trả tiền", set: { ss: { rows: [["d1", "ss_1", "thành công"]], hl: { 0: "ok" } } } }, { f: "psp", to: "b", m: "về /ket-qua/d1" }, { f: "b", to: "api", m: "đơn d1 sao rồi?" }, { f: "api", to: "b", m: "đang chờ xác nhận", c: "warn" }], keep: ["co"] },
    { p: 2, b: "hook", h: "Webhook tới: kiểm chữ ký rồi ghi ba thứ một lượt", t: "Inbox, trạng thái đơn và outbox nằm trong **một giao dịch**: hoặc có cả ba, hoặc không có gì.", flows: [
      { f: "psp", to: "api", m: "ev_42: đã trả" }, { f: "api", to: "api", m: "kiểm HMAC", note: "Sai chữ ký hoặc cũ hơn 5 phút thì trả 400." },
      { f: "api", to: "ib", m: "ev_42", c: "ok", set: { ib: { rows: [["ev_42", "sang succeeded"], ["", ""]] } } }, { f: "api", to: "co", m: "succeeded", c: "ok", w: true, set: { co: { rows: [["d1", "succeeded"]], hl: { 0: "ok" } } } }, { f: "api", to: "ob", m: "cần ghi sổ d1", c: "ok", w: true, set: { ob: { rows: [["ghi sổ d1", "chờ làm"]], hl: { 0: "warn" } } } },
      { f: "api", to: "psp", m: "200", note: "Trả lời nhanh, chưa cần ghi sổ xong." }] },
    { p: 2, b: "hook", h: "Vòng lặp nền ghi sổ, làm lại cũng không sao", t: "Hai bản API đều có vòng lặp nền. `SKIP LOCKED` khiến mỗi bản lấy một việc khác nhau, không phải chờ nhau.", flows: [
      { f: "wk", to: "ob", m: "lấy việc, khóa dòng", set: { ob: { rows: [["ghi sổ d1", "đang làm"]], hl: { 0: "go" } } } }, { f: "wk", to: "lg", m: "bút toán pay:d1", c: "ok", note: "`pay:d1` là duy nhất, nên không ghi được lần hai.", set: { lg: { v: "Nợ = Có = 790.000", s: "good" } } },
      { f: "wk", to: "ob", m: "xong", c: "ok", note: "Bút toán, ví và dấu xong nằm cùng một giao dịch.", set: { ob: { rows: [["ghi sổ d1", "xong"]], hl: { 0: "ok" } } } }] },
    { p: 2, b: "book", h: "Sổ kép: mỗi đồng vào đâu cũng phải từ đâu ra", t: "Bút toán ghi hai phía. **Tổng Nợ bằng tổng Có**, lệch một đồng thì cơ sở dữ liệu hủy cả giao dịch.", set: { lt: { hl: { 5: "ok" } } }, flows: [
      { f: "lt", to: "wl", m: "cộng dồn các dòng", c: "alt", note: "Ví người bán là số dư tính sẵn, cập nhật cùng giao dịch.", set: { wl: { rows: [["Cổng thanh toán còn giữ", "778.150"], ["Phí cổng", "11.850"], ["Ví Gốm Bến Nước", "399.000"], ["Ví Trà Đồi Mây", "351.500"], ["Hoa hồng sàn", "39.500"]] } } }] },
    { p: 2, b: "book", h: "Hoàn một nửa là ghi thêm bút toán mới", t: "Hoàn 395.000 ₫: lấy lại từ người bán và hoa hồng **theo đúng tỷ lệ**. Phí cổng thì không được trả lại. Dòng cũ vẫn còn nguyên.", set: { lt: { title: "Bút toán refund:h1", rows: [["Người bán Gốm Bến Nước", "199.500", ""], ["Người bán Trà Đồi Mây", "175.750", ""], ["Hoa hồng sàn", "19.750", ""], ["Cổng thanh toán còn giữ", "", "395.000"], ["Tổng", "395.000", "395.000"]], hl: { 4: "ok" } } }, flows: [
      { f: "lt", to: "wl", m: "trừ theo tỷ lệ", c: "warn", set: { wl: { rows: [["Cổng thanh toán còn giữ", "383.150"], ["Phí cổng", "11.850"], ["Ví Gốm Bến Nước", "199.500"], ["Ví Trà Đồi Mây", "175.750"], ["Hoa hồng sàn", "19.750"]], hl: { 0: "warn", 2: "warn", 3: "warn", 4: "warn" } } } }] },
    { p: 2, b: "keys", h: "Chống trùng ở mọi tầng, không chỉ ở nút bấm", t: "Mỗi chặng đều có thể gửi lại, nên mỗi chặng cần một khóa của chính nó. Nhờ vậy cứ không chắc thì **làm lại**.", set: { t: { hl: { 2: "go", 3: "go" } } } },
    { p: 2, b: "recon", h: "Cuối ngày so từng dòng với file của cổng", t: "Hai bên khớp hết thì mới ghi nhận tiền về ngân hàng: 778.150 trừ 395.000 còn 383.150 ₫. Tài khoản tiền cổng còn giữ về đúng 0.", flows: [
      { f: "f", to: "rec", m: "từng dòng" }, { f: "o", to: "rec", m: "từng dòng", w: true }, { f: "rec", to: "is", m: "khớp hết", c: "ok", set: { is: { rows: [["thu d1", "khớp"], ["hoàn h1", "khớp"]], hl: { 0: "ok", 1: "ok" } } } },
      { f: "rec", to: "bank", m: "ghi nhận 383.150", c: "ok", note: "Mỗi ngày chỉ ghi nhận một lần.", set: { bank: { v: "+383.150 ₫", s: "good" } } }] },

    { p: 3, b: "main", reset: true, h: "Cổng báo quá tải lúc tạo phiên", t: "Đơn đã nằm trong sổ ở trạng thái `created`. Vòng lặp nền thử lại với thời gian chờ tăng dần, đủ 6 lần đều lỗi thì đơn thất bại.", set: { co: { rows: [["d1", "k9", "created"]] }, psp: { s: "hot", v: "quá tải" } }, flows: [
      { f: "api", to: "psp", m: "tạo phiên", x: true, c: "bad", note: "Trả về 503.", set: { co: { rows: [["d1", "k9", "created, đã thử 1 lần"]], hl: { 0: "warn" } } } }, { f: "api", to: "api", m: "chờ 2 giây rồi làm lại", set: { psp: { s: "", v: "" } } },
      { f: "api", to: "psp", m: "tạo phiên cho d1", note: "Cùng `merchant_ref`, nên không sợ thành hai phiên." }, { f: "psp", to: "ss", m: "phiên mới", c: "alt", set: { ss: { rows: [["d1", "ss_1", "chờ trả"]] } } }, { f: "psp", to: "api", m: "ss_1", c: "ok" }, { f: "api", to: "co", m: "pending", c: "ok", set: { co: { rows: [["d1", "k9", "pending"]], hl: { 0: "ok" } } } }] },
    { p: 3, b: "main", reset: true, h: "API chết khi đang tạo phiên", t: "API đã chết thì không kịp đặt giờ thử lại. Nên giờ đó được lưu **ngay cùng dòng đơn**, trước khi gọi ra ngoài.", flows: [
      { f: "api", to: "co", m: "INSERT d1", c: "ok", note: "Kèm giờ thử lại: 15 giây sau.", set: { co: { rows: [["d1", "k9", "created, hẹn 15 giây"]] } } }, { f: "api", to: "psp", m: "tạo phiên", x: true, c: "bad", note: "API chết giữa lúc gọi.", set: { api: { s: "down", v: "đã chết" }, co: { hl: { 0: "warn" } } } },
      { f: "co", to: "api", m: "d1 đã quá giờ", c: "warn", note: "Vòng lặp nền ở bản API khác, hoặc bản này sau khi bật lại.", set: { api: { s: "", v: "làm tiếp d1" } } }, { f: "api", to: "psp", m: "tạo phiên cho d1", note: "Cùng `merchant_ref`, nên không sợ thành hai phiên." }, { f: "psp", to: "api", m: "ss_1", c: "ok" }, { f: "api", to: "co", m: "pending", c: "ok", set: { co: { rows: [["d1", "k9", "pending"]], hl: { 0: "ok" } } } }] },
    { p: 3, b: "hook", h: "Webhook không bao giờ tới", t: "Cổng thử gửi tối đa 7 lần rồi bỏ cuộc. Vòng lặp nền thấy đơn chờ quá **30 giây** thì tự đi hỏi, và đưa câu trả lời qua đúng đường của webhook.", flows: [
      { f: "psp", to: "api", m: "ev_42", x: true, c: "bad" }, { f: "api", to: "psp", m: "phiên ss_1 sao rồi?", note: "Câu hỏi này do vòng lặp nền gửi." }, { f: "psp", to: "api", m: "thành công", c: "ok" },
      { f: "api", to: "ib", m: "poll:ss_1:succeeded", c: "ok", set: { ib: { rows: [["poll:ss_1:...", "sang succeeded"], ["", ""]] } } }, { f: "api", to: "co", m: "succeeded", c: "ok", w: true, set: { co: { rows: [["d1", "succeeded"]], hl: { 0: "ok" } } } }, { f: "api", to: "ob", m: "cần ghi sổ d1", c: "ok", w: true, set: { ob: { rows: [["ghi sổ d1", "chờ làm"]] } } }] },
    { p: 3, b: "hook", reset: true, h: "Webhook tới hai lần", t: "Lần hai đụng khóa chính của inbox nên không có gì xảy ra. Vẫn trả **200**: báo lỗi chỉ khiến cổng gửi thêm.", set: { co: { rows: [["d1", "succeeded"]], hl: { 0: "ok" } }, ib: { rows: [["ev_42", "sang succeeded"], ["", ""]] }, ob: { rows: [["ghi sổ d1", "xong"]] }, lg: { v: "đúng 1 bút toán", s: "good" } }, flows: [
      { f: "psp", to: "api", m: "ev_42 (gửi lại)", c: "warn" }, { f: "api", to: "ib", m: "ev_42", x: true, c: "bad", note: "Mã đã có, không chèn thêm được." }, { f: "api", to: "psp", m: "200, đã nhận", c: "ok" }], keep: ["co", "ob", "lg"] },
    { p: 3, b: "hook", h: "Tin cũ tới muộn không lật được kết quả", t: "Đơn đã trả tiền rồi mới nhận tin thất bại. Mũi tên từ `succeeded` sang `failed` không tồn tại, nên tin bị bỏ qua nhưng **vẫn được ghi lại**.", flows: [
      { f: "psp", to: "api", m: "ev_41: thất bại", c: "warn" }, { f: "api", to: "co", m: "sang failed", x: true, c: "bad" }, { f: "api", to: "ib", m: "ev_41, bỏ qua", set: { ib: { rows: [["ev_42", "sang succeeded"], ["ev_41", "ignored"]], hl: { 1: "warn" } } } }, { f: "api", to: "psp", m: "200", c: "ok" }] },
    { p: 3, b: "recon", reset: true, h: "Hai bên lệch 1.000 ₫ thì dừng lại, không tự sửa", t: "Sổ ta ghi 1.165.000, cổng ghi 1.166.000. Còn một dòng lệch thì **chưa** ghi nhận tiền về, và người vận hành phải đi tìm nguyên nhân.", set: { f: { rows: [["thu d7", "1.166.000", "17.475"]] }, o: { rows: [["thu d7", "1.165.000", "17.475"]] }, is: { rows: [["thu d7", ""]] } }, flows: [
      { f: "f", to: "rec", m: "1.166.000", c: "warn" }, { f: "o", to: "rec", m: "1.165.000", c: "warn", w: true }, { f: "rec", to: "is", m: "lệch", c: "bad", set: { is: { rows: [["thu d7", "lệch số tiền"]], hl: { 0: "bad" } } } }, { f: "rec", to: "bank", m: "ghi nhận", x: true, c: "bad", set: { bank: { v: "chưa ghi nhận", s: "warn" } } }] },
    { p: 3, b: "guard", h: "Có người thử sửa thẳng vào sổ", t: "Cơ sở dữ liệu tự canh: cấm sửa, cấm xóa, và không cho commit một bút toán lệch. Lỗi trong code cũng bị chặn như vậy.", flows: [
      { f: "x", to: "led", m: "UPDATE", x: true, c: "bad", note: "Sổ cái chỉ được ghi thêm." }, { f: "x", to: "led", m: "chỉ ghi Nợ 5 ₫", x: true, c: "bad", note: "Bị hủy lúc commit vì Nợ 5, Có 0." }, { f: "x", to: "led", m: "bút toán đảo", c: "ok", set: { say: { hide: false }, led: { s: "good" } } }] },

    { p: 4, b: "end", h: "Điều cần giữ lại", t: "Không ngăn được tin mất, tin trùng hay máy chết. Chỉ có thể làm cho **làm lại** luôn an toàn, và luôn có sổ để kiểm." },
  ],
  book: {
    nums: [["790.000 = 790.000", "tổng Nợ bằng tổng Có của bút toán ví dụ"], ["5% và 1,5%", "hoa hồng của sàn và phí của cổng thanh toán"], ["30 giây", "đơn chờ quá mức này thì tự hỏi cổng"], ["7 lần", "cổng thử gửi một webhook, chờ 1, 2, 4... giây"], ["64 trên 64", "webhook bị mất đều được tìm lại trong lần đo mức nặng"]],
    ask: ["Người mua trả một lần cho giỏ hàng của nhiều người bán.", "Mỗi đồng được ghi đúng một lần, dù mạng chập chờn hay máy khởi động lại.", "Biết chắc đơn đã trả hay chưa mà không tin trình duyệt.", "Hoàn tiền một phần hoặc toàn bộ, chia đúng tỷ lệ.", "Phát hiện chỗ sổ mình khác sổ của cổng thanh toán."],
    naive: [
      ["Thu tiền xong mới lưu đơn", "Chết ở giữa: khách mất tiền, sàn không có dấu vết", "Lưu đơn `created` trước khi gọi ra ngoài"],
      ["Bấm lại thì gọi cổng thu lại", "Thu hai lần", "`Idempotency-Key` cho đơn, `merchant_ref` cho cổng"],
      ["Trình duyệt về trang kết quả là đã trả", "Gõ thẳng địa chỉ là có hàng", "Chỉ tin webhook có chữ ký, hoặc tự hỏi cổng"],
      ["Có webhook là cộng vào số dư", "Webhook tới hai lần, cộng hai lần, không truy được", "Inbox chặn trùng, tiền vào sổ kép"],
      ["Chỉ ngồi chờ webhook", "Webhook mất thì đơn treo mãi", "Quá 30 giây thì tự hỏi"],
    ],
    flow: [
      ["Trả tiền", ["Trình duyệt gửi giỏ hàng kèm `Idempotency-Key`", "API tính tiền, lưu đơn `created`", "Tạo phiên ở cổng với `merchant_ref` là mã đơn, đơn sang `pending`", "Người mua trả trên trang của cổng", "Webhook tới: kiểm HMAC, rồi ghi inbox, trạng thái và outbox trong một giao dịch", "Vòng lặp nền ghi bút toán kép và cập nhật ví"]],
      ["Hoàn tiền", ["Khóa đơn, kiểm tổng đã hoàn chưa vượt số đã trả, lưu lần hoàn", "Gọi cổng với mã của lần hoàn; lỗi thì vòng lặp nền gọi lại", "Webhook báo xong, ghi bút toán theo tỷ lệ"]],
      ["Đối soát", ["Tải file quyết toán trong ngày", "So từng dòng theo loại và `merchant_ref`", "Khớp hết thì ghi nhận tiền về ngân hàng; còn lệch thì liệt kê ra và dừng"]],
    ],
    why: [
      ["Lưu trước khi gọi ra ngoài", "Chết lúc nào cũng làm tiếp được", "Có đơn dở dang, cần vòng lặp nền dọn"],
      ["Outbox thay vì ghi sổ ngay trong webhook", "Trả lời cổng nhanh, ghi sổ thử lại được", "Sổ chậm hơn trạng thái đơn một chút"],
      ["Sổ cái kép, chỉ ghi thêm", "Truy được từng đồng, lệch là biết ngay", "Nhiều dòng hơn; sửa sai phải ghi bút toán đảo"],
      ["Ví người bán tính sẵn", "Đọc số dư nhanh", "Phải cập nhật cùng giao dịch và kiểm lại với sổ"],
      ["Đối soát chỉ báo, không tự sửa", "Không che mất lỗi thật", "Cần người xử lý từng dòng lệch"],
    ],
    fail: [
      ["API chết khi đang tạo phiên", "Đơn lưu sẵn giờ thử lại 15 giây; quá giờ thì vòng lặp nền gọi lại, cổng nhận ra mã cũ"],
      ["Cổng trả 503", "Thử lại với thời gian chờ tăng dần, đủ 6 lần đều lỗi thì đơn thất bại"],
      ["Webhook mất", "Quá 30 giây thì tự hỏi, câu trả lời đi cùng đường với webhook"],
      ["Webhook trùng", "Đụng khóa chính của inbox, trả 200 và không làm gì"],
      ["Webhook tới sai thứ tự", "Máy trạng thái bỏ qua bước không hợp lệ và ghi lại hiệu lực"],
      ["Webhook giả", "Sai chữ ký HMAC hoặc quá 5 phút thì trả 400"],
      ["Vòng lặp nền tắt", "Việc nằm lại trong outbox, bật lên thì làm tiếp"],
    ],
    fixed: ["API chết khi đang tạo phiên thì đơn nằm ở `created` mãi. Giờ thử lại chỉ được đặt khi lời gọi **trả về lỗi**, còn vòng lặp nền chỉ tìm đơn đã có giờ.", "Lưu `next_try_at` ngay khi tạo đơn. Vòng lặp nền dời giờ này trước khi gọi, nên chính nó chết cũng không sao. Lỗi 4xx từ cổng được tính là một lần thử thay vì làm vòng lặp vấp mãi. Đơn kẹt từ trước được cứu lúc khởi động.", "Đã chạy code cũ và mới trên PostgreSQL bản WASM: code cũ để đơn kẹt, code mới đưa đơn sang `pending`. Chưa chạy cả hệ thống bằng Docker.", "Việc cần làm lại phải được hẹn giờ **trước** khi làm, vì sau đó có thể không còn ai để hẹn."],
    terms: [["PSP", "cổng thanh toán, bên thu tiền hộ"], ["Webhook", "cổng chủ động gọi về máy chủ ta để báo kết quả"], ["Inbox", "bảng các sự kiện đã nhận, để không xử lý hai lần"], ["Outbox", "bảng việc cần làm tiếp, ghi cùng giao dịch với thay đổi gây ra nó"], ["Bút toán kép", "ghi mỗi khoản tiền ở hai phía Nợ và Có bằng nhau"], ["Đối soát", "so sổ của ta với file của bên kia, từng dòng"], ["HMAC", "chữ ký tính từ nội dung và một bí mật chung"]],
    remember: ["**Lưu trước, gọi ra ngoài sau.**", "Mỗi chặng có thể gửi lại, nên mỗi chặng cần khóa chống trùng riêng.", "Trình duyệt quay về không phải là bằng chứng đã trả tiền.", "Đổi trạng thái và ghi việc cần làm phải nằm trong một giao dịch.", "Không sửa sổ cái, chỉ ghi bút toán đảo.", "Webhook có thể mất, nên luôn có đường tự hỏi.", "Code đúng vẫn phải đối soát."],
    qa: [
      ["Vì sao lưu đơn trước khi gọi cổng thanh toán?", "Nếu API chết trong lúc gọi thì vẫn còn đơn `created` để vòng lặp nền gọi lại. Lưu sau thì có thể cổng đã có phiên mà ta không biết đơn nào."],
      ["Webhook đã tới nhưng vòng lặp nền đang tắt, tiền có mất không?", "Không. Dòng outbox đã nằm trong cơ sở dữ liệu cùng với trạng thái đơn. Sổ được ghi khi vòng lặp nền ở bất kỳ bản API nào chạy lại."],
      ["Bút toán đã có `ref` duy nhất, sao vẫn cần khóa ở inbox?", "`ref` chỉ bảo vệ sổ cái. Không có inbox thì webhook trùng vẫn chạy lại phần đổi trạng thái và tạo việc thừa, và ta mất dấu sự kiện nào đã nhận."],
      ["Cổng ghi 1.166.000 còn ta ghi 1.165.000 thì làm gì?", "Không sửa sổ cho khớp. Tìm đơn theo `merchant_ref`, so số tiền lúc tạo phiên với giá trong đơn và nội dung webhook, rồi mới quyết định ghi bút toán điều chỉnh hay khiếu nại cổng."],
      ["Thêm cổng thanh toán thứ hai thì phải đổi gì?", "Đơn cần ghi cổng nào phụ trách, mã sự kiện trong inbox phải kèm tên cổng, sổ cái cần tài khoản tiền giữ hộ và phí riêng cho từng cổng, và đối soát chạy theo từng file."],
    ],
  },
};
