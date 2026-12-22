# Chương 7 · Đặt phòng khách sạn ("Chốn Nghỉ")

> Tập 2, chương 7. Code, giải thích và sơ đồ ở đây đều do repo này tự viết; không chép nội dung sách. Tên khách sạn, giá và dữ liệu đều là giả.

> Xem sơ đồ phóng to được: mở [`diagrams.html`](./diagrams.html) trong trình duyệt.

Chốn Nghỉ là một trang đặt phòng nhỏ: tìm khách sạn theo ngày, giữ phòng, thanh toán, huỷ. Bài toán thật nằm ở chỗ khác: **không bán một phòng cho hai người**, **không tạo hai đặt phòng khi khách bấm hai lần**, và **không thu tiền hai lần khi bên thanh toán trả lời chậm**. Trang "Phòng thí nghiệm" cho bạn tự gây ra từng tình huống đó và xem hệ thống xử lý ra sao.

Mục tiêu học:

- Mô hình tồn kho phòng theo **từng đêm, từng loại phòng**, và bán vượt có kiểm soát.
- Bốn cách giữ phòng khi nhiều người cùng đặt, và vì sao cách "đọc rồi ghi" bán lố.
- Khoá chống trùng (idempotency key) ở hai chỗ: khi tạo đặt phòng và khi thu tiền.
- Chia dữ liệu theo khách sạn (sharding) để mọi giao dịch đặt phòng chỉ chạm một cơ sở dữ liệu.
- Giữ phòng có hạn, và đối chiếu với bên thanh toán trước khi trả phòng lại.

## 1. Chạy thử

```bash
cd vol2/ch07-hotel-reservation
docker compose up --build -d
./scripts/smoke-test.sh          # 10 bước kiểm tra
open http://localhost:3000
```

Lần đầu, dịch vụ đặt phòng tự tạo bảng và nạp 8 khách sạn giả cùng tồn kho 120 ngày tới.

Tắt: `docker compose down -v`.

## 2. Các thành phần

| Thành phần | Công nghệ | Việc làm |
|---|---|---|
| `lb` | nginx | Cửa vào duy nhất. `/api` sang `reservation`, còn lại sang `web`. Giới hạn 5 lần đặt/giây mỗi IP |
| `web` | Next.js 16 (React) | Tìm phòng, trang khách sạn, đặt phòng của tôi, phòng thí nghiệm |
| `reservation` ×2 | Node.js 22, TypeScript, Fastify, `pg`, `ioredis` | Tìm kiếm, tồn kho, tạo/huỷ đặt phòng, gọi thanh toán, dọn đặt phòng hết hạn |
| `payment` | Python FastAPI | Bên thanh toán giả lập: khoá chống trùng, có thể chậm hoặc từ chối theo ý bạn |
| `pg-shard0`, `pg-shard1` | PostgreSQL 17 | Hai cơ sở dữ liệu độc lập. Khách sạn id chẵn ở shard 0, id lẻ ở shard 1 |
| `redis` | Redis 7 | Bộ nhớ đệm cho trang khách sạn |

```mermaid
flowchart LR
  u[Trình duyệt] --> lb[nginx lb<br/>giới hạn tốc độ đặt]
  lb -->|/| web[Next.js web]
  lb -->|/api| r1[reservation #1<br/>TypeScript]
  lb -->|/api| r2[reservation #2<br/>TypeScript]
  r1 --> s0[(PostgreSQL<br/>shard 0: id chẵn)]
  r1 --> s1[(PostgreSQL<br/>shard 1: id lẻ)]
  r2 --> s0
  r2 --> s1
  r1 --> c[(Redis<br/>bộ nhớ đệm)]
  r2 --> c
  r1 --> pay[payment<br/>Python]
  r2 --> pay
  pay --> pdb[(CSDL payments)]
```

`reservation` không giữ trạng thái gì trong bộ nhớ (trừ vài nút chỉnh trong phòng thí nghiệm), nên chạy bao nhiêu bản cũng được.

## 3. Mô hình dữ liệu

