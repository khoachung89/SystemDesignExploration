# Chương 6 · Tổng hợp lượt click quảng cáo ("Đếm Nhấp")

> Tập 2, chương 6. Code, giải thích và sơ đồ ở đây đều do repo này tự viết; không chép nội dung sách.

> Xem sơ đồ phóng to được: mở [`diagrams.html`](./diagrams.html) trong trình duyệt.

Đếm Nhấp nhận từng lượt click quảng cáo, gom chúng theo từng phút cho mỗi quảng cáo và mỗi quốc gia, rồi cho bạn xem bảng xếp hạng quảng cáo được click nhiều nhất. Cái khó không phải là đếm, mà là đếm **đúng** khi click bị gửi trùng, đến muộn, đến từ bot, hoặc khi chính bộ đếm bị sập giữa chừng. Mọi tình huống đó đều có nút bấm trên giao diện để bạn tự gây ra và tự kiểm tra.

Mục tiêu học:

- Cửa sổ thời gian theo **thời điểm xảy ra sự kiện** (event time), watermark và "cho phép muộn bao lâu".
- Chia luồng theo khoá (partition) để nhiều bộ tổng hợp chạy song song mà không giẫm chân nhau.
- Ghi kết quả và vị trí đọc (checkpoint) trong **một giao dịch**, để sập rồi chạy lại không đếm thiếu, không ghi trùng.
- Lọc trùng, lọc bot, và vì sao cần một luồng tính lại theo lô (batch) để đối soát với luồng chạy liên tục (stream).

## 1. Chạy thử

```bash
cd vol2/ch06-ad-click-aggregation
docker compose up --build -d
./scripts/smoke-test.sh          # 10 bước kiểm tra
open http://localhost:3000       # giao diện
```

Bộ sinh click bắt đầu ở 50 click/giây. Chờ khoảng một phút rưỡi để phút đầu tiên đóng lại thì bảng mới có số.

Tắt: `docker compose down -v` (bỏ `-v` nếu muốn giữ dữ liệu).

## 2. Các thành phần

| Thành phần | Công nghệ | Việc làm |
|---|---|---|
| `web` | React + Vite, nginx | Giao diện; nginx chuyển `/api` sang `api` và `/v1/clicks` sang `ingest` |
| `ingest` | Go (chỉ thư viện chuẩn) | Nhận lô click, kiểm tra, đóng dấu giờ nhận, đẩy vào Redis Stream theo phân vùng |
| `redis` | Redis 7 Streams | Hàng đợi bền: `clicks:0`, `clicks:1` |
| `aggregator-0/1` | Rust (axum, tokio, redis, tokio-postgres) | Mỗi bản đọc một phân vùng, gom theo cửa sổ 1 phút, lọc trùng và bot, ghi kết quả cùng checkpoint |
| `archiver` | Python | Chép từng click thô vào PostgreSQL bằng consumer group (dùng cho tính lại) |
| `api` | Python FastAPI | Truy vấn, đối soát, tính lại theo lô, điều khiển bộ sinh click và nút "làm sập" |
| `clickgen` | Go (chỉ thư viện chuẩn) | Sinh click giả: 20 quảng cáo, phân bố lệch, có thể bật gửi trùng, đến muộn, bot |
| `postgres` | PostgreSQL 17 | Bảng kết quả theo phút, click thô, checkpoint, nhật ký tính lại |

```mermaid
flowchart LR
  gen[clickgen<br/>Go] -->|POST /v1/clicks| ing[ingest ×2<br/>Go]
  ing -->|XADD clicks:0| s0[(Redis Stream<br/>clicks:0)]
  ing -->|XADD clicks:1| s1[(Redis Stream<br/>clicks:1)]
  s0 --> a0[aggregator-0<br/>Rust]
  s1 --> a1[aggregator-1<br/>Rust]
  s0 --> arc[archiver<br/>Python]
  s1 --> arc
  a0 -->|kết quả + checkpoint<br/>một giao dịch| pg[(PostgreSQL)]
  a1 --> pg
  arc -->|raw_clicks| pg
  api[api<br/>FastAPI] --> pg
  web[web<br/>React + nginx] --> api
  web --> ing
```

## 3. Một lượt click trông như thế nào

```json
{"click_id":"g1-000000123","ad_id":"ad-07","user_id":"u-381","ip":"198.51.100.4","country":"VN","ts":1797919071275}
```

