/* What crosses chapters: recurring patterns (the lines on the first page), and the two chapters without a system. */
const LINES = [
  { n: "Làm lại mà không sai", t: "Mạng rớt thì phải gửi lại, nên hãy làm cho việc chạy hai lần cũng ra một kết quả: mã chống trùng, khóa duy nhất, ghi kèm vị trí.", at: [["v1-ch10", "khóa ở cả hai đầu"], ["v2-ch06", "`click_id`, ghi kết quả và vị trí cùng giao dịch"], ["v2-ch07", "mã đặt phòng do trình duyệt tạo"], ["v2-ch11", "mỗi chỗ có một khóa riêng"], ["v2-ch12", "mã nạp, rút, chuyển"], ["v2-ch10", "`match_id` chỉ cộng một lần"]] },
  { n: "Chia dữ liệu ra nhiều máy", t: "Chọn khóa chia sao cho một yêu cầu chỉ chạm một máy, và thêm máy không phải dời gần hết dữ liệu.", at: [["v1-ch05", "vòng băm và node ảo"], ["v1-ch06", "đi trên vòng để lấy N bản sao"], ["v1-ch13", "theo chữ cái đầu"], ["v2-ch02", "mỗi người một kênh, kênh nằm trên vòng"], ["v2-ch07", "theo khách sạn"], ["v2-ch12", "theo ví, 3 shard"]] },
  { n: "Cất sẵn ở gần người đọc", t: "Đọc nhiều hơn ghi thì để bản sao gần người đọc, rồi quyết định nó được phép cũ bao lâu.", at: [["v1-ch01", "cache và CDN"], ["v1-ch08", "ba lớp cache"], ["v1-ch11", "feed dựng sẵn"], ["v1-ch14", "đoạn video ở CDN"], ["v2-ch01", "chi tiết địa điểm"], ["v2-ch03", "ảnh bản đồ"]] },
  { n: "Nhận nhanh, làm sau", t: "Trả lời ngay khi việc đã nằm chắc trong hàng đợi; phần chậm để worker làm và xác nhận sau khi xong.", at: [["v1-ch01", "`XACK` sau khi xong"], ["v1-ch10", "hàng đợi theo từng kênh"], ["v1-ch14", "mã hóa video"], ["v2-ch05", "đệm giữa thu thập và lưu"], ["v2-ch08", "cửa SMTP chỉ cất rồi xếp hàng"], ["v2-ch04", "tự xây hàng đợi"]] },
  { n: "Nhật ký ghi nối đuôi", t: "Ghi xuống cuối file trước, sửa trạng thái sau. Chết giữa chừng thì phát lại nhật ký là có lại trạng thái.", at: [["v1-ch06", "WAL và SSTable"], ["v2-ch04", "log của phân vùng"], ["v2-ch05", "WAL của kho số liệu"], ["v2-ch09", "file pack"], ["v2-ch12", "sự kiện là nguồn sự thật"], ["v2-ch13", "nhật ký ghi nhóm"]] },
  { n: "Bản sao và người thay thế", t: "Giữ nhiều bản, biết bản nào đủ mới để lên thay, và chặn được bản cũ tưởng mình còn làm chủ.", at: [["v1-ch01", "primary và replica"], ["v1-ch06", "quorum N, R, W"], ["v2-ch04", "ISR và epoch"], ["v2-ch09", "3 bản sao hoặc 4+2"], ["v2-ch13", "dự phòng nóng"]] },
  { n: "Đọc rồi ghi trong một bước", t: "Hai máy cùng đọc một giá trị cũ là lỗi kinh điển. Gói kiểm tra và ghi vào một thao tác nguyên tử.", at: [["v1-ch04", "Lua script"], ["v1-ch09", "lấy host và đặt hạn thuê"], ["v2-ch07", "bốn cách giữ phòng"], ["v2-ch10", "cộng điểm và xếp hạng"], ["v2-ch13", "một luồng ghi duy nhất"]] },
  { n: "Tính trước để đọc nhanh", t: "Dời công việc từ lúc đọc sang lúc ghi, và biết khi nào điều đó trở nên quá đắt.", at: [["v1-ch11", "đẩy, kéo, hay lai"], ["v1-ch13", "top-k ở mỗi nút"], ["v2-ch03", "cắt đường thành ô"], ["v2-ch05", "gộp theo phút"], ["v2-ch06", "đếm sẵn theo phút"], ["v2-ch10", "tập đã sắp thứ tự"]] },
  { n: "Đẩy ngay tới người dùng", t: "Giữ kết nối mở thay vì hỏi đi hỏi lại, rồi lo việc người gửi và người nhận nằm ở hai máy khác nhau.", at: [["v1-ch12", "WebSocket và pub/sub"], ["v1-ch15", "long poll"], ["v2-ch02", "WebSocket, pub/sub chia shard"], ["v2-ch08", "SSE"]] },
  { n: "So lại và tự sửa", t: "Mọi hệ thống đều lệch. Có một vòng chạy nền so hai nguồn với nhau thì lệch mới lộ ra.", at: [["v1-ch06", "cây Merkle, sửa khi đọc"], ["v2-ch06", "tính lại theo lô"], ["v2-ch07", "so tồn kho với đơn"], ["v2-ch09", "kiểm tra định kỳ, tự dựng lại"], ["v2-ch11", "đối soát với cổng thanh toán"], ["v2-ch12", "tổng tiền không đổi"]] },
];

