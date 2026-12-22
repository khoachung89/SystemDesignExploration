# Chương 11 · News feed

> Tập 1, chương 11. Code, giải thích và sơ đồ ở đây đều do repo này tự viết; không chép nội dung sách.
> Xem sơ đồ phóng to được: mở [`diagrams.html`](./diagrams.html) trong trình duyệt.

## 1. Bài toán

Người dùng đăng bài, theo dõi người khác, và mở app là thấy danh sách bài mới nhất của những người mình theo dõi (news feed). Hai thao tác chính:

- **Đăng bài**: lưu bài, rồi làm sao để nó xuất hiện trong feed của người theo dõi.
- **Đọc feed**: trả về 20 bài mới nhất, đủ nhanh để cuộn mượt, có phân trang.

Cái khó không nằm ở việc lưu bài mà ở **lúc nào ghép bài vào feed**: lúc tác giả đăng (đẩy, *fan-out on write*) hay lúc người đọc mở app (kéo, *fan-out on read*). Mỗi cách rẻ ở một đầu và đắt ở đầu kia. Project này chạy được cả ba chế độ để đo trực tiếp:

| Chế độ | Đăng bài | Đọc feed | Điểm yếu |
|---|---|---|---|
| `push` | chép id bài vào feed của từng người theo dõi | đọc 1 danh sách có sẵn | người có 20.000 người theo dõi đăng 1 bài là 20.000 lần ghi |
| `pull` | chỉ lưu bài | đi lấy bài mới của từng người mình theo dõi rồi trộn | theo dõi 500 người là 500 lần đọc mỗi lần mở app |
| `hybrid` | đẩy cho người thường, **không** đẩy cho người nổi tiếng | đọc danh sách có sẵn + kéo riêng vài người nổi tiếng | phải chọn ngưỡng “nổi tiếng” |

## 2. Ước lượng nhanh

Giả sử 10 triệu người dùng hoạt động mỗi ngày, mỗi người đọc feed 10 lần và đăng 1 bài, trung bình theo dõi 200 người.

- Đọc feed: 10 triệu × 10 / 86.400 ≈ **1.200 lần/giây**, giờ cao điểm gấp 3–5 lần.
- Đăng bài: 10 triệu / 86.400 ≈ **120 bài/giây**.
- Nếu đẩy hết: 120 × 200 ≈ **24.000 lần ghi vào feed mỗi giây** (chỉ là id, mỗi lần vài chục byte).
- Feed trong cache: giữ 200 id × ~20 byte ≈ 4 KB mỗi người → 10 triệu người ≈ **40 GB** Redis. Vì vậy chỉ giữ feed của người **đang hoạt động**, feed nào lâu không đọc thì hết hạn.

Kết luận: đọc nhiều hơn ghi khoảng 10 lần, nên đáng bỏ công lúc ghi để lúc đọc nhẹ, trừ khi một lần ghi biến thành hàng chục nghìn lần ghi.

## 3. Kiến trúc

```mermaid
flowchart LR
  U[Trình duyệt<br/>React] --> LB[nginx<br/>phục vụ UI + cân bằng tải]
  LB --> A1[Feed API #1<br/>FastAPI]
  LB --> A2[Feed API #2<br/>FastAPI]
  A1 & A2 -->|bài, người dùng,<br/>quan hệ theo dõi| PG[(PostgreSQL<br/>nguồn sự thật)]
  A1 & A2 -->|feed, cache bài,<br/>bộ đếm| R[(Redis<br/>cache + hàng đợi)]
  A1 & A2 -->|XADD job fanout| Q[[Redis Stream<br/>fanout:jobs]]
  Q --> W1[Fanout worker #1]
  Q --> W2[Fanout worker #2]
  W1 & W2 -->|ai theo dõi tác giả?| PG
  W1 & W2 -->|thêm id bài vào feed| R
```

- **nginx**: phục vụ giao diện, chia request `/api` đều cho các replica API (xem header `x-served-by`).
- **Feed API** (Python/FastAPI, không giữ trạng thái): middleware gắn `x-request-id`, đo `server-timing`, kiểm tra token, giới hạn số bài đăng mỗi người.
- **PostgreSQL**: lưu thật mọi thứ: người dùng, quan hệ theo dõi (đồ thị), bài, lượt thích. Mất Redis thì vẫn dựng lại được.
- **Redis**: feed đã ghép sẵn, danh sách bài gần đây của từng tác giả, cache nội dung bài và người dùng, bộ đếm, và hàng đợi job fanout (Stream + consumer group).
- **Fanout worker**: cùng image với API, chạy lệnh khác. Đọc job, tra danh sách người theo dõi, chép id bài vào feed của họ.

