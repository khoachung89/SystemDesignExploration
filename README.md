# System Design Exploration

Mỗi chủ đề trong bộ sách *System Design Interview* của **Alex Xu** được hiện thực thành một dự án mẫu **chạy được**: có UI, load balancer, backend, database, cache, hàng đợi… tuỳ chủ đề, kèm Docker Compose, manifest Kubernetes khi hợp lý, và tài liệu tiếng Việt có sơ đồ.

> **Về bản quyền:** repo này không chứa nội dung của sách. Mã nguồn, giải thích và sơ đồ đều tự viết, chỉ dựa trên tên chủ đề của từng chương. Muốn học bài bản, hãy mua sách gốc:
> *System Design Interview – An Insider's Guide* (Vol. 1, 2) của Alex Xu (Vol. 2 viết cùng Sahn Lam), có trên Amazon và tại [ByteByteGo](https://bytebytego.com).

## Cách dùng

Mỗi thư mục chương độc lập:

```bash
cd vol1/ch01-scale-from-zero-to-millions
docker compose up --build -d
./scripts/smoke-test.sh
```

Đọc `README.md` trong từng chương (tiếng Việt). Mở `diagrams.html` trong trình duyệt để xem sơ đồ phóng to được.

Sinh lại `diagrams.html` sau khi sửa sơ đồ trong README:

```bash
python3 tools/build_diagrams_html.py vol1/<thư-mục-chương>/README.md
```

## Sổ tay và hoạt hình

[`book/index.html`](book/index.html) là cuốn sổ tay cô đọng cho cả 27 thiết kế: mỗi chương có một hoạt hình từng bước (cách nghĩ thông thường gãy ở đâu, dữ liệu đi qua ai, khi có sự cố thì sao) và phần cần nhớ. Tải repo về rồi mở bằng trình duyệt, không cần cài gì. Từng hoạt hình riêng nằm trong `book/anim/`.

Nội dung nằm ở `tools/book/scenes/`; sửa xong thì sinh lại:

```bash
node tools/book/build.js
```

## Mục lục

### Volume 1

