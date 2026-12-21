# Chương 4 · Giới hạn tốc độ (rate limiter)

> Tập 1, chương 4. Code, giải thích và sơ đồ ở đây đều do repo này tự viết; không chép nội dung sách.
> Xem sơ đồ phóng to được: mở [`diagrams.html`](./diagrams.html) trong trình duyệt.

## 1. Bài toán

Một API công khai luôn có người gọi quá nhiều: script lỗi chạy vòng lặp, khách hàng tích hợp sai, bot dò mật khẩu, hoặc một đợt khuyến mãi. Rate limiter đặt một **ngân sách** cho mỗi "người gọi" (theo API key, user hay IP) và trả `429 Too Many Requests` khi vượt.

Mục tiêu của project:

- Một **API gateway** đứng trước dịch vụ, chặn từ sớm trước khi request tốn tài nguyên phía sau.
- **5 thuật toán** chạy cạnh nhau để so sánh trên cùng một mẫu lưu lượng.
- **Phân tán**: nhiều bản gateway dùng chung bộ đếm trong Redis, kết quả vẫn đúng.
- **Luật cấu hình được**, đổi luật không cần khởi động lại; **gói dịch vụ** (ẩn danh, free, pro) có hạn mức khác nhau.
- **Header chuẩn** để client biết còn bao nhiêu và khi nào thử lại.
- Quyết định rõ ràng khi **Redis sập**: cho qua hay chặn.

## 2. Kiến trúc

```mermaid
flowchart LR
    B[Trình duyệt / curl] -->|":3000"| N["nginx<br/>UI tĩnh + reverse proxy<br/>ghi đè X-Forwarded-For"]
    N --> G1["Gateway #1 (Rust)"]
    N --> G2["Gateway #2 (Rust)"]
    G1 <-->|"EVALSHA<br/>1 lệnh nguyên tử"| R[("Redis<br/>bộ đếm dùng chung")]
    G2 <--> R
    G1 -->|nếu được phép| U["Upstream<br/>dịch vụ được bảo vệ"]
    G2 --> U
    F[["rules.toml"]] -.nạp lại sau ~2 giây khi đổi.-> G1
    F -.-> G2
    P[Prometheus] -.->|"/metrics"| G1
    P -.-> G2
```

| Thành phần | Công nghệ | Vì sao chọn |
|---|---|---|
| Gateway | **Rust** (axum 0.8, tokio, redis-rs) | Đứng trên đường đi của *mọi* request nên phải nhanh và tốn ít RAM (đo khi chạy thử: khoảng 6 MB mỗi bản). Anh đang học Rust; code ngắn, dễ đọc. |
| Thuật toán | **Lua script chạy trong Redis** | Mỗi lần kiểm tra là đọc–tính–ghi; chạy trong Redis thì cả cụm là **một bước nguyên tử**, nhiều gateway không giẫm chân nhau. |
| Bộ đếm | **Redis 7** | Nhanh, có TTL để tự dọn khoá cũ; dữ liệu mất cũng không sao (mọi người chỉ được "làm mới" hạn mức). |
| Upstream | Rust (cùng image, binary khác) | Chỉ trả lời ai phục vụ và đã phục vụ bao nhiêu request, để thấy limiter thực sự che chắn nó. |
| UI | **React 19 + Vite**, phục vụ bởi **nginx** | Vẽ dòng thời gian từng request cho 5 thuật toán. nginx cũng là reverse proxy chia tải cho các gateway. |
| Giám sát | Prometheus (tuỳ chọn) | Đếm cho qua / chặn / xếp hàng / fail-open theo luật, thuật toán, gói. |

Đặt limiter ở đâu? Có ba chỗ thường gặp, project này chọn **gateway riêng**:

