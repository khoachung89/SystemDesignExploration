# Chương 10 · Bảng xếp hạng game theo thời gian thực ("Đỉnh Bảng")

> Tập 2, chương 10. Code, giải thích và sơ đồ ở đây đều do repo này tự viết; không chép nội dung sách.
>
> Xem sơ đồ phóng to được: mở [`diagrams.html`](./diagrams.html) trong trình duyệt.

"Đỉnh Bảng" là bảng xếp hạng theo tháng cho một game giả định: mỗi trận thắng cộng điểm, ai nhiều điểm hơn đứng trên, ai bằng điểm mà đạt trước thì đứng trên. Người chơi xem top 10 cập nhật trực tiếp, xem hạng của mình cùng mấy người đứng sát trên dưới.

Bài toán nghe đơn giản nhưng có ba chỗ khó:

1. **Hạng của một người giữa hàng triệu người** phải trả về trong vài mili giây, mỗi lần có trận mới.
2. **Hai người bằng điểm** phải có thứ tự rõ ràng, giống nhau dù hỏi theo cách nào.
3. **Game server gửi lại** cùng một kết quả (mạng chập chờn) thì không được cộng điểm hai lần.

## 1. Chạy thử

```bash
docker compose up --build -d
./scripts/smoke-test.sh          # 10 bước kiểm tra
open http://localhost:3010       # giao diện
```

Tab **Bảng xếp hạng**: đặt tên để tham gia, bấm "thắng nhỏ" hoặc "thắng lớn" để cộng điểm, thấy top 10 nháy sáng ở mọi tab trình duyệt đang mở. Tab **Phòng thí nghiệm**: tạo vài trăm nghìn trận giả, đo ba cách trả lời cùng câu hỏi, giả lập mất Redis rồi dựng lại.

## 2. Các thành phần

| Thành phần | Công nghệ | Vai trò |
|---|---|---|
| `web` | React 19 + Vite, nginx | Giao diện; nginx chuyển `/api` vào API, giữ luồng SSE mở |
| `api` ×2 | Rust (axum, tokio) | Nhận kết quả trận, tính hạng, đẩy top 10 trực tiếp qua SSE |
| `redis` | Redis 7, sorted set | Bảng xếp hạng đang chạy, tra hạng O(log n) |
| `postgres` | PostgreSQL 17 | Sổ ghi mọi trận; nguồn sự thật để dựng lại Redis |

```mermaid
flowchart LR
  P[Người chơi<br/>trình duyệt] -->|HTTP + SSE| W[web<br/>nginx]
  G[Game server] -->|POST /api/matches| W
  W --> A1[api #1<br/>Rust]
  W --> A2[api #2<br/>Rust]
  A1 & A2 -->|INSERT trận| PG[(PostgreSQL<br/>matches, players)]
  A1 & A2 -->|Lua: cộng điểm + ZADD| R[(Redis<br/>sorted set lb:2026-12)]
  R -.->|PUBLISH lb:changed| A1 & A2
  A1 & A2 -.->|SSE top 10| P
```

## 3. Vì sao sorted set

Cách ngây thơ là lưu điểm trong PostgreSQL rồi `SELECT ... ORDER BY points DESC`. Với top 10 thì còn tạm, nhưng "tôi đứng thứ mấy" buộc database đếm mọi người có điểm cao hơn mình, mỗi lần hỏi. Đo trên 92 nghìn người chơi, 500 nghìn trận: khoảng **217 ms** mỗi lần hỏi hạng.

Redis sorted set giữ các thành viên đã sắp theo điểm (bên trong là skip list kèm bảng băm). Ba lệnh làm gần hết việc:

| Việc | Lệnh | Độ phức tạp |
|---|---|---|
| Cộng điểm | `ZADD lb:2026-12 <score> <player>` | O(log n) |
| Top N | `ZREVRANGE lb:2026-12 0 N-1 WITHSCORES` | O(log n + N) |
| Hạng của tôi | `ZREVRANK lb:2026-12 <player>` | O(log n) |

Cùng dữ liệu đó, hỏi hạng trong Redis mất khoảng **34 µs**.

```mermaid
flowchart TB
  subgraph SL[Skip list: mỗi tầng trên bỏ bớt phần tử]
    direction LR
    L3["tầng 3: 9000 ─────────────── 4200"]
    L2["tầng 2: 9000 ───── 7100 ───── 4200"]
    L1["tầng 1: 9000 → 8800 → 7100 → 5600 → 4200"]
  end
  Q[Tìm điểm 5600] --> L3 --> L2 --> L1
  N[Mỗi bước nhảy ghi số phần tử bỏ qua,<br/>cộng dồn lại là ra hạng] -.-> L1
```

