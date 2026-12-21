# Chương 1 · Mở rộng hệ thống từ 0 đến hàng triệu người dùng

> Sách tham khảo: *System Design Interview – An Insider's Guide* (Vol. 1), Alex Xu – chủ đề chương 1.
> Toàn bộ mã nguồn, giải thích và sơ đồ ở đây là bản tự viết để thực hành, không chép từ sách.

**Sơ đồ phóng to được:** mở file [`diagrams.html`](diagrams.html) trong trình duyệt (cuộn chuột để zoom, kéo để di chuyển, nút ⛶ để xem toàn màn hình).

---

## 1. Bài toán

Một ứng dụng web nhỏ chạy trên một máy chủ. Người dùng tăng dần từ vài người lên hàng triệu. Câu hỏi: **phải thay đổi kiến trúc theo thứ tự nào, và vì sao?**

Ứng dụng mẫu ở đây là một **bảng tin** (board) đơn giản:

- Người dùng đăng nhập bằng một cái tên.
- Viết bài, xem danh sách bài mới nhất.
- Sau khi đăng, một "tác vụ nặng" chạy nền (ở đây là đếm số từ, có độ trễ giả lập) rồi cập nhật trạng thái bài viết.

Ứng dụng cố tình nhỏ để tập trung vào **hạ tầng**: mỗi thành phần trong sơ đồ dưới đây đều có thật và chạy được.

## 2. Kiến trúc cuối cùng

```mermaid
flowchart LR
    user([Trình duyệt])

    subgraph edge[Lớp biên]
        cdn["CDN<br/>nginx tĩnh :3000<br/>React build"]
        lb["Load balancer<br/>nginx :8080"]
    end

    subgraph web[Web tier không trạng thái]
        api1[API #1]
        api2[API #2]
        api3[API #3]
    end

    subgraph data[Lớp dữ liệu]
        cache[("Redis cache<br/>cache + session")]
        primary[("PostgreSQL<br/>primary")]
        replica[("PostgreSQL<br/>replica")]
        queue[("Redis Streams<br/>hàng đợi")]
    end

    workers["Worker x2<br/>Python"]

    user -- "HTML, JS, CSS" --> cdn
    user -- "/api/*" --> lb
    lb --> api1 & api2 & api3
    api1 & api2 & api3 -- "đọc/ghi cache, session" --> cache
    api1 & api2 & api3 -- "ghi" --> primary
    api1 & api2 & api3 -- "đọc" --> replica
    api1 & api2 & api3 -- "đẩy job" --> queue
    primary -- "WAL streaming" --> replica
    queue --> workers
    workers -- "cập nhật" --> primary
    workers -- "xoá cache cũ" --> cache
```

| Thành phần | Công nghệ | Vai trò |
|---|---|---|
| UI | React 19 + Vite + TypeScript | Giao diện bảng tin, kèm bảng "trạng thái hệ thống" và nhật ký request để quan sát kiến trúc |
| CDN | nginx (static) | Phục vụ file tĩnh với `Cache-Control` dài hạn cho file có hash |
| Load balancer | nginx 1.29 | Round robin tới các API, tự phát hiện replica mới qua DNS, thử lại khi một replica chết |
| API (web tier) | Node.js 22 + Fastify + TypeScript | Không giữ trạng thái; session trong Redis; cache-aside; tách đọc/ghi DB |
| Cache + session | Redis 7 | Giới hạn 64 MB, `volatile-lru` |
| Database | PostgreSQL 17 primary + 1 replica | Streaming replication; API đọc từ replica, ghi vào primary |
| Hàng đợi | Redis Streams (instance riêng, bật AOF) | Consumer group, at-least-once, tự nhận lại message của worker chết |
| Worker | Python 3.13 | Xử lý job nền, cập nhật DB, xoá cache |
| Giám sát | Prometheus (tuỳ chọn) | Thu metric `/metrics` từ mọi API replica |
| Triển khai | Docker Compose, Kubernetes (kustomize) | Chạy cục bộ hoặc trên cluster |