| Vị trí | Ưu | Nhược |
|---|---|---|
| Trong code từng service (middleware) | Biết rõ ngữ cảnh (user, loại thao tác) | Mỗi service tự làm lại, khó thống nhất |
| **Gateway trước các service** | Một chỗ, chặn sớm, dùng cho mọi ngôn ngữ | Thêm một chặng mạng; gateway phải rất nhanh và không được thành điểm chết |
| Phía client | Giảm tải từ client "ngoan" | Không tin được: client xấu bỏ qua là xong |

## 3. Đường đi của một request

```mermaid
sequenceDiagram
    participant C as Client
    participant N as nginx
    participant G as Gateway
    participant R as Redis
    participant U as Upstream
    C->>N: GET /api/token-bucket/demo<br/>x-api-key: demo-pro
    N->>G: + X-Forwarded-For: IP thật của client
    G->>G: chọn luật theo path (luật đầu tiên khớp)<br/>chọn khoá: key:demo-pro hoặc ip:1.2.3.4<br/>nhân hạn mức theo gói
    G->>R: EVALSHA token_bucket.lua (khoá, now, sức chứa, tốc độ)
    R-->>G: {allowed, remaining, reset, retry_after, delay}
    alt được phép
        G->>U: chuyển tiếp request
        U-->>G: 200
        G-->>C: 200 + RateLimit-Limit / Remaining / Reset
    else hết hạn mức
        G-->>C: 429 + Retry-After + JSON giải thích
    else Redis không trả lời
        G->>U: on_redis_error = "allow": cho qua
        G-->>C: 200 + x-ratelimit-degraded
    end
```

Header trả về (giá trị tính bằng giây):

| Header | Ý nghĩa |
|---|---|
| `RateLimit-Limit` | Hạn mức của luật sau khi nhân hệ số gói |
| `RateLimit-Remaining` | Còn bao nhiêu request nữa |
| `RateLimit-Reset` | Bao lâu nữa hạn mức đầy lại / cửa sổ mới |
| `Retry-After` | Chỉ có khi 429: nên chờ bao lâu rồi thử lại |
| `X-RateLimit-Rule`, `-Algorithm`, `-Plan` | Luật nào, thuật toán nào, gói nào (để debug) |
| `X-RateLimit-Delay-Ms` | Leaky bucket: request đã bị giữ lại bao lâu |
| `X-Gateway-Instance` | Gateway nào xử lý |

## 4. Năm thuật toán

Các route demo đều có cùng ngân sách trung bình **1 request/giây** (5 request mỗi 5 giây), để thấy khác biệt nằm ở *cách* phân bổ chứ không ở con số.

### 4.1 Cửa sổ cố định (fixed window)

Chia thời gian thành các ô 5 giây, mỗi ô một bộ đếm (`INCR` + TTL). Đơn giản và rẻ nhất: **một số nguyên** cho mỗi người gọi.

Điểm yếu: cửa sổ gắn với đồng hồ, nên dồn 5 request ở cuối ô này và 5 ở đầu ô sau là **10 request trong vài chục mili giây**, gấp đôi hạn mức.

```mermaid
flowchart LR
    subgraph W1["Ô 10:00:00 – 10:00:05 (hạn mức 5)"]
        A["5 request lúc 10:00:04.8"]
    end
    subgraph W2["Ô 10:00:05 – 10:00:10 (hạn mức 5)"]
        B["5 request lúc 10:00:05.1"]
    end
    A --> X{{"10 request trong 0,3 giây<br/>vẫn đều được cho qua"}}
    B --> X
```

Mẫu **"Sát mép cửa sổ"** trên UI tái hiện đúng tình huống này.

### 4.2 Nhật ký trượt (sliding window log)

Lưu **thời điểm của từng request được chấp nhận** trong một sorted set. Mỗi lần kiểm tra: xoá mốc cũ hơn 5 giây, đếm phần còn lại. Chính xác tuyệt đối, cửa sổ thật sự "trượt" theo từng request.

Cái giá: bộ nhớ tỉ lệ với hạn mức (hạn mức 10.000/giờ là tới 10.000 phần tử mỗi người). Hợp với luật **nhỏ nhưng cần chính xác**, như chống dò mật khẩu: luật `login` trong `rules.toml` dùng thuật toán này.

