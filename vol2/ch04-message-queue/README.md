# Chương 4 · Hàng đợi tin nhắn phân tán ("Mạch Tin")

> Tập 2, chương 4. Code, giải thích và sơ đồ ở đây đều do repo này tự viết; không chép nội dung sách.
>
> Xem sơ đồ phóng to được: mở [`diagrams.html`](./diagrams.html) trong trình duyệt.

"Mạch Tin" là một hàng đợi tin nhắn phân tán viết từ đầu: 3 broker lưu tin vào **log chỉ ghi nối thêm** trên đĩa, mỗi phân vùng có **3 bản sao**, một **controller** chọn leader và chia phân vùng cho các **nhóm người đọc**. Bên trên chạy một cửa hàng giả lập: 40 đơn/giây được gửi vào, một nhóm tính tiền và một nhóm gửi email đọc ra.

Mục tiêu học: tự tay thấy những thứ mà hệ thống kiểu này phải làm đúng.

1. **Log trên đĩa** chia thành nhiều đoạn (segment), có checksum, tự cắt phần ghi dở khi khởi động lại.
2. **Sao chép leader → follower**, tập bản sao đồng bộ (ISR) và **high watermark**: người đọc chỉ thấy tin đã đủ bản sao.
3. **`acks=0/1/all`** và **gửi theo lô** thay đổi tốc độ và độ an toàn ra sao (có số đo).
4. **Chuyển leader khi broker chết**, kèm **epoch** để chặn broker cũ "tưởng mình vẫn là leader".
5. **Nhóm người đọc**: chia phân vùng, lưu offset, chia lại khi có người vào/ra, và vì sao luôn có thể **nhận trùng** (at-least-once).
6. **Tin hỏng** (poison message) và hàng chờ lỗi.

Nếu bạn đã dùng Kafka, phần lớn khái niệm ở đây sẽ quen. Khác biệt là mọi thứ nhỏ đủ để đọc hết: khoảng 1.200 dòng Go cho broker và 750 dòng Python cho controller và client.

## 1. Chạy thử

```bash
cd vol2/ch04-message-queue
docker compose up --build -d
./scripts/smoke-test.sh          # mặc định BASE=http://localhost:3000
```

Mở <http://localhost:3000>. Bảng điều khiển làm mới mỗi giây và có:

- **3 thẻ broker** với nút *Tạm dừng / Chạy lại*. Tạm dừng nghĩa là broker vẫn sống nhưng không trả lời ai, không gửi nhịp tim, không kéo dữ liệu: giống hệt một máy bị treo hoặc đứt mạng.
- **Bảng phân vùng**: mỗi ô là LEO (offset cuối) của phân vùng trên từng broker. Màu xanh đậm là leader, xanh nhạt là bản sao đồng bộ, cam là bản sao bị tụt lại.
- **Nhóm người đọc**: ai đang giữ phân vùng nào, đã đọc tới đâu, còn bao nhiêu tin chưa xử lý (lag).
- **Số liệu cửa hàng**: đơn đã gửi, đã tính tiền, tin trùng đã bỏ qua, số lần sai thứ tự, tin hỏng, email.
- **Thử gửi 500 tin** với `acks` và cỡ lô tuỳ chọn, xem tốc độ và p50/p99.
- **Nhật ký sự kiện**: leader mới, ISR co/giãn, nhóm chia lại.

Smoke test tạm dừng một broker vài giây rồi cho chạy lại, nên chỉ chạy trên cụm demo.

## 2. Các thành phần

```mermaid
flowchart LR
  subgraph shop["Cửa hàng giả lập (Python)"]
    P["shop-producer<br/>40 đơn/giây"]
    B1["billing #1"]
    B2["billing #2"]
    E["email"]
  end
  subgraph cluster["Cụm Mạch Tin"]
    K1[("broker-1<br/>Go, log trên đĩa")]
    K2[("broker-2")]
    K3[("broker-3")]
  end
  C["controller<br/>FastAPI"]
  DB[("PostgreSQL 17<br/>metadata, offset,<br/>dữ liệu cửa hàng")]
  W["web: React + nginx<br/>:3000"]

  P -- "produce (tới leader)" --> K1 & K2 & K3
  K1 & K2 & K3 -- "fetch" --> B1 & B2 & E
  K1 <-. "follower kéo dữ liệu" .-> K2
  K2 <-. " " .-> K3
  K1 & K2 & K3 -- "nhịp tim 1s, báo ISR" --> C
  B1 & B2 & E -- "join, commit offset" --> C
  P -- "hỏi leader ở đâu" --> C
  C --- DB
  B1 & B2 & E --- DB
  W -- "/api" --> C
```

