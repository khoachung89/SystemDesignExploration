# Chương 8 · Dịch vụ email ("Ô Thư")

> Tập 2, chương 8. Code, giải thích và sơ đồ ở đây đều do repo này tự viết; không chép nội dung sách. Tên miền, người dùng và nội dung thư đều là giả.

> Xem sơ đồ phóng to được: mở [`diagrams.html`](./diagrams.html) trong trình duyệt.

Ô Thư là một dịch vụ thư điện tử nhỏ cho tên miền `othu.test`: nhận thư từ "Internet" qua SMTP, gửi thư ra ngoài, gom thư thành cuộc hội thoại, lọc thư rác, tìm kiếm, đính kèm tệp và báo thư mới ngay trên trình duyệt. "Internet" ở đây là một nhà cung cấp giả tên `xa.test`, chạy cùng dự án, để bạn thấy được cả hai chiều SMTP mà không cần máy chủ thật.

Mục tiêu học:

- Thư đi theo **hai đường khác nhau**: đường vào (SMTP từ máy chủ khác) và đường ra (hàng đợi gửi đi, thử lại, trả thư).
- Vì sao cửa SMTP chỉ **cất thư thô rồi xếp hàng**, còn việc nặng (phân tích, chấm điểm rác, chia vào hộp thư) để worker làm.
- **Lỗi tạm (4xx) và lỗi vĩnh viễn (5xx)** khác nhau thế nào, và thư bị trả về (bounce) được tạo ra sao.
- Gom thư thành hội thoại bằng **Message-ID / In-Reply-To / References**, không dựa vào tiêu đề.
- **Lưu tệp theo nội dung (SHA-256)**: một tệp gửi cho 200 người chỉ nằm trên đĩa một lần.
- **Chia bảng theo người dùng** (partition theo user), tìm kiếm toàn văn tiếng Việt gõ không dấu.
- Đẩy thư mới tới trình duyệt bằng **Server-Sent Events**, và chặn tài khoản gửi ồ ạt bằng **giới hạn người nhận mỗi phút**.

## 1. Chạy thử

```bash
docker compose up --build -d
./scripts/smoke-test.sh          # 10 bước kiểm tra, cần python3 và curl
```

Mở http://localhost:3008, chọn một người (Lan, Minh, An hoặc nv001) để đăng nhập. Không có mật khẩu, đây là bản demo.

- Tab **Thư**: hộp thư ba cột, viết thư, trả lời, đính kèm, đánh dấu rác, tìm kiếm.
- Tab **Phòng thí nghiệm**: gửi thư từ bên ngoài vào, đổi chế độ của xa.test để thấy thử lại và trả thư, gửi một tệp cho 200 người, xem phân vùng.
- Cửa SMTP mở ra máy bạn ở cổng 2525, có thể nói chuyện trực tiếp: `nc localhost 2525` (xem bài thực hành 1).

## 2. Các thành phần

| Thành phần | Công nghệ | Việc làm |
|---|---|---|
| `smtp-in` | Go, chỉ thư viện chuẩn | Cửa vào SMTP của `othu.test`. Từ chối chuyển tiếp, từ chối người không tồn tại ngay trong lúc nói chuyện, cất thư thô vào kho tệp, đẩy một mục vào Redis Stream `mail:in` |
| `xa` | Go, chỉ thư viện chuẩn | Nhà cung cấp giả `xa.test`: nhận thư Ô Thư gửi ra (có thể bảo nó từ chối tạm hoặc vĩnh viễn) và gửi thư vào Ô Thư qua SMTP |
| `api` ×2 | Python, FastAPI | API cho giao diện: đọc hộp thư, hội thoại, gửi thư, tải tệp, tìm kiếm, luồng sự kiện SSE, các nút thí nghiệm |
| `worker` ×2 | Python (cùng image với api) | Đọc `mail:in` theo nhóm người đọc, phân tích thư, chấm điểm rác, chia vào hộp thư. Một luồng khác gửi thư ra ngoài, thử lại và tạo thư trả về |
| PostgreSQL 17 | | Người dùng, thư (chia 4 phân vùng theo người dùng), chỉ mục hội thoại, tệp đính kèm, hàng đợi gửi đi |
| Redis 7 | | Stream thư vào, tập người dùng hợp lệ cho cửa SMTP, đếm giới hạn gửi, pub/sub cho thư mới |
| Kho tệp (`/blobs`) | Thư mục chung | Thư thô và tệp đính kèm, đặt tên theo SHA-256 của nội dung |
| `web` | React + Vite, nginx | Giao diện, chuyển `/api` sang các bản api, giữ luồng SSE mở |