## 4. Điểm số: gộp điểm và thời gian vào một số

Sorted set chỉ có một điểm cho mỗi thành viên. Muốn "bằng điểm thì ai đạt trước đứng trên", ta nhét cả hai vào một số:

```
score = points × 100 000 000 + (99 999 999 − ticks)
ticks = số phần mười giây tính từ đầu tháng (tháng 31 ngày có tối đa 26,8 triệu, dưới 10^8)
```

Đạt điểm càng sớm, `ticks` càng nhỏ, phần đuôi càng lớn, nên đứng trên. Lấy lại điểm thật: `score / 100 000 000` làm tròn xuống.

Giới hạn: Redis lưu score kiểu số thực 64 bit, chính xác tuyệt đối tới 2^53 ≈ 9 × 10^15. Vậy `points` phải dưới khoảng 90 triệu mỗi tháng. Mỗi trận tối đa 1 000 điểm nên còn rất xa giới hạn.

```mermaid
flowchart LR
  P["points = 1800"] --> S["score = 1800 × 10^8<br/>+ (10^8 − 1 − ticks)"]
  T["thắng lúc ngày 3, 14:05<br/>ticks = 2 235 000"] --> S
  S --> V["180 097 764 999"]
  V -->|"÷ 10^8, làm tròn xuống"| P2["1800 điểm"]
```

## 5. Một trận thắng đi qua những đâu

```mermaid
sequenceDiagram
  participant G as Game server
  participant A as api (Rust)
  participant PG as PostgreSQL
  participant R as Redis
  participant B as Trình duyệt khác
  G->>A: POST /api/matches (match_id, player, points)
  A->>PG: INSERT matches ... ON CONFLICT (match_id) DO NOTHING
  alt match_id đã có (gửi lại)
    PG-->>A: không có dòng nào
    A-->>G: duplicate true, hạng hiện tại
  else trận mới
    PG-->>A: thời điểm ghi nhận
    A->>R: EVALSHA win (HINCRBY pts, ZADD, ZREVRANK)
    R-->>A: tổng điểm, hạng
    A->>R: PUBLISH lb:changed
    A-->>G: điểm, hạng
    R-->>A: tin nhắn trên kênh lb:changed
    A-->>B: SSE event top (tối đa 4 lần mỗi giây)
  end
```

Ba quyết định đáng chú ý:

- **Ghi PostgreSQL trước, Redis sau.** Khóa chính `match_id` chặn trận gửi lại: chỉ trận mới mới chạm vào bảng xếp hạng. Nếu Redis lỗi giữa chừng, trận vẫn nằm trong sổ và lần dựng lại sau sẽ có nó.
- **Một script Lua cho cả việc cộng điểm.** `HINCRBY` tổng điểm, tính score mới, `ZADD`, rồi `ZREVRANK`, chạy liền một mạch trong Redis. Hai trận của cùng một người đến cùng lúc ở hai API khác nhau vẫn cộng đúng.
- **Đẩy trực tiếp qua Pub/Sub + SSE.** Mỗi API đăng ký kênh `lb:changed`. Khi có tin, nó lấy top 10 rồi gửi cho các trình duyệt đang nối vào chính nó. Gộp tối đa 4 lần mỗi giây để 1 000 trận/giây không thành 1 000 lần gửi.

## 6. Theo tháng, và bảng cũ

Mỗi tháng một khóa: `lb:2026-12`, `lb:2027-01`… Sang tháng mới không cần "xóa bảng": trận mới tự rơi vào khóa mới. Khóa cũ có `EXPIRE` 100 ngày để Redis tự dọn. Muốn xem tháng cũ hơn nữa, dựng lại từ PostgreSQL bằng nút "Dựng lại" (`?month=2026-08`).

## 7. Khi một sorted set không đủ: chia mảnh

Một sorted set nằm trọn trong một Redis. Với 92 nghìn người, nó chiếm **8,9 MB**. Ước lượng thẳng: 25 triệu người chơi mỗi tháng thì cỡ 2,4 GB, vẫn vừa một máy, và số lệnh mỗi giây mới là thứ hết trước.

Khi cần chia, có hai cách:

```mermaid
flowchart TB
  subgraph A[Chia theo khoảng điểm]
    direction LR
    A1["mảnh 0–999"] --- A2["mảnh 1000–4999"] --- A3["mảnh ≥ 5000"]
  end
  subgraph B[Chia theo băm id người chơi: repo này dùng]
    direction LR
    B1["lbs:m:0"] --- B2["lbs:m:1"] --- B3["lbs:m:2"] --- B4["lbs:m:3"]
  end
  A -.- AN["Hạng = hạng trong mảnh + tổng số người ở các mảnh cao hơn.<br/>Người lên điểm phải chuyển mảnh."]
  B -.- BN["Ghi rải đều, người không bao giờ chuyển mảnh.<br/>Top 10 = gộp top 10 của từng mảnh.<br/>Hạng = đếm người điểm cao hơn ở MỌI mảnh."]
```