```mermaid
erDiagram
  hotels ||--o{ room_types : "có"
  room_types ||--o{ room_inventory : "mỗi đêm một dòng"
  room_types ||--o{ room_rates : "giá mỗi đêm"
  room_types ||--o{ reservations : "được đặt"
  hotels { int id PK
    text name
    text city
    int stars }
  room_types { int id PK
    int hotel_id FK
    text name
    int capacity }
  room_inventory { int hotel_id PK
    int room_type_id PK
    date night PK
    int total
    int reserved
    int version }
  room_rates { int room_type_id PK
    date night PK
    int price_vnd }
  reservations { uuid id PK
    int room_type_id FK
    date check_in
    date check_out
    int rooms
    text status
    int pay_attempt }
```

Điểm chính:

- Khách đặt **loại phòng**, không đặt phòng số 305. Số phòng cụ thể được xếp lúc nhận phòng. Vì vậy tồn kho chỉ cần đếm: mỗi đêm có `total` phòng, đã bán `reserved`.
- Mỗi đêm là một dòng. Ở 3 đêm nghĩa là phải giữ được phòng ở **cả 3 dòng**, trong cùng một giao dịch. Thiếu một đêm là không đặt được.
- Giá cũng theo đêm (thứ Sáu và thứ Bảy đắt hơn 25%). Số tiền được tính và lưu ngay lúc đặt, để đổi giá về sau không làm thay đổi đặt phòng cũ.

## 4. Bán vượt có kiểm soát

Khách sạn thật thường bán nhiều hơn số phòng một chút, vì luôn có người đặt rồi không đến. Ở đây `OVERBOOK_PCT=10`: loại phòng có 10 phòng được bán tối đa `floor(10 × 1,1) = 11` đặt phòng mỗi đêm. Loại có 4 phòng thì vẫn là 4, vì 4,4 làm tròn xuống.

"Bán lố" trong bài này nghĩa là vượt **cả** mức đó. Mức bán vượt là quyết định kinh doanh; bán lố là lỗi.

## 5. Bốn cách giữ phòng khi nhiều người cùng đặt

Đây là phần chính của chương. Cả bốn cách nằm trong [`reservation/src/inventory.ts`](reservation/src/inventory.ts), và mọi request đặt phòng chạy trong một giao dịch PostgreSQL ở mức mặc định (READ COMMITTED).

| Cách | Làm gì | Đúng? |
|---|---|---|
| Đọc rồi ghi | `SELECT` số đã bán, kiểm tra trong code, rồi `UPDATE reserved = reserved + 1` | **Sai**: hai người cùng đọc thấy còn phòng |
| Khoá dòng | `SELECT ... FOR UPDATE`, kiểm tra, rồi `UPDATE` | Đúng: người sau phải chờ người trước xong |
| Lạc quan | Đọc kèm `version`, `UPDATE ... WHERE version = <đã đọc>`; không khớp thì thử lại | Đúng: người thua phát hiện ra và đọc lại |
| Điều kiện trong UPDATE | `UPDATE ... SET reserved = reserved + 1 WHERE reserved + 1 <= mức tối đa` | Đúng: cơ sở dữ liệu tự kiểm tra trên bản mới nhất |

```mermaid
sequenceDiagram
  participant A as Khách A
  participant B as Khách B
  participant DB as room_inventory (đã bán 10 / tối đa 11)
  Note over A,DB: Cách "đọc rồi ghi"
  A->>DB: SELECT reserved → 10
  B->>DB: SELECT reserved → 10
  A->>A: 10 + 1 ≤ 11, còn phòng
  B->>B: 10 + 1 ≤ 11, còn phòng
  A->>DB: UPDATE reserved = reserved + 1 → 11
  B->>DB: UPDATE reserved = reserved + 1 → 12 (bán lố)
```

```mermaid
sequenceDiagram
  participant A as Khách A
  participant B as Khách B
  participant DB as room_inventory (đã bán 10 / tối đa 11)
  Note over A,DB: Cách "điều kiện trong UPDATE"
  A->>DB: UPDATE ... WHERE reserved + 1 ≤ 11
  B->>DB: UPDATE ... WHERE reserved + 1 ≤ 11 (chờ dòng bị A giữ)
  DB-->>A: 1 dòng → giữ được
  A->>DB: COMMIT (reserved = 11)
  DB-->>B: kiểm lại trên bản mới: 12 > 11 → 0 dòng
  B->>B: hết phòng, ROLLBACK
```