```mermaid
flowchart LR
  subgraph net["Internet (giả lập)"]
    XA["xa.test<br/>Go"]
  end
  subgraph othu["Ô Thư"]
    SMTP["smtp-in<br/>Go, cổng 2525"]
    BLOB[("Kho tệp<br/>SHA-256")]
    RS[("Redis<br/>stream mail:in<br/>tập users, pub/sub")]
    W["worker ×2<br/>Python"]
    PG[("PostgreSQL<br/>messages chia 4 phân vùng<br/>outbound")]
    API["api ×2<br/>FastAPI"]
    WEB["web<br/>React + nginx"]
  end
  U(["Người dùng"]) --> WEB --> API
  XA -- "SMTP vào" --> SMTP
  SMTP --> BLOB
  SMTP -- "XADD" --> RS
  SMTP -. "SISMEMBER users" .-> RS
  RS -- "XREADGROUP" --> W
  W --> PG
  W --> BLOB
  W -- "SMTP ra" --> XA
  API --> PG
  API --> BLOB
  API -- "PUBLISH / SUBSCRIBE" --> RS
  W -- "PUBLISH evt:user" --> RS
```

## 3. Đường vào: từ máy chủ khác tới hộp thư

Cửa SMTP làm càng ít càng tốt. Máy chủ bên kia đang chờ câu trả lời, nên mọi thứ chậm (phân tích MIME, chấm điểm rác, ghi vào nhiều hộp thư) đều để sau.

```mermaid
sequenceDiagram
  participant X as xa.test
  participant S as smtp-in
  participant R as Redis
  participant B as Kho tệp
  participant W as worker
  participant P as PostgreSQL
  participant UI as Trình duyệt
  X->>S: EHLO, MAIL FROM ban.be@xa.test
  X->>S: RCPT TO lan@othu.test
  S->>R: SISMEMBER users lan@othu.test
  R-->>S: có
  S-->>X: 250
  X->>S: DATA ... thư thô ... "."
  S->>B: ghi thư thô (tên = SHA-256)
  S->>R: XADD mail:in (khoá tệp, người nhận, mã hàng đợi)
  S-->>X: 250 queued as 6245983E6960
  W->>R: XREADGROUP filers
  W->>B: đọc thư thô
  W->>W: phân tích, chấm điểm rác
  W->>P: INSERT vào hộp thư (inbox hoặc spam)
  W->>R: XACK, PUBLISH evt:lan
  R-->>UI: SSE "có thư mới"
```

Ba quyết định đáng chú ý:

- **Từ chối sớm.** Người nhận không tồn tại bị trả `550` ngay ở bước `RCPT TO`. Nếu nhận trước rồi mới báo lỗi, Ô Thư phải gửi thư trả về cho địa chỉ người gửi, mà địa chỉ đó rất hay là giả mạo. Đó là cách một máy chủ vô tình thành nguồn spam.
- **Không chuyển tiếp.** Người nhận ngoài `othu.test` bị trả `554 relay access denied`. Thư gửi từ `@othu.test` mà đi vào bằng cửa này cũng bị từ chối: người trong nhà gửi qua API có đăng nhập, không qua cửa trước.
- **Trả 250 chỉ sau khi đã ghi xong.** Khi máy chủ nhận nói 250, bên gửi coi như xong và xoá thư của mình. Nếu Ô Thư trả 250 rồi mới ghi, mất điện giữa chừng là mất thư. Ghi tệp hoặc Redis lỗi thì trả `451` để bên kia gửi lại sau.