**Vì sao chọn stack này?**

- **Node.js/TypeScript cho API**: I/O nhiều, logic ít, nên một runtime bất đồng bộ là hợp. TypeScript cũng dùng lại được cho phía React.
- **Python cho worker**: tác vụ nền thường là xử lý dữ liệu, gửi email, gọi dịch vụ ngoài; Python có hệ sinh thái tốt cho việc này. Hai ngôn ngữ khác nhau cũng cho thấy hàng đợi giúp tách rời các phần của hệ thống.
- **Redis Streams thay cho RabbitMQ/Kafka**: đủ các tính năng cần cho chương này (consumer group, ACK, nhận lại message) với rất ít thứ phải vận hành. Các chương sau (hệ thống thông báo, chat) sẽ dùng Kafka/RabbitMQ khi cần thứ tự, khả năng phát lại hay thông lượng cao hơn.
- **Hai instance Redis tách biệt**: cache được phép mất dữ liệu và bị xoá bớt khi đầy; hàng đợi thì không. Gộp chung sẽ phải chọn một chính sách cho cả hai.

## 3. Hệ thống lớn dần qua từng bước

Mỗi bước dưới đây giải quyết một điểm nghẽn cụ thể của bước trước. Code trong thư mục này là **bước cuối**; các bước trước để hiểu vì sao từng thành phần xuất hiện.

### Bước 1 · Một máy chủ làm tất cả

```mermaid
flowchart LR
    u([Người dùng]) -- "DNS → IP" --> s["1 máy chủ<br/>web + API + DB"]
```

Đơn giản, rẻ, dễ deploy. Nhưng mọi thứ dùng chung CPU, RAM, đĩa; máy chết là cả hệ thống chết.

### Bước 2 · Tách database ra máy riêng

```mermaid
flowchart LR
    u([Người dùng]) --> s[Web/API server]
    s --> db[(Database)]
```

Web tier và data tier giờ **scale độc lập**. Chọn loại DB: dữ liệu có quan hệ, cần giao dịch → SQL (ở đây là PostgreSQL). NoSQL hợp khi cần độ trễ rất thấp, dữ liệu phi cấu trúc hoặc khối lượng cực lớn.

**Scale dọc (vertical)**: nâng cấp máy to hơn. Nhanh nhưng có trần, đắt dần, và vẫn là một điểm chết duy nhất.
**Scale ngang (horizontal)**: thêm máy. Không có trần rõ ràng, nhưng đòi hỏi kiến trúc phù hợp, đó là phần còn lại của chương này.

### Bước 3 · Load balancer + nhiều web server

```mermaid
flowchart LR
    u([Người dùng]) --> lb[Load balancer]
    lb --> a1[API 1]
    lb --> a2[API 2]
    a1 & a2 --> db[(Database)]
```

Người dùng chỉ thấy địa chỉ của load balancer. Một API chết → LB dồn traffic sang API còn lại. Tải tăng → thêm API.

Trong code: [`lb/nginx.conf`](lb/nginx.conf). Điểm đáng chú ý:

- `server api:8080 resolve`: nginx hỏi lại DNS mỗi 5 giây, nên `docker compose up --scale api=5` tự động có 5 backend.
- `proxy_next_upstream error timeout http_502 http_503`: request gặp replica hỏng được gửi lại sang replica khác, người dùng không thấy lỗi.
- `max_fails=2 fail_timeout=10s`: replica lỗi 2 lần bị tạm loại khỏi vòng quay 10 giây.

### Bước 4 · Nhân bản database (primary/replica)

```mermaid
flowchart LR
    a[API servers] -- ghi --> p[(Primary)]
    a -- đọc --> r[(Replica)]
    p -- "WAL streaming" --> r
```