- `click_id` do phía phát sinh tạo ra và là **khoá chống trùng**. Nếu trình duyệt gửi lại vì mạng chập chờn, click đó mang cùng `click_id`.
- `ts` là lúc người dùng click (event time), tính bằng mili giây. `ingest` thêm `recv`, lúc máy chủ nhận được (processing time).
- Hai mốc này có thể lệch nhau cả phút: điện thoại mất sóng, gom click rồi gửi một lần. Đếm theo `recv` thì dễ nhưng sai: click lúc 10:00:59 có thể bị tính vào phút 10:01.

`ingest` từ chối click có `ts` ở tương lai (hơn 5 giây so với đồng hồ máy chủ) hoặc cũ hơn một ngày, và từ chối các trường quá dài. Nó **không** lọc trùng: việc đó cần nhớ trạng thái, nên để bộ tổng hợp làm.

## 4. Chia phân vùng theo quảng cáo

`ingest` chọn phân vùng bằng `fnv32(ad_id) % PARTITIONS`. Mọi click của cùng một quảng cáo luôn vào cùng một stream, nên:

- Một bộ tổng hợp giữ trọn số đếm của quảng cáo đó, không cần gộp chéo giữa các máy.
- Lọc trùng chỉ cần nhìn trong một phân vùng, vì click trùng cũng mang cùng `ad_id`.

```mermaid
flowchart TB
  c1["click ad-01"] --> h{"fnv32(ad_id) % 2"}
  c2["click ad-07"] --> h
  c3["click ad-01 (gửi lại)"] --> h
  h -->|0| p0["clicks:0 → aggregator-0"]
  h -->|1| p1["clicks:1 → aggregator-1"]
```

Cái giá: quảng cáo "nóng" làm một phân vùng bận hơn hẳn. Lúc đo, `clicks:0` dài 66.163 bản ghi còn `clicks:1` chỉ 38.367, vì ad-01 (quảng cáo được click nhiều nhất) rơi vào phân vùng 0. Muốn chia đều hơn thì thêm phân vùng, hoặc tách quảng cáo nóng thành nhiều khoá con rồi gộp lại ở bước sau.

## 5. Cửa sổ, watermark và "cho phép muộn"

Bộ tổng hợp giữ các **cửa sổ một phút** còn mở trong bộ nhớ. Mỗi cửa sổ nhớ các `click_id` đã thấy, và số đếm theo `quảng cáo | quốc gia | ip`.

**Watermark** là câu trả lời cho câu hỏi "đã an toàn để đóng phút này chưa?". Ở đây:

```
watermark = thời điểm sự kiện lớn nhất đã thấy − ALLOWED_LATENESS_S (mặc định 20 giây)
```

Một cửa sổ `[t, t+60s)` được đóng khi watermark vượt qua `t+60s`. Đóng rồi thì kết quả được ghi xuống và không đổi nữa.

```mermaid
stateDiagram-v2
  [*] --> Mo: click đầu tiên của phút
  Mo --> Mo: click mới (đếm, hoặc bỏ nếu trùng click_id)
  Mo --> Dong: watermark vượt cuối phút
  Dong --> [*]: ghi kết quả + checkpoint
  Dong --> Muon: click thuộc phút đã đóng tới nơi
  Muon --> [*]: không đếm, ghi vào late_clicks
```

Click đến sau khi phút của nó đã đóng là **click muộn**. Bộ tổng hợp không sửa phút đã ghi, mà ghi click đó vào bảng `late_clicks`. Luồng tính lại (mục 9) sẽ nhặt chúng lên.

Nếu không còn click nào tới (ví dụ tắt bộ sinh), watermark đứng yên và phút cuối không bao giờ đóng. Vì vậy sau `IDLE_ADVANCE_S` (10 giây) không có gì mới, bộ tổng hợp tự đẩy watermark theo đồng hồ máy.

Chọn độ muộn cho phép là đánh đổi: càng lớn thì càng ít click muộn bị bỏ sót, nhưng kết quả mỗi phút có chậm hơn và cần giữ nhiều cửa sổ hơn trong bộ nhớ.

## 6. Lọc trùng và lọc bot