Worker đọc stream theo **nhóm người đọc** (`XREADGROUP`), nên hai worker tự chia việc. Mục nào đọc rồi mà chưa `XACK` (worker chết giữa chừng) sẽ được worker khác lấy lại bằng `XAUTOCLAIM` sau 60 giây. Lấy lại nghĩa là có thể xử lý một thư hai lần, nên mỗi bản thư có `dedup_key` riêng (`in:<mã hàng đợi>:<người nhận>`) và bảng có ràng buộc `UNIQUE (user_id, dedup_key)`: lần thứ hai không thêm gì.

## 4. Đường ra: hàng đợi gửi đi, thử lại và trả thư

Gửi cho người trong `othu.test` thì ghi thẳng vào hộp thư của họ, không qua SMTP. Gửi ra ngoài thì mỗi người nhận thành một dòng trong bảng `outbound`, và luồng gửi của worker lấy dần.

```mermaid
stateDiagram-v2
  [*] --> queued: API ghi dòng outbound
  queued --> sending: worker lấy (FOR UPDATE SKIP LOCKED)
  deferred --> sending: tới giờ thử lại
  sending --> sent: 2xx
  sending --> deferred: 4xx và còn lượt
  sending --> bounced: 5xx, không có MX, hoặc 4xx đã hết lượt
  sending --> deferred: worker chết, quá 2 phút không xong
  bounced --> [*]: thư trả về vào hộp người gửi
  sent --> [*]
```

- **Tìm máy chủ nhận.** Máy chủ thật hỏi DNS bản ghi MX của tên miền người nhận. Ở đây bảng `MX_TABLE` đóng vai đó (`xa.test=xa:2526`). Tên miền không có trong bảng coi như không có MX và bị trả về ngay.
- **Lỗi tạm (4xx)**, ví dụ `451 greylisted`: hoãn và thử lại sau 5 s, 10 s, 20 s, 40 s… tối đa 5 phút, tổng cộng 6 lần. Giãn dần để máy chủ bên kia kịp hồi lại, thay vì dồn thêm tải đúng lúc nó đang quá tải.
- **Lỗi vĩnh viễn (5xx)**, ví dụ `550 mailbox does not exist`: không thử lại. Worker soạn một thư từ `mailer-daemon@othu.test` ghi rõ người nhận nào, mã nào, lý do gì, rồi đặt vào hộp thư người gửi. Thư này mang `In-Reply-To` trỏ về thư gốc nên nằm ngay trong cuộc hội thoại đó.
- **Nhiều worker không gửi trùng.** Mỗi lần lấy việc là một câu `UPDATE ... WHERE id IN (SELECT ... FOR UPDATE SKIP LOCKED)`: dòng nào worker khác đang giữ thì bỏ qua. Dòng kẹt ở `sending` quá 2 phút (worker chết) được đưa về `deferred`.

Số đo khi chạy (xem mục 12):

| Tình huống | Kết quả |
|---|---|
| xa.test ở chế độ `accept` | `sent`, 1 lần thử, mã 250 |
| `tempfail`, rồi chuyển về `accept` và bấm "Thử lại ngay" | lần 1 `deferred` 451, lần 2 `sent` 250 |
| Gửi tới `khongco@xa.test` | `bounced` 550, thư trả về vào hộp Lan |
| Gửi tới `ai@nowhere.test` | `bounced` 550 "không tìm thấy máy chủ nhận thư (MX)" |
| Gửi tới `khongai@othu.test` (nội bộ, không có người này) | thư trả về ngay, không vào hàng đợi |

## 5. Gom thư thành hội thoại

Mỗi thư có một `Message-ID` duy nhất. Thư trả lời mang `In-Reply-To` (thư nó trả lời) và `References` (cả chuỗi phía trước). Ô Thư giữ một bảng chỉ mục riêng cho từng người: `thread_index(user_id, message_id_hdr) → thread_id`.