Phần lớn ứng dụng **đọc nhiều hơn ghi**. Primary nhận mọi lệnh ghi, replica nhận bản sao liên tục và phục vụ đọc.

- **Hiệu năng**: chia tải đọc sang replica (thêm replica khi cần).
- **Độ tin cậy**: dữ liệu nằm ở nhiều nơi.
- **Sẵn sàng cao**: replica chết → đọc tạm từ primary; primary chết → nâng replica lên làm primary (failover).

Trong code:

- [`db/primary/02-replication.sh`](db/primary/02-replication.sh): tạo user `replicator` và cho phép kết nối replication.
- [`db/replica/replica-entrypoint.sh`](db/replica/replica-entrypoint.sh): lần đầu chạy, dùng `pg_basebackup -R` để sao chép primary và khởi động ở chế độ hot standby.
- [`api/src/store.ts`](api/src/store.ts): hàm `read()` chạy truy vấn trên replica; lỗi thì chạy lại trên primary và trả header `X-Data-Source: primary-fallback`.

> **Lưu ý: độ trễ replication.** Replica luôn chậm hơn primary một chút. Sau khi tạo bài, API trả về chính bản ghi từ primary, nên người viết thấy bài của mình ngay (*read-your-writes*) dù replica chưa kịp nhận.
>
> **Ngoài phạm vi mẫu:** failover tự động (Patroni, CloudNativePG, hoặc dịch vụ managed như Azure Database for PostgreSQL / RDS).

### Bước 5 · Thêm cache

```mermaid
sequenceDiagram
    autonumber
    participant A as API
    participant C as Redis cache
    participant R as DB replica
    A->>C: GET cache:post:42
    alt Có trong cache (HIT)
        C-->>A: JSON
    else Không có (MISS)
        C-->>A: (nil)
        A->>R: SELECT ... WHERE id = 42
        R-->>A: bản ghi
        A->>C: SET cache:post:42 (TTL 60s)
    end
```

Chiến lược **cache-aside**: API tự đọc cache trước, thiếu thì đọc DB rồi ghi vào cache. Trong [`api/src/redis.ts`](api/src/redis.ts):

- **TTL**: danh sách bài 30 giây, một bài 60 giây. Ngắn quá thì cache ít tác dụng, dài quá thì dữ liệu cũ.
- **Vô hiệu hoá khi ghi**: tạo bài → xoá `cache:posts:latest`; worker xử lý xong → xoá cả danh sách lẫn bài đó.
- **Cache không được là điểm chết**: Redis lỗi thì API đọc thẳng DB.
- **Giới hạn bộ nhớ và chính sách xoá**: 64 MB, `volatile-lru` (chỉ xoá key có TTL, ít dùng gần đây nhất).
- Số hit/miss lưu trong Redis nên mọi replica cùng thấy một con số (hiện ở bảng "Trạng thái hệ thống" trên UI).

### Bước 6 · CDN cho nội dung tĩnh

```mermaid
flowchart LR
    u([Trình duyệt]) -- "index.html, /assets/*.js" --> cdn[CDN / nginx tĩnh]
    u -- "/api/*" --> lb[Load balancer]
```

File tĩnh (JS, CSS, ảnh) không cần đi qua API. CDN thật đặt bản sao ở nhiều nơi gần người dùng; ở đây một nginx tĩnh đóng vai đó với đúng các header mà CDN dùng ([`web/cdn/default.conf`](web/cdn/default.conf)):

- `/assets/*` có hash trong tên → `Cache-Control: public, max-age=31536000, immutable`. Bản build mới có tên file mới, nên không bao giờ dính bản cũ.
- `index.html`, `config.js` → `no-cache` để bản deploy mới có hiệu lực ngay.
- `config.js` được sinh lúc container khởi động từ biến `API_BASE`, nên **một image dùng được cho mọi môi trường**.

### Bước 7 · Web tier không trạng thái

