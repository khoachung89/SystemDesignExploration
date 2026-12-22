# Chương 13 · Gợi ý tìm kiếm (autocomplete)

> Tập 1, chương 13. Code, giải thích và sơ đồ ở đây đều do repo này tự viết; không chép nội dung sách.
> Xem sơ đồ phóng to được: mở [`diagrams.html`](./diagrams.html) trong trình duyệt.

## 1. Bài toán

Người dùng gõ vào ô tìm kiếm, mỗi chữ gõ vào thì hiện ngay khoảng 10 gợi ý phổ biến nhất bắt đầu bằng những gì đã gõ.

- **Nhanh**: phải trả lời trong vài chục mili giây, vì cứ mỗi lần gõ là một lần gọi.
- **Đúng độ phổ biến**: truy vấn được tìm nhiều đứng trên; tin nóng mới nổi lên phải lọt vào trong vài phút đến vài giờ.
- **Gõ không dấu vẫn ra**: “ha noi” phải gợi ý “hà nội”.
- **Lọc được**: có từ không được gợi ý (nhạy cảm, spam), và truy vấn quá hiếm không nên lộ ra.

Điểm mấu chốt của chương: **đường đọc và đường ghi tách hẳn nhau**. Đọc (gợi ý) xảy ra hàng trăm nghìn lần mỗi giây và chỉ đọc một cấu trúc dựng sẵn trong bộ nhớ. Ghi (đếm lượt tìm, tính điểm, dựng lại cấu trúc) chạy riêng, theo lô, chậm cũng không sao.

## 2. Ước lượng nhanh

10 triệu người dùng mỗi ngày, mỗi người tìm 10 lần, mỗi lần gõ trung bình 15 ký tự.

| Đại lượng | Tính | Kết quả |
|---|---|---|
| Lượt tìm mỗi ngày | 10M × 10 | 100 triệu |
| Lượt gọi gợi ý nếu gọi mỗi phím | 100M × 15 / 86 400 | ~17 000/s, cao điểm ~50 000/s |
| …nếu chờ 120 ms mới gọi (debounce) | gõ nhanh thì bỏ được 1/2 đến 2/3 số lần gọi | ~6 000–8 000/s |
| Dữ liệu truy vấn giữ lại | 5 triệu truy vấn khác nhau × ~40 byte | ~200 MB, đủ nằm trong RAM một máy |

Bài học: chỗ tốn là **số lần đọc**, nên đọc phải rẻ và cache được. Dữ liệu thì nhỏ, giữ hết trong bộ nhớ được; chia shard chủ yếu để gánh tải đọc và để mỗi máy dựng cây nhanh hơn.

## 3. Kiến trúc

```mermaid
flowchart LR
  U["Trình duyệt<br/>(debounce 120 ms, cache 10 s)"] --> N["nginx"]
  N -->|"/api/suggest"| G["gateway (Go)<br/>chọn shard, cache LRU"]
  G -->|"chữ đầu &lt; j"| S0["suggest-0 (Go)<br/>trie trong RAM"]
  G -->|"chữ đầu ≥ j"| S1["suggest-1 (Go)<br/>trie trong RAM"]
  N -->|"/api/search, /api/…"| C["collector ×2 (Python)"]
  C -->|"XADD"| R[("Redis stream<br/>queries")]
  R -->|"XREADGROUP theo lô"| A["aggregator (Python)"]
  A -->|"cộng dồn theo giờ"| P[("PostgreSQL<br/>query_counts")]
  A -->|"mỗi 15 s: tính điểm, lọc, chia shard"| P2[("PostgreSQL<br/>snapshots")]
  S0 -.->|"hỏi phiên bản mới mỗi 3 s,<br/>tải phần của mình"| C
  S1 -.-> C
  G -.->|"bản đồ shard"| C
```