```mermaid
flowchart TD
  A["Thư mới đến cho người U"] --> B{"Có In-Reply-To<br/>hoặc References?"}
  B -- "không" --> N["Tạo thread_id mới"]
  B -- "có" --> C{"Một trong các ID đó<br/>có trong thread_index của U?"}
  C -- "có" --> T["Dùng thread_id đã có"]
  C -- "không" --> N
  T --> I["Ghi Message-ID của thư này<br/>vào thread_index của U"]
  N --> I
```

Chỉ mục tách theo người vì hai người có thể cùng nhận một thư nhưng đã xếp nó vào hai chuỗi khác nhau. Ô Thư không gom theo tiêu đề: hai thư cùng tên "Báo cáo tuần" của hai tuần khác nhau là hai việc khác nhau. Hàm `normalize_subject` (bỏ "Re:", "Fwd:") có sẵn nếu bạn muốn thử thêm cách đó làm dự phòng.

## 6. Mô hình dữ liệu

```mermaid
erDiagram
  users ||--o{ messages : "có"
  users ||--o{ thread_index : "có"
  users ||--o{ outbound : "gửi"
  messages ||--o{ attachments : "đính kèm"
  blobs ||--o{ attachments : "nội dung"
  blobs ||--o{ messages : "thư thô"
  users { int id PK
          text address
          text name }
  messages { int user_id PK
             bigint id PK
             bigint thread_id
             text folder
             text subject
             text body
             text message_id_hdr
             text raw_blob
             text dedup_key
             tsvector fts }
  thread_index { int user_id PK
                 text message_id_hdr PK
                 bigint thread_id }
  attachments { int user_id PK
                bigint message_id PK
                int idx PK
                text filename
                text blob }
  blobs { text key PK
          int size
          int refs }
  outbound { bigint id PK
             int user_id
             text rcpt
             text status
             int attempts
             timestamptz next_at }
```

- **Mỗi người nhận giữ một bản ghi thư riêng.** Thư gửi cho 3 người là 3 dòng (và 1 dòng "Đã gửi" của người gửi). Như vậy mỗi người tự đánh dấu đã đọc, chuyển thư mục, xoá mà không đụng đến người khác. Phần nặng (thư thô, tệp) thì dùng chung, xem mục 7.
- **Khoá chính bắt đầu bằng `user_id`.** Mọi câu đọc đều có `WHERE user_id = ...`, nên PostgreSQL chỉ mở đúng một phân vùng.
- `body` giữ chữ đã tách sẵn để hiển thị và tìm kiếm. Thư thô đầy đủ vẫn nằm trong kho tệp, cần thì đọc lại.

## 7. Lưu tệp một lần, nhiều người dùng chung

Tệp được đặt tên bằng SHA-256 của chính nội dung nó. Hai tệp giống hệt nhau cho cùng một tên, nên ghi lần hai không tốn thêm gì. Bảng `blobs` đếm số lượt tham chiếu (`refs`): khi đếm về 0 thì tệp có thể xoá (bản demo chưa làm bước dọn này).

```mermaid
flowchart LR
  L["Lan gửi 1 thư<br/>+ tệp 1,5 MB<br/>cho 200 người"] --> R["Thư thô 2 MB<br/>SHA-256 = 9f…"]
  L --> A["Tệp 1,5 MB<br/>SHA-256 = 35…"]
  R --> D1[("1 tệp trên đĩa<br/>refs = 201")]
  A --> D2[("1 tệp trên đĩa<br/>refs = 200")]
  D1 -.-> M1["200 hộp thư nhận<br/>+ 1 hộp Đã gửi"]
  D2 -.-> M1
```

Số đo khi Lan gửi một tệp ngẫu nhiên 1,5 MB cho 200 nhân viên (nút "Lan gửi 1 tệp 1,5 MB cho 200 nhân viên"):

| | Giá trị |
|---|---|
| Thời gian API xử lý cả 200 hộp thư | 761 ms |
| Nếu mỗi người giữ một bản | 714 MB |
| Thực tế trên đĩa | 3,56 MB (11 tệp) |
| Tiết kiệm | 99,5% |

Tải tệp về từ hộp thư nv137 so byte với tệp gốc: giống hệt. Người khác (Lan) gọi đúng đường dẫn tệp của nv137 thì nhận `404`, vì câu truy vấn luôn kèm `user_id` của người đang đăng nhập.