Repo dựng sẵn cả hai bố cục, chạy song song: `lb:{tháng}` (một set) và `lbs:{tháng}:{0..3}` (bốn mảnh). Trong một Redis thì bốn mảnh chỉ để học, nhưng code đọc/gộp y như khi mỗi mảnh ở một máy:

- **Top 10:** lấy top 10 của từng mảnh (`ZREVRANGE`), gộp lại, cắt còn 10. Bằng điểm thì xếp theo cùng luật Redis dùng (so tên thành viên), nên kết quả khớp hệt bố cục một set.
- **Hạng:** `ZCOUNT (score +inf` ở từng mảnh để đếm người cao điểm hơn, cộng thêm những người bằng score mà xếp trên.

Smoke test và phòng thí nghiệm đều so hai bố cục: cùng top 10, cùng hạng.

## 8. Khi Redis mất dữ liệu

Redis bật AOF nên khởi động lại không mất bảng. Nhưng nếu mất hẳn (đĩa hỏng, ai đó `FLUSHALL`), PostgreSQL vẫn đủ để dựng lại:

```mermaid
flowchart LR
  PG[(matches)] -->|"SELECT player, sum(points), max(played_at)<br/>GROUP BY player"| A[api]
  A -->|ZADD vào lb:m:rebuild| R1[(khóa tạm)]
  R1 -->|RENAME → lb:m| R2[(bảng thật)]
```

Dựng vào khóa tạm rồi `RENAME` một phát, nên người đang xem không bao giờ thấy bảng trống một nửa.

Phòng thí nghiệm có nút "Giả lập mất Redis": xóa bảng, rồi một người thắng 10 điểm liền đứng **hạng 1** vì bảng chỉ còn mình họ. Bấm "Dựng lại": người đó quay về đúng 93 960 điểm, **hạng 2**, mất 1,5 giây cho 92 nghìn người.

## 9. Số đo khi chạy

Chạy trực tiếp (không Docker) trên sandbox: PostgreSQL 16, Redis 7, hai bản API Rust bản release, 100 000 người chơi được tạo, 500 000 trận (phân bố lệch: ít người thắng rất nhiều).

| Việc | Kết quả |
|---|---|
| Ghi 500 nghìn trận vào PostgreSQL | 6,7 s |
| Dựng Redis từ PostgreSQL (92 328 người có điểm) | SQL 581 ms, tổng 1,56 s |
| Kích thước 1 sorted set / tổng Redis | 8,9 MB / 32,4 MB |
| Bốn mảnh | 23 055 · 23 115 · 23 055 · 23 103 người |

Thời gian trả lời (trung vị 30 lần, tính trong API):

| Câu hỏi | 1 sorted set | 4 mảnh, gộp | PostgreSQL GROUP BY |
|---|---|---|---|
| Top 10 | 87 µs | 121 µs | 213 ms |
| Hạng của một người | 34 µs | 88 µs | 217 ms |

Cả ba cách cho cùng kết quả (người được hỏi đứng hạng 46 165 ở cả Redis lẫn PostgreSQL).

Tải ghi: 3 000 trận thắng qua hai bản API, 32 luồng song song: **1 707 trận/giây**, p50 16,3 ms, p99 52 ms. Mỗi trận gồm một `INSERT` PostgreSQL và một script Redis; phần chậm là PostgreSQL.

## 10. Kubernetes

```bash
kind create cluster
docker compose build
kind load docker-image sd-v2-ch10-api:latest sd-v2-ch10-web:latest
kubectl apply -k .
kubectl -n sd-v2-ch10 get pods -w
# giao diện: http://<node-ip>:30310
```

```mermaid
flowchart TB
  subgraph ns[namespace sd-v2-ch10]
    WEB[Deployment web<br/>NodePort 30310] --> API[Deployment api<br/>2–10 bản, HPA theo CPU]
    API --> RS[(StatefulSet redis<br/>AOF, PVC 2Gi)]
    API --> PS[(StatefulSet postgres<br/>PVC 2Gi)]
  end
```

- API không giữ trạng thái nên HPA tăng giảm thoải mái. Giảm chậm (1 bản mỗi phút) vì mỗi lần bớt bản là cắt luồng SSE đang mở; trình duyệt tự nối lại.
- Redis đặt `maxmemory-policy noeviction`: hết bộ nhớ thì từ chối ghi chứ không lặng lẽ đẩy người chơi ra khỏi bảng.

## 11. Bài thực hành