| Thành phần | Công nghệ | Vai trò |
|---|---|---|
| UI | React + Vite | Ô tìm kiếm có debounce, huỷ yêu cầu cũ, phím lên/xuống; bảng theo dõi đường dữ liệu |
| Gateway | Go (chỉ thư viện chuẩn) | Gấp chữ (bỏ dấu), chọn shard theo chữ đầu, cache LRU 10 giây, gắn `cache-control` cho trình duyệt |
| Shard | Go (chỉ thư viện chuẩn) | Giữ một phần cây trie, mỗi nút có sẵn top 10; tự tải snapshot mới và đổi cây trong một bước |
| Collector | Python, FastAPI | Ghi lượt tìm vào stream; phục vụ snapshot cho shard; nút quản trị (dựng lại, chặn từ, gieo lại) |
| Aggregator | Python | Đọc stream theo lô, cộng vào bảng đếm theo giờ, dựng snapshot theo lịch |
| Hàng đợi | Redis Streams | Đệm lượt tìm giữa collector và aggregator |
| Lưu trữ | PostgreSQL 17 | Bảng đếm theo giờ, danh sách chặn, các phiên bản snapshot |

Hai binary Go dùng chung một image: `autocomplete shard` và `autocomplete gateway`.

## 4. Cây trie có top-k ở mỗi nút

```mermaid
flowchart TD
  root(("gốc")) --> h["h<br/>top: hà nội, hạ long, huế…"]
  root --> g["g<br/>top: golang là gì, git…"]
  h --> ha["ha<br/>top: hà nội, hà nội homestay, hạ long ăn gì…"]
  h --> hu["hu<br/>top: huế, huế ăn gì…"]
  ha --> han["ha n<br/>top: hà nội, hà nội bản đồ…"]
  ha --> hag["ha g<br/>top: hà giang, hà giang thời tiết…"]
```

- Khoá của cây là chữ **đã gấp**: viết thường, bỏ dấu tiếng Việt, gộp khoảng trắng. “Hà Nội”, “ha noi”, “HÀ  NỘI” đều đi cùng một đường. Mỗi mục vẫn giữ chữ gốc có dấu để hiển thị.
- Khi dựng cây, đi từ lá lên gốc: top 10 của một nút = 10 mục tốt nhất trong (các truy vấn kết thúc tại nút đó) ∪ (top 10 của từng nút con). Việc này làm một lần khi dựng.
- Khi tra: đi xuống theo tiền tố (số bước = độ dài tiền tố) rồi trả luôn danh sách có sẵn. **Không** duyệt cây con.
- Đổi lại: tốn bộ nhớ hơn (mỗi nút giữ 10 con trỏ), và cây không sửa từng chỗ được. Cập nhật = dựng cây mới rồi tráo (mục 6).

Đo trên máy chạy thử (`go test -bench . ./internal/trie`):

| Số truy vấn | Trie có top-k | Duyệt hết rồi lọc |
|---|---|---|
| 20 000 | 0,23 µs | 4,2 ms |
| 200 000 | 0,69 µs | 44 ms |

Dữ liệu tăng 10 lần thì cách duyệt chậm đúng 10 lần, còn trie gần như đứng yên (chênh lệch là do cache CPU, không phải do thuật toán).

## 5. Đường ghi: từ lượt tìm tới snapshot

```mermaid
sequenceDiagram
  participant U as Trình duyệt
  participant C as collector
  participant R as Redis stream
  participant A as aggregator
  participant P as PostgreSQL
  U->>C: POST /api/search {"q":"Phở bò"}
  C->>R: XADD queries {q:"phở bò", ts}
  C-->>U: 200 (không chờ đếm)
  loop liên tục
    A->>R: XREADGROUP 2000 mục
    A->>A: gộp: (truy vấn, giờ) → số lượt
    A->>P: INSERT … ON CONFLICT DO UPDATE n = n + …
    A->>R: XACK (sau khi đã commit)
  end
  loop mỗi BUILD_SECONDS
    A->>P: tính điểm có suy giảm theo thời gian, lọc, lấy top
    A->>P: ghi snapshot phiên bản mới, đánh dấu current
  end
```

