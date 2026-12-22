# Chương 5 · Giám sát số liệu và cảnh báo ("Nhịp Đo")

> Tập 2, chương 5. Code, giải thích và sơ đồ ở đây đều do repo này tự viết; không chép nội dung sách.

> Xem sơ đồ phóng to được: mở [`diagrams.html`](./diagrams.html) trong trình duyệt.

Nhịp Đo là một hệ thống giám sát nhỏ nhưng đủ các khâu. Một dàn dịch vụ giả lập phát ra số liệu, bộ thu thập kéo số liệu về theo chu kỳ, hàng đợi giữ chúng lại khi kho bị chậm, một kho chuỗi thời gian tự viết bằng Go nén và lưu chúng, bộ đánh giá luật bật cảnh báo, và một bảng điều khiển vẽ biểu đồ. Bạn có thể bấm nút làm hỏng một dịch vụ rồi xem cảnh báo tới sau bao lâu.

Mục tiêu học:

- Vì sao số liệu thời gian cần một kho riêng, và nén theo kiểu "khác biệt của khác biệt" tiết kiệm được bao nhiêu.
- Kéo (pull) hay đẩy (push), và chia việc thu thập cho nhiều máy.
- Vì sao đặt hàng đợi giữa bộ thu thập và kho.
- Nhật ký ghi trước (WAL), khối trên đĩa, gộp theo phút và xóa theo hạn giữ.
- Một ngôn ngữ truy vấn nhỏ: `rate`, `sum by`, `histogram_quantile`.
- Cảnh báo: chờ đủ lâu mới bật, gom thông báo, tắt tiếng, và cảnh báo khi chính hệ thống giám sát bị mù.

## 1. Chạy thử

```bash
docker compose up --build -d
# đợi khoảng 1 phút cho có số liệu
./scripts/smoke-test.sh          # 10 bước, mất khoảng 1 phút vì có chờ cảnh báo
```

Mở http://localhost:3000. Có 5 tab:

| Tab | Xem gì |
|---|---|
| Tổng quan | 6 biểu đồ: request/giây, tỉ lệ lỗi, độ trễ p95, `up`, bộ nhớ, CPU. Đường đỏ nét đứt là ngưỡng cảnh báo |
| Truy vấn | Gõ truy vấn tự do, có sẵn vài ví dụ |
| Cảnh báo | Luật, cảnh báo đang chờ/đang bật, tắt tiếng, hộp thư thông báo, form thêm luật |
| Dịch vụ & sự cố | 5 instance giả lập, mỗi cái có nút Bình thường / Chậm ×8 / 25% lỗi / Rò bộ nhớ / Sập |
| Lưu trữ | Số chuỗi, byte mỗi điểm, WAL, hàng đợi, các khối trên đĩa |

Dừng: `docker compose down` (thêm `-v` để xóa dữ liệu).

## 2. Các thành phần

| Thành phần | Công nghệ | Việc |
|---|---|---|
| `fleet` | Go, chỉ thư viện chuẩn | 5 dịch vụ giả lập (checkout ×2, search ×2, payments ×1), mỗi cái có `/metrics` riêng và tự đăng ký với API mỗi 15 giây |
| `collector-0`, `collector-1` | Python, asyncio + httpx | Mỗi 5 giây kéo `/metrics` của các target thuộc phần mình, đẩy vào Redis Stream |
| `redis` | Redis 7 Streams | Hàng đợi `samples`, nhóm đọc `tsdb-writers` |
| `ingester` | Python | Đọc hàng đợi, ghi vào kho, chỉ xác nhận (XACK) sau khi kho trả lời thành công |
| `tsdb` | Go, chỉ thư viện chuẩn | Kho chuỗi thời gian tự viết: nén, WAL, khối, gộp, hạn giữ, truy vấn |
| `api` ×2 | Python FastAPI | Danh sách target, luật, cảnh báo, tắt tiếng, hộp thư, điều khiển sự cố. Chỉ một bản đánh giá luật |
| `postgres` | PostgreSQL 17 | Luật, trạng thái cảnh báo, tắt tiếng, thông báo |
| `web` | React + Vite, nginx | Bảng điều khiển; nginx chỉ cho trình duyệt đọc kho, không cho ghi |