const INTERVIEW = {
  one: "Người phỏng vấn không chấm bản vẽ cuối, họ chấm **cách bạn đi tới đó**: hỏi đúng, chốt phạm vi, nói rõ cái giá của từng lựa chọn.",
  stages: [
    ["Hỏi cho rõ", "Ai dùng, tính năng nào bắt buộc, bao nhiêu người, đọc hay ghi nhiều hơn. Viết giả định ra bảng", "Hai bên đồng ý 3 tới 5 yêu cầu và một con số quy mô", "khoảng 5 tới 10 phút"],
    ["Phác toàn cảnh", "Vẽ client, API, dữ liệu; đi thử một lượt ghi và một lượt đọc; tính nhanh QPS và dung lượng", "Người phỏng vấn gật đầu với hướng đi chung", "khoảng 10 tới 15 phút"],
    ["Đào sâu", "Chọn 1 hoặc 2 chỗ khó nhất và làm kỹ: dữ liệu, tranh chấp, lúc hỏng", "Nói được vì sao chọn cách này và cách kia thua ở đâu", "khoảng 15 tới 20 phút"],
    ["Gói lại", "Điểm nghẽn còn lại, theo dõi cái gì, tải gấp 10 thì sửa gì trước", "Hết giờ", "khoảng 3 tới 5 phút"],
  ],
  ask: [
    ["Bao nhiêu người dùng mỗi ngày, lúc cao điểm gấp mấy lần?", "Quyết định có cần chia dữ liệu hay một máy là đủ: [[v1-ch02]]"],
    ["Đọc nhiều hay ghi nhiều?", "Đọc nhiều thì cache và dựng sẵn: [[v1-ch08]], [[v1-ch11]]. Ghi nhiều thì log nối đuôi: [[v2-ch04]]"],
    ["Dữ liệu được phép cũ bao lâu?", "Vài giây thì cache thoải mái; không được cũ thì phải đọc từ nguồn chính"],
    ["Làm hai lần có sao không?", "Lượt xem lệch vài đơn vị thì không sao; tiền thì phải có mã chống trùng: [[v2-ch11]]"],
    ["Cần đúng thứ tự không, trong phạm vi nào?", "Thường chỉ cần theo từng người hoặc từng cuộc chat, nhờ vậy mới chia máy được: [[v1-ch12]]"],
    ["Người dùng cần thấy ngay hay đợi được?", "Thấy ngay thì giữ kết nối mở: [[v2-ch02]]. Đợi được thì cho vào hàng đợi: [[v1-ch10]]"],
  ],
  say: ["**Vấn đề**: chỗ này sẽ gãy khi nào, vì sao.", "**Hai cách**: cách đơn giản nhất và cách định chọn.", "**Cái giá**: cách định chọn làm phức tạp thêm điều gì.", "**Lý do**: yêu cầu nào đã chốt ở chặng đầu khiến cái giá đó đáng trả.", "**Lúc hỏng**: phần này chết thì người dùng thấy gì."],
  dos: [
    ["Bắt đầu từ bản đơn giản chạy được rồi mới mở rộng", "Vẽ Kafka, Redis, Kubernetes ngay phút đầu"],
    ["Nói to suy nghĩ, kể cả lúc phân vân", "Im lặng vẽ mười phút"],
    ["Dùng số làm tròn: 100 nghìn giây mỗi ngày", "Tính chính xác tới hàng đơn vị"],
    ["Nhận góp ý như cộng sự rồi điều chỉnh", "Bảo vệ thiết kế tới cùng"],
    ["Tự chỉ ra điểm yếu còn lại", "Nói thiết kế đã hoàn hảo"],
  ],
};