| # | Chủ đề | Stack chính | Trạng thái |
|---|---|---|---|
| 1 | [Từ 0 đến hàng triệu người dùng](vol1/ch01-scale-from-zero-to-millions/) | React · nginx (LB + CDN) · Node.js/Fastify · Python worker · PostgreSQL primary/replica · Redis (cache, session, Streams) · Prometheus · K8s | ✅ Xong |
| 2 | [Ước lượng nhanh (back-of-the-envelope)](vol1/ch02-back-of-the-envelope-estimation/) | Next.js 16 (BFF proxy) · Python/FastAPI · PostgreSQL · Redis · đo độ trễ thực tế | ✅ Xong |
| 3 | Khung trả lời phỏng vấn system design | Chương về quy trình phỏng vấn, không có hệ thống để dựng nên không có project riêng | — |
| 4 | [Rate limiter](vol1/ch04-rate-limiter/) | Rust/axum gateway · Redis Lua (5 thuật toán) · React · nginx · Prometheus · K8s (HPA, ConfigMap nạp lại nóng) | ✅ Xong |
| 5 | [Băm nhất quán (consistent hashing)](vol1/ch05-consistent-hashing/) | Go (chỉ thư viện chuẩn) router + cache node · vòng băm, vnode, rendezvous · React · nginx · K8s (StatefulSet, headless Service) | ✅ Xong |
| 6 | [Key-value store phân tán (kiểu Dynamo)](vol1/ch06-key-value-store/) | Go (chỉ thư viện chuẩn) · quorum N/R/W, vector clock, gossip, hinted handoff, read repair, Merkle anti-entropy, LSM (WAL, SSTable, Bloom) · React · nginx · K8s (StatefulSet, PDB) | ✅ Xong |
| 7 | [Sinh ID duy nhất phân tán](vol1/ch07-unique-id-generator/) | Rust/axum · Snowflake (thuê worker ID qua Postgres, xử lý đồng hồ lùi), segment bộ đệm kép, ticket, UUID v4/v7 · PostgreSQL · React · nginx · K8s (Deployment, HPA) | ✅ Xong |
| 8 | [Rút gọn URL](vol1/ch08-url-shortener/) | Node.js/TS Fastify · counter + base62 có xáo trộn, băm có xử lý va chạm · Redis (cache, negative cache, stream lượt bấm) · worker Python · nginx edge cache (301 vs 302) · Next.js 16 · PostgreSQL · K8s (HPA, 2 ingress) | ✅ Xong |
| 9 | [Web crawler](vol1/ch09-web-crawler/) | Python asyncio crawler × N · frontier theo host trong Redis (Lua, hạn thuê) · Bloom filter · robots.txt + Crawl-delay · chuẩn hoá URL · chống trùng nội dung · bẫy crawler · internet giả bằng Go · FastAPI · React · PostgreSQL · K8s (HPA) | ✅ Xong |
| 10 | [Hệ thống thông báo](vol1/ch10-notification-system/) | Node.js/TS Fastify (API + worker cùng image) · Redis Streams theo kênh, hẹn giờ và thử lại bằng ZSET + Lua, hàng đợi lỗi · chống trùng hai đầu (idempotency key) · giới hạn tần suất và tự giới hạn tốc độ · nhà cung cấp giả bằng Go · React · PostgreSQL · K8s (worker tách theo kênh, HPA) | ✅ Xong |
| 11 | [News feed](vol1/ch11-news-feed/) | Python/FastAPI (API + fanout worker cùng image) · đẩy / kéo / lai chuyển được khi chạy · Redis ZSET làm feed cache, Stream chia job fanout · PostgreSQL · React · nginx cân bằng tải · K8s (HPA cho API và worker) | ✅ Xong |
| 12 | [Hệ thống chat](vol1/ch12-chat-system/) | Rust (axum, WebSocket), Redis pub/sub, PostgreSQL, React, nginx, k8s StatefulSet | ✅ Xong |
| 13 | [Gợi ý tìm kiếm (autocomplete)](vol1/ch13-search-autocomplete/) | Go trie (shard + gateway, chỉ thư viện chuẩn), Python FastAPI, Redis Streams, PostgreSQL, React, nginx, k8s StatefulSet | ✅ Xong |
| 14 | [Chia sẻ video](vol1/ch14-video-sharing/) | Go (kho file kiểu S3, upload nối tiếp), Python FastAPI + ffmpeg (HLS 3 mức), Redis Streams, PostgreSQL, React + hls.js, nginx làm CDN, k8s HPA | ✅ Xong |
| 15 | [Lưu trữ và đồng bộ file](vol1/ch15-file-sync/) | Go (kho block theo SHA-256, nén gzip), Node.js/TypeScript Fastify + client đồng bộ thư mục, cắt chunk theo nội dung, PostgreSQL, Redis pub/sub + long poll, React, nginx, k8s HPA | ✅ Xong |
| 16 | Bài học cuối sách | Chương tổng kết, không có hệ thống để dựng nên không có project riêng | — |

### Volume 2