```mermaid
flowchart LR
  subgraph fleet["Dàn dịch vụ giả lập (Go)"]
    c1[checkout-1] & c2[checkout-2] & s1[search-1] & s2[search-2] & p1[payments-1]
  end
  fleet -- "đăng ký mỗi 15s" --> api
  api[(API FastAPI ×2)] --- pg[(PostgreSQL<br/>luật, cảnh báo, hộp thư)]
  col0[collector-0] & col1[collector-1] -- "lấy danh sách target" --> api
  col0 & col1 -- "GET /metrics mỗi 5s" --> fleet
  col0 & col1 -- "XADD" --> rs[(Redis Stream<br/>samples)]
  rs -- "XREADGROUP" --> ing[ingester]
  ing -- "POST /write" --> tsdb[(TSDB Go<br/>WAL + khối)]
  api -- "đánh giá luật mỗi 10s" --> tsdb
  web[nginx + React] -- "/api" --> api
  web -- "/tsdb/api/query*" --> tsdb
```

## 3. Số liệu trông như thế nào

Mỗi dịch vụ giả lập phát ra định dạng văn bản quen thuộc trong giới giám sát: mỗi dòng là tên, nhãn và giá trị.

```text
# TYPE http_requests_total counter
http_requests_total{route="/pay",status="200"} 18734
http_request_duration_seconds_bucket{route="/pay",le="0.25"} 17102
process_memory_bytes 1.31e+08
```

Một **chuỗi** (series) là một bộ nhãn cố định, ví dụ `http_requests_total{job="checkout",instance="checkout-1",route="/pay",status="200"}`. Bộ thu thập thêm `job` và `instance`, và tự sinh ba chuỗi cho mỗi target: `up` (1 nếu kéo được), `scrape_duration_seconds`, `scrape_samples`.

Với 5 instance, hệ thống có **170 chuỗi**. Mỗi chuỗi được thêm một điểm mỗi 5 giây.

Bốn kiểu số liệu:

- **counter**: chỉ tăng, về 0 khi tiến trình khởi động lại. Không ai nhìn giá trị thô; người ta nhìn tốc độ tăng (`rate`).
- **gauge**: lên xuống tự do (bộ nhớ, độ dài hàng đợi).
- **histogram**: nhiều counter `_bucket{le=...}` đếm số request nhanh hơn từng mốc, cộng `_sum` và `_count`. Từ đó ước lượng phân vị như p95.
- `up` và các chuỗi do bộ thu thập tự sinh là gauge.

## 4. Kéo hay đẩy

Ở đây bộ thu thập **kéo**. Ưu điểm dễ thấy nhất: `up = 0` là tín hiệu chắc chắn rằng instance không trả lời. Nếu dùng đẩy, một instance im lặng có thể là đã chết, hoặc chỉ là không có gì để gửi.

| | Kéo | Đẩy |
|---|---|---|
| Biết instance chết | Có ngay, qua `up` | Phải đoán từ việc im lặng |
| Job chạy ngắn (vài giây) | Có thể chết trước khi bị kéo | Hợp |
| Instance sau NAT/tường lửa | Khó | Dễ |
| Ai quyết định tần suất | Hệ thống giám sát | Từng dịch vụ |
| Cần danh sách target | Có (ở đây: tự đăng ký) | Không |

Các dịch vụ trong Nhịp Đo tự đăng ký mỗi 15 giây. Target không đăng ký lại trong 2 phút bị xóa khỏi danh sách. Trong Kubernetes thật, danh sách này thường lấy từ API của cluster.

## 5. Chia việc thu thập

Hai bộ thu thập chia target bằng `crc32(url) % số_bộ_thu_thập`. Không cần bàn bạc gì: mỗi bộ đọc cùng một danh sách và tự biết phần của mình.

```mermaid
flowchart TB
  list["Danh sách target từ API"] --> h{"crc32(url) % 2"}
  h -- "= 0" --> c0["collector-0"]
  h -- "= 1" --> c1["collector-1"]
  c0 --> t0["checkout-2, search-1, payments-1"]
  c1 --> t1["checkout-1, search-2"]
```