- **Trùng:** trong mỗi cửa sổ, một `HashSet` các `click_id`. Click có `click_id` đã thấy thì chỉ tăng bộ đếm `dups`. Vì cửa sổ được đóng và xoá, bộ nhớ dành cho việc này có giới hạn.
- **Bot:** khi đóng cửa sổ, cặp `quảng cáo + ip` nào có hơn `BOT_THRESHOLD` (30) click trong phút đó thì toàn bộ số click đó bị tính là **không hợp lệ**. Kết quả ghi hai cột: `clicks` (hợp lệ) và `invalid`.

Luật bot ở đây cố ý đơn giản, chỉ để có chỗ cho bước lọc. Hệ thống thật dùng nhiều tín hiệu hơn và thường chạy lọc gian lận ở một luồng riêng.

## 7. Checkpoint: ghi kết quả và vị trí đọc trong một giao dịch

Đây là phần quan trọng nhất. Câu hỏi là: nếu bộ tổng hợp sập, chạy lại thì đọc tiếp từ đâu?

- Nếu ghi vị trí đọc **trước** rồi mới ghi kết quả, sập ở giữa sẽ **mất** số đếm.
- Nếu ghi kết quả **trước** rồi mới ghi vị trí, sập ở giữa sẽ **đếm hai lần**.

Cách ở đây: cả hai nằm trong **một giao dịch PostgreSQL**. Hoặc cùng thành công, hoặc cùng không có gì.

```mermaid
sequenceDiagram
  participant R as Redis Stream
  participant A as aggregator
  participant P as PostgreSQL
  loop mỗi lần đọc
    A->>R: XREAD COUNT 500 BLOCK 1000 (từ last_id)
    R-->>A: lô click
    A->>A: cộng vào cửa sổ, đẩy watermark
  end
  Note over A: có phút đóng, hoặc đã 5 giây từ lần ghi trước
  A->>P: BEGIN
  A->>P: INSERT minute_ad_counts ... ON CONFLICT DO NOTHING
  A->>P: INSERT window_stats, late_clicks
  A->>P: UPSERT checkpoints (last_id, ảnh chụp các cửa sổ còn mở)
  A->>P: COMMIT
```

Checkpoint không chỉ lưu `last_id` mà còn lưu **ảnh chụp các cửa sổ chưa đóng**. Nếu không, chạy lại từ `last_id` sẽ thiếu những click đã đọc nhưng chưa đóng phút.

Nếu ghi thất bại, bộ tổng hợp thoát luôn thay vì cố chạy tiếp với trạng thái không chắc chắn. Docker (hoặc Kubernetes) khởi động lại, và nó đọc lại từ checkpoint cuối cùng đã commit.

`ON CONFLICT DO NOTHING` là lớp bảo vệ thứ hai: nếu vì lý do nào đó một phút bị ghi lần nữa, dòng cũ giữ nguyên và số dòng bị bỏ được đếm vào `rows_conflicted` để bạn thấy.

## 8. Chỉ một bộ ghi cho mỗi phân vùng

Nếu hai bản `aggregator-0` cùng chạy (ví dụ lúc Kubernetes thay pod), cả hai sẽ ghi cùng phân vùng. Mỗi bộ tổng hợp giữ khoá `pg_try_advisory_lock(6200 + phân vùng)` trên kết nối PostgreSQL của nó. Bản không lấy được khoá thì đứng chờ, không đọc gì. Khi bản kia chết, kết nối đóng, khoá được nhả, bản chờ lấy được và đọc tiếp từ checkpoint.

```mermaid
sequenceDiagram
  participant A as aggregator-0 (cũ)
  participant B as aggregator-0 (mới)
  participant P as PostgreSQL
  A->>P: pg_try_advisory_lock(6200) → true
  B->>P: pg_try_advisory_lock(6200) → false
  Note over B: chờ, thử lại
  A--xP: sập, kết nối đóng, khoá nhả
  B->>P: pg_try_advisory_lock(6200) → true
  B->>P: đọc checkpoint (last_id + cửa sổ mở)
  B->>B: đọc tiếp từ last_id
```

## 9. Đối soát và tính lại theo lô

Luồng stream nhanh nhưng bỏ click muộn. Vì vậy có thêm một đường đi chậm mà chắc:

1. `archiver` chép **mọi** click thô vào bảng `raw_clicks` (khoá chính là phân vùng + id trong stream, nên chép lại cũng không trùng). Nó dùng consumer group của Redis: chỉ `XACK` sau khi đã commit vào PostgreSQL, và cứ 15 giây nhận lại những bản ghi bị treo quá 30 giây.
2. **Đối soát** (`/api/reconcile`): với mỗi phút đã đóng, so số click khác nhau trong `raw_clicks` với tổng `clicks + invalid` của luồng stream. Chênh lệch được coi là "giải thích được" nếu đúng bằng số click muộn đã ghi lại.
3. **Tính lại** (`POST /api/recalc`): chạy lại cùng phép tính bằng SQL trên `raw_clicks` (lấy click đầu tiên cho mỗi `click_id`, cùng luật bot), rồi cho xem khác nhau ở phút nào.
4. **Áp dụng** (`POST /api/recalc/{id}/apply`): thay các dòng của luồng stream bằng kết quả tính lại, đánh dấu `source = 'recalc'`. Áp dụng lần hai bị từ chối (409).

```mermaid
flowchart LR
  raw[(raw_clicks)] --> rec[Đối soát<br/>đếm click khác nhau mỗi phút]
  agg[(minute_ad_counts<br/>source=stream)] --> rec
  late[(late_clicks)] --> rec
  rec -->|lệch = số click muộn| ok[giải thích được]
  rec -->|lệch khác| bad[cần xem lại]
  raw --> calc[Tính lại bằng SQL<br/>DISTINCT ON click_id + luật bot]
  calc --> cmp[So với stream]
  cmp -->|Áp dụng| agg2[(minute_ad_counts<br/>source=recalc)]
```

Đây là cách hiểu đơn giản về việc chạy song song một đường nhanh và một đường chắc: số từ stream có ngay, số từ batch đến sau và đúng hơn, và có một phép kiểm tra cho biết hai bên lệch nhau vì đâu.

## 10. Số đo: tình huống xấu cùng lúc

Đo trên máy chạy thử (các thành phần chạy trực tiếp, không qua Docker). Bắt đầu lúc 05:57:03 UTC, bật cùng lúc: 30% click gửi trùng, 10% click bị giữ lại 30–90 giây rồi mới gửi, và một bot bắn 40 click/giây vào ad-07 từ một IP.

| Mỗi phút | Đo được |
|---|---|
| Click tới (kể cả trùng) | khoảng 6.600–7.200 |
| Click khác nhau | khoảng 5.300–5.400 |
| Bị bỏ vì trùng | 1.466–1.741 |
| Không hợp lệ (bot) | 2.256–2.400 |
| Đến muộn, ghi vào `late_clicks` | 181–222 |

Mọi phút trong khoảng này đều đối soát "khớp", và `rows_conflicted` bằng 0.

## 11. Số đo: làm sập bộ tổng hợp giữa chừng

Trong lúc các tình huống trên vẫn chạy, bấm nút làm sập `aggregator-0` lúc 05:57:53, khởi động lại lúc 05:58:15:

- Nó đọc lại từ checkpoint `1797919071275-0`, khôi phục 1 cửa sổ đang mở từ ảnh chụp.
- Đọc lại 2.296 click đã nằm trong stream từ sau checkpoint.
- Không phút nào bị ghi hai lần, và đối soát các phút quanh lúc sập vẫn khớp.

## 12. Số đo: tính lại theo lô

Lần tính lại đầu tiên:

- 840 dòng kết quả, mất 100,3 ms.
- 4 phút khác với luồng stream, và mỗi phút lệch **đúng bằng số click muộn** của phút đó. Ví dụ phút 06:00: stream ra 2.819, batch ra 3.000, chênh 181, đúng bằng 181 click muộn.
- Số click không hợp lệ hai bên giống hệt nhau.
- Áp dụng thay 840 dòng. Áp dụng lần hai trả về "đã áp dụng". Sau đó đối soát báo `missing = 0` cho mọi phút.

## 13. Số đo: tải

Đặt bộ sinh lên 2.000 click/giây trong 30 giây:

- `ingest` nhận 2.000/giây, hai bộ tổng hợp xử lý tổng cộng 2.000/giây.
- Độ trễ của bộ tổng hợp (từ lúc click vào stream tới lúc được cộng) là 7–8 ms.
- `archiver` không bị tụt lại (`archive_lag` bằng 0), bộ sinh không có lần gửi nào thất bại.
- Mỗi bộ tổng hợp Rust dùng khoảng 16–20 MB RAM.

Đây là con số trên một máy, mọi thứ chạy chung. Nó cho biết code không phải nút thắt ở mức này, chứ không phải giới hạn của thiết kế.