| Thành phần | Công nghệ | Việc của nó |
|---|---|---|
| `broker` ×3 | Go, chỉ thư viện chuẩn | Lưu log, làm leader hoặc follower cho từng phân vùng, phục vụ produce và fetch |
| `controller` | Python FastAPI + PostgreSQL | Nơi duy nhất quyết định ai là leader, ISR là gì, nhóm nào giữ phân vùng nào, offset đã commit |
| `shop-producer`, `billing`, `email` | Python, dùng `app/client.py` | Client mẫu: gửi có thử lại, đọc theo nhóm, ghi kết quả vào PostgreSQL |
| `web` | React + Vite, nginx | Bảng điều khiển; nginx chuyển `/api` và `/v1` tới controller |

Có một điểm cố ý: **dữ liệu tin nhắn không bao giờ đi qua controller**. Producer và consumer chỉ hỏi controller "leader của phân vùng này ở đâu", rồi nói chuyện thẳng với broker. Controller chậm hay tạm chết thì tin vẫn chạy, chỉ là chưa chọn được leader mới.

## 3. Chủ đề, phân vùng, bản sao

```mermaid
flowchart TB
  T["chủ đề orders"] --> P0["phân vùng 0"] & P1["phân vùng 1"] & P2["..."] & P5["phân vùng 5"]
  P0 --> R01["broker 1: leader"] & R02["broker 2: follower"] & R03["broker 3: follower"]
  P1 --> R12["broker 2: leader"] & R13["broker 3: follower"] & R11["broker 1: follower"]
```

- Chủ đề `orders` được tạo sẵn với **6 phân vùng × 3 bản sao** (`DEFAULT_TOPICS=orders:6:3`).
- Bản sao được đặt xoay vòng: phân vùng `p` có danh sách broker bắt đầu từ broker `p mod 3`. Bản sao đầu tiên là leader ưu tiên, nên lúc đầu mỗi broker làm leader cho đúng 2 phân vùng.
- Producer chọn phân vùng bằng `crc32(khoá) mod số_phân_vùng`. Cửa hàng dùng mã khách hàng làm khoá, nên **mọi đơn của cùng một khách luôn vào cùng phân vùng** và giữ đúng thứ tự.
- Tạo chủ đề mới qua giao diện hoặc `POST /api/topics`. Tên phải khớp `^[a-z][a-z0-9_.-]{0,40}$`, nếu không trả 422.

Thứ tự chỉ được đảm bảo **trong một phân vùng**. Hai khách khác nhau có thể được xử lý theo bất kỳ thứ tự nào, và cửa hàng không cần hơn thế.

## 4. Log trên đĩa

Mỗi phân vùng là một thư mục, ví dụ `/data/orders-0/`, chứa nhiều file đoạn:

```
00000000000000000000.log     ← tin từ offset 0
00000000000000002601.log     ← tin từ offset 2601 (tên file = offset đầu tiên)
```

Mỗi bản ghi có dạng nhị phân cố định:

| Trường | Kích thước | Ghi chú |
|---|---|---|
| offset | 8 byte | số thứ tự trong phân vùng |
| size | 4 byte | độ dài phần còn lại |
| crc | 4 byte | CRC-32C của phần còn lại |
| time | 8 byte | thời điểm leader nhận |
| key len | 2 byte | |
| key, value | thay đổi | |

```mermaid
flowchart LR
  A["Append(keys, values)"] --> W["ghi nối vào<br/>đoạn đang mở"]
  W --> S{"đoạn vượt<br/>SEGMENT_BYTES?"}
  S -- có --> N["mở đoạn mới<br/>tên = offset kế tiếp"]
  S -- không --> D["xong"]
  N --> R{"tổng dung lượng vượt<br/>RETENTION_BYTES?"}
  R -- có --> X["xoá nguyên đoạn<br/>cũ nhất"]
  R -- không --> D
```

Những quyết định đáng chú ý trong `broker/internal/storage`:

- **Chỉ ghi nối thêm**. Không sửa bản ghi cũ, nên ghi rất nhanh và đọc tuần tự rất rẻ.
- **Chỉ mục thưa trong RAM**: cứ mỗi 4 KB ghi một mốc (offset → vị trí byte). Tìm offset bất kỳ = tìm nhị phân trên mốc rồi đọc tiếp tối đa 4 KB. Chỉ mục được dựng lại khi mở file, nên không cần file chỉ mục riêng.
- **Phục hồi phần ghi dở**: khi mở lại, broker đọc từng bản ghi và kiểm CRC. Gặp bản ghi hỏng hoặc thiếu ở cuối (máy tắt giữa chừng), nó cắt file tại đó. Test `TestReopenAndTornTail` ghi 3 bản ghi, nối thêm nửa bản ghi thứ tư như lúc mất điện, mở lại và kiểm tra log vẫn kết thúc đúng ở offset 3 và ghi tiếp được.
- **Giữ theo dung lượng**: khi tổng vượt `RETENTION_BYTES` (mặc định 64 MiB), xoá **nguyên đoạn** cũ nhất. Không bao giờ xoá lẻ từng tin. Ai đọc offset đã bị xoá nhận 416 và phải nhảy lên offset nhỏ nhất còn lại.
- **fsync định kỳ** mỗi `FSYNC_MS` (1 giây). An toàn của tin đã xác nhận đến từ việc **có nhiều bản sao**, không phải từ fsync từng tin. Đây là lựa chọn giống các hệ thống thật: một máy mất điện có thể mất 1 giây dữ liệu chưa fsync, nhưng hai máy khác vẫn giữ.

Sau khoảng 15.700 đơn, mỗi phân vùng `orders` trên đĩa khoảng 330–510 KB và đã sang đoạn thứ hai (demo đặt `SEGMENT_BYTES=256 KiB` để thấy cắt đoạn sớm; mặc định là 1 MiB).

## 5. Sao chép: follower tự kéo

Follower **chủ động kéo** từ leader bằng đúng API fetch mà consumer dùng, thêm tham số `replica` và `epoch`:

```mermaid
sequenceDiagram
  participant Pr as Producer
  participant L as Leader (broker 1)
  participant F2 as Follower (broker 2)
  participant F3 as Follower (broker 3)
  Pr->>L: produce lô 20 tin, acks=all
  L->>L: ghi vào log, LEO 100 → 120
  F2->>L: fetch từ 100, replica=2, epoch=1
  L-->>F2: tin 100..119
  F3->>L: fetch từ 100, replica=3, epoch=1
  L-->>F3: tin 100..119
  F2->>L: fetch từ 120 (báo đã có tới 120)
  F3->>L: fetch từ 120
  L->>L: HW = min(LEO trong ISR) = 120
  L-->>Pr: OK, base_offset 100
```

- Mỗi lần follower fetch từ offset `x`, leader biết follower đó **đã có đủ tới `x`**. Không cần một tin "ack" riêng.
- **High watermark (HW)** = offset nhỏ nhất mà mọi bản sao trong ISR đều đã có. Consumer chỉ được đọc tới HW; follower thì được đọc tới LEO.
- Lý do: một tin chưa có đủ bản sao có thể bị mất nếu leader chết. Nếu consumer đã đọc nó, consumer sẽ thấy một thứ mà sau này "không tồn tại". Giữ consumer dưới HW thì chỉ đọc tin đã chắc chắn.
- Fetch có **chờ dài** (`wait_ms`): không có tin mới thì leader giữ request tối đa vài trăm ms, có tin là trả ngay. Follower vì thế bắt kịp gần như tức thì mà không phải hỏi liên tục.

## 6. ISR: ai được tính là "đồng bộ"

ISR (in-sync replicas) là tập bản sao **đủ gần leader** để được tính khi xác nhận ghi.

- Follower bị coi là tụt lại nếu **không bắt kịp LEO của leader trong `REPLICA_LAG_MS`** (10 giây). Bắt kịp = có lần fetch đến đúng LEO.
- Leader tính lại ISR mỗi 500 ms. Khi ISR đổi, leader báo controller (`POST /internal/isr`) kèm epoch hiện tại. Controller ghi vào PostgreSQL rồi mới coi là thật.
- Follower quay lại và bắt kịp thì được đưa vào ISR lại.
- **`MIN_ISR=2`**: với `acks=all`, nếu ISR chỉ còn 1 bản thì leader **từ chối ghi** (503 "not enough in-sync replicas"). Thà báo lỗi còn hơn nhận một tin chỉ nằm trên một máy rồi nói "đã an toàn".