Cách chia trong sơ đồ chỉ là ví dụ; thực tế phụ thuộc vào URL.

Trong Kubernetes, bộ thu thập là StatefulSet nên có tên cố định `collector-0`, `collector-1`; số ở cuối tên chính là phần việc. Muốn thêm bộ thu thập thì đổi `replicas` và `COLLECTOR_COUNT` cùng lúc.

Cái giá của cách chia đơn giản này: khi số bộ thu thập thay đổi, hầu hết target đổi chủ. Với vài nghìn target thì không sao. Với số lượng lớn hơn, dùng vòng băm nhất quán như [chương 5 tập 1](../../vol1/ch05-consistent-hashing/).

## 6. Vì sao có hàng đợi ở giữa

Bộ thu thập không ghi thẳng vào kho. Nó ghi vào Redis Stream, và một ingester đọc ra rồi ghi vào kho.

```mermaid
sequenceDiagram
  participant C as collector
  participant R as Redis Stream
  participant I as ingester
  participant T as TSDB
  C->>R: XADD samples {lô 5s của 1 target}
  I->>R: XREADGROUP tsdb-writers
  R-->>I: lô
  I->>T: POST /write
  alt kho trả lời 2xx
    I->>R: XACK
  else kho lỗi hoặc không trả lời
    Note over I: không XACK, thử lại với độ trễ tăng dần
    Note over R: lô nằm trong danh sách chờ.<br/>Sau 30s không ai xác nhận,<br/>XAUTOCLAIM giao cho người khác
  end
```

Lợi ích đo được: tắt cứng kho (`kill -9`) trong 89 giây, hàng đợi tích 31 lô chưa ghi. Khi kho chạy lại, ingester xả hết 31 lô trong khoảng **7 giây**, và biểu đồ `count(up)` không có lỗ nào trong khoảng kho bị tắt. Không có hàng đợi, 89 giây số liệu đó mất.

Cái giá: thêm một thành phần phải vận hành, và số liệu có thể tới muộn. Hàng đợi bị giới hạn 200.000 tin (`MAXLEN ~`), nên nếu kho tắt quá lâu thì tin cũ nhất bị bỏ.

## 7. Kho chuỗi thời gian: vì sao không dùng PostgreSQL

Có thể lưu mỗi điểm thành một dòng `(series_id, ts, value)` trong PostgreSQL. Với 170 chuỗi × 1 điểm/5 giây thì ổn. Nhưng hệ thống thật có hàng triệu chuỗi, và:

- Gần như chỉ ghi thêm vào cuối, đọc theo khoảng thời gian, xóa cả khối dữ liệu cũ. Không cập nhật lẻ.
- Mỗi dòng trong bảng tốn vài chục byte chỉ cho phần đầu dòng và chỉ mục; mỗi điểm chỉ có 16 byte dữ liệu thật (8 byte thời gian, 8 byte giá trị).
- Dữ liệu liền nhau rất giống nhau, nên nén được rất mạnh nếu lưu theo chuỗi.

Vì vậy chương này tự viết một kho nhỏ bằng Go, không dùng thư viện ngoài, để thấy rõ từng bước.

```mermaid
flowchart TB
  w["POST /write"] --> wal["WAL<br/>ghi trước, fsync mỗi 1s"]
  wal --> head["Head trong bộ nhớ<br/>mỗi chuỗi một chunk nén"]
  head -- "mỗi BLOCK_DURATION<br/>(+ FLUSH_GRACE)" --> raw["Khối thô trên đĩa<br/>raw-min-max.blk"]
  head -- "cùng lúc" --> r1["Khối gộp 1 phút<br/>avg / min / max / last"]
  raw -- "quá RAW_RETENTION" --> del1["xóa"]
  r1 -- "nhiều khối nhỏ" --> merge["gộp thành khối ROLLUP_MERGE_SPAN"]
  merge -- "quá ROLLUP_RETENTION" --> del2["xóa"]
  raw -. "đọc" .-> q["Truy vấn"]
  head -. "đọc" .-> q
  r1 -. "đọc phần cũ hơn hạn giữ thô" .-> q
```

## 8. Nén từng chuỗi

Mỗi chuỗi trong head có một chunk. Thời gian và giá trị được nén riêng.