Tệp đính kèm được tải lên **trước**, bằng một request riêng chứa nguyên tệp (`POST /api/attachments?filename=...`), và thư chỉ tham chiếu tệp bằng khoá. Request gửi thư nhờ vậy nhỏ gọn, và nginx chuyển thẳng luồng tải lên tới API (`proxy_request_buffering off`) thay vì giữ cả tệp trong bộ nhớ.

## 8. Lọc thư rác

Mỗi quy tắc cộng điểm; tổng từ 5 trở lên thì vào Thư rác. Lý do được lưu cùng thư và hiện trong giao diện.

| Quy tắc | Điểm |
|---|---|
| Mỗi cụm từ hay gặp trong thư rác ("trúng thưởng", "nhận ngay", "winner"…) | +2,5 |
| Tiêu đề hơn 70% chữ in hoa | +2 |
| Tiêu đề có từ 3 dấu chấm than | +1,5 |
| Từ 5 đường link trở lên | +2 |
| Thân thư trống | +1 |

Thư "BẠN ĐÃ TRÚNG THƯỞNG!!! NHẬN NGAY" với 6 link được 15,5 điểm. Bộ lọc thật học trọng số từ hàng triệu lượt người dùng bấm "đây là thư rác", và còn xét người gửi có được tên miền của họ cho phép hay không (SPF, DKIM, DMARC). Ở đây trọng số chọn tay để dễ đọc. Nút "Không phải thư rác" chỉ chuyển thư mục; nối nó vào việc điều chỉnh trọng số là một bài thực hành.

## 9. Chia bảng theo người dùng

`messages` là bảng `PARTITION BY HASH (user_id)` với 4 phân vùng. Sau khi chạy các bài thử:

| Phân vùng | Số thư | Số người |
|---|---|---|
| messages_p0 | 66 | 57 |
| messages_p1 | 50 | 50 |
| messages_p2 | 59 | 59 |
| messages_p3 | 36 | 36 |

Một người luôn nằm trọn trong một phân vùng, nên đọc hộp thư, mở hội thoại hay tìm kiếm đều chỉ chạm một phân vùng. Ở hệ thống lớn, các phân vùng này nằm trên các máy chủ khác nhau và một lớp định tuyến chọn máy theo `user_id`, giống chương băm nhất quán (tập 1 chương 5). Ở đây cả bốn nằm trong một PostgreSQL để dễ chạy.

## 10. Tìm kiếm

Cột `fts` là `tsvector` được tính lúc ghi thư: tiêu đề (trọng số A), người gửi (B), thân thư (C), tất cả đi qua `unaccent` trước. Câu hỏi của người dùng cũng qua `unaccent`, nên gõ "hop nhom" tìm ra "Họp nhóm". Chỉ mục GIN trên `fts`, kết hợp với điều kiện `user_id`, cho kết quả trong khoảng **2 ms** với vài trăm thư.

Dùng cấu hình `simple` (không tách gốc từ) vì PostgreSQL không có bộ tách từ tiếng Việt. Một hệ thống lớn thường đẩy việc tìm kiếm sang một cụm tìm kiếm riêng, chia theo người dùng như bảng thư.

## 11. Thư mới hiện ngay: Server-Sent Events

```mermaid
sequenceDiagram
  participant B as Trình duyệt của Minh
  participant N as nginx
  participant A as api (bản bất kỳ)
  participant R as Redis
  participant W as worker
  B->>N: GET /api/events?token=...
  N->>A: giữ kết nối mở, không đệm
  A->>R: SUBSCRIBE evt:minh
  A-->>B: event hello
  W->>R: PUBLISH evt:minh {"type":"new"}
  R-->>A: tin nhắn
  A-->>B: data {"type":"new","folder":"inbox"}
  B->>N: GET /api/threads (tải lại danh sách)
  Note over A,B: 15 giây không có gì thì gửi một dòng chú thích để proxy không cắt kết nối
```