1. **Thứ tự khi bằng điểm.** Tạo hai người, cho cả hai thắng đúng 900 + 900, người kia sau vài giây. Xem ai đứng trên, rồi tính tay `score` của mỗi người bằng công thức ở mục 4.
2. **Gửi lại.** `curl` hai lần cùng `match_id`. Lần hai trả `duplicate: true`, điểm giữ nguyên. Xóa `ON CONFLICT DO NOTHING` trong code xem chuyện gì xảy ra.
3. **Trực tiếp ở nhiều nơi.** Mở hai tab. Thắng ở tab này, tab kia nháy. Dừng một bản API (`docker stop sd-v2-ch10-api-1`); tab đang nối vào bản đó tự nối lại, nginx đưa nó sang bản còn lại.
4. **Đo ba cách.** Phòng thí nghiệm, tạo 50 nghìn rồi 200 nghìn người. Cột PostgreSQL tăng theo số người, cột Redis gần như đứng yên.
5. **Mất Redis.** Bấm "Giả lập mất Redis", thắng một trận, thấy mình hạng 1. Bấm "Dựng lại", thấy hạng thật.
6. **Bố cục mảnh.** Đọc `board.rs::rank_sharded`. Vì sao phải đếm cả người *bằng score* ở mảnh khác? Thử bỏ đoạn đó rồi chạy smoke test.
7. **Gộp sự kiện.** Đổi khoảng gộp 250 ms trong `fan_out` thành 0, bắn 2 000 trận, đếm số event một trình duyệt nhận được.
8. **Tháng mới.** Gọi `/api/top?month=2026-11`. Tạo dữ liệu cho tháng đó (`/api/lab/seed` với `month`) rồi so.
9. **Giới hạn 2^53.** Với `TIME_SPAN` = 10^8, một người được bao nhiêu điểm trong tháng trước khi score mất chính xác? Viết thêm một test trong `score.rs` chứng minh con số đó.

## 12. Phát triển không dùng Docker

```bash
# PostgreSQL và Redis chạy sẵn trên máy
cd server
DATABASE_URL=postgresql://postgres@127.0.0.1:5432/dinhbang REDIS_URL=redis://127.0.0.1:6379 cargo run --release
cd ../web && npm install && npm run dev     # http://localhost:5173, /api chuyển tới :8080
```

API tự tạo bảng khi khởi động (có khóa `pg_advisory_xact_lock` để hai bản khởi động cùng lúc không đụng nhau).

## 13. Đã kiểm tra những gì

- Chạy trực tiếp: PostgreSQL 16, Redis 7, hai bản API Rust, giao diện build ra và phục vụ qua nginx 1.24 có SSE. Smoke test **10/10**.
- `cargo test`: 4 test cho công thức score đều qua.
- Hai bản API khởi động cùng lúc trên database trống: không lỗi (đã thử hai lần).
- Gửi lại trận, điểm quá giới hạn, người chơi không tồn tại, bằng điểm, top 10 hai bố cục, xóa rồi dựng lại Redis: đều đúng.
- Manifest Kubernetes qua kiểm tra schema 1.33; `docker compose config` hợp lệ.

**Chưa kiểm tra:** build image Docker và `docker compose up` (sandbox không tải được image từ Docker Hub), chạy trên cụm Kubernetes thật, và mở giao diện bằng trình duyệt thật.

## 14. Giới hạn cố ý

- Một Redis, không replica hay Sentinel. Bản thật cần ít nhất một replica để chuyển đổi khi lỗi.
- Không xác thực: ai gọi được `/api/matches` cũng cộng được điểm. Bản thật chỉ cho game server (có khóa hoặc mTLS) gọi, không cho trình duyệt.
- Chia mảnh chạy trong cùng một Redis, chỉ để minh họa cách gộp.
- Bảng chỉ theo tháng; không có bảng theo bạn bè hay theo khu vực.

## 15. Câu hỏi tự kiểm tra

1. Vì sao "hạng của tôi" trong PostgreSQL chậm dần theo số người, còn trong sorted set thì không?
2. Nếu đổi thứ tự, ghi Redis trước rồi mới ghi PostgreSQL, chuyện gì xảy ra khi PostgreSQL lỗi?
3. Có 50 triệu người chơi mỗi tháng. Ước lượng bộ nhớ cho sorted set, và bạn chia mảnh theo khoảng điểm hay theo băm id? Vì sao?
4. Top 10 cần cập nhật trực tiếp, nhưng "hạng của tôi" thì không. Thiết kế nào để 100 nghìn người đang xem không làm sập Redis?
5. Khi chia theo băm, tìm hạng của một người tốn bao nhiêu lệnh Redis? Khi chia theo khoảng điểm thì sao?