**Thời gian: khác biệt của khác biệt.** Điểm đến đều đặn mỗi 5.000 ms. Khác biệt giữa hai điểm liền nhau là 5.000; khác biệt của các khác biệt đó gần như luôn là 0. Số 0 được ghi bằng **1 bit**. Lệch nhỏ (vài mili giây) ghi bằng 9 bit, lệch vừa 12 bit, lệch lớn 16 bit, còn lại 68 bit.

**Giá trị: XOR với giá trị trước.** Hai số thực liền nhau thường giống nhau ở phần đầu. XOR chúng cho ra nhiều bit 0 ở đầu và cuối. Chỉ cần ghi đoạn bit khác nhau ở giữa, và nếu đoạn đó nằm gọn trong cửa sổ của lần trước thì khỏi ghi lại vị trí. Giá trị không đổi ghi bằng **1 bit**.

```mermaid
flowchart LR
  t["thời gian<br/>1000, 6000, 11000, 16003"] --> d1["khác biệt<br/>5000, 5000, 5003"]
  d1 --> d2["khác biệt của khác biệt<br/>0, 3"]
  d2 --> b1["0 → 1 bit<br/>3 → 9 bit"]
  v["giá trị<br/>812, 812, 813"] --> x["XOR với giá trị trước<br/>0, khác 0"]
  x --> b2["0 → 1 bit<br/>khác 0 → chỉ ghi đoạn bit khác nhau"]
```

Số đo:

| Dữ liệu | Byte mỗi điểm |
|---|---|
| Không nén | 16 |
| Counter tăng đều, đến đúng nhịp (test `TestSteadyCounter`) | **1,82** |
| Head khi chạy thật, 170 chuỗi đủ loại | khoảng 4,0 đến 4,1 |
| Khối thô trên đĩa, gồm cả nhãn và chỉ mục | khoảng 9,6 |

Khối trên đĩa tốn hơn head vì mỗi khối chỉ 2 phút: phần nhãn của 170 chuỗi chiếm gần bằng phần dữ liệu. Với khối 2 giờ như cấu hình thật, phần nhãn chia cho nhiều điểm hơn nhiều.

## 9. WAL, khối, gộp và hạn giữ

**WAL.** Mỗi lần ghi được nối vào file `wal/0000000N.wal` trước khi vào bộ nhớ. Mỗi bản ghi có độ dài và mã kiểm tra CRC32C, nên một bản ghi ghi dở khi máy chết bị nhận ra và bỏ qua. File được fsync mỗi giây, nghĩa là chấp nhận mất tối đa khoảng 1 giây nếu máy mất điện. Khi khởi động, kho đọc lại WAL.

Đo được: sau `kill -9`, kho khởi động lại trong vòng 1 giây và báo `replayed 86 WAL records`.

**Khối.** Mỗi `BLOCK_DURATION` (compose: 2 phút, thật: thường 2 giờ), cộng thêm `FLUSH_GRACE` để điểm đến muộn kịp vào, kho cắt phần cũ của head thành một file khối, rồi cắt bỏ phần WAL tương ứng. Sau đó điểm nào cũ hơn khối đã ghi sẽ bị từ chối (đếm ở `too_old`), vì khối đã đóng thì không sửa.

**Gộp theo phút.** Cùng lúc ghi khối thô, kho ghi một khối gộp: mỗi phút một điểm, với 4 giá trị avg, min, max, last. Khối gộp được giữ lâu hơn nhiều so với khối thô.

**Hạn giữ và gộp khối.** Khối thô cũ hơn `RAW_RETENTION` bị xóa. Nhiều khối gộp nhỏ liền nhau được gộp thành một khối lớn `ROLLUP_MERGE_SPAN`.

Quan sát trên máy chạy thử với khối 2 phút, giữ thô 6 phút, gộp 10 phút, lúc 05:44:

| Loại | Thời gian | Chuỗi | Điểm |
|---|---|---|---|
| thô | 05:38 – 05:40 | 170 | 4.046 |
| thô | 05:40 – 05:42 | 170 | 3.624 |
| thô | 05:42 – 05:44 | 170 | 4.080 |
| gộp 1 phút | 05:30 – 05:40 | 680 | 5.848 |
| gộp 1 phút | 05:40 – 05:42 | 680 | 1.360 |
| gộp 1 phút | 05:42 – 05:44 | 680 | 1.360 |