## 4. Đăng một bài

```mermaid
sequenceDiagram
  autonumber
  participant B as Bình
  participant API as Feed API
  participant PG as PostgreSQL
  participant R as Redis
  participant W as Fanout worker
  B->>API: POST /api/posts (token)
  API->>API: kiểm tra token, ≤ 5 bài / 10 giây
  API->>PG: INSERT posts → id 511
  API->>R: post:511 (cache nội dung), authored:2, feed:2
  API->>R: XADD fanout:jobs {post 511, author 2}
  API-->>B: 201 {id: 511}  (không chờ fanout)
  W->>R: XREADGROUP
  W->>R: số người theo dõi của Bình? (fc:2)
  alt người thường hoặc chế độ push
    W->>PG: danh sách người theo dõi, cắt thành job 1.000 người
    W->>R: mỗi người: nếu feed:&lt;id&gt; đang có thì ZADD 511
  else người nổi tiếng (hybrid) hoặc chế độ pull
    W->>R: ghi log “bỏ qua”, người đọc sẽ tự kéo
  end
```

Ba điểm đáng chú ý:

1. **API trả lời ngay** sau khi lưu bài và đẩy job vào hàng đợi. Fanout cho 20.000 người mất vài trăm mili giây, người đăng không phải chờ.
2. **Chỉ ghi vào feed đang có trong cache.** Script Lua `ADD_IF_EXISTS` kiểm tra `EXISTS feed:<id>` trước khi `ZADD`. Người lâu không mở app không có feed trong cache, nên không tốn công ghi cho họ; khi họ quay lại, feed được dựng lại từ PostgreSQL (mục 6). Đây là cách cắt chi phí fanout lớn nhất trong thực tế.
3. **Người nổi tiếng được chia nhỏ.** Bài của người có 20.005 người theo dõi thành 21 job (mỗi job 1.000 người) trong cùng Stream, nên nhiều worker cùng làm. Thêm worker là fanout nhanh hơn.

## 5. Đọc feed

```mermaid
flowchart TB
  S([GET /api/feed]) --> F[Danh sách người mình theo dõi<br/>+ chính mình, kèm số người theo dõi]
  F --> SPLIT{Theo chế độ:<br/>ai được đẩy, ai phải kéo?}
  SPLIT -->|được đẩy| C{feed:&lt;me&gt;<br/>có trong cache?}
  C -->|có| Z[ZREVRANGEBYSCORE feed:&lt;me&gt;]
  C -->|không| RB[Dựng lại từ PostgreSQL<br/>rồi lưu vào cache]
  RB --> Z
  SPLIT -->|phải kéo| P[ZREVRANGEBYSCORE authored:&lt;tác giả&gt;<br/>cho từng người, trong 1 pipeline]
  Z & P --> M[Trộn các danh sách đã sắp xếp,<br/>bỏ trùng, lấy 20 bài]
  M --> H[Lấy nội dung: post:&lt;id&gt; và user:&lt;id&gt;<br/>từ Redis, thiếu thì đọc PostgreSQL]
  H --> OUT([20 bài + con trỏ trang sau])
```

- Feed trong Redis chỉ chứa **id bài và thời điểm** (ZSET, score = mili giây). Nội dung bài và tên tác giả nằm ở cache riêng. Sửa bài hay đổi tên chỉ cần sửa 1 chỗ, không phải sửa trong hàng nghìn feed.
- Mỗi lần đọc trả về `debug` để thấy thời gian từng bước: đọc feed có sẵn, kéo, lấy nội dung. Giao diện vẽ thành thanh.
- **Phân trang bằng con trỏ** `ms:id` chứ không bằng số trang. Bài mới chen vào đầu feed không làm trang sau bị lặp hay mất bài. Hai bài cùng mili giây được phân biệt bằng id.

## 6. Cache có hai tầng, và dấu “đã dựng”

| Key | Kiểu | Nội dung | Hết hạn |
|---|---|---|---|
| `feed:<uid>` | ZSET | id bài trong feed của uid, tối đa `feed_len` (200) | 3 ngày không đọc |
| `authored:<uid>` | ZSET | id bài gần đây của chính uid (để kéo) | không |
| `post:<id>` | HASH | tác giả, nội dung, thời điểm, số thích | 1 ngày |
| `user:<id>` | HASH | tên, handle, màu | 1 ngày |
| `fc:<uid>` / `fg:<uid>` | string / SET | số người theo dõi / danh sách đang theo dõi | 1 giờ |
| `fanout:jobs` | STREAM | job fanout, consumer group `fanout` | cắt ở 100.000 |