Số đo: tạm dừng broker 2 và 3, mọi phân vùng còn leader là broker 1 với ISR `[1]`. `acks=all` nhận 503 đúng như thiết kế; `acks=1` vẫn ghi được. Cho 2 broker chạy lại, cả 6 phân vùng về ISR `[1, 2, 3]` trong khoảng 6 giây.

## 7. acks và gửi theo lô

`POST /v1/produce/{topic}/{p}?acks=...` nhận một lô tin.

| acks | Leader trả lời khi | Mất tin khi |
|---|---|---|
| `0` | (lý tưởng: không chờ gì) | rất dễ |
| `1` | leader đã ghi vào log của nó | leader chết trước khi follower kịp kéo |
| `all` | mọi bản trong ISR đã có, và ISR ≥ MIN_ISR | chỉ khi mọi bản trong ISR cùng mất |

Đo trên máy chạy thử, 1.000 tin gửi từ giao diện, mỗi request một lô:

| acks | lô | tin/giây | p50 | p99 |
|---|---|---|---|---|
| 0 | 1 | 253 | 3,14 ms | — |
| 1 | 1 | 215 | 3,33 ms | 26,95 ms |
| all | 1 | 219 | 3,71 ms | 16,8 ms |
| 1 | 50 | 1.720 | 30,7 ms (cả lô) | — |
| all | 50 | 1.720 | 27,0 ms (cả lô) | 41,6 ms |

Đọc bảng này:

- **Gửi theo lô quan trọng hơn chọn acks**. Lô 50 nhanh gấp khoảng 8 lần lô 1, vì phần đắt là một vòng HTTP, không phải ghi vài trăm byte.
- **`acks=all` gần như không chậm hơn `acks=1`** ở đây, vì follower đang chờ dài trên leader và kéo ngay khi có tin. Trên mạng thật giữa các máy, khoảng cách sẽ rõ hơn (thêm một vòng mạng).
- Broker này xử lý `acks=0` giống `acks=1` (vẫn trả lời sau khi ghi), nên con số `acks=0` chỉ đo được phần client không đọc kết quả. Một bản "gửi xong quên" thật sẽ trả lời trước khi ghi. Xem bài thực hành 4.

## 8. Controller: một nguồn sự thật

```mermaid
flowchart TB
  HB["broker gửi nhịp tim mỗi 1s<br/>kèm LEO của từng phân vùng"] --> C["controller"]
  C --> Q{"broker im lặng<br/>quá BROKER_TIMEOUT_S (6s)?"}
  Q -- không --> OK["giữ nguyên"]
  Q -- có --> M["đánh dấu broker chết"]
  M --> L["với mỗi phân vùng nó làm leader:<br/>chọn bản sao còn sống trong ISR"]
  L --> H{"có ai?"}
  H -- có --> NL["leader mới, epoch + 1,<br/>bỏ broker chết khỏi ISR"]
  H -- không --> OFF["phân vùng OFFLINE<br/>(leader = -1)"]
  NL --> R["broker nhận metadata mới<br/>trong lần nhịp tim kế tiếp"]
```

- Trạng thái (broker, chủ đề, phân vùng, leader, ISR, epoch, nhóm, offset) nằm trong **PostgreSQL**, không trong RAM của controller. Có thể chạy 2 bản controller: chỉ bản nào giữ **advisory lock 777** mới chạy vòng kiểm tra broker, bản kia chỉ phục vụ request.
- **Không chọn leader ngoài ISR**: một bản sao tụt lại có thể thiếu tin đã xác nhận. Nếu mọi bản trong ISR đều chết, phân vùng đứng (OFFLINE) cho tới khi một bản trong ISR quay lại. Biến `UNCLEAN_ELECTION=1` cho phép đổi lấy tính sẵn sàng, chấp nhận mất tin.
- Broker biết vai trò của mình qua **câu trả lời của nhịp tim**. Không có kênh đẩy riêng, nên trường hợp xấu nhất broker biết mình là leader mới sau 1 giây.

## 9. Epoch: chặn leader cũ

Mỗi lần đổi leader, **epoch** của phân vùng tăng 1. Epoch đi kèm mọi thứ:

```mermaid
sequenceDiagram
  participant B1 as Broker 1 (leader cũ, epoch 1)
  participant C as Controller
  participant B2 as Broker 2 (leader mới, epoch 2)
  Note over B1: bị treo 7 giây
  C->>C: B1 quá hạn → chọn B2, epoch 2
  B1->>C: (tỉnh lại) báo ISR là [1], epoch 1
  C-->>B1: 409 epoch cũ, bị từ chối
  B1->>C: nhịp tim
  C-->>B1: bạn là follower, leader là 2, epoch 2
  B1->>B1: cắt log về HW, thành follower
  B1->>B2: fetch, epoch 2
```

- Controller từ chối mọi báo cáo ISR có epoch cũ hoặc đến từ broker không còn là leader. Đo thử: khi broker 1 chạy lại, các báo cáo "ISR giờ là [1]" của nó bị bỏ qua, nhật ký không ghi nhận sự kiện nào như vậy.
- Follower fetch với epoch khác leader thì nhận 409 và phải hỏi lại metadata.
- **Leader cũ cắt log về HW** khi trở thành follower. Những tin nó đã ghi nhưng chưa đủ bản sao bị bỏ, vì leader mới có thể không có chúng. Producer dùng `acks=all` chưa nhận "OK" cho những tin đó, nên sẽ gửi lại.

## 10. Chuyển leader: số đo

Tạm dừng broker đang làm leader phân vùng 0, đo từ giao diện:

- Phân vùng 0 có **leader mới sau 6,1–6,5 giây** (khớp `BROKER_TIMEOUT_S=6` cộng vòng kiểm tra mỗi 1 giây của controller).
- ISR co lại thành `[2, 3]`. `acks=all` vẫn ghi được vì còn 2 bản ≥ `MIN_ISR`.
- **Producer không mất tin nào**: client nhận 421 "not leader" hoặc lỗi kết nối, hỏi lại metadata, thử lại với lùi dần (tối đa 8 lần).
- Consumer lag về 0 ngay sau khi leader mới nhận việc.
- Cho broker chạy lại: nó cắt log về HW, kéo phần còn thiếu và **vào lại ISR cả 6 phân vùng trong khoảng 1 giây**.

Muốn chuyển nhanh hơn thì giảm `BROKER_TIMEOUT_S`. Cái giá là một lần GC dài hay mạng chập chờn 2 giây cũng đủ để đổi leader không cần thiết. Đây là đánh đổi giữa phát hiện nhanh và báo động nhầm, gặp ở mọi hệ thống có leader.

## 11. Nhóm người đọc

```mermaid
sequenceDiagram
  participant A as billing-A
  participant B as billing-B
  participant C as Controller
  A->>C: join nhóm billing
  C-->>A: thế hệ 5, bạn giữ p0..p5
  B->>C: join nhóm billing
  C->>C: chia lại theo khoảng: A p0..p2, B p3..p5, thế hệ 6
  C-->>B: thế hệ 6, bạn giữ p3..p5
  A->>C: commit p0 = 812, thế hệ 5
  C-->>A: 409 thế hệ cũ
  A->>C: join lại
  C-->>A: thế hệ 6, bạn giữ p0..p2
```

- Mỗi thành viên **join lại mỗi 3 giây** (vừa là nhịp tim, vừa lấy phân công mới). Ai im quá `MEMBER_TIMEOUT_S` (10 giây) bị xoá và nhóm chia lại.
- **Chia theo khoảng**: sắp thành viên theo tên, chia 6 phân vùng thành các khoảng liên tiếp. Đơn giản và dễ đoán; có trong test `test_assign.py`.
- **Thế hệ (generation)** tăng mỗi lần chia lại. Commit offset kèm thế hệ; thế hệ cũ hoặc phân vùng không phải của mình thì nhận 409. Thành viên nhận 409 phải join lại ngay. Đây là cách chặn hai người cùng ghi offset cho một phân vùng.
- Offset commit được lưu trong PostgreSQL (`offsets`). Người giữ phân vùng mới bắt đầu từ offset đã commit gần nhất.