Khối thô trước 05:38 đã bị xóa. Năm khối gộp 2 phút trước 05:40 đã thành một khối 10 phút. 680 = 170 chuỗi × 4 giá trị gộp.

Khi truy vấn một khoảng cũ hơn hạn giữ thô, kho tự lấy từ khối gộp: `last` cho counter (để `rate` vẫn đúng), `avg` cho các loại khác. Vì vậy biểu đồ 12 giờ vẫn vẽ được dù dữ liệu thô chỉ còn vài phút.

## 10. Ngôn ngữ truy vấn

Kho có một bộ phân tích cú pháp và bộ thực thi nhỏ, hỗ trợ:

| Cú pháp | Ví dụ |
|---|---|
| Chọn chuỗi, lọc nhãn `=`, `!=`, `=~`, `!~` | `http_requests_total{job="checkout", status=~"5.."}` |
| Khoảng thời gian | `http_requests_total[1m]` |
| `rate`, `increase`, `avg/max/min_over_time` | `rate(http_requests_total[1m])` |
| `sum`, `avg`, `max`, `min`, `count` có `by (...)` | `sum by (job) (rate(...))` |
| `histogram_quantile` | `histogram_quantile(0.95, sum by (job, le) (rate(..._bucket[1m])))` |
| `+ - * /` giữa hai biểu thức hoặc với số | `process_memory_bytes / 1048576` |

Hai chi tiết hay bị làm sai:

- **Counter về 0.** Khi dịch vụ khởi động lại, counter quay về 0. `rate` phát hiện giá trị giảm và coi đó là bắt đầu lại, không tính ra tốc độ âm. Test `TestCounterReset` kiểm tra điều này.
- **Phân vị từ histogram là ước lượng.** Nếu 95% request nằm trong mốc 0,25 đến 0,5 giây, kết quả được nội suy tuyến tính trong khoảng đó. Mốc càng thưa, sai số càng lớn.

API của kho: `GET /api/query?query=...&time=...`, `GET /api/query_range?query=...&start=...&end=...&step=...`, `GET /api/label/<tên>/values`, `GET /api/stats`. `POST /write` chỉ dùng trong mạng nội bộ.

## 11. Cảnh báo: trạng thái của một luật

Mỗi 10 giây, bộ đánh giá chạy truy vấn của từng luật. Mỗi bộ nhãn trong kết quả vượt ngưỡng là một cảnh báo riêng (ví dụ mỗi instance một cái).

```mermaid
stateDiagram-v2
  [*] --> pending: vượt ngưỡng
  pending --> [*]: hết vượt ngưỡng trước khi đủ "kéo dài"
  pending --> firing: vượt ngưỡng liên tục ≥ for_s
  firing --> firing: vẫn vượt, nhắc lại mỗi 10 phút
  firing --> [*]: hết vượt ngưỡng → gửi "ĐÃ ỔN"
```

Thời gian **kéo dài** (`for_s`) chống báo nhầm: một lần chậm thoáng qua không đánh thức ai lúc 3 giờ sáng. Test `test_flap_never_fires` kiểm tra một giá trị nhảy qua lại quanh ngưỡng không bao giờ bật cảnh báo.

Năm luật mặc định:

| Luật | Truy vấn | Ngưỡng | Kéo dài | Mức | Gửi tới |
|---|---|---|---|---|---|
| Mất kết nối tới instance | `up` | < 1 | 30s | gọi ngay | Gọi trực |
| Tỉ lệ lỗi 5xx cao | lỗi 5xx / tổng, theo job | > 5% | 60s | gọi ngay | Gọi trực |
| Độ trễ p95 cao | `histogram_quantile(0.95, ...)` theo job | > 0,5s | 60s | tạo việc | Phòng chat |
| Bộ nhớ tăng bất thường | bộ nhớ MB theo instance | > 450 | 30s | tạo việc | Phòng chat |
| CPU cao kéo dài | CPU trung bình theo job | > 85% | 120s | để biết | Email tổng hợp |