```mermaid
flowchart LR
    u([Người dùng]) --> lb[Load balancer]
    lb --> a1[API 1] & a2[API 2] & a3[API 3]
    a1 & a2 & a3 --> s[("Session store<br/>Redis")]
```

Nếu session nằm trong bộ nhớ API #1, người dùng phải luôn quay lại đúng API #1 (*sticky session*), khó thêm bớt máy và mất session khi máy chết. Đưa session ra **kho dùng chung** thì mọi replica như nhau.

Trong code: [`api/src/redis.ts`](api/src/redis.ts) lớp `Sessions`. Token sinh ngẫu nhiên, lưu `session:<token> → tên` có TTL 24 giờ. Smoke test kiểm tra cùng một token được 3 replica khác nhau chấp nhận.

### Bước 8 · Hàng đợi và worker

```mermaid
sequenceDiagram
    autonumber
    participant U as Trình duyệt
    participant A as API
    participant P as DB primary
    participant Q as Redis Streams
    participant W as Worker
    U->>A: POST /api/posts
    A->>P: INSERT (status = pending)
    A->>Q: XADD post_id
    A-->>U: 201 Created (ngay lập tức)
    W->>Q: XREADGROUP (chờ tối đa 5s)
    Q-->>W: post_id
    W->>W: xử lý nặng (1,5s)
    W->>P: UPDATE status = processed
    W->>Q: XACK
    Note over W,Q: Worker chết trước XACK → message vẫn "pending",<br/>worker khác nhận lại sau 30s (XAUTOCLAIM)
```

Hàng đợi tách **bên gửi** và **bên xử lý**: API trả lời ngay, việc nặng làm sau. Hai bên scale độc lập (`--scale worker=5` khi job dồn ứ) và bên này chết không kéo bên kia chết theo.

Trong [`worker/worker.py`](worker/worker.py):

- **Consumer group**: mỗi message chỉ một worker nhận.
- **At-least-once**: chỉ `XACK` sau khi xử lý xong. Vì có thể xử lý lặp, thao tác cập nhật được viết **idempotent** (chạy 2 lần vẫn ra cùng kết quả).
- **Nhận lại message mồ côi**: `XAUTOCLAIM` lấy các message để quá 30 giây chưa ACK.

### Bước 9 · Log, metric, tự động hoá

Khi có nhiều máy, không thể SSH vào từng máy xem log.

- **Log**: API ghi log JSON (một dòng một request, có tên replica) ra stdout; Docker/Kubernetes gom lại.
- **Metric**: mỗi API có `/metrics` (số request, độ trễ, CPU, bộ nhớ). Bật Prometheus bằng `--profile monitoring`; nó tự tìm mọi replica qua DNS.
- **Tự động hoá**: Dockerfile multi-stage, healthcheck, `depends_on` theo trạng thái healthy; trên Kubernetes có rolling update không downtime và tự scale.

### Bước tiếp theo (chưa có trong code)

```mermaid
flowchart TB
    gd["GeoDNS"] --> dc1 & dc2
    subgraph dc1[Data center A]
        lb1[LB] --> w1[Web tier] --> d1[(DB)]
    end
    subgraph dc2[Data center B]
        lb2[LB] --> w2[Web tier] --> d2[(DB)]
    end
    d1 <-. "đồng bộ dữ liệu" .-> d2
```

- **Nhiều data center**: GeoDNS đưa người dùng tới trung tâm gần nhất; trung tâm này chết thì chuyển sang trung tâm kia. Khó nhất là đồng bộ dữ liệu giữa các nơi.
- **Sharding database**: khi một primary không còn chịu nổi lượng ghi, chia dữ liệu theo khoá (ví dụ `user_id % N`). Các vấn đề đi kèm: chọn khoá phân mảnh, dữ liệu dồn lệch về một shard, join giữa các shard, chia lại khi thêm shard. Chương **Consistent hashing** và **Key-value store** sẽ có code minh hoạ.

## 4. Cấu trúc thư mục