- **Ghi không chặn tìm kiếm**: collector chỉ `XADD` rồi trả lời. 3 000 lượt tìm cùng một tin nóng trở thành một câu `UPDATE` trong aggregator.
- **Đếm theo giờ** (`query_counts(q, hour, n)`), không lưu từng lượt. Dữ liệu cũ hơn cửa sổ 7 ngày bị xoá sau mỗi lần dựng.
- **Điểm có suy giảm**: `điểm = Σ n × 0,5^(tuổi tính bằng giờ / 24)`. 100 lượt cách đây một giờ đáng ~97 điểm; 100 lượt cách đây ba ngày chỉ còn ~12. Nhờ vậy tin nóng leo nhanh rồi tự hạ, còn truy vấn đều đặn thì đứng vững.
- **Lọc**: truy vấn có tổng dưới `MIN_COUNT` (mặc định 2) không bao giờ thành gợi ý: vừa loại lỗi gõ, vừa tránh lộ thứ một người nào đó tìm đúng một lần. Truy vấn chứa từ trong danh sách chặn cũng bị loại; thêm từ chặn thì dựng lại ngay.
- **Ít nhất một lần**: nếu aggregator chết giữa lúc commit và `XACK`, lô đó được đếm lại khi nó khởi động. Với độ phổ biến, sai vài lượt không đáng kể; đổi lại không cần khoá hay bảng chống trùng.

## 6. Đổi snapshot không gián đoạn

```mermaid
sequenceDiagram
  participant A as aggregator
  participant C as collector
  participant S as shard
  participant G as gateway
  A->>C: (qua PostgreSQL) snapshot v18 là current
  loop mỗi 3 s
    S->>C: GET /internal/snapshot/meta
    C-->>S: version 18, starts ["", "j"]
  end
  S->>C: GET /internal/snapshot?version=18&shard=1
  C-->>S: 9 248 truy vấn
  S->>S: dựng cây mới (~90 ms) trong lúc cây cũ vẫn trả lời
  S->>S: atomic.Pointer.Store(cây mới)
  G->>C: GET /internal/snapshot/meta (mỗi 2 s)
  G->>G: khoá cache có số phiên bản → cache cũ tự hết dùng
```

- Shard luôn có một cây hoàn chỉnh để trả lời. Cây mới dựng song song, xong thì tráo bằng một phép gán con trỏ nguyên tử; yêu cầu đang chạy vẫn dùng cây cũ tới hết.
- Giữ 3 phiên bản gần nhất trong PostgreSQL để shard đang tải dở vẫn tìm thấy phiên bản của nó.
- Đo thật: 4 luồng gọi liên tục trong 12 giây (24 376 lượt) trong lúc dựng và tráo snapshot: **0 lỗi**, trả lời chuyển từ v16 sang v18.
- Shard chỉ báo sẵn sàng (`/healthz` 200) khi đã có cây; trên Kubernetes đó là readinessProbe, nên pod mới không nhận yêu cầu khi còn trống.

## 7. Chia shard theo chữ cái đầu

```mermaid
flowchart LR
  Q["tiền tố người dùng gõ"] --> F["gấp chữ: 'Kub' → 'kub'"]
  F --> C1{"chữ đầu 'k' ≥ starts[1] = 'j'?"}
  C1 -->|"có"| S1["shard 1"]
  C1 -->|"không"| S0["shard 0"]
```

- Mọi gợi ý cho một tiền tố đều bắt đầu bằng cùng chữ cái đầu, nên **một shard luôn trả lời đủ**, không phải hỏi nhiều shard rồi gộp.
- Ranh giới không cố định “a–m / n–z”: lúc dựng snapshot, aggregator xếp các truy vấn theo chữ đầu và cắt sao cho mỗi shard có số truy vấn gần bằng nhau (dữ liệu mẫu: cắt tại “j”, 8 560 / 9 248). Không bao giờ cắt giữa một chữ cái.
- Điểm yếu: một chữ cái quá phổ biến (ví dụ “t” trong tiếng Việt) không chia nhỏ hơn được. Muốn chia tiếp thì dùng hai ký tự đầu làm khoá chia; gateway và builder đều chỉ cần đổi một hàm.
- Số shard nằm trong snapshot (`starts`), nên thêm shard = tăng `SHARDS`, thêm pod, chờ một lần dựng.

## 8. Cache ở ba tầng

| Tầng | Ở đâu | Giữ bao lâu | Bỏ được gì |
|---|---|---|---|
| Debounce + huỷ | trình duyệt | — | chờ 120 ms sau phím cuối mới gọi; câu trả lời cũ về muộn bị huỷ, không ghi đè câu mới |
| HTTP cache | trình duyệt | `max-age=10` | gõ “ja”, xoá, gõ lại “ja”: không gọi mạng |
| LRU | gateway | 10 s, 20 000 mục | tiền tố phổ biến (“h”, “ha”) chỉ chạm shard vài lần mỗi 10 giây |