Vì sao cách cuối đúng: khi hai `UPDATE` cùng nhắm một dòng, PostgreSQL bắt câu sau chờ câu trước commit, rồi **đánh giá lại điều kiện `WHERE` trên bản dòng mới nhất**. Không có khoảng hở giữa "kiểm tra" và "ghi".

Hai chi tiết dễ bỏ sót:

- **Thứ tự khoá.** Đặt nhiều đêm thì luôn khoá các đêm theo thứ tự ngày tăng dần. Nếu A khoá đêm 10 rồi chờ đêm 11, còn B khoá đêm 11 rồi chờ đêm 10, hai bên chờ nhau mãi (deadlock).
- **Lạc quan cần chỗ quay lại.** Khi `UPDATE` theo version không trúng dòng nào, code quay về một `SAVEPOINT` rồi đọc lại, chứ không huỷ cả giao dịch, vì dòng đặt phòng đã được chèn ở bước trước.

## 6. Số đo: tranh phòng cuối cùng

Trang Phòng thí nghiệm có nút chạy thử. Mỗi lần chạy, khách sạn thử được đặt về đúng số phòng còn lại bạn chọn, rồi gửi cùng lúc N yêu cầu đặt 1 phòng. Bể kết nối mỗi shard có 20 kết nối, nên tối đa 20 giao dịch thật sự chạy song song.

**50 người tranh 1 phòng, 1 đêm** (máy chạy thử, các thành phần chạy trực tiếp):

| Cách | Đặt được | Đã giữ / tối đa | Bán lố | p50 / p95 (ms) |
|---|---|---|---|---|
| Đọc rồi ghi | 8 | 18 / 11 | **7 phòng** | 52,4 / 65,3 |
| Khoá dòng | 1 | 11 / 11 | không | 27,3 / 39,8 |
| Lạc quan | 1 | 11 / 11 | không | 33,0 / 42,8 |
| Điều kiện trong UPDATE | 1 | 11 / 11 | không | 13,1 / 21,7 |

**100 người tranh 3 phòng, mỗi người 3 đêm:**

| Cách | Đặt được | Đã giữ / tối đa | Bán lố | Thử lại | p50 / p95 (ms) |
|---|---|---|---|---|---|
| Đọc rồi ghi | 20 | 28 / 11 | **17 phòng** | 0 | 37,0 / 48,7 |
| Khoá dòng | 3 | 11 / 11 | không | 0 | 29,7 / 41,6 |
| Lạc quan | 3 | 11 / 11 | không | 1 | 21,7 / 32,0 |
| Điều kiện trong UPDATE | 3 | 11 / 11 | không | 0 | 40,6 / 59,0 |

Cách đọc kết quả:

- Cách sai không phải lúc nào cũng sai. Nó chỉ sai khi các request thật sự chồng lên nhau, và số phòng bán lố đổi theo mỗi lần chạy. Lỗi kiểu này thường lọt qua kiểm thử bình thường.
- Ba cách đúng nhanh chậm khác nhau ít, và thứ tự đổi giữa các lần đo. Ở mức tranh chấp này, chọn cách nào nên dựa vào độ dễ hiểu và dễ đúng, không dựa vào vài mili giây.
- Lạc quan hợp khi tranh chấp hiếm. Khi rất nhiều người cùng nhắm một dòng, phần lớn sẽ phải thử lại, và có thể bỏ cuộc sau 5 lần (cột "Bỏ cuộc" trên giao diện).
- Bản chạy mặc định dùng **điều kiện trong UPDATE**: ngắn, không cần vòng thử lại, và quy tắc nằm ngay cạnh dữ liệu.

## 7. Bấm hai lần không thành hai đặt phòng

Khi form đặt phòng hiện ra, trình duyệt tạo sẵn một UUID. Mọi lần gửi form đó, kể cả bấm đúp hay gửi lại sau khi mạng chập chờn, đều mang cùng mã này. Mã chính là khoá chính của bảng `reservations`.