Mỗi ZSET có thêm một phần tử canh gác `-` với score 0. Nó phân biệt hai trường hợp “feed rỗng thật” và “feed chưa được dựng”. Script fanout chỉ ghi vào feed đã có phần tử canh gác, nên một feed không bao giờ bị dựng dở chỉ với vài bài mới nhất. Khi cắt bớt (`ZREMRANGEBYRANK key 1 -(len+2)`), phần tử canh gác ở hạng 0 được giữ lại.

Redis chạy với `maxmemory-policy volatile-lru`: hết bộ nhớ thì bỏ các key có hạn dùng (feed, cache bài) ít dùng nhất. Stream và danh sách `authored` không có hạn nên không bị bỏ. Feed bị bỏ thì lần đọc sau dựng lại, không mất dữ liệu.

## 7. Đo thật: push, pull, hybrid

Đo trên máy phát triển (PostgreSQL 16, Redis 7, 2 API, 2 worker × 4 luồng), dữ liệu mẫu: 20.000 bot cùng theo dõi “Sao Hạng A”, 5.000 bot đang hoạt động (có feed trong cache), Mai theo dõi 505 người.

| Chế độ | Sao đăng 1 bài | 300 bot đọc feed (p50 / p95) | Mai đọc feed (p50) |
|---|---|---|---|
| push | ghi 5.000 feed, 21 job, ~200 ms | 1,9 / 2,6 ms | ~10 ms |
| hybrid | 0 lần ghi, bỏ qua ngay | 2,4 / 2,9 ms (kéo thêm 1 người) | ~10 ms |
| pull | 0 lần ghi | 2,5 / 3,5 ms (kéo 2 người) | **~25 ms** (kéo 506 người) |

Khi cho cả 20.000 bot hoạt động, chế độ push ghi đúng 20.000 feed trong khoảng 220 ms với chunk 200 người (101 job).

Đọc từ bảng:

- Với người nổi tiếng, **push** tốn công ghi tỉ lệ với số người theo dõi đang hoạt động; **hybrid** không tốn gì, đổi lại mỗi người đọc phải kéo thêm 1 danh sách (gần như miễn phí).
- Với người theo dõi nhiều, **pull** chậm hơn rõ (25 ms so với 10 ms) và tăng theo số người theo dõi. Ở quy mô thật, thêm mạng giữa các máy thì chênh lệch còn lớn hơn.
- **Hybrid** lấy phần tốt của cả hai: đọc gần nhanh như push, ghi không bùng nổ.

Con số của bạn sẽ khác; giao diện có nút đo để tự chạy.

## 8. Theo dõi và bỏ theo dõi

- **Theo dõi**: nếu người kia được đẩy (không phải người nổi tiếng trong chế độ hybrid), các bài gần đây của họ được chép ngay vào feed của bạn, nên bạn thấy bài cũ của họ chứ không phải chờ bài mới.
- **Bỏ theo dõi**: xoá các id bài của người đó khỏi feed của bạn (`ZREM`), và xoá cache `fg:<uid>`, `fc:<target>` để lần sau đọc lại số đúng.
- **Đổi chế độ hoặc ngưỡng**: ai được đẩy, ai phải kéo đã thay đổi, nên mọi feed trong cache bị xoá và dựng lại khi được đọc.

## 9. Middleware ở tầng web

- **Xác thực**: `POST /api/login {user_id}` trả token dạng `uid.chữ_ký` (HMAC-SHA256 với `TOKEN_SECRET`). Đây là bản demo, không có mật khẩu; thật thì dùng OAuth/OIDC và JWT có hạn dùng.
- **Giới hạn tốc độ đăng bài**: tối đa 5 bài / 10 giây mỗi người (`INCR` trên key theo cửa sổ thời gian), quá thì 429. Chống spam và chống một người làm ngập hàng đợi fanout.
- **Gắn nhãn request**: `x-request-id`, `server-timing`, `x-served-by` giúp lần theo một request qua nhiều replica.

## 10. Không làm hai lần khi worker chết