Khoá cache ở gateway gồm số phiên bản snapshot, nên snapshot mới tự làm cache cũ hết hiệu lực mà không cần xoá.

## 9. Mô hình dữ liệu

```mermaid
erDiagram
  query_counts { text q PK
                 bigint hour PK
                 bigint n }
  blocklist { text term PK
              timestamptz added }
  snapshots ||--o{ snapshot_entries : "gồm"
  snapshots { bigint version PK
              bigint built_at
              int total
              jsonb starts
              int took_ms
              boolean current }
  snapshot_entries { bigint version FK
                     int shard
                     text q
                     float score }
```

Redis chỉ giữ stream `queries` (lượt tìm chưa đếm) và hash `agg:last` (lô gần nhất, để hiển thị).

## 10. Trên Kubernetes

```mermaid
flowchart LR
  I["Ingress"] --> W["web ×2"]
  W --> GW["gateway ×2–8 (HPA)"]
  W --> COL["collector ×2"]
  GW --> S0["suggest-0"]
  GW --> S1["suggest-1"]
  S0 & S1 -.-> COL
  AGG["aggregator"] --> PG[("PostgreSQL")]
  COL --> PG
  COL --> RD[("Redis")]
  AGG --> RD
```

- Shard là **StatefulSet** `suggest` với Service headless: pod `suggest-1` tự biết mình là shard 1 qua tên pod, và gateway gọi nó bằng tên DNS cố định `suggest-1.suggest.sd-ch13.svc.cluster.local`.
- Gateway không giữ trạng thái gì ngoài cache, nên là Deployment có HPA theo CPU (2–8 pod).
- `SHARDS` trong ConfigMap phải bằng `replicas` của StatefulSet; đổi cả hai rồi chờ một lần dựng snapshot.

## 11. Cấu trúc thư mục

```
ch13-search-autocomplete/
├── suggest/                    Go, chỉ thư viện chuẩn
│   ├── internal/fold/          gấp chữ: thường, bỏ dấu, gộp khoảng trắng
│   ├── internal/trie/          trie có top-k mỗi nút + benchmark so với duyệt hết
│   └── cmd/autocomplete/       vai shard, vai gateway, cache LRU
├── collector/                  Python
│   ├── app/api.py              ghi lượt tìm, phục vụ snapshot, quản trị
│   ├── app/worker.py           aggregator: đọc stream theo lô, dựng snapshot theo lịch
│   ├── app/build.py            tính điểm, lọc, chia shard, ghi phiên bản mới
│   ├── app/scoring.py          suy giảm theo thời gian, chọn điểm cắt shard
│   ├── app/text.py             quy tắc chữ (phải khớp với Go)
│   └── app/seed.py             lịch sử tìm kiếm giả (đuôi dài)
├── web/                        React UI + nginx
├── k8s/
├── scripts/smoke-test.sh
└── docker-compose.yml
```

## 12. Chạy bằng Docker

```bash
cd vol1/ch13-search-autocomplete
docker compose up --build -d
./scripts/smoke-test.sh        # khoảng 40 giây
```

Mở http://localhost:3000 và gõ thử: `ha`, `ha noi`, `go`, `kub`, `pho`, `.n`.

## 13. Chạy trên Kubernetes (kind)

```bash
docker build -t sd-ch13-suggest:latest suggest
docker build -t sd-ch13-collector:latest collector
docker build -t sd-ch13-web:latest web
kind create cluster --name sd
kind load docker-image sd-ch13-suggest:latest sd-ch13-collector:latest sd-ch13-web:latest --name sd
kubectl apply -k .
kubectl -n sd-ch13 rollout status statefulset/suggest
kubectl -n sd-ch13 port-forward svc/web 3000:80
```

## 14. Bài thực hành