## 14. Giao diện

- **Tổng quan:** các phút gần nhất, cột chồng (hợp lệ, không hợp lệ, trùng, muộn), top quảng cáo trong 1/5/15 phút, theo quốc gia, độ dài từng stream và độ trễ từng bộ tổng hợp.
- **Từng quảng cáo:** số click theo phút của một quảng cáo, kèm quốc gia.
- **Tình huống:** chỉnh tốc độ, % trùng, % muộn, bật bot, tạm dừng bộ sinh, làm sập từng bộ tổng hợp.
- **Đối soát:** bảng từng phút, chạy tính lại, xem chỗ khác và áp dụng.

## 15. Dữ liệu được lưu ở đâu

| Bảng / khoá | Ai ghi | Nội dung |
|---|---|---|
| `clicks:{p}` (Redis Stream) | ingest | Click thô, giới hạn khoảng 2 triệu bản ghi mỗi stream |
| `minute_ad_counts` | aggregator, recalc | Khoá `(minute, ad_id, country)`: `clicks`, `invalid`, `source` |
| `window_stats` | aggregator | Mỗi phút: số click tới, trùng, muộn, không hợp lệ |
| `late_clicks` | aggregator | Click đến sau khi phút của nó đã đóng |
| `checkpoints` | aggregator | Mỗi phân vùng: `last_id` và ảnh chụp cửa sổ còn mở |
| `raw_clicks` | archiver | Mọi click thô, khoá `(partition, stream_id)` |
| `minute_ad_counts_recalc`, `recalc_runs` | api | Kết quả và nhật ký của mỗi lần tính lại |

Bảng được tạo khi khởi động, dưới khoá `pg_advisory_xact_lock(6100)` để nhiều bản cùng lúc không tranh nhau tạo.

## 16. Kubernetes

```bash
kubectl apply -k .
kubectl -n sd-v2-ch06 get pods
# giao diện ở NodePort 30306
```

```mermaid
flowchart TB
  subgraph ns[namespace sd-v2-ch06]
    web[web<br/>NodePort 30306] --> api[api ×2]
    web --> ing[ingest ×2]
    gen[clickgen] --> ing
    ing --> redis[(redis)]
    redis --> a0[aggregator-0]
    redis --> a1[aggregator-1]
    redis --> arc[archiver]
    a0 --> pg[(postgres)]
    a1 --> pg
    arc --> pg
    api --> pg
    api -.->|/stats, /crash qua DNS ổn định| a0
    api -.-> a1
  end
```

- `aggregator` là **StatefulSet** sau một headless Service. Số thứ tự của pod (`aggregator-0`, `aggregator-1`) chính là phân vùng nó đọc, lấy từ hostname. StatefulSet còn đảm bảo không có hai pod cùng tên chạy cùng lúc trong điều kiện bình thường; khoá advisory ở mục 8 lo phần còn lại.
- Muốn tăng số phân vùng thì phải đổi cùng lúc `PARTITIONS` trong ConfigMap và `replicas` của StatefulSet. Click cũ vẫn nằm ở stream cũ, nên đổi lúc đang chạy cần một bước chuyển tiếp mà dự án này không làm.
- `ingest` và `api` không giữ trạng thái nên là Deployment hai bản.

## 17. Bài thực hành

1. Mở tab Tình huống, bật 30% gửi trùng. Ở Tổng quan, cột "trùng" mọc lên nhưng cột "hợp lệ" gần như không đổi.
2. Bật 10% đến muộn. Sau vài phút, mở Đối soát: các phút có chênh lệch, và chênh lệch đúng bằng số click muộn.
3. Chạy tính lại, xem phút nào khác, rồi áp dụng. Đối soát lại thấy `missing = 0`.
4. Bật bot. Xem ad-07: cột "không hợp lệ" tăng, cột hợp lệ không bị đội lên.
5. Bấm làm sập `aggregator-0`. Xem `docker compose logs aggregator-0`: nó báo đọc lại từ checkpoint nào. Sau đó kiểm tra đối soát và `rows_conflicted`.
6. Đổi `ALLOWED_LATENESS_S` từ 20 lên 120 trong `docker-compose.yml`, chạy lại. Số click muộn giảm hẳn, nhưng mỗi phút xuất hiện trên bảng chậm hơn khoảng 100 giây.
7. Tạm dừng bộ sinh. Phút cuối vẫn đóng sau khoảng 10 giây nhờ cơ chế tự đẩy watermark. Đặt `IDLE_ADVANCE_S` rất lớn để thấy nó treo.
8. Chạy hai bản `aggregator-0` cùng lúc (`docker compose run aggregator-0`). Bản thứ hai đứng chờ khoá, không ghi gì.