SSE chỉ đi một chiều (máy chủ tới trình duyệt), đủ cho việc báo thư mới, và chạy trên HTTP thường nên đi qua nginx dễ hơn WebSocket. Vì trình duyệt có thể nối vào bất kỳ bản api nào, sự kiện phải đi qua Redis pub/sub chứ không gửi thẳng từ worker. Token đi trong query vì `EventSource` của trình duyệt không gắn được header.

## 12. Số đo khi chạy

Tất cả chạy trực tiếp trên một máy (PostgreSQL 16, Redis 7.0, nginx 1.24, 2 worker, 1 api), không qua Docker:

| Phép thử | Kết quả |
|---|---|
| Dồn 500 thư vào cửa SMTP khi đã tắt hết worker (16 luồng gửi) | cả 500 nhận `250` trong 3,5 s; stream giữ 504 mục chờ |
| Bật lại 2 worker | 500 thư vào đủ hộp trong 1,5 s (tính cả lúc khởi động), mỗi worker làm đúng 250 |
| Kiểm tra trùng sau đó | 736 dòng thư, 736 `dedup_key` khác nhau |
| Gửi 1 thư + tệp 1,5 MB cho 200 người | 761 ms, tiết kiệm 99,5% dung lượng |
| Tìm "hop nhom" | 2,14 ms, ra thư "Họp nhóm" ở Đã gửi và thư trả lời ở Hộp thư đến |
| Gửi 8 lần, mỗi lần 5 người nhận, giới hạn 30 người/phút | 4 lần đầu 200, 4 lần sau 429 |
| SSE khi xa.test gửi thư cho Minh | sự kiện `new` tới trình duyệt khoảng 1 s sau |

Thí nghiệm "tắt worker rồi dồn thư" là điểm chính của cách chia hai bước: cửa SMTP vẫn nhận đều tay dù phía sau đang ngừng, và khi worker quay lại thì hàng đợi tự rút.

## 13. Giới hạn gửi

Mỗi người gửi tối đa 30 người nhận mỗi phút (đếm bằng `INCRBY` trên khoá theo phút trong Redis). Quá thì trả `429` và trả lại số đã cộng. Lý do: một tài khoản bị chiếm thường bị dùng để gửi spam hàng loạt, và nếu Ô Thư để lọt thì các nhà cung cấp khác sẽ chặn cả tên miền `othu.test`, ảnh hưởng mọi người dùng. Nút "gửi toàn công ty" trong phòng thí nghiệm bỏ qua giới hạn này, giống một danh sách thư được phép riêng.

## 14. Giao diện

- Hộp thư ba cột: thư mục với số thư chưa đọc, danh sách hội thoại (in đậm khi chưa đọc, số thư trong chuỗi, biểu tượng đính kèm), nội dung hội thoại.
- Mỗi thư hiện người gửi, người nhận, điểm rác và lý do (nếu có), tệp đính kèm tải về được, và `Message-ID` để đối chiếu mục 5.
- Chấm tròn góc trên: xanh khi luồng SSE đang nối, đỏ khi mất.
- Phòng thí nghiệm làm mới mỗi 2 giây: hàng đợi thư vào, bảng `outbound` tô màu theo trạng thái, dung lượng tệp, phân vùng.

## 15. Kubernetes

```bash
# build image và nạp vào cụm (ví dụ kind)
docker build -t sd-v2-ch08-mta:latest ./mta
docker build -t sd-v2-ch08-app:latest ./app
docker build -t sd-v2-ch08-web:latest ./web
kind load docker-image sd-v2-ch08-mta:latest sd-v2-ch08-app:latest sd-v2-ch08-web:latest
kubectl apply -k .
# giao diện ở NodePort 30308, cửa SMTP ở NodePort 30425
```