Các kênh trong Nhịp Đo không gửi đi đâu thật; mọi thông báo vào bảng `notifications` và hiện trong hộp thư trên giao diện.

## 12. Số đo: cảnh báo tới sau bao lâu

Thử ngày 2026-12-22, bật cùng lúc lúc 05:32:11: checkout-1 và checkout-2 trả lỗi 25%, search-2 sập, payments-1 rò bộ nhớ.

| Sự cố | Bắt đầu vượt ngưỡng | Cảnh báo bật | Sau khi trả về bình thường thì hết |
|---|---|---|---|
| search-2 sập | +6s | +36s | +6s |
| checkout lỗi 25% (đo được 24,6%) | +16s | +86s | +56s |
| payments-1 rò bộ nhớ | +86s | +116s | +6s |

Vì sao các con số như vậy:

- `up` đổi ngay ở lần kéo kế tiếp (tối đa 5 giây), rồi phải đủ 30 giây kéo dài. Bộ đánh giá chạy mỗi 10 giây nên có thể trễ thêm tới 10 giây.
- Tỉ lệ lỗi dùng `rate(...[1m])`: cần vài lần kéo để thấy tăng, và sau khi sửa phải chờ cửa sổ 1 phút trôi qua thì tỉ lệ mới xuống dưới 5%. Đó là lý do nó hết chậm nhất.
- Bộ nhớ của payments-1 bắt đầu ở 140 MB và tăng 4 MB/giây, nên mất gần 80 giây mới chạm 450 MB; bộ đánh giá chạy mỗi 10 giây nên thấy ở giây thứ 86.

Smoke test lặp lại thí nghiệm sập instance: lần chạy cuối bật sau 35 giây, hết sau 10 giây.

## 13. Gom thông báo, nhắc lại và tắt tiếng

- **Gom theo luật.** Nếu 10 instance cùng sập trong một lần đánh giá, chỉ có một thông báo "Mất kết nối tới instance (10): ...", không phải 10 cuộc gọi.
- **Nhắc lại.** Cảnh báo vẫn bật sau 10 phút (`REPEAT_INTERVAL_S`) thì gửi "VẪN ĐANG LỖI".
- **Hết lỗi.** Gửi "ĐÃ ỔN", kèm giá trị cuối cùng lúc còn lỗi và ghi rõ là giá trị lúc lỗi, để người đọc không tưởng đó là giá trị hiện tại.
- **Tắt tiếng.** Tạo một silence khớp nhãn (ví dụ `instance=search-2`) trong 30 phút. Cảnh báo vẫn được tính và vẫn hiện trên giao diện, chỉ không gửi thông báo; số thông báo bị chặn được đếm riêng. Dùng khi đang bảo trì có kế hoạch.

## 14. Ai giám sát hệ thống giám sát

Nếu kho chết, bộ đánh giá không truy vấn được, và mọi luật im lặng. Im lặng trông giống hệt "mọi thứ ổn".

Vì vậy bộ đánh giá tự đếm thời gian không đọc được kho. Quá 60 giây (`BLIND_AFTER_S`), nó gửi một thông báo đặc biệt thẳng vào kênh gọi trực, không qua luật nào. Đọc lại được thì gửi "ĐÃ ỔN".

```mermaid
sequenceDiagram
  participant E as Bộ đánh giá
  participant T as TSDB
  participant N as Hộp thư
  Note over T: 05:41:46 kill -9
  loop mỗi 10s
    E->>T: truy vấn luật
    T--xE: không kết nối được
  end
  Note over E: 63s không đọc được
  E->>N: 05:42:49 [ĐANG LỖI] Không đọc được kho số liệu suốt 60 giây
  Note over T: 05:43:15 khởi động lại, đọc lại 86 bản ghi WAL
  E->>T: truy vấn luật
  T-->>E: OK
  E->>N: 05:43:19 [ĐÃ ỔN] Đọc lại được kho số liệu
```

Ở hệ thống thật, người ta thường thêm một bước nữa: một dịch vụ bên ngoài nhận "nhịp tim" từ hệ thống giám sát và gọi người nếu nhịp tim dừng, vì bộ đánh giá cũng có thể chết.

## 15. Hai bản API, một bản đánh giá