```mermaid
sequenceDiagram
  participant W as Trình duyệt
  participant R as reservation
  participant DB as PostgreSQL
  W->>W: mở form: id = UUID mới
  W->>R: POST /api/reservations {id, ...}
  W->>R: POST /api/reservations {id, ...} (bấm lần 2)
  R->>DB: BEGIN, INSERT reservations(id) ON CONFLICT DO NOTHING
  R->>DB: BEGIN, INSERT cùng id (phải chờ giao dịch 1)
  R->>DB: giữ phòng, COMMIT
  DB-->>R: giao dịch 2: không chèn được, đọc bản đã có
  R-->>W: 201 Created (lần 1)
  R-->>W: 200 OK, replayed = true (lần 2)
```

- Chèn dòng đặt phòng **trước**, giữ phòng **sau**, trong cùng giao dịch. Bản gửi trùng đến sau thấy khoá đã có và không giữ thêm phòng.
- Nếu cùng mã nhưng nội dung khác (khác loại phòng, khác ngày), dịch vụ trả 422. Đó là lỗi ở phía gọi, không phải lần gửi lại.
- Nếu lần đầu hết phòng, cả giao dịch huỷ, không có dòng nào được lưu, nên lần gửi lại được thử lại từ đầu.

Đo được: gửi cùng một đặt phòng 10 lần cùng lúc cho 1 lần tạo mới, 9 lần nhận lại bản cũ, số phòng đã giữ tăng đúng 1 (0 → 1), và chỉ có 1 dòng mang mã đó.

nginx còn giới hạn mỗi IP 5 lần đặt mỗi giây (cho phép dồn 10). Gửi 30 lần liên tiếp: 12 lần qua tới dịch vụ, 18 lần bị trả 429. Lớp này chặn người bấm liên tục, nhưng không thay được khoá chống trùng: hai lần bấm trong giới hạn vẫn qua.

## 8. Thanh toán: chậm, lỗi và trả lời bị mất

Dịch vụ đặt phòng chờ bên thanh toán tối đa 2 giây (`PAY_TIMEOUT_MS`). Hết giờ mà chưa có câu trả lời thì nó **không biết** tiền đã bị trừ hay chưa. Hai sai lầm hay gặp: coi là thất bại và cho khách trả lại bằng khoá mới (có thể trừ tiền hai lần), hoặc coi là thành công (có thể giao phòng khi chưa có tiền).

Cách ở đây:

- Khoá thu tiền là `<mã đặt phòng>#<lần thử>`. Hết giờ thì **giữ nguyên** lần thử; lần bấm sau hỏi lại bằng đúng khoá cũ.
- Bên thanh toán ghi dòng `processing` **trước** khi làm phần chậm. Hỏi lại bằng khoá đã có thì nhận về trạng thái hiện tại, không thu lần nữa. Cùng khoá mà khác số tiền thì bị từ chối (422).
- Chỉ khi bên thanh toán trả lời rõ ràng "bị từ chối" thì lần thử mới tăng lên và khoá mới được dùng.

```mermaid
stateDiagram-v2
  [*] --> pending: giữ phòng
  pending --> pending: thanh toán chưa rõ (hết giờ / đang xử lý), giữ khoá cũ
  pending --> pending: bị từ chối, sang lần thử mới
  pending --> paid: thanh toán thành công
  pending --> expired: quá hạn giữ phòng và bên thanh toán xác nhận chưa thu
  pending --> paid: quá hạn nhưng bên thanh toán báo đã thu (đối chiếu)
  pending --> cancelled: khách huỷ
  paid --> cancelled: khách huỷ, hoàn tiền
  expired --> [*]
  cancelled --> [*]
```

Đo được, với bên thanh toán chậm 3 giây:

1. Bấm thanh toán: sau 2 giây nhận "chưa biết, timeout".
2. Bấm lại ngay: "chưa biết, đang xử lý" (bên thanh toán thấy khoá đã có).
3. Bấm lại sau 3 giây: "đã thanh toán". Bên thanh toán ghi đúng 1 khoản.

Với bên thanh toán từ chối 100%: lần 1 bị từ chối, lần thử tăng lên 2; đặt lại 0% rồi bấm lại thì thành công với khoá `#2`. Sau tất cả các lần thử, chỉ số `bookings_charged_twice` (số đặt phòng bị thu thành công hơn một lần) vẫn là 0.

## 9. Giữ phòng có hạn và đối chiếu