```mermaid
flowchart TB
  subgraph ns["namespace sd-v2-ch08"]
    SVCW["Service web<br/>NodePort 30308"] --> WEB["Deployment web"]
    WEB --> SVCA["Service api"] --> API["Deployment api<br/>HPA 2–6"]
    SVCS["Service smtp-in<br/>NodePort 30425"] --> SMTP["Deployment smtp-in ×2"]
    XA["Deployment xa ×1"] --> SVCS
    WK["Deployment worker<br/>HPA 2–8"]
    PG[("StatefulSet postgres")]
    RD[("StatefulSet redis<br/>appendonly")]
    PVC[("PVC blobs")]
    API --> PG
    API --> RD
    WK --> PG
    WK --> RD
    WK --> XA
    SMTP --> RD
    SMTP --> PVC
    API --> PVC
    WK --> PVC
  end
```

- `smtp-in`, `api` và `worker` cùng gắn PVC `blobs`. Trên cụm nhiều node, PVC này cần loại `ReadWriteMany` (NFS, ổ chia sẻ của nhà cung cấp cloud). Trên kind một node thì `ReadWriteOnce` đủ. Hệ thống thật để thư thô và tệp trong kho đối tượng, chính là chương 9.
- Redis bật `appendonly` vì stream `mail:in` chứa thư đã trả 250 cho bên gửi; mất stream là mất thư.
- Worker co giãn theo CPU. Co giãn theo độ dài stream sát với hàng đợi thật hơn, nhưng cần thêm thành phần như KEDA.
- `xa` chỉ chạy một bản vì giữ hộp thư trong bộ nhớ.

## 16. Bài thực hành

1. **Nói chuyện SMTP bằng tay.** `nc localhost 2525`, rồi gõ lần lượt `EHLO toi`, `MAIL FROM:<ban@xa.test>`, `RCPT TO:<lan@othu.test>`, `DATA`, vài dòng `Subject: ...` và nội dung, một dòng chỉ có `.`, `QUIT`. Mở hộp thư Lan. Thử thêm `RCPT TO:<ai@gmail.example>` và `RCPT TO:<khongai@othu.test>` để thấy `554` và `550`.
2. **Thử lại.** Chuyển xa.test sang `tempfail`, gửi một thư tới `ban.be@xa.test`, xem dòng `deferred` và giờ thử lại tăng dần. Chuyển về `accept`, chờ hoặc bấm "Thử lại ngay".
3. **Trả thư.** Chuyển sang `permfail` rồi gửi. Mở hộp thư của chính mình: thư từ `mailer-daemon` nằm cùng hội thoại với thư gốc.
4. **Hết lượt thử.** Đặt `MAX_ATTEMPTS=2` và `BACKOFF_BASE_S=2` cho worker, để xa.test ở `tempfail`. Sau 2 lần thư bị trả về với ghi chú "đã thử 2 lần".
5. **Worker chết giữa chừng.** `docker compose stop worker`, bấm "Dồn 300 thư cùng lúc", xem độ dài stream trong phòng thí nghiệm. `docker compose start worker` và đếm thời gian rút hết.
6. **Hội thoại.** Minh trả lời thư của Lan; Lan trả lời lại. Mở hội thoại, đối chiếu `Message-ID` và xem `In-Reply-To` trong thư thô (`docker compose exec api python -c` đọc tệp trong `/blobs`).
7. **Chống trùng tệp.** Gửi cùng một tệp cho Minh hai lần, xem `files` trong mục 3 của phòng thí nghiệm không tăng nhưng `references` tăng.
8. **Thêm quy tắc rác.** Thêm vào `spam_score` một quy tắc: người gửi chưa từng được người nhận gửi thư tới thì +1. Gợi ý: tra bảng `messages` thư mục `sent`.
9. **Đếm ngược.** Viết bước dọn: khi xoá hẳn thư khỏi Thùng rác thì giảm `refs`, và tệp có `refs = 0` thì xoá khỏi đĩa. Nghĩ xem điều gì xảy ra nếu hai người cùng xoá cùng lúc.

## 17. Phát triển không dùng Docker