**Lỗi thật đã gặp khi làm chương này**: hai thành viên join đúng cùng lúc. Mỗi request mở transaction riêng, không thấy dòng của người kia, nên mỗi người ghi danh sách thành viên chỉ có mình và **cả hai cùng nghĩ mình giữ cả 6 phân vùng**. Kết quả: trong một phút có **4.186 tin bị xử lý hai lần**. Sửa bằng một khoá giao dịch theo tên nhóm (`pg_advisory_xact_lock(hashtext(grp))`) cho mọi thay đổi thành viên. Sau khi sửa, khởi động lại cả nhóm chỉ còn **3 tin trùng**, và qua một lần chuyển leader thì không thêm tin trùng nào.

## 12. Vì sao luôn có thể nhận trùng

Consumer làm theo thứ tự: **đọc → xử lý → commit offset**. Nếu nó chết giữa "xử lý" và "commit", người kế tiếp bắt đầu từ offset cũ và xử lý lại vài tin. Đây là **at-least-once** (ít nhất một lần).

Đổi thứ tự thành commit trước rồi xử lý thì có **at-most-once**: chết sau commit là mất tin. Với tiền, mất tin tệ hơn trùng tin.

Vì vậy phía xử lý phải **chịu được trùng** (idempotent):

```sql
INSERT INTO shop_orders(order_id, customer, amount, ...)
VALUES (...)
ON CONFLICT (order_id) DO UPDATE SET deliveries = shop_orders.deliveries + 1
```

- Mỗi đơn có `order_id` duy nhất. Lần đầu là tính tiền; lần sau chỉ tăng bộ đếm `deliveries`, không tính tiền lại.
- Trên giao diện, "tin trùng đã bỏ qua" = tổng `deliveries - 1`. Sau khoảng 15.800 đơn tính tiền, con số là 3.
- Muốn "đúng một lần" thật sự, việc ghi kết quả và commit offset phải nằm **trong cùng một giao dịch**. Ở đây kết quả nằm trong PostgreSQL còn offset do controller giữ, nên không làm được; xem bài thực hành 6.

## 13. Thứ tự theo khách hàng

Mỗi đơn mang theo số thứ tự của khách (`seq`) và mã lần chạy của producer (`boot`). Billing lưu `seq` cuối cùng của mỗi khách và đếm số lần nhận `seq` nhỏ hơn hoặc bằng cái đã thấy mà không phải tin trùng.

Kết quả sau mọi lần thử (chuyển leader, tạm dừng 2 broker, chia lại nhóm): **0 lần sai thứ tự**. Lý do: cùng khách → cùng phân vùng → một leader ghi theo thứ tự → một consumer đọc theo thứ tự.

## 14. Tin hỏng và hàng chờ lỗi

Khi thử tay, mình gửi một tin có nội dung `x` (không phải JSON) vào `orders` phân vùng 0. Billing đọc lô chứa tin đó, `json.loads` báo lỗi, cả lô không được commit, lần sau đọc lại đúng lô đó và lỗi lại. **Phân vùng 0, 1, 2 (của cùng consumer) đứng hẳn, lag lên khoảng 1.000 mỗi phân vùng.**

Đây là chuyện rất hay gặp ngoài đời: một tin hỏng chặn cả hàng phía sau. Cách sửa:

- Bọc phần đọc từng tin trong `try`. Tin không đọc được thì ghi vào bảng `shop_dead_letters` (phân vùng, offset, nội dung, lỗi) rồi đi tiếp.
- Giao diện hiện số tin trong hàng chờ lỗi bằng màu cam để người vận hành biết mà xem.

Sau khi sửa: hàng chờ lỗi có đúng 1 tin (phân vùng 0, offset 1249, nội dung `x`), và lag về 0 trong vài giây.

## 15. Dữ liệu được lưu ở đâu

| Ở đâu | Cái gì |
|---|---|
| Đĩa của từng broker `/data/<topic>-<p>/*.log` | Nội dung tin nhắn |
| PostgreSQL `brokers`, `topics`, `partitions`, `replica_state` | Metadata cụm: leader, ISR, epoch, LEO lần cuối báo |
| PostgreSQL `group_members`, `groups`, `offsets` | Nhóm người đọc, thế hệ, offset đã commit |
| PostgreSQL `events` | 200 sự kiện gần nhất cho giao diện |
| PostgreSQL `shop_*` | Dữ liệu cửa hàng: đơn, thứ tự khách, bộ đếm, hàng chờ lỗi |

Controller không giữ gì quan trọng trong RAM, nên khởi động lại controller không mất gì.