```
ch01-scale-from-zero-to-millions/
├── docker-compose.yml        # toàn bộ hệ thống
├── kustomization.yaml        # bản Kubernetes: kubectl apply -k .
├── .env.example
├── diagrams.html             # sơ đồ phóng to được (sinh từ README này)
├── web/                      # React + Vite; image nginx đóng vai CDN
│   ├── src/App.tsx           # UI: bảng tin, trạng thái hệ thống, demo LB, nhật ký request
│   ├── src/api.ts            # client gọi API, đọc các header X-Served-By/X-Cache/X-Data-Source
│   └── cdn/                  # cấu hình nginx tĩnh + script sinh config.js
├── lb/nginx.conf             # load balancer
├── api/                      # Node.js + Fastify + TypeScript
│   └── src/
│       ├── server.ts         # route, CORS, metric, xử lý lỗi
│       ├── store.ts          # PostgreSQL: ghi primary, đọc replica, fallback
│       ├── redis.ts          # cache-aside, session, hàng đợi
│       └── config.ts
├── worker/worker.py          # consumer Redis Streams
├── db/
│   ├── primary/              # schema + user replication (chạy 1 lần lúc khởi tạo)
│   └── replica/              # entrypoint: pg_basebackup rồi chạy hot standby
├── k8s/                      # manifest Kubernetes
├── monitoring/prometheus.yml
└── scripts/smoke-test.sh     # kiểm tra đầu cuối
```

## 5. Chạy bằng Docker Compose

Yêu cầu: Docker Desktop (hoặc Docker Engine + Compose v2), `curl`, `jq` cho smoke test.

```bash
cd vol1/ch01-scale-from-zero-to-millions
docker compose up --build -d
docker compose ps            # chờ các service healthy
./scripts/smoke-test.sh      # 8 bước kiểm tra
```

| Địa chỉ | Là gì |
|---|---|
| http://localhost:3000 | Giao diện (qua "CDN") |
| http://localhost:8080/api/info | API qua load balancer |
| `psql postgres://app:app@localhost:5432/app` | DB primary |
| `psql postgres://app:app@localhost:5433/app` | DB replica (chỉ đọc) |
| http://localhost:9090 | Prometheus (khi bật `--profile monitoring`) |

Dọn dẹp: `docker compose down -v` (xoá cả volume dữ liệu).

## 6. Thí nghiệm nên thử

Mở http://localhost:3000, để ý bảng **Trạng thái hệ thống** và **Nhật ký request**.

| Thí nghiệm | Lệnh | Điều sẽ thấy |
|---|---|---|
| Load balancing | Bấm "Gửi 30 request" | Request chia đều cho 3 replica |
| Scale ngang | `docker compose up -d --scale api=5` rồi bấm lại | Sau vài giây xuất hiện 5 replica, không cần khởi động lại LB |
| Một API chết | `docker stop sd-ch01-api-2` | Mọi request vẫn 200, chỉ còn 2 replica trả lời |
| Cache | Tải lại trang vài lần | Cột Cache chuyển MISS → HIT; tỉ lệ hit tăng |
| Replica chết | `docker compose stop db-replica` | `X-Data-Source: primary-fallback`, trang vẫn chạy; bật lại: `docker compose start db-replica` |
| Độ trễ replication | `docker compose exec db-replica psql -U app -c "select now() - pg_last_xact_replay_timestamp()"` | Thời gian kể từ giao dịch cuối được áp dụng |
| Job dồn ứ | `docker compose stop worker`, đăng 5 bài | Bài ở trạng thái "đang chờ worker", hàng đợi tăng; `docker compose start worker` thì xử lý hết |
| Scale worker | `docker compose up -d --scale worker=4` | Job được chia cho 4 worker (`docker compose logs -f worker`) |
| Cache chết | `docker compose stop redis-cache` | Trang vẫn đọc được bài (thẳng từ DB); không đăng nhập mới được vì session cũng nằm ở đây, một sự đánh đổi của thiết kế này |