API chạy 2 bản để chịu được một bản chết. Nếu cả hai cùng đánh giá luật, mỗi sự cố sẽ gửi hai thông báo. Mỗi bản thử lấy khóa tư vấn PostgreSQL `pg_try_advisory_lock(5151)`; bản nào lấy được thì đánh giá, bản kia chỉ phục vụ API. Bản đang giữ khóa chết thì kết nối đóng, khóa tự nhả, bản còn lại lấy được ở lần thử kế tiếp.

## 16. Bảo vệ kho khỏi trình duyệt

Trình duyệt cần đọc kho để vẽ biểu đồ, nhưng không được ghi. nginx chỉ chuyển tiếp đúng bốn đường đọc và chỉ với `GET`:

| Yêu cầu | Kết quả đo được |
|---|---|
| `GET /tsdb/api/query?query=up` | 200 |
| `GET /tsdb/api/label/job/values` | 200 |
| `POST /tsdb/write` | 404 |
| `POST /tsdb/api/query` | 405 |
| `GET /tsdb/api/../write` | 404 |

## 17. Dữ liệu được lưu ở đâu

| Dữ liệu | Nơi lưu | Mất khi |
|---|---|---|
| Số liệu | TSDB: WAL + file khối trên volume `tsdb` | Xóa volume |
| Số liệu chưa ghi | Redis Stream `samples` (AOF bật) | Quá 200.000 tin |
| Luật, trạng thái cảnh báo, tắt tiếng, hộp thư | PostgreSQL | Xóa volume `pg` |
| Danh sách target | PostgreSQL, tự xóa nếu 2 phút không đăng ký | Tự hồi phục khi dịch vụ đăng ký lại |

## 18. Kubernetes

```bash
docker compose build
kind load docker-image sd-v2-ch05-tsdb sd-v2-ch05-api sd-v2-ch05-fleet sd-v2-ch05-web
kubectl apply -k .
# mở http://<node>:30305
```

```mermaid
flowchart TB
  subgraph ns["namespace sd-v2-ch05"]
    web["Deployment web<br/>NodePort 30305"] --> apisvc["Service api"] --> api["Deployment api ×2"]
    web --> tsdbsvc["Service tsdb"] --> tsdb["StatefulSet tsdb ×1<br/>PVC 2Gi"]
    col["StatefulSet collector ×2<br/>collector-0, collector-1"] --> redis["StatefulSet redis<br/>PVC 1Gi"]
    col --> fleetsvc["Service fleet"] --> fleet["Deployment fleet"]
    ing["Deployment ingester"] --> redis
    ing --> tsdbsvc
    api --> pg["StatefulSet postgres<br/>PVC 1Gi"]
    api --> tsdbsvc
  end
```

- Kho là StatefulSet có ổ đĩa riêng, vì WAL phải còn sau khi pod khởi động lại.
- Bộ thu thập là StatefulSet chỉ để có tên cố định; số cuối tên là phần việc.
- Chỉ có một pod kho. Muốn nhiều hơn thì phải chia chuỗi giữa các pod (theo băm nhãn) và gộp kết quả khi truy vấn, nằm ngoài phạm vi chương này.

## 19. Bài thực hành

1. Tab Dịch vụ & sự cố: cho `search-2` sập. Đếm thời gian tới khi cảnh báo chuyển từ "đang chờ" sang "đang bật". So với bảng ở mục 12.
2. Cho `checkout-1` "25% lỗi" nhưng giữ `checkout-2` bình thường. Tỉ lệ lỗi của job checkout là bao nhiêu? Có vượt 5% không? Vì sao luật tính theo job chứ không theo instance?
3. Cho `payments-1` "Chậm ×8". Luật p95 có bật không? Xem `scrape_duration_seconds` của instance đó trong tab Truy vấn.
4. Tắt tiếng `search-2` 30 phút rồi cho nó sập. Cảnh báo có hiện không? Hộp thư có gì? Số "bị tắt tiếng" có tăng không?
5. `docker compose stop tsdb`, đợi 90 giây, `docker compose start tsdb`. Xem số tin chưa ghi trong tab Lưu trữ tăng rồi giảm, và tìm thông báo "Không đọc được kho số liệu".
6. `docker compose kill -s KILL tsdb` rồi `docker compose start tsdb`. Xem log: kho đọc lại bao nhiêu bản ghi WAL? Biểu đồ có lỗ không?
7. Thêm luật `max_over_time(worker_queue_depth[1m]) > 40` kéo dài 30 giây. Cho một instance chậm và xem nó có bật không.
8. Thử truy vấn sai cú pháp trong form thêm luật. API trả lỗi gì?
9. Để chạy 15 phút rồi xem tab Lưu trữ: khối thô nào đã bị xóa, khối gộp nào đã được gộp lại?