```bash
# cần PostgreSQL (có unaccent), Redis, Go 1.24+, Python 3.12+, Node 22
createdb othu
export DATABASE_URL=postgresql://localhost/othu REDIS_URL=redis://localhost:6379/0 \
       BLOB_DIR=/tmp/othu-blobs XA_URL=http://127.0.0.1:8095 MX_TABLE=xa.test=127.0.0.1:2526

# cửa SMTP và nhà cung cấp giả
(cd mta && REDIS_ADDR=127.0.0.1:6379 BLOB_DIR=$BLOB_DIR go run ./cmd/smtp-in) &
(cd mta && OTHU_SMTP=127.0.0.1:2525 go run ./cmd/xa) &

# API và worker
cd app && python -m venv .venv && . .venv/bin/activate && pip install -r requirements.txt pytest
uvicorn othu.api:app --port 8000 &
python -m othu.worker &
pytest -q

# giao diện: Vite chuyển /api sang cổng 8000
cd ../web && npm install && npm run dev
```

Kiểm tra Go: `cd mta && go vet ./... && go test ./...`.

## 18. Đã kiểm tra những gì

Đã chạy trong môi trường của repo này, không qua Docker (Docker Hub bị chặn ở đây):

- `go vet` và `go test` cho gói SMTP (hội thoại đầy đủ, thư quá cỡ bị `552`).
- 7 bài `pytest` cho phân tích và dựng thư, tiêu đề hội thoại, HTML sang chữ, chấm điểm rác, thời gian chờ thử lại.
- Toàn bộ hệ thống chạy trực tiếp: Go `smtp-in` và `xa`, FastAPI, 2 worker, PostgreSQL 16, Redis 7.0, nginx 1.24 với cấu hình chuyển từ template. `scripts/smoke-test.sh` qua nginx: **10/10**.
- Các số ở mục 4, 7, 9, 10, 12 đo trong lần chạy đó.
- Giao diện build sạch (`tsc` + Vite). Manifest Kubernetes qua kiểm tra schema 1.33. `docker compose config` hợp lệ.

Chưa kiểm tra:

- Build image và `docker compose up`.
- Chạy trên cụm Kubernetes thật.
- Mở giao diện bằng trình duyệt (chỉ kiểm tra qua API và build).
- Worker chết rồi `XAUTOCLAIM` lấy lại mục dở (code có, chưa đo).

## 19. Giới hạn cố ý

- Không có mật khẩu, không có TLS (STARTTLS), không ký DKIM, không kiểm tra SPF/DMARC. Thư thật giữa các nhà cung cấp hiện nay gần như luôn có cả bốn.
- Không có IMAP/POP: chỉ đọc qua web.
- "MX" là một bảng cấu hình, không hỏi DNS.
- Bộ lọc rác là quy tắc chọn tay, không học.
- Kho tệp là một thư mục chung; chưa dọn tệp khi `refs` về 0.
- Các nút phòng thí nghiệm mở ra không cần đăng nhập để dễ thử. Đừng để như vậy khi chạy thật.

## 20. Câu hỏi tự kiểm tra

1. Vì sao cửa SMTP phải trả lời `550` cho người nhận không tồn tại ngay ở `RCPT TO`, thay vì nhận rồi gửi thư báo lỗi sau?
2. Cửa SMTP trả `250` rồi máy chết trước khi worker đọc stream. Thư có mất không? Nếu Redis không bật `appendonly` thì sao?
3. Worker xử lý xong một thư, ghi vào hộp thư, nhưng chết trước `XACK`. Điều gì ngăn thư xuất hiện hai lần?
4. Khác biệt giữa `451` và `550` với người gửi là gì? Vì sao thời gian chờ thử lại tăng gấp đôi chứ không cố định?
5. Hai người cùng nhận một thư. Vì sao mỗi người có dòng `messages` riêng, còn thư thô và tệp thì dùng chung?
6. Vì sao chỉ mục hội thoại tách theo người dùng thay vì dùng chung cho cả hệ thống?
7. Chia phân vùng theo `user_id` giúp gì cho câu "mở hộp thư"? Câu truy vấn nào sẽ phải chạm mọi phân vùng?
8. SSE và WebSocket khác nhau ở đâu, và vì sao ở đây chọn SSE? Vì sao sự kiện phải đi qua Redis?
9. Nếu bỏ giới hạn 30 người nhận mỗi phút, ai chịu thiệt khi một tài khoản bị chiếm?