### 4.3 Bộ đếm trượt (sliding window counter)

Lai giữa hai cách trên: giữ bộ đếm của ô hiện tại và ô trước, rồi **ước lượng** số request trong cửa sổ trượt:

```
ước lượng = đếm_ô_trước × (phần ô trước còn nằm trong cửa sổ) + đếm_ô_hiện_tại
```

Ví dụ: đang ở giây thứ 2 của ô 5 giây, ô trước có 5 request, ô này có 1: `5 × 3/5 + 1 = 4`, còn chỗ cho 1 request. Chỉ **hai số nguyên** mỗi người, mà chặn được cú dồn sát mép. Sai số đến từ giả định request trong ô trước rải đều.

### 4.4 Xô token (token bucket)

Mỗi người có một xô chứa tối đa 5 token, cứ mỗi giây được thêm 1. Mỗi request lấy 1 token; hết token thì 429. Chỉ lưu **2 số**: số token và thời điểm cập nhật cuối (không cần tiến trình nạp token chạy nền, cứ tính bù khi có request).

Đặc điểm: **cho phép dồn ngắn** (tối đa bằng sức chứa) nhưng giữ đúng tốc độ trung bình về lâu dài. Đây là lựa chọn mặc định hợp lý cho đa số API; luật `default` dùng nó.

### 4.5 Xô rò rỉ (leaky bucket)

Request vào hàng đợi có sức chứa 5 và **rời hàng đều đặn** 1 request mỗi giây. Hàng đầy thì 429. Ở đây gateway thực sự **giữ request lại** cho tới lượt (header `X-RateLimit-Delay-Ms`), nên upstream nhận lưu lượng phẳng tuyệt đối.

Hợp khi phía sau **không chịu được dồn**: gọi một API bên thứ ba bị giới hạn cứng, ghi vào hệ thống cũ. Đổi lại người gọi phải chờ, và gateway giữ kết nối mở trong lúc chờ.

```mermaid
flowchart TB
    subgraph TB["Xô token: dồn được, rồi theo nhịp nạp"]
        direction LR
        T1["12 request ập tới"] --> T2["5 qua ngay<br/>(dùng hết token)"] --> T3["7 bị 429<br/>(thử lại sau ~1 giây)"]
    end
    subgraph LB["Xô rò rỉ: không bao giờ dồn"]
        direction LR
        L1["12 request ập tới"] --> L2["5 vào hàng,<br/>ra lần lượt mỗi 1 giây"] --> L3["7 bị 429<br/>(hàng đầy)"]
    end
```

### 4.6 Chọn thuật toán nào?

| Thuật toán | Bộ nhớ / người gọi | Chính xác | Cho dồn ngắn | Request bị giữ lại | Dùng khi |
|---|---|---|---|---|---|
| Cửa sổ cố định | 1 số | Kém ở mép cửa sổ | Có (tới gấp đôi) | Không | Hạn mức thô, ví dụ "10.000 request/ngày" |
| Nhật ký trượt | 1 mốc / request | Chính xác | Không | Không | Hạn mức nhỏ, cần chặt (đăng nhập, OTP) |
| Bộ đếm trượt | 2 số | Gần đúng | Rất ít | Không | Hạn mức lớn theo phút/giờ, cần rẻ |
| Xô token | 2 số | Chính xác theo tốc độ | Có (= sức chứa) | Không | API công khai nói chung |
| Xô rò rỉ | 1 số | Chính xác theo tốc độ | Không | **Có** | Bảo vệ hệ thống phía sau không chịu được dồn |