Worker đọc job bằng `XREADGROUP`; job chưa `XACK` thì nằm trong danh sách chờ. Worker khác dùng `XAUTOCLAIM` nhận lại job bị bỏ quá 30 giây. Làm lại một job không gây sai vì:

- `ZADD` cùng id bài hai lần không đổi feed.
- Mỗi job đánh dấu xong bằng `SADD fo:<post>:done <lo>`; chỉ lần đầu (SADD trả 1) mới cộng vào số đếm, nên log không bị đếm đôi.

Đã thử: giết worker bằng `kill -9` ngay khi người nổi tiếng đăng bài (101 job). Sau khoảng 30 giây worker còn lại nhận lại phần dở, kết quả đúng 20.000 lần ghi, 101 job, không feed nào thiếu bài.

## 11. Mô hình dữ liệu

```mermaid
erDiagram
  users ||--o{ posts : "viết"
  users ||--o{ follows : "theo dõi (follower)"
  users ||--o{ follows : "được theo dõi (followee)"
  posts ||--o{ likes : "được thích"
  users ||--o{ likes : "thích"
  users { bigint id PK
          text name
          text handle UK
          boolean is_bot }
  follows { bigint follower PK
            bigint followee PK
            timestamptz created_at }
  posts { bigserial id PK
          bigint author_id FK
          text body
          int like_count
          timestamptz created_at }
  likes { bigint post_id PK
          bigint user_id PK }
```

- Chỉ mục `follows (followee, follower)` phục vụ câu hỏi của fanout: “ai theo dõi X”, đọc theo từng khoảng id.
- Chỉ mục `posts (author_id, created_at DESC, id DESC)` phục vụ việc dựng lại feed và kéo bài.
- `like_count` lưu sẵn trong `posts` để không phải `COUNT(*)` mỗi lần hiện bài. Bảng `likes` có khoá chính `(post_id, user_id)` nên thích hai lần vẫn tính một.
- Ở quy mô lớn, đồ thị theo dõi thường được tách ra kho riêng (hoặc chia shard theo `followee`), và bảng `posts` chia shard theo tác giả. Project này giữ chung một PostgreSQL cho dễ chạy.

## 12. Trên Kubernetes

```mermaid
flowchart LR
  ING[Ingress<br/>feed.localtest.me] --> WEB[web ×2<br/>nginx]
  WEB --> SVC[Service api]
  SVC --> API[api ×2–8<br/>HPA theo CPU]
  API --> PG[(postgres<br/>StatefulSet)]
  API --> RD[(redis<br/>StatefulSet, maxmemory 200 MB)]
  FO[fanout ×2–10<br/>HPA theo CPU] --> RD
  FO --> PG
```

- `api` và `fanout` dùng chung image `sd-ch11/feed:dev`, khác lệnh chạy, scale riêng. Ngày có người nổi tiếng hoạt động mạnh, chỉ cần thêm `fanout`.
- Tên pod được đưa vào `INSTANCE` / `WORKER_NAME`, nên `x-served-by` và tên consumer trong Stream là tên pod.
- Secret `db` chứa chuỗi kết nối và `TOKEN_SECRET`; đổi giá trị trước khi dùng thật.

## 13. Cấu trúc thư mục

```
ch11-news-feed/
├── docker-compose.yml
├── kustomization.yaml, k8s/           namespace, postgres + redis, api/fanout/web + HPA + Ingress
├── feedsvc/                           Python 3.13, một image cho cả API và worker
│   ├── feed/logic.py                  quyết định thuần: đẩy hay kéo, trộn, con trỏ, token, chia job
│   ├── feed/store.py                  Redis: feed, authored, cache, script Lua ADD_IF_EXISTS
│   ├── feed/service.py                đăng bài, đọc feed, theo dõi, thích, làm ấm feed bot
│   ├── feed/worker.py                 fanout worker (Stream + consumer group)
│   ├── feed/api.py                    FastAPI + middleware
│   ├── feed/db.py                     schema + dữ liệu mẫu
│   └── tests/test_logic.py
├── web/                               React + Vite, nginx cân bằng tải /api
└── scripts/smoke-test.sh
```

## 14. Chạy bằng Docker

```bash
docker compose up --build -d
./scripts/smoke-test.sh          # 13 bước kiểm tra
# mở http://localhost:3000
docker compose up -d --scale fanout=4   # thêm worker
```

Lần đầu API tạo 20.000 bot (`SEED_BOTS`) và làm ấm 5.000 feed (`WARM_BOTS`), mất vài giây.