Đặt phòng chưa thanh toán vẫn chiếm phòng. Nếu khách bỏ đi, phòng phải được trả lại. Mỗi bản `reservation` chạy một vòng dọn mỗi 5 giây:

1. Lấy khoá `pg_try_advisory_lock` của từng shard. Bản nào không lấy được thì bỏ qua lượt đó, nên hai bản không dọn chồng lên nhau.
2. Với mỗi đặt phòng `pending` quá `PENDING_TTL_S` (mặc định 120 giây), **hỏi bên thanh toán trước**:
   - đã thu thành công → chuyển thành `paid` (câu trả lời trước đó bị mất, giờ mới biết);
   - đang xử lý, hoặc không liên lạc được → để lượt sau;
   - chưa có khoản nào → chuyển `expired` và trả phòng, trong cùng một giao dịch.
3. Nếu khách thanh toán thành công **sau** khi đặt phòng đã hết hạn, dịch vụ hoàn tiền ngay và báo khách.

Đo được với hạn giữ 5 giây: đặt hai lần, mỗi lần 2 phòng (còn bán được 13 → 9). Lần B thanh toán chậm và bị hết giờ. Sau khi quá hạn, vòng dọn kiểm 2 đặt phòng: A hết hạn và trả 2 phòng (9 → 11); B được đối chiếu thành `paid` vì bên thanh toán xác nhận đã thu. Thanh toán cho A sau đó bị từ chối vì đã hết hạn.

## 10. Chia shard theo khách sạn

```mermaid
flowchart TB
  q[Yêu cầu có hotel_id] --> f{"hotel_id % 2"}
  f -->|0| s0[(shard 0<br/>khách sạn 2, 4, 6, 8, 100)]
  f -->|1| s1[(shard 1<br/>khách sạn 1, 3, 5, 7)]
  srch[Tìm kiếm theo thành phố] -->|hỏi song song| s0
  srch -->|hỏi song song| s1
  look[Tra đặt phòng theo mã] -->|hỏi song song| s0
  look --> s1
```

- Khách sạn, loại phòng, giá, tồn kho và đặt phòng của nó **luôn nằm cùng shard**. Một lần đặt phòng chỉ là một giao dịch trên một cơ sở dữ liệu, không cần giao dịch phân tán.
- Tìm kiếm theo thành phố phải hỏi mọi shard rồi gộp kết quả (scatter-gather). Với 2 shard, tìm 8 khách sạn mất khoảng 3 ms.
- Mã đặt phòng là UUID ngẫu nhiên, không cho biết shard, nên tra theo mã cũng phải hỏi mọi shard. Với nhiều shard, nên gắn số shard vào mã, hoặc giữ một bảng tra nhỏ.
- `hotel_id % N` đơn giản nhưng đổi N là phải chuyển gần hết khách sạn. Muốn thêm shard dễ hơn thì dùng bảng ánh xạ khách sạn → shard, hoặc băm nhất quán như [chương 5 tập 1](../../vol1/ch05-consistent-hashing/).

## 11. Bộ nhớ đệm có số phiên bản

Trang khách sạn được xem nhiều hơn được đặt rất nhiều, nên được lưu vào Redis 60 giây. Khó ở chỗ xoá cache khi tồn kho đổi: một khách sạn có thể có hàng trăm trang đã lưu (mỗi cặp ngày một trang).

Cách ở đây: mỗi khách sạn có một số phiên bản `inv:ver:<id>` trong Redis, và số này nằm trong tên khoá cache. Mỗi lần giữ hoặc trả phòng, dịch vụ tăng số phiên bản lên 1. Các trang cũ không còn ai tìm tới và tự hết hạn.

- Việc đặt phòng **không bao giờ** tin cache; nó luôn kiểm tra trong PostgreSQL. Cache chỉ để xem.
- Redis tắt thì dịch vụ đọc thẳng từ cơ sở dữ liệu, chậm hơn nhưng vẫn chạy.
- Đo được: 20 lần xem cùng một trang qua nginx, chia đều cho hai bản `reservation`: 1 lần lỡ, 19 lần trúng. Hai bản dùng chung một Redis nên bản này lưu thì bản kia dùng được.

## 12. Kiểm tra sổ sách