const SYMPTOMS = {
  one: "Bài lạ hiếm khi lạ hoàn toàn. Tìm **triệu chứng** gần nhất, đọc cái giá, rồi mở lại chương đã gặp nó.",
  rows: [
    ["Database bận vì cùng một câu đọc lặp lại", "Cache, bản sao để đọc", "Dữ liệu có thể cũ, phải lo xóa cache", "[[v1-ch01]], [[v1-ch08]]"],
    ["Người dùng phải chờ một việc chậm", "Hàng đợi và worker", "Kết quả tới sau, việc có thể chạy lại", "[[v1-ch10]], [[v1-ch14]]"],
    ["Dữ liệu không vừa một máy", "Chia shard, băm nhất quán", "Câu hỏi chạm nhiều shard trở nên đắt", "[[v1-ch05]], [[v1-ch06]]"],
    ["Hai người tranh một thứ cuối cùng", "Thao tác nguyên tử, khóa, kiểm tra phiên bản", "Chậm đi khi đông người tranh", "[[v2-ch07]], [[v1-ch04]]"],
    ["Hết giờ chờ, không biết việc đã xong chưa", "Mã chống trùng rồi hỏi lại hoặc gửi lại", "Phải lưu mã và kết quả cũ", "[[v2-ch11]], [[v2-ch07]]"],
    ["Một việc phải đổi dữ liệu ở hai nơi", "Outbox trong một giao dịch, hoặc saga có bước hoàn lại", "Có lúc dở dang, phải có vòng quét nền", "[[v2-ch12]], [[v2-ch01]]"],
    ["Cần biết ngay khi có thay đổi", "WebSocket, SSE, long poll cùng pub/sub", "Hàng triệu kết nối mở, phải bù tin lúc mất mạng", "[[v1-ch12]], [[v1-ch15]]"],
    ["Tìm thứ gần tôi", "Geohash hoặc quadtree", "Phải xét cả ô bên cạnh", "[[v2-ch01]]"],
    ["Đếm trên một luồng sự kiện tới lộn xộn", "Cửa sổ theo giờ sự kiện, watermark", "Kết quả chậm một chút, tin quá muộn bị loại", "[[v2-ch06]]"],
    ["Một người có hàng triệu người theo dõi", "Lai: đẩy cho số đông, kéo cho tài khoản lớn", "Hai đường đọc phải trộn lại", "[[v1-ch11]]"],
    ["File lớn, mạng yếu, hay trùng nhau", "Cắt mảnh, băm nội dung, chỉ gửi mảnh thiếu", "Phải đếm tham chiếu và dọn rác", "[[v1-ch15]], [[v2-ch09]]"],
    ["Phải chứng minh con số là đúng", "Sổ cái kép, nhật ký sự kiện, đối soát", "Lưu nhiều hơn, đọc phải qua bảng chiếu", "[[v2-ch11]], [[v2-ch12]]"],
  ],
  order: ["Một máy chạy hết. Đo trước khi sửa.", "Tách database ra máy riêng.", "Nhiều web server không giữ trạng thái, đứng sau load balancer.", "Cache và CDN cho thứ được đọc nhiều.", "Bản sao để đọc và để thay thế khi hỏng.", "Hàng đợi cho việc chậm.", "Chia shard, chỉ khi các bước trên không còn đủ."],
  check: ["Mỗi thành phần chết thì người dùng thấy gì?", "Mỗi lời gọi qua mạng có hạn chờ và cách thử lại chưa?", "Việc nào chạy hai lần sẽ gây hại?", "Khóa nào có thể bị dồn tải (một người nổi tiếng, một sản phẩm giảm giá)?", "Dữ liệu nào là nguồn sự thật, dữ liệu nào dựng lại được?", "Làm sao biết hệ thống đang sai trước khi người dùng báo?"],
};