## 16. API

| Ai gọi | Đường dẫn | Ý nghĩa |
|---|---|---|
| producer | `POST /v1/produce/{topic}/{p}?acks=0\|1\|all` | Gửi một lô. 421 nếu không phải leader, 503 nếu ISR quá ít, 504 nếu chưa đủ bản sao sau 5 giây |
| consumer, follower | `GET /v1/fetch/{topic}/{p}?offset&max_bytes&wait_ms[&replica&epoch]` | Đọc. 416 nếu offset đã bị xoá hoặc vượt LEO, 409 nếu epoch lệch |
| bất kỳ | `GET /v1/state` (broker) | Trạng thái từng phân vùng trên broker đó |
| client | `GET /v1/metadata` (controller) | Leader và broker của mọi phân vùng |
| consumer | `POST /v1/groups/{grp}/join`, `/leave`, `/commit` | Nhóm người đọc |
| broker | `POST /internal/heartbeat`, `/internal/isr` | Nhịp tim, báo ISR |
| giao diện | `GET /api/overview`, `POST /api/topics`, `POST /api/brokers/{id}/pause\|resume`, `POST /api/produce` | Bảng điều khiển |

## 17. Kubernetes

```mermaid
flowchart TB
  subgraph ns["namespace sd-v2-ch04"]
    HS["Service broker<br/>headless"] --- B0["broker-0"] & B1["broker-1"] & B2["broker-2"]
    B0 --- V0[("PVC 2Gi")]
    B1 --- V1[("PVC 2Gi")]
    B2 --- V2[("PVC 2Gi")]
    PDB["PodDisruptionBudget<br/>maxUnavailable 1"] -.-> B0 & B1 & B2
    C["controller ×2"] --- PG[("postgres StatefulSet")]
    SH["shop-producer, billing ×2, email"] --> C
    W["web NodePort 30304"] --> C
  end
```

```bash
kubectl apply -k .
kubectl -n sd-v2-ch04 get pods -w
# mở http://<node>:30304
```

- Broker là **StatefulSet** vì mỗi broker cần tên cố định (`broker-0.broker...`) và ổ đĩa riêng đi theo nó. Mã broker lấy từ số cuối tên pod cộng 1.
- **Anti-affinity** đẩy 3 broker sang 3 node khác nhau. Ba bản sao trên cùng một node thì node chết là mất cả ba.
- **PodDisruptionBudget `maxUnavailable: 1`**: khi nâng cấp node, Kubernetes không được rút quá 1 broker cùng lúc, nên luôn còn 2 bản, đúng với `MIN_ISR=2`.
- Controller chạy 2 bản; advisory lock trong PostgreSQL bảo đảm chỉ một bản chọn leader.
- Không dùng HPA cho broker: thêm broker không tự chuyển phân vùng sang nó. Muốn mở rộng phải tạo chủ đề có nhiều phân vùng hơn hoặc viết công cụ chuyển bản sao.

## 18. Bài thực hành

1. **Chuyển leader**: bấm *Tạm dừng* trên broker đang làm leader nhiều phân vùng nhất. Đếm giây tới khi bảng đổi màu. Giảm `BROKER_TIMEOUT_S` xuống 3 và thử lại.
2. **MIN_ISR**: tạm dừng 2 broker. Gửi 500 tin với `acks=all`, rồi với `acks=1`. Giải thích vì sao một bên lỗi, một bên không.
3. **Gửi theo lô**: thử lô 1, 10, 50, 200 với `acks=all`. Vẽ tin/giây theo cỡ lô. Tốc độ có tăng mãi không?
4. **acks=0 thật**: sửa handler produce trong `broker/cmd/broker/main.go` để với `acks=0` trả lời trước khi ghi. Đo lại, rồi tạm dừng broker giữa lúc gửi và đếm tin mất.
5. **Thứ tự**: đổi khoá phân vùng của cửa hàng từ mã khách sang `order_id`. Chạy vài phút có chuyển leader. Số "sai thứ tự" thay đổi thế nào, vì sao?
6. **Đúng một lần**: chuyển việc lưu offset của nhóm billing vào chính PostgreSQL của cửa hàng, cùng giao dịch với `INSERT shop_orders`. Tắt `kill -9` billing liên tục và kiểm tra "tin trùng" có còn tăng không.
7. **Giữ dữ liệu**: đặt `RETENTION_BYTES=1048576`. Để chạy 10 phút, rồi cho một consumer mới đọc từ offset 0. Nó nhận gì?
8. **Mất bản sao vĩnh viễn**: dừng một broker, xoá thư mục dữ liệu của nó, cho chạy lại. Nó bắt đầu từ offset nào và mất bao lâu để vào lại ISR?
9. **Tin hỏng**: gửi một tin không phải JSON vào `orders` qua `curl`. Xem hàng chờ lỗi tăng và lag không bị kẹt.