`GET /api/audit` so hai con số cho từng đêm: `reserved` trong tồn kho, và tổng số phòng của các đặt phòng đang `pending` hoặc `paid`. Hai số này phải bằng nhau. Nếu lệch, có lỗi ở đâu đó: giữ phòng mà không lưu đặt phòng, trả phòng hai lần, hoặc một đoạn code ghi tay vào tồn kho. Sau toàn bộ các lần thử ở trên, kiểm tra vẫn khớp. (Khách sạn thử bị loại khỏi kiểm tra này vì thí nghiệm cố tình đặt tồn kho về giá trị bất kỳ.)

## 13. Giao diện

- **Tìm phòng:** chọn thành phố, ngày, số khách; mỗi khách sạn ghi rõ nằm ở shard nào.
- **Trang khách sạn:** bảng từng đêm (phòng thật, mức được bán, đã giữ, giá), cho biết trang lấy từ cache hay không và bản nào trả lời. Form đặt phòng có nút "Bấm 3 lần cùng lúc".
- **Đặt phòng của tôi:** thanh toán, huỷ, xem kết quả thanh toán gần nhất và lần thử.
- **Phòng thí nghiệm:** tranh phòng với 4 cách, gửi trùng 10 lần, chỉnh độ chậm và tỉ lệ từ chối của bên thanh toán, chỉnh hạn giữ phòng và chạy dọn ngay, xem từng shard và kết quả kiểm tra sổ sách.

## 14. Kubernetes

```bash
# build image và nạp vào cụm (ví dụ kind)
for s in reservation payment web lb; do docker build -t sd-v2-ch07-$s:latest ./$s; kind load docker-image sd-v2-ch07-$s:latest; done
kubectl apply -k .
# giao diện ở NodePort 30307
```

```mermaid
flowchart TB
  subgraph ns[namespace sd-v2-ch07]
    lb[lb nginx<br/>NodePort 30307] --> web[web]
    lb --> res[reservation ×2..6<br/>HPA theo CPU]
    lb --> pay[payment]
    res --> pg0[(pg-0<br/>shard 0)]
    res --> pg1[(pg-1<br/>shard 1)]
    res --> redis[(redis)]
    res --> pay
    pay --> pg0
  end
```

- PostgreSQL là một StatefulSet 2 pod sau headless Service `pg`. Hai pod **không** phải bản sao của nhau: `pg-0.pg` là shard 0, `pg-1.pg` là shard 1, mỗi pod có ổ đĩa riêng.
- `reservation` không giữ trạng thái nên tự co giãn 2–6 bản theo CPU. Shard thì không co giãn kiểu này được: thêm shard là một đợt chuyển dữ liệu có kế hoạch.
- Dịch vụ thanh toán dùng cơ sở dữ liệu `payments` trên `pg-0`, được tạo bằng script khởi tạo trong ConfigMap.

## 15. Bài thực hành

1. Mở Phòng thí nghiệm, chạy cả 4 cách với 50 yêu cầu, 1 phòng. Chạy lại vài lần và xem số phòng bán lố của cách "đọc rồi ghi" thay đổi thế nào.
2. Đặt `NAIVE_GAP_MS=0` cho `reservation` trong `docker-compose.yml`. Cách sai bán lố ít hơn, nhưng có hết hẳn không?
3. Tăng số yêu cầu lên 200 với cách "Lạc quan". Xem cột "Thử lại" và "Bỏ cuộc".
4. Ở trang khách sạn, bấm "Bấm 3 lần cùng lúc". Trang Đặt phòng của tôi chỉ có một dòng.
5. Đặt độ trễ thanh toán 3000 ms, thanh toán một đặt phòng, rồi bấm lại vài lần. Xem `GET /api/payments/stats`: không có đặt phòng nào bị thu hai lần.
6. Đặt hạn giữ phòng 10 giây, đặt một phòng và không thanh toán. Bấm "Dọn ngay" sau 10 giây, xem số phòng còn lại tăng trở lại.
7. Đặt độ trễ 3000 ms và hạn giữ 10 giây. Thanh toán (sẽ hết giờ), chờ hơn 10 giây rồi dọn. Đặt phòng thành `paid`, không phải `expired`.
8. `docker compose stop redis`, tải lại trang khách sạn. Trang vẫn hiện (luôn là "miss"), đặt phòng vẫn chạy.
9. Viết một câu SQL trên `pg-shard1` để cộng tay `reserved` của một đêm, rồi xem `/api/audit` báo lệch ở đâu.