| # | Chủ đề | Trạng thái |
|---|---|---|
| 1 | [Tìm địa điểm gần: geohash và quadtree](vol2/ch01-proximity-service/) · Rust/axum (chỉ mục trong RAM), Python FastAPI + outbox, PostgreSQL, Redis Stream + đệm, React canvas, nginx, k8s HPA | ✅ Xong |
| 2 | [Bạn bè ở gần: WebSocket và pub/sub chia shard](vol2/ch02-nearby-friends/) · Node.js/TS gateway WebSocket ×2, Redis pub/sub 2 shard (băm nhất quán), Python FastAPI + worker lịch sử, PostgreSQL, React radar, k8s HPA | ✅ Xong |
| 3 | [Bản đồ và tìm đường: ô dữ liệu, A* có tính kẹt xe, luồng GPS](vol2/ch03-maps-navigation/) · Go router + máy vẽ ảnh bản đồ, Python FastAPI + worker giao thông + 250 xe mô phỏng, PostgreSQL pg_trgm, Redis stream, nginx làm CDN, React canvas, k8s HPA | ✅ Xong |
| 4 | [Hàng đợi tin nhắn phân tán: log trên đĩa, 3 bản sao, ISR, chuyển leader, nhóm người đọc](vol2/ch04-message-queue/) · 3 broker Go (chỉ thư viện chuẩn), controller Python FastAPI + PostgreSQL, cửa hàng giả lập tính tiền idempotent, React, k8s StatefulSet + PDB | ✅ Xong |
| 5 | [Giám sát số liệu và cảnh báo: kho chuỗi thời gian tự viết (nén, WAL, gộp theo phút), thu thập kéo chia phần, hàng đợi, luật cảnh báo](vol2/ch05-metrics-monitoring/) · TSDB và dàn dịch vụ giả lập Go (chỉ thư viện chuẩn), Python FastAPI + PostgreSQL, Redis Streams, React, k8s StatefulSet | ✅ Xong |
| 6 | [Tổng hợp lượt click quảng cáo: cửa sổ theo thời điểm sự kiện, watermark, lọc trùng và bot, checkpoint trong một giao dịch, đối soát và tính lại theo lô](vol2/ch06-ad-click-aggregation/) · Go (chỉ thư viện chuẩn) ingest và bộ sinh click, Rust bộ tổng hợp, Redis Streams, Python FastAPI + PostgreSQL, React, k8s StatefulSet | ✅ Xong |
| 7 | [Đặt phòng khách sạn: tồn kho theo đêm, bán vượt có kiểm soát, 4 cách giữ phòng khi tranh chấp, khoá chống trùng khi đặt và khi thu tiền, giữ phòng có hạn, chia shard theo khách sạn](vol2/ch07-hotel-reservation/) · TypeScript Fastify ×2, Python FastAPI (thanh toán giả lập), PostgreSQL 2 shard, Redis, Next.js, nginx, k8s (StatefulSet shard, HPA) | ✅ Xong |
| 8 | [Dịch vụ email: cửa SMTP chỉ cất rồi xếp hàng, hàng đợi gửi đi có thử lại và trả thư, gom hội thoại theo Message-ID, lưu tệp một lần theo SHA-256, chia bảng theo người dùng, tìm kiếm không dấu, thư mới hiện ngay bằng SSE](vol2/ch08-email-service/) · Go (chỉ thư viện chuẩn) cửa SMTP và nhà cung cấp giả lập, Python FastAPI + worker, PostgreSQL phân vùng, Redis Streams + pub/sub, React, nginx, k8s HPA | ✅ Xong |
| 9 | [Lưu trữ đối tượng: tách siêu dữ liệu khỏi byte, 3 bản sao hoặc mã xóa Reed–Solomon 4+2 tự viết, node dữ liệu ghi nối đuôi vào file pack có CRC và nén lại, kiểm tra định kỳ và tự sửa, dọn rác qua hàng chờ trong giao dịch, phiên bản và dấu xóa, liệt kê kiểu thư mục, tải nhiều phần, liên kết ký sẵn](vol2/ch09-object-storage/) · Go (chỉ thư viện chuẩn) node dữ liệu, Node.js/TypeScript Fastify, PostgreSQL, React, nginx không đệm, k8s StatefulSet + headless Service | ✅ Xong |
| 10 | [Bảng xếp hạng game theo tháng, cập nhật trực tiếp](vol2/ch10-game-leaderboard/) · Rust, Redis sorted set, PostgreSQL, React | ✅ Xong |
| 11 | [Thanh toán cho sàn nhiều người bán: chống trùng, sổ cái kép, đối soát](vol2/ch11-payment-system/) · Go, Python/FastAPI, PostgreSQL, React | ✅ Xong |
| 12 | [Ví điện tử: nhật ký sự kiện, 3 shard, chuyển tiền giữa shard bằng saga](vol2/ch12-digital-wallet/) · Rust, PostgreSQL, React | ✅ Xong |
| 13 | [Sàn chứng khoán: một người ghi, nhật ký ghi nhóm, máy dự phòng nóng tự lên thay](vol2/ch13-stock-exchange/) · Go, Python/FastAPI, PostgreSQL, React | ✅ Xong |

## Quy ước

- `volN/chXX-ten-chu-de/`: một chương, chạy độc lập.
- Mỗi chương có: `README.md` (tiếng Việt, sơ đồ Mermaid), `diagrams.html`, `docker-compose.yml`, `scripts/smoke-test.sh`, và `k8s/` khi có giá trị.
- Stack được chọn theo bài toán, nên các chương dùng ngôn ngữ khác nhau (TypeScript, Python, Go, Rust, .NET…).
- Mật khẩu trong repo chỉ để chạy demo trên máy cá nhân.

## Giấy phép

- **Mã nguồn:** [MIT](LICENSE), được dùng, sửa và phân phối lại miễn là giữ ghi chú bản quyền.
- **Nội dung sổ tay** (`book/` và `tools/book/scenes/`: lời văn, hoạt hình): © 2026 Chung Nguyen, giữ mọi quyền, không thuộc phạm vi MIT.