## 18. Phát triển không dùng Docker

Cần Go, Rust, Python 3.12+, Node 22, PostgreSQL và Redis chạy ở máy.

```bash
# ingest và clickgen
cd ingest && REDIS_ADDR=127.0.0.1:6379 go run . &
cd ../clickgen && INGEST_URL=http://127.0.0.1:8080 go run . &

# hai bộ tổng hợp
cd ../aggregator && cargo build --release
DATABASE_URL=postgres://ads:ads@127.0.0.1/ads REDIS_URL=redis://127.0.0.1/ PARTITION=0 LISTEN=127.0.0.1:9100 ./target/release/aggregator &
DATABASE_URL=postgres://ads:ads@127.0.0.1/ads REDIS_URL=redis://127.0.0.1/ PARTITION=1 LISTEN=127.0.0.1:9101 ./target/release/aggregator &

# archiver và api
cd ../api && pip install -r requirements.txt
DATABASE_URL=postgresql://ads:ads@127.0.0.1/ads python -m app.archiver &
DATABASE_URL=postgresql://ads:ads@127.0.0.1/ads AGG_URLS=http://127.0.0.1:9100,http://127.0.0.1:9101 \
  GEN_URL=http://127.0.0.1:8090 INGEST_URL=http://127.0.0.1:8080 uvicorn app.main:app --port 8000 &

# giao diện (vite chuyển /api sang cổng 8000)
cd ../web && npm install && npm run dev
```

Kiểm tra: `go test ./...` trong `ingest`, `cargo test` trong `aggregator`, `pytest` trong `api`.

## 19. Đã kiểm tra những gì

- Chạy trực tiếp từng thành phần (PostgreSQL 16 và Redis 7.0 cài sẵn ở máy thử, nginx 1.24 thay cho container `web`): smoke test qua nginx **10/10**.
- Test: 2 test Go của `ingest`, 4 test Rust cho cửa sổ và watermark, 2 test Python cho `archiver`, đều qua. `npm run build` sạch.
- Các số đo ở mục 10–13 lấy từ những lần chạy đó.
- `docker compose config -q` hợp lệ. Các manifest Kubernetes qua kiểm tra lược đồ cho phiên bản 1.33.

**Chưa kiểm tra:** chưa build image Docker và chưa chạy `docker compose up` (máy thử không tải được image từ Docker Hub), chưa chạy trên cụm Kubernetes thật, chưa mở giao diện trong trình duyệt.

## 20. Giới hạn cố ý

- Số phân vùng cố định khi chạy; đổi số phân vùng cần dừng và chuyển dữ liệu.
- Luật bot chỉ đếm click theo `quảng cáo + ip` trong một phút.
- Click muộn được ghi lại nhưng chỉ vào kết quả khi chạy tính lại bằng tay.
- `raw_clicks` không có hạn giữ và không chia bảng theo ngày; hệ thống thật sẽ xoá hoặc chuyển sang kho rẻ hơn.
- Không có xác thực cho `/v1/clicks` và các nút điều khiển. Đừng mở ra Internet.

## 21. Câu hỏi tự kiểm tra

1. Vì sao không đếm theo lúc máy chủ nhận được click cho đơn giản?
2. Nếu ghi checkpoint xong rồi mới ghi kết quả, sập ở giữa thì chuyện gì xảy ra? Ngược lại thì sao?
3. Vì sao checkpoint phải chứa cả các cửa sổ chưa đóng, không chỉ vị trí đọc?
4. Tăng độ muộn cho phép từ 20 lên 120 giây thì được gì, mất gì?
5. Một quảng cáo chiếm 40% tổng số click. Phân vùng theo `ad_id` gặp vấn đề gì, và bạn xử lý thế nào?
6. Vì sao `ingest` không lọc trùng?
7. Đối soát cho biết một phút lệch 3 click, nhưng số click muộn của phút đó là 0. Bạn nghi ngờ những chỗ nào?
8. Nếu chỉ có luồng batch, mất gì? Nếu chỉ có luồng stream, mất gì?