## 15. Chạy trên Kubernetes (kind)

```bash
kind create cluster --name sd
docker build -t sd-ch11/feed:dev feedsvc && docker build -t sd-ch11/web:dev web
kind load docker-image sd-ch11/feed:dev sd-ch11/web:dev --name sd
kubectl apply -k .
kubectl -n sd-ch11 rollout status deploy/api
kubectl -n sd-ch11 port-forward svc/web 3000:80
BASE=http://localhost:3000 ./scripts/smoke-test.sh
```

## 16. Bài thực hành

1. Đặt chế độ `push`, bấm “Người nổi tiếng đăng 1 bài”. Ghi lại số lần ghi và thời gian. Bấm “Cho cả 20.000 bot hoạt động” rồi đăng lại: thời gian tăng thế nào?
2. Cùng thao tác ở chế độ `hybrid`. Vì sao số lần ghi là 0 mà An vẫn thấy bài?
3. Chọn Mai, đọc feed ở `push` rồi ở `pull`. Thanh “kéo bài” dài ra bao nhiêu? Mai theo dõi bao nhiêu người?
4. Hạ ngưỡng người nổi tiếng xuống 3 (mọi người có ≥ 3 người theo dõi đều thành “nổi tiếng”). Hybrid lúc này giống chế độ nào?
5. Đổi “Người theo dõi mỗi job” thành 100 rồi 5.000, đo lại thời gian fanout ở `push`. Chạy `docker compose up -d --scale fanout=4` rồi đo lần nữa.
6. Bấm “Xoá mọi feed trong cache”, rồi đọc feed của An: `debug.rebuilt` cho biết gì? Lần đọc thứ hai thì sao?
7. Đăng 6 bài liên tục bằng một người. Bài thứ 6 bị gì, và vì sao giới hạn này bảo vệ cả hàng đợi fanout?
8. Trong lúc người nổi tiếng đăng bài ở `push` với 20.000 bot hoạt động, giết một worker (`docker compose kill fanout`… hoặc `kill -9`). Bài có tới đủ feed không? Mất bao lâu?
9. Mở DevTools, xem header `x-served-by` và `server-timing` của các request `/api`.

## 17. Phát triển không dùng Docker

```bash
# PostgreSQL (user/db/password: feed, mã hoá UTF8) và Redis đang chạy ở máy
cd feedsvc && python -m venv .venv && . .venv/bin/activate && pip install -r requirements.txt
export DATABASE_URL=postgresql://feed:feed@localhost:5432/feed REDIS_URL=redis://localhost:6379
python -m feed.worker &                       # worker
uvicorn feed.api:app --port 8000             # API
pytest -q                                     # kiểm thử phần logic
cd ../web && npm ci && npm run dev            # UI ở http://localhost:5173
```

## 18. Giới hạn cố ý của project

- Không có ảnh/video trong bài (thật thì lưu ở object storage + CDN, bài chỉ giữ đường dẫn).
- Không xếp hạng: feed theo thời gian. Feed thật thường xếp theo mức liên quan, là một tầng nữa đặt sau bước trộn.
- Đăng nhập là bản demo (chọn người dùng, không mật khẩu).
- Một Redis và một PostgreSQL. Với Redis Cluster, script `ADD_IF_EXISTS` vẫn dùng được vì mỗi lần gọi chỉ chạm một key.
- Danh sách người theo dõi đọc thẳng từ PostgreSQL mỗi job; ở quy mô lớn sẽ có cache đồ thị riêng.

## 19. Câu hỏi tự kiểm tra

1. Vì sao feed chỉ lưu id bài chứ không lưu cả nội dung?
2. Fanout chỉ ghi vào feed “đang có trong cache”. Điều gì xảy ra với người không mở app một tuần rồi mở lại?
3. Phần tử canh gác `-` giải quyết vấn đề gì? Nếu bỏ nó đi thì feed có thể sai ra sao?
4. Vì sao con trỏ phân trang là `ms:id` mà không phải số trang?
5. Chọn ngưỡng người nổi tiếng thế nào? Thấp quá hoặc cao quá thì sao?
6. Một job fanout bị làm hai lần. Feed có sai không? Số đếm có sai không? Vì sao?
7. Đổi chế độ từ `pull` sang `push` mà không xoá cache feed thì người đọc thấy thiếu những bài nào?
8. Nếu Redis mất toàn bộ dữ liệu, hệ thống hồi phục thế nào, và lần đọc đầu tiên của mỗi người tốn gì?