```mermaid
flowchart TD
    Q1{"Phía sau có chịu được<br/>dồn ngắn không?"} -->|Không| LB[Xô rò rỉ]
    Q1 -->|Có| Q2{"Hạn mức nhỏ và<br/>cần đếm chính xác?"}
    Q2 -->|Có| SL[Nhật ký trượt]
    Q2 -->|Không| Q3{"Muốn cho phép dồn<br/>có kiểm soát?"}
    Q3 -->|Có| TK[Xô token]
    Q3 -->|"Không, chỉ cần rẻ"| Q4{"Chấp nhận dồn<br/>gấp đôi ở mép?"}
    Q4 -->|Có| FW[Cửa sổ cố định]
    Q4 -->|Không| SC[Bộ đếm trượt]
```

## 5. Chạy phân tán cho đúng

### 5.1 Tranh chấp (race condition)

Nếu gateway tự làm "đọc bộ đếm → so sánh → ghi lại" bằng ba lệnh riêng, hai gateway có thể cùng đọc `4`, cùng thấy còn chỗ, cùng ghi `5`: **6 request lọt qua hạn mức 5**.

```mermaid
sequenceDiagram
    participant G1 as Gateway #1
    participant R as Redis
    participant G2 as Gateway #2
    Note over G1,G2: Sai: ba lệnh rời nhau
    G1->>R: GET count → 4
    G2->>R: GET count → 4
    G1->>R: SET count 5 (cho qua)
    G2->>R: SET count 5 (cho qua) ← lọt
    Note over G1,G2: Đúng: một Lua script
    G1->>R: EVALSHA (đọc + so sánh + ghi)
    G2->>R: EVALSHA (chờ script trước xong)
```

Redis chạy từng script **trọn vẹn, không xen kẽ**, nên mỗi thuật toán là một file `.lua` trong `gateway/lua/`. Gateway gửi script một lần, sau đó chỉ gửi mã băm (`EVALSHA`).

### 5.2 Đồng hồ

Script nhận thời gian hiện tại từ gateway (`now_ms`), không tự đọc giờ của Redis. Nhờ vậy test có thể "tua" đồng hồ chính xác tới từng mili giây. Đổi lại, các gateway phải đồng bộ giờ (NTP); lệch 50 ms nghĩa là cửa sổ của các bản lệch nhau 50 ms. Muốn bỏ hẳn rủi ro này thì cho script đọc `TIME` của Redis.

### 5.3 Khi Redis sập

```mermaid
flowchart LR
    G[Gateway] -->|EVALSHA| R{Redis trả lời<br/>trong 300 ms?}
    R -->|Có| D[Quyết định bình thường]
    R -->|Không| C{on_redis_error}
    C -->|allow| O["Cho qua<br/>+ x-ratelimit-degraded<br/>+ metric fail_open"]
    C -->|deny| X["503<br/>limiter thành điểm chết"]
```

Mặc định là **cho qua** (fail open): limiter là lớp bảo vệ, không nên vì nó hỏng mà cả API ngừng. Với luật bảo vệ tài nguyên đắt hoặc chống lạm dụng nghiêm trọng, có thể chọn `deny`. Gateway dùng timeout ngắn (300 ms) để Redis chậm không kéo chậm mọi request, và tự kết nối lại khi Redis hồi phục.

### 5.4 Ai là "người gọi"?

- Có API key hợp lệ: đếm theo key, hạn mức nhân theo gói (`free ×2`, `pro ×5`).
- Không có key (hoặc key bịa): đếm theo **IP**, gói `anonymous`. Key bịa không được bộ đếm riêng, nếu không ai cũng tự cấp cho mình hạn mức mới bằng cách đổi key.
- IP lấy từ `X-Forwarded-For` **chỉ khi** request đến từ proxy tin cậy (`trusted_proxies`). nginx **ghi đè** header này bằng IP thật, không nối thêm; nếu nối thêm, client tự gửi `X-Forwarded-For: 1.2.3.4` là đổi được danh tính. Smoke test kiểm tra đúng điều này.

## 6. Luật và nạp lại nóng

Toàn bộ luật ở [`gateway/rules.toml`](./gateway/rules.toml). Luật được chọn theo `path_prefix` khớp **đầu tiên**:

| Luật | Đường dẫn | Thuật toán | Gói ẩn danh |
|---|---|---|---|
| `fixed`, `sliding-log`, `sliding-counter` | `/api/<tên>/` | 3 thuật toán cửa sổ | 5 request / 5 giây |
| `token-bucket` | `/api/token-bucket/` | xô token | sức chứa 5, 1 token/giây |
| `leaky-bucket` | `/api/leaky-bucket/` | xô rò rỉ | hàng 5, ra 1 request/giây |
| `login` | `/api/login` | nhật ký trượt | 5 lần / phút |
| `default` | `/api/` | xô token | sức chứa 20, 5 token/giây |

Gateway kiểm tra file mỗi 2 giây. File mới hợp lệ thì thay luật ngay; file lỗi thì **giữ luật cũ** và ghi cảnh báo vào log. Trong Kubernetes, file đến từ ConfigMap (gắn cả thư mục, không dùng `subPath`) nên `kubectl apply -k .` sau khi sửa là đủ, không cần khởi động lại pod.

## 7. Cấu trúc thư mục

```
ch04-rate-limiter/
├── docker-compose.yml
├── kustomization.yaml        # kubectl apply -k .
├── gateway/                  # Rust: gateway + upstream (2 binary, 1 image)
│   ├── rules.toml
│   ├── lua/                  # 5 thuật toán, mỗi cái một script nguyên tử
│   ├── src/algorithms.rs     # gọi script, trả về quyết định
│   ├── src/config.rs         # đọc luật, chọn luật, chọn khoá, IP tin cậy
│   ├── src/main.rs           # HTTP: chặn, chuyển tiếp, header, metrics, nạp lại luật
│   ├── src/bin/upstream.rs   # dịch vụ được bảo vệ
│   └── tests/algorithms.rs   # test từng thuật toán với Redis thật, đồng hồ giả
├── web/                      # React + Vite, nginx (template dùng được cả Docker lẫn k8s)
├── k8s/                      # namespace, redis, gateway (HPA, PDB), upstream, web, ingress
├── monitoring/prometheus.yml
└── scripts/smoke-test.sh
```

## 8. Chạy bằng Docker

```bash
cd vol1/ch04-rate-limiter
docker compose up --build -d
./scripts/smoke-test.sh                          # 9 bước kiểm tra
docker compose --profile monitoring up -d        # thêm Prometheus ở :9090
```

- UI: http://localhost:3000, chọn mẫu lưu lượng rồi bấm **Chạy**.
- Gọi thẳng gateway (bỏ qua nginx): cổng 8080 và 8081.
- Lần build đầu của gateway mất vài phút vì phải biên dịch Rust; các lần sau dùng lại lớp phụ thuộc đã build.

Thử bằng curl:

```bash
for i in $(seq 7); do curl -s -o /dev/null -w '%{http_code} ' localhost:3000/api/fixed/demo; done; echo
curl -si localhost:3000/api/fixed/demo | grep -iE '^(HTTP|ratelimit|retry-after)'
curl -s -H 'x-api-key: demo-pro' localhost:3000/api/orders | jq
curl -s -X POST localhost:3000/admin/reset       # xoá mọi bộ đếm
```

## 9. Chạy trên Kubernetes (kind)

```bash
cd vol1/ch04-rate-limiter
docker build -t sd-ch04/gateway:dev gateway
docker build -t sd-ch04/web:dev web
kind create cluster --name sd-ch04
kind load docker-image sd-ch04/gateway:dev sd-ch04/web:dev --name sd-ch04
# cài ingress-nginx cho kind theo hướng dẫn của dự án ingress-nginx, rồi:
kubectl apply -k .
kubectl -n sd-ch04 get pods
# Không dùng ingress: kubectl -n sd-ch04 port-forward svc/web 3000:80
```