## 19. Phát triển không dùng Docker

```bash
# PostgreSQL ở 5432 với user/db mq/mq
cd broker && go test ./... && go build -o /tmp/broker ./cmd/broker
for i in 1 2 3; do
  BROKER_ID=$i LISTEN=:909$i ADVERTISED_URL=http://127.0.0.1:909$i \
  DATA_DIR=/tmp/mq/b$i CONTROLLER_URL=http://127.0.0.1:8000 /tmp/broker &
done

cd ../controller && python -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt pytest
export DATABASE_URL=postgresql://mq:mq@127.0.0.1:5432/mq
uvicorn app.main:app --port 8000 &
python -m app.shop produce & python -m app.shop consume billing & python -m app.shop consume email &
pytest

cd ../web && npm install && npm run dev     # http://localhost:5173
```

## 20. Đã kiểm tra những gì

Môi trường làm repo này không tải được image từ Docker Hub, nên **chưa build image và chưa chạy `docker compose up`**. Thay vào đó mọi thành phần chạy trực tiếp (PostgreSQL 16, Go 1.27, Python 3, nginx 1.24 với cấu hình sinh từ template):

- `scripts/smoke-test.sh` qua nginx: **11/11** (trang web, 3 broker, ISR đủ, 300 tin `acks=all`, tên chủ đề sai, tạo chủ đề, lag billing, chuyển leader sau 6,1 giây, gửi tiếp khi thiếu broker, vào lại ISR, không sai thứ tự).
- `go test ./...` (4 test: đọc qua nhiều đoạn, phục hồi phần ghi dở, giữ dung lượng và cắt log, chép giữ nguyên offset) và `pytest` (chia phân vùng): đều qua.
- `docker compose config` hợp lệ. Các manifest Kubernetes qua kiểm tra schema 1.33 nhưng **chưa chạy trên cụm thật**.
- Giao diện build sạch nhưng **chưa mở trên trình duyệt**.

Mọi con số trong README này đo trên một máy, cả 3 broker cùng máy. Trên mạng thật, độ trễ `acks=all` sẽ cao hơn.

## 21. Giới hạn cố ý

- Giao thức là HTTP/JSON cho dễ đọc, không phải giao thức nhị phân. Một hệ thống thật dùng kết nối giữ lâu và nén lô.
- Không có giao dịch, không có nén log theo khoá (compaction), không có xác thực.
- Thêm broker không tự chuyển phân vùng sang; không có công cụ chuyển bản sao.
- Controller dùng PostgreSQL làm nơi đồng thuận thay vì tự cài Raft. Đơn giản hơn nhiều, nhưng PostgreSQL thành điểm phải giữ cho sống.
- Nhóm người đọc dùng chia theo khoảng và join định kỳ, không có chia lại dần (cooperative), nên mỗi lần chia lại cả nhóm dừng một chút.

## 22. Câu hỏi tự kiểm tra

1. Vì sao consumer chỉ được đọc tới HW mà follower được đọc tới LEO?
2. `MIN_ISR=2` với 3 bản sao chịu được bao nhiêu broker chết mà vẫn ghi `acks=all`? Còn đọc thì sao?
3. Leader cũ tỉnh dậy sau khi đã có leader mới. Ba cơ chế nào ngăn nó làm hỏng dữ liệu?
4. Vì sao lỗi "hai thành viên cùng join" gây ra trùng tin chứ không gây mất tin?
5. Bạn cần mọi đơn của một cửa hàng (không phải một khách) theo đúng thứ tự. Phải đổi gì, và cái giá là gì?
6. Một tin hỏng làm kẹt 3 phân vùng chứ không phải 1. Vì sao?
7. Nếu bật `UNCLEAN_ELECTION=1`, kể một chuỗi sự kiện cụ thể dẫn tới mất một tin đã được xác nhận `acks=all`.