## 16. Phát triển không dùng Docker

Cần Node 22, Python 3.12+, PostgreSQL và Redis ở máy. Tạo 3 cơ sở dữ liệu `hotel_s0`, `hotel_s1`, `payments` cho người dùng `hotel`.

```bash
# thanh toán
cd payment && pip install -r requirements.txt
DATABASE_URL=postgresql://hotel:hotel@localhost/payments uvicorn app.main:app --port 8090 &

# đặt phòng (hai bản để thấy chia tải)
cd ../reservation && npm install && npm run build
export SHARD_URLS=postgresql://hotel:hotel@localhost/hotel_s0,postgresql://hotel:hotel@localhost/hotel_s1
PORT=8080 node dist/index.js &
PORT=8081 node dist/index.js &

# giao diện: Next.js tự chuyển /api sang dịch vụ đặt phòng
cd ../web && npm install && API_DEV_URL=http://localhost:8080 npm run dev
```

Kiểm tra: `npm test` trong `reservation` (ngày, mức bán vượt); trong `payment`, chạy `pytest` với `DATABASE_URL` trỏ tới một cơ sở dữ liệu thử trống.

## 17. Đã kiểm tra những gì

- Chạy trực tiếp mọi thành phần trên máy thử: PostgreSQL 16 (3 cơ sở dữ liệu trong một máy chủ thay cho 2 container shard), Redis 7.0, hai bản `reservation`, `payment`, Next.js bản build `standalone`, nginx 1.24 với cấu hình sinh từ template.
- Smoke test qua nginx: **10/10**.
- 3 test Node cho ngày và mức bán vượt, 3 test Python cho thanh toán, đều qua. `next build` sạch.
- Các số đo ở mục 6–11 lấy từ những lần chạy đó.
- `docker compose config -q` hợp lệ; các manifest Kubernetes qua kiểm tra lược đồ cho phiên bản 1.33.

**Chưa kiểm tra:** chưa build image Docker và chưa chạy `docker compose up` (máy thử không tải được image từ Docker Hub), chưa chạy trên cụm Kubernetes thật, chưa mở giao diện trong trình duyệt.

## 18. Giới hạn cố ý

- Không có tài khoản khách, đăng nhập hay quyền quản trị. Ai biết mã đặt phòng cũng thanh toán hoặc huỷ được. Đừng mở ra Internet.
- Bên thanh toán là giả, không có thẻ hay tiền thật. Nếu nó sập khi đang xử lý, khoản đó kẹt ở `processing`.
- Tồn kho chỉ có 120 ngày kể từ lúc nạp, không tự nối thêm ngày mới.
- Không có chuyển khách sạn giữa các shard, không có bản sao đọc cho từng shard.
- Nút chỉnh hạn giữ phòng chỉ đổi trên bản `reservation` đang trả lời request đó.

## 19. Câu hỏi tự kiểm tra

1. Vì sao tồn kho đếm theo loại phòng và từng đêm, thay vì theo từng phòng cụ thể?
2. Hai khách cùng đặt hai đêm 10 và 11, một người khoá theo thứ tự 10→11, người kia 11→10. Chuyện gì xảy ra?
3. Cách "điều kiện trong UPDATE" dựa vào hành vi nào của PostgreSQL? Nó còn đúng không nếu bạn tách thành `SELECT` rồi `UPDATE`?
4. Khi nào bạn chọn khoá lạc quan thay vì khoá dòng?
5. Vì sao mã chống trùng do trình duyệt tạo, không phải do máy chủ tạo?
6. Thanh toán hết giờ. Vì sao không được đổi sang khoá mới cho lần thử sau? Khi nào thì được?
7. Nếu vòng dọn trả phòng mà không hỏi bên thanh toán trước, khách có thể gặp chuyện gì?
8. Tìm kiếm theo thành phố phải hỏi mọi shard. Có cách nào để nó chỉ hỏi một shard không, và phải trả giá gì?
9. Vì sao cache dùng số phiên bản thay vì xoá từng khoá?