## 7. Chạy trên Kubernetes (kind)

```bash
cd vol1/ch01-scale-from-zero-to-millions

# 1. Build image
docker build -t sd-ch01/api:latest ./api
docker build -t sd-ch01/worker:latest ./worker
docker build -t sd-ch01/web:latest ./web

# 2. Tạo cluster có cổng 80, cài ingress-nginx
cat <<'EOF' | kind create cluster --name sd-ch01 --config=-
kind: Cluster
apiVersion: kind.x-k8s.io/v1alpha4
nodes:
  - role: control-plane
    extraPortMappings:
      - { containerPort: 80, hostPort: 80 }
    labels:
      ingress-ready: "true"
EOF
kubectl apply -f https://kind.sigs.k8s.io/examples/ingress/deploy-ingress-nginx.yaml
kubectl wait -n ingress-nginx --for=condition=ready pod -l app.kubernetes.io/component=controller --timeout=180s

# 3. Nạp image vào cluster và triển khai
kind load docker-image sd-ch01/api:latest sd-ch01/worker:latest sd-ch01/web:latest --name sd-ch01
kubectl apply -k .
kubectl -n sd-ch01 get pods -w

# 4. Kiểm tra (UI và API cùng chung host qua Ingress)
LB_URL=http://localhost CDN_URL=http://localhost ./scripts/smoke-test.sh
```

```mermaid
flowchart LR
    u([Trình duyệt]) --> ing["Ingress<br/>ingress-nginx"]
    ing -- "/api" --> svcApi["Service api"]
    ing -- "/" --> svcWeb["Service web"]
    svcApi --> api["Deployment api<br/>3–10 pod, HPA theo CPU"]
    svcWeb --> web["Deployment web<br/>2 pod"]
    api --> rc["Deployment redis-cache"]
    api --> rq["StatefulSet redis-queue<br/>+ PVC"]
    api --> pp["StatefulSet db-primary<br/>+ PVC"]
    api --> pr["StatefulSet db-replica<br/>+ PVC"]
    rq --> wk["Deployment worker<br/>2 pod"]
    wk --> pp
    pp -. replication .-> pr
```

Tương ứng giữa Compose và Kubernetes:

| Docker Compose | Kubernetes |
|---|---|
| nginx load balancer | Service (cân bằng giữa pod) + Ingress (cửa vào) |
| `deploy.replicas` / `--scale` | `replicas` + HorizontalPodAutoscaler (cần metrics-server) |
| healthcheck | readinessProbe / livenessProbe |
| named volume | PersistentVolumeClaim trong StatefulSet |
| biến môi trường trong compose | Secret `app-secrets` |
| — | PodDisruptionBudget: luôn giữ ít nhất 2 API khi bảo trì node |
| — | Rolling update `maxUnavailable: 0`: deploy không downtime |

## 8. Chạy từng phần khi phát triển

```bash
# API (cần PostgreSQL và 2 Redis đang chạy, ví dụ từ docker compose)
cd api && npm install && npm run dev

# Worker
cd worker && pip install -r requirements.txt && python worker.py

# Web (dev server của Vite, gọi API ở http://localhost:8080)
cd web && npm install && npm run dev
```

## 9. Câu hỏi tự kiểm tra

1. Vì sao không được để session trong bộ nhớ của từng API server?
2. Replica chậm 2 giây. Người dùng vừa sửa hồ sơ rồi tải lại trang và thấy dữ liệu cũ. Có những cách nào để xử lý?
3. Khi nào nên đọc/ghi qua cache theo kiểu write-through thay vì cache-aside?
4. Worker xử lý xong, cập nhật DB, nhưng chết trước khi `XACK`. Điều gì xảy ra, và vì sao code vẫn đúng?
5. Load balancer giờ là điểm chết duy nhất. Làm sao loại bỏ nó?
6. Khi nào cần sharding thay vì thêm replica?