1. Gõ “kubernetes” thật nhanh rồi xem dòng “đã gửi N yêu cầu”: bao nhiêu lần gõ được bỏ nhờ debounce? Đổi `DEBOUNCE_MS` trong `App.tsx` thành 0 và so sánh.
2. Mở DevTools → Network, gõ “ja”, xoá, gõ lại “ja”. Yêu cầu thứ hai có tới server không (xem cột Size: “disk cache”)?
3. Ở ô “Giả lập một xu hướng”, ghi 2 000 lượt cho một truy vấn mới. Đếm xem bao nhiêu giây sau nó hiện khi gõ hai chữ đầu. Thời gian đó gồm những khoảng chờ nào?
4. Ghi 1 lượt cho “zxqv”. Vì sao nó không bao giờ hiện? Đổi `MIN_COUNT` thành 1 và thử lại.
5. Chặn từ “homestay” và gõ “ha noi h”. Bỏ chặn: mất bao lâu để nó quay lại?
6. `docker compose stop suggest-1` rồi gõ “kub” và “ha”. Cái nào vẫn chạy? Đó là cái giá của việc mỗi tiền tố chỉ có một shard; nghĩ cách thêm bản sao cho mỗi shard.
7. Chạy `go test -bench . ./internal/trie` trong `suggest/`. Đổi `benchEntries` lên 2 triệu và xem cột bộ nhớ (`-benchmem`).
8. Đổi `HALF_LIFE_H` thành 1 và gieo lại dữ liệu. Danh sách “phổ biến nhất” thay đổi thế nào, vì sao?
9. Thêm shard thứ ba: tăng `SHARDS` lên 3, thêm `suggest-2` vào compose và vào `SHARDS` của gateway. Điểm cắt mới là gì?

## 15. Phát triển không dùng Docker

```bash
# cần PostgreSQL và Redis
cd collector && pip install -r requirements.txt
DATABASE_URL=postgresql://ac:ac@localhost:5432/ac REDIS_URL=redis://localhost:6379 uvicorn app.api:app --port 8000
DATABASE_URL=… REDIS_URL=… python -m app.worker
python -m pytest -q tests

cd ../suggest && go test ./...
SHARD_INDEX=0 LISTEN=:8081 SNAPSHOT_URL=http://localhost:8000 go run ./cmd/autocomplete shard
SHARD_INDEX=1 LISTEN=:8082 SNAPSHOT_URL=http://localhost:8000 go run ./cmd/autocomplete shard
SHARDS=http://localhost:8081,http://localhost:8082 SNAPSHOT_URL=http://localhost:8000 go run ./cmd/autocomplete gateway

cd ../web && npm install && npm run dev
```

## 16. Giới hạn cố ý của project

- Không sửa lỗi chính tả (“kubernets” không ra gì). Thực tế thêm một bước tìm theo khoảng cách sửa chữ khi trie không có kết quả.
- Không cá nhân hoá (lịch sử của riêng người dùng, vị trí, ngôn ngữ).
- Mỗi shard chỉ có một bản; shard chết thì một phần bảng chữ cái không có gợi ý (bài 6).
- Snapshot đi qua HTTP từ collector; dữ liệu lớn nên để file trên kho object (S3) và shard tải từ đó.
- Danh sách chặn so theo từ; không hiểu ngữ cảnh hay biến thể cố ý (“h0mestay”).

## 17. Câu hỏi tự kiểm tra

1. Vì sao lưu top 10 ở mỗi nút thay vì tìm trong cây con lúc người dùng gõ? Cái giá là gì?
2. Nếu bỏ suy giảm theo thời gian (chỉ cộng tổng), tin nóng tuần trước sẽ ra sao?
3. Tại sao chia shard theo chữ đầu lại không cần gộp kết quả từ nhiều shard? Chia theo hash của cả truy vấn thì sao?
4. Aggregator chết giữa lúc commit và XACK. Điều gì xảy ra, và vì sao chấp nhận được?
5. Gateway cache 10 giây. Một từ vừa bị chặn có thể còn hiện tối đa bao lâu? Làm sao rút ngắn?
6. Vì sao truy vấn chỉ xuất hiện một lần không nên được gợi ý, ngoài lý do lỗi gõ?
7. Với 50 000 yêu cầu/giây lúc cao điểm, tầng nào hứng nhiều nhất và bạn sẽ thêm máy ở đâu trước?