## 20. Phát triển không dùng Docker

```bash
# PostgreSQL 5432 (user/db mon/mon), Redis 6379
cd tsdb  && go test ./... && DATA_DIR=/tmp/tsdb LISTEN=:9300 go run ./cmd/tsdb
cd fleet && API_URL=http://localhost:8000 go run .
cd api   && pip install -r requirements.txt && pytest -q
cd api   && uvicorn app.main:app --port 8000
cd api   && COLLECTOR_INDEX=0 COLLECTOR_COUNT=1 python -m app.collector
cd api   && python -m app.ingester
cd web   && npm install && npm run dev      # http://localhost:5173, đã chuyển /api và /tsdb
```

## 21. Đã kiểm tra những gì

Môi trường chạy thử không tải được image từ Docker Hub, nên **chưa build image và chưa chạy `docker compose up`**. Mọi thành phần được chạy trực tiếp trên máy (Go 1.27, Python 3.13, PostgreSQL 16, Redis 7.0, nginx 1.24 với cấu hình tạo từ template):

- `go test ./...` của kho: 10 test qua (nén, WAL sau khi chết, sai thứ tự, gộp và hạn giữ, truy vấn, counter về 0, phân vị).
- `pytest`: 4 test qua (đọc định dạng số liệu, máy trạng thái cảnh báo, chống bật nhầm, nội dung thông báo và tắt tiếng).
- `npm run build` của giao diện sạch lỗi.
- `smoke-test.sh` qua nginx: 10/10.
- Các số đo ở mục 6, 8, 9, 12, 14 và 16 lấy từ lần chạy đó.
- `docker compose config` hợp lệ; manifest Kubernetes qua kiểm tra schema 1.33, **chưa chạy trên cluster thật**.
- **Chưa mở giao diện trong trình duyệt.**

## 22. Giới hạn cố ý

- Kho chỉ có một nút. Không sao chép, không chia shard.
- Khối được lưu bằng `encoding/gob` cho gọn code; định dạng thật thường có chỉ mục theo nhãn ngay trong file để đọc một phần.
- Ngôn ngữ truy vấn chỉ có phần đủ dùng cho các luật ở đây: không có `offset`, `topk`, phép nối nhiều-một.
- Các kênh thông báo là giả; không gửi email, chat hay gọi điện thật.
- Không có xác thực. Không đưa ra Internet.

## 23. Câu hỏi tự kiểm tra

1. Vì sao `rate()` cần một cửa sổ (`[1m]`), và cửa sổ dài hơn ảnh hưởng thế nào tới tốc độ cảnh báo bật và tắt?
2. Một dịch vụ chạy 3 giây mỗi đêm. Kéo với chu kỳ 5 giây có thấy nó không? Bạn sẽ thu số liệu của nó thế nào?
3. Vì sao ingester chỉ XACK sau khi kho trả lời thành công? Điều gì xảy ra nếu đảo thứ tự?
4. Nếu thêm nhãn `user_id` vào `http_requests_total`, số chuỗi tăng bao nhiêu với 1 triệu người dùng? Kho sẽ ra sao?
5. Vì sao khối đã ghi xuống đĩa thì từ chối điểm đến muộn? Có cách nào nhận điểm muộn mà vẫn không sửa khối?
6. Cảnh báo "kéo dài 0 giây" có vấn đề gì? "Kéo dài 1 giờ" thì sao?
7. Khi cả bộ đánh giá lẫn kho cùng chết, ai báo cho bạn biết?
8. Khối gộp lưu avg/min/max/last. Từ khối gộp, có tính lại được p95 của một phút không? Vì sao?