Gateway chạy 3 bản (HPA tới 10, PDB giữ tối thiểu 2). Sửa `gateway/rules.toml`, chạy lại `kubectl apply -k .`, đợi khoảng một phút để kubelet cập nhật file, log gateway sẽ có dòng `rules reloaded`.

## 10. Bài thực hành

| # | Làm gì | Quan sát |
|---|---|---|
| 1 | UI: mẫu **Dồn dập 12 request**, chạy cả 5 thuật toán | Xô token và 3 thuật toán cửa sổ cho 5 qua ngay; xô rò rỉ cũng nhận 5 nhưng giãn ra 4 giây |
| 2 | Mẫu **Sát mép cửa sổ** | Cửa sổ cố định cho 10/10 qua; nhật ký trượt và bộ đếm trượt chỉ cho 5 |
| 3 | Mẫu **Đều 2 req/s** | Mọi thuật toán tiến về ~1 req/s; xem thuật toán nào chặn "mượt" hơn |
| 4 | Đổi "Ai gọi" sang `demo-pro` rồi chạy lại 1 | Hạn mức ×5: gần như không bị chặn |
| 5 | Sửa `limit` của luật `fixed` trong `rules.toml`, lưu file, chạy lại sau 2 giây | Luật mới có hiệu lực, không restart. Thử lưu một file sai cú pháp: luật cũ vẫn chạy |
| 6 | `docker compose stop redis`, gọi API, rồi `start redis` | Request vẫn qua với `x-ratelimit-degraded`; Redis lên lại thì giới hạn hoạt động lại. Đổi `on_redis_error = "deny"` và thử lại |
| 7 | `curl -H 'x-forwarded-for: 9.9.9.9'` 7 lần vào `/api/fixed/x` | Vẫn bị chặn: nginx ghi đè header. Sửa nginx thành `$proxy_add_x_forwarded_for` để thấy lỗ hổng |
| 8 | Bật Prometheus, truy vấn `sum by (outcome) (rate(ratelimit_decisions_total[1m]))` | Tỉ lệ cho qua / chặn / xếp hàng theo thời gian thực |
| 9 | `docker compose exec redis redis-cli --scan --pattern 'rl:*'` và `TTL` từng khoá | Mỗi thuật toán lưu gì, bao lâu thì tự xoá |

## 11. Phát triển không dùng Docker

```bash
# Gateway (cần Redis chạy sẵn)
cd gateway
REDIS_URL=redis://127.0.0.1:6379 cargo test      # 4 test luật + 5 test thuật toán với Redis thật
LISTEN=127.0.0.1:8081 cargo run --bin upstream &
REDIS_URL=redis://127.0.0.1:6379 UPSTREAM_URL=http://127.0.0.1:8081 cargo run --bin gateway

# UI (proxy /api và /admin sang localhost:8080)
cd web && npm install && npm run dev
```

## 12. Câu hỏi tự kiểm tra

1. Hệ thống có 2 data center, mỗi nơi một Redis riêng. Hạn mức "100 request/phút" giờ còn đúng không? Có những cách nào để giải quyết, và đánh đổi là gì?
2. Gateway thêm một lượt gọi Redis cho mọi request (~0,1–1 ms). Khi nào nên đếm tạm trong bộ nhớ gateway rồi đồng bộ định kỳ, và cái giá về độ chính xác là gì?
3. Vì sao 429 nên kèm `Retry-After`? Client nên làm gì khi nhận 429 (gợi ý: lùi dần có ngẫu nhiên)?
4. Người dùng sau cùng một NAT công ty chung một IP. Giới hạn theo IP gây hại gì cho họ? Bạn đổi khoá đếm thế nào?
5. Luật `login` giới hạn 5 lần/phút theo IP. Kẻ tấn công có hàng nghìn IP thì sao? Nên đếm thêm theo gì?
6. Xô rò rỉ giữ kết nối mở trong lúc chờ. Với 10.000 người gọi cùng lúc, điều gì sẽ cạn trước ở gateway?
