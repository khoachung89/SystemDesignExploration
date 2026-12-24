# Chương 8 · Dịch vụ rút gọn URL

> Tập 1, chương 8. Code, giải thích và sơ đồ ở đây đều do repo này tự viết; không chép nội dung sách.
> Xem sơ đồ phóng to được: mở [`diagrams.html`](./diagrams.html) trong trình duyệt.

## 1. Bài toán

Biến một URL dài như `https://example.com/san-pham/ao-khoac?utm_campaign=thang12&ref=newsletter` thành `http://localhost:8080/7TFko2J`, và khi ai đó mở link ngắn thì đưa họ tới URL gốc. Nghe đơn giản, nhưng khi chạy thật sẽ gặp:

- **Đọc nhiều hơn ghi rất nhiều**: một link tạo một lần nhưng có thể được bấm hàng triệu lần. Đường chuyển hướng phải cực nhanh và chịu tải tốt.
- **Mã phải ngắn và không trùng**: 7 ký tự base62 cho ~3,5 nghìn tỉ mã. Sinh mã thế nào để không trùng mà không phải khoá cả bảng?
- **Muốn đếm lượt bấm** mà không làm chậm việc chuyển hướng.
- **Link có thể hết hạn, bị xoá**, và có thể bị dò mã ngẫu nhiên.

```mermaid
flowchart LR
    subgraph write["Ghi: ít"]
        W1["POST /api/links<br/>URL dài → mã"]
    end
    subgraph read["Đọc: rất nhiều"]
        R1["GET /mã → 301/302<br/>Location: URL dài"]
    end
    subgraph after["Sau đó, không vội"]
        A1["Đếm lượt bấm<br/>theo phút, theo nguồn"]
    end
    W1 --> DB[("Postgres")]
    R1 -->|"hầu hết trúng cache"| C["Redis"]
    R1 -.->|"sự kiện"| S["Redis Stream"] --> A1 --> DB
```

## 2. Ước lượng nhanh

Giả sử 100 triệu link mới mỗi tháng, tỉ lệ đọc:ghi là 100:1 (cách làm ở [chương 2](../ch02-back-of-the-envelope-estimation/)):

| Đại lượng | Cách tính | Kết quả |
|---|---|---|
| Ghi/giây | 100 triệu / (30 × 86.400) | ~40 |
| Đọc/giây | 40 × 100 | ~4.000 (đỉnh ~20.000) |
| Số link sau 10 năm | 100 triệu × 12 × 10 | 12 tỉ |
| Đủ mã chưa? | 62⁷ ≈ 3,5 nghìn tỉ | dùng chưa tới 0,4% |
| Dung lượng | 12 tỉ × ~500 byte | ~6 TB |
| Cache cho 20% link nóng mỗi ngày | 20% × 4.000 × 86.400 × 500 B | ~35 GB RAM |

Kết luận: ghi rất nhẹ, đọc là chỗ phải tối ưu, và **cache là bắt buộc**.

## 3. Kiến trúc

```mermaid
flowchart LR
    U["Người dùng<br/>trình duyệt"] -->|"localhost:3000"| WEB["Next.js 16<br/>UI + proxy /api"]
    U -->|"localhost:8080/mã<br/>(domain ngắn)"| EDGE["nginx edge<br/>cache + cân bằng tải"]
    WEB --> EDGE
    EDGE --> A1["api-1<br/>Node/TS Fastify"]
    EDGE --> A2["api-2"]
    A1 & A2 --> R[("Redis<br/>cache link, đếm, giới hạn tốc độ<br/>stream 'clicks'")]
    A1 & A2 --> PG[("PostgreSQL<br/>links, click_minute,<br/>click_referrer")]
    R -->|"consumer group 'agg'"| W1["worker Python ×2"]
    W1 --> PG
```

- **Next.js** (UI): trang tạo link, bảng link, thống kê, hai phòng thí nghiệm. Route `/api/*` của Next.js là một proxy nhỏ (backend-for-frontend), nên trình duyệt không cần CORS.
- **edge** (nginx): đứng trước domain ngắn, giống một CDN thu nhỏ. Cân bằng tải giữa các API và **cache những gì API đánh dấu là public** (301, 404).
- **api** (Node.js/TypeScript, Fastify, 2 bản): vừa là API quản lý (`/api/...`) vừa xử lý chuyển hướng (`GET /:code`). Không giữ trạng thái gì quan trọng trong RAM, ngoài một khối số đếm (mục 4).
- **Redis**: cache tra cứu link, cache "mã không tồn tại", bộ đếm chung, giới hạn tốc độ tạo link, và stream `clicks`.
- **worker** (Python, 2 bản): đọc stream theo consumer group, cộng dồn rồi ghi vào Postgres. Dọn link hết hạn.
- **PostgreSQL**: nguồn sự thật của link và thống kê.

## 4. Sinh mã: hai cách

### 4.1 counter + base62 (mặc định)

```mermaid
flowchart LR
    S["Sequence Postgres<br/>INCREMENT BY 100"] -->|"1 lần gọi = 100 số"| B["Khối trong RAM<br/>của replica"]
    B -->|"n = 4217"| X["Xáo trộn<br/>n × K mod 62⁷"]
    X --> E["base62, đủ 7 ký tự"] --> C["mã: b4u5L61"]
```

- Số đến từ một sequence, nên **không bao giờ trùng**, không cần kiểm tra.
- Mỗi replica giữ sẵn 100 số (một lần `nextval` lấy cả khối), nên 100 link mới chỉ tốn 1 lần hỏi DB. Đổi lại, replica khởi động lại thì phần còn lại của khối bị bỏ (giống `segment` ở [chương 7](../ch07-unique-id-generator/)).
- **Xáo trộn**: nếu đổi thẳng 1, 2, 3 sang base62 thì mã sẽ là `0000001`, `0000002`... và ai cũng đi dò hết link của người khác được. Nhân với một số `K` không có ước chung với 62⁷ rồi lấy phần dư là một **song ánh** trên [0, 62⁷): mỗi số vẫn ra đúng một mã khác nhau, nhưng hai số liền nhau cho ra hai mã trông chẳng liên quan. Đây là che mắt, không phải mã hoá: ai biết `K` thì đảo ngược được.

### 4.2 băm SHA-256

```mermaid
flowchart TD
    U["URL"] --> H["SHA-256(URL)"] --> T["lấy 7 ký tự base62 đầu"] --> I{"INSERT ... ON CONFLICT (code) DO NOTHING"}
    I -->|"chèn được"| OK["xong"]
    I -->|"mã đã có URL khác dùng"| SALT["SHA-256(URL + '#1'), '#2', ..."] --> T
```

- Cùng URL luôn ra cùng mã đầu tiên, không cần sequence, mỗi máy tự tính được.
- Nhưng 7 ký tự chỉ là một phần nhỏ của hash, nên hai URL khác nhau có thể ra cùng mã: **va chạm**. Khi đó thêm muối và băm lại.
- Kiểm tra trùng không cần `SELECT` trước: dựa vào khoá chính và `ON CONFLICT DO NOTHING`, nên hai request đồng thời không thể cùng giành một mã.

Phòng thí nghiệm "Va chạm khi băm" dùng mã **2 ký tự** (chỉ 3.844 giá trị) để thấy va chạm ngay. Đo trong sandbox:

| Mã đã dùng trước khi chạy | 400 URL mới, số URL phải thử lại |
|---|---|
| 0 / 3.844 | 18–20 (~5%) |
| 400 / 3.844 | 65 (~16%) |

Càng đầy càng phải thử nhiều: xác suất lần đầu trúng mã đã dùng xấp xỉ tỉ lệ đã dùng. Với 7 ký tự và 12 tỉ link, tỉ lệ đó dưới 0,4%, nên gần như lần đầu là được.

### 4.3 Cùng URL thì trả lại mã cũ?

Link "thường" (không alias, không hết hạn) được đánh dấu `dedup`. Một unique index một phần `(url_hash, redirect, strategy) WHERE dedup` bảo đảm cùng URL, cùng kiểu chuyển hướng, cùng cách sinh mã thì chỉ có một mã. Hai request cùng lúc thì một bên dính lỗi unique và quay lại đọc mã của bên kia. Link có alias hoặc hạn dùng thì luôn tạo mới, vì người tạo muốn có mã riêng.

### 4.4 So sánh

| | counter + base62 | băm |
|---|---|---|
| Trùng mã | không thể | có, phải thử lại |
| Cần điều phối giữa máy | sequence chung | không |
| Mã có đoán được không | đã xáo trộn, khó đoán | không đoán được |
| Cùng URL cùng mã | nhờ index dedup | tự nhiên |
| Lỗ hổng số | có, khi replica khởi động lại | không áp dụng |

## 5. Chuyển hướng: 301 hay 302

```mermaid
sequenceDiagram
    participant B as Trình duyệt
    participant E as edge (nginx)
    participant A as api
    participant R as Redis
    participant P as Postgres
    B->>E: GET /7TFko2J
    alt edge đang giữ bản 301 còn hạn
        E-->>B: 301 (X-Edge-Cache: HIT), API không hề biết
    else
        E->>A: chuyển tiếp
        A->>R: GET l:7TFko2J
        alt có trong cache
            R-->>A: {url, 302}
        else chưa có
            A->>P: SELECT url, redirect, expires_at
            A->>R: SET l:7TFko2J (hết hạn sau 1 giờ)
        end
        A-)R: XADD clicks {code, ts, ref, ua}
        A-->>E: 302 + Cache-Control: no-store
        E-->>B: 302 Location: URL gốc
    end
```

| | 301 Moved Permanently | 302 Found |
|---|---|---|
| Ý nghĩa | "Link này luôn trỏ về đó" | "Lúc này trỏ về đó" |
| `Cache-Control` project trả về | `public, max-age=300` | `private, no-store` |
| Edge và trình duyệt | được giữ lại | không được giữ |
| Lượt bấm sau tới server? | thường là không | luôn luôn |
| Đếm lượt bấm | thiếu | đủ |
| Tải lên server | rất thấp | mọi lượt bấm |

Đo bằng phòng thí nghiệm "Thử bấm hàng loạt", 200 request qua edge:

- Link **302**: edge `MISS` cả 200 lần, Redis trúng 199/200, API nhận đủ 200 lần, p50 ~1,4 ms.
- Link **301**: edge `MISS` 1 lần rồi `HIT` 199 lần, API chỉ nhận 1 lần, p50 ~0,6 ms. Bảng thống kê chỉ đếm được **1** lượt bấm.

Một chi tiết dễ nhầm: với link 301, cột "Cache ứng dụng" hiện `miss` cả 200 lần. Đó là header `X-Cache: miss` của lần đầu, được edge giữ nguyên trong bản cache và gửi lại. API thật ra chỉ chạy đúng một lần.

Chọn thế nào: muốn giảm tải tối đa và không cần thống kê, dùng 301. Muốn đếm lượt bấm (marketing, A/B test) hoặc có thể đổi đích sau này, dùng 302. Project mặc định 302.

## 6. Ba lớp cache

```mermaid
flowchart LR
    B["Trình duyệt<br/>giữ 301"] --> E["Edge nginx<br/>giữ 301 và 404<br/>tối đa 300 s"] --> R["Redis<br/>mọi link, 1 giờ<br/>mã không tồn tại, 60 s"] --> P[("Postgres")]
```

- **Cache-aside trong Redis**: tra Redis trước, không có thì đọc Postgres rồi ghi vào Redis. Link có hạn dùng thì TTL của cache không vượt quá thời điểm hết hạn.
- **Cache "không tồn tại"** (negative cache): mã không có trong DB được nhớ 60 giây dưới dạng giá trị `-`. Nếu không có lớp này, ai đó dò mã ngẫu nhiên sẽ biến mỗi lần dò thành một truy vấn DB.
- **`proxy_cache_lock`** ở edge: nhiều request cùng lúc cho một mã chưa có trong cache thì chỉ một request đi tiếp vào API, số còn lại chờ kết quả đó. Tránh "đàn bò lao vào" (thundering herd) khi một link vừa được chia sẻ rộng.
- **Xoá link phải xoá cả cache**: `DELETE /api/links/:code` xoá dòng trong Postgres và khoá `l:code` trong Redis. Với link 302 thì lập tức thành 404. Với link 301 thì edge và trình duyệt **vẫn có thể giữ bản cũ tới hết `max-age`**: đây là cái giá của 301.
- **Tạo mã mới cũng xoá cache**: nếu mã từng được tra khi chưa tồn tại, Redis đang nhớ nó là "không có"; tạo xong phải xoá khoá đó.

## 7. Đếm lượt bấm không làm chậm chuyển hướng

```mermaid
sequenceDiagram
    participant A as api (mỗi lần chuyển hướng)
    participant S as Redis Stream "clicks"
    participant W as worker-1, worker-2 (group "agg")
    participant P as Postgres
    A-)S: XADD (không chờ kết quả)
    loop mỗi lô tối đa 500 sự kiện
        W->>S: XREADGROUP (chờ tối đa 2 s)
        W->>W: cộng dồn theo (mã, phút), (mã, nguồn), mã
        W->>P: 1 transaction: upsert click_minute, click_referrer, links.clicks
        W->>S: XACK + XDEL
    end
    Note over W,S: worker chết giữa chừng: sự kiện chưa ack được<br/>worker khác nhận lại sau 30 s (XAUTOCLAIM)
```

- Chuyển hướng chỉ tốn một lệnh `XADD` gửi đi không chờ. Postgres không nằm trên đường đi của lượt bấm.
- Hai worker trong cùng consumer group chia nhau sự kiện, không ai đếm trùng sự kiện của ai.
- Một lô 500 lượt bấm thành vài câu `UPSERT` thay vì 500 câu `UPDATE`.
- Worker dừng thì sự kiện nằm chờ trong stream; chạy lại là đếm tiếp. Redis bật `appendonly` để chúng không mất khi Redis khởi động lại.
- **Đánh đổi: ít nhất một lần (at-least-once)**. Nếu worker ghi Postgres xong nhưng chết trước khi `XACK`, lô đó sẽ được đọc lại và cộng hai lần. Muốn chính xác tuyệt đối thì ghi ID sự kiện cuối cùng đã xử lý vào cùng transaction và bỏ qua sự kiện cũ hơn, hoặc ghi từng sự kiện với khoá duy nhất. Biến `ACK_DELAY_S` của worker kéo dài khoảng hở đó để bạn tự tái hiện (bài thực hành 7).
- Thống kê luôn trễ vài giây: đó là giá của việc tách khỏi đường chuyển hướng.

## 8. Những thứ nhỏ nhưng cần

- **Hết hạn**: link có `expires_at`. Quá hạn trả `410 Gone` (khác 404: "từng có, giờ không còn"). Worker xoá link đã hết hạn quá 1 ngày.
- **Alias tự chọn**: chỉ chữ, số, `-`, `_`, dài 3–30, không trùng các đường dẫn dành riêng (`api`, `healthz`...). Trùng thì 409.
- **Kiểm tra URL**: chỉ `http`/`https` (chặn `javascript:`), tối đa 2.048 ký tự, và **không rút gọn link của chính domain ngắn**, vì một link ngắn trỏ vào link ngắn khác có thể tạo vòng lặp.
- **Giới hạn tốc độ tạo**: 60 link mỗi phút mỗi IP, cửa sổ cố định trong Redis (xem thuật toán tốt hơn ở [chương 4](../ch04-rate-limiter/)). Redis lỗi thì cho qua, không chặn tất cả.
- **Redis sập**: chuyển hướng vẫn chạy, đọc thẳng Postgres (`X-Cache: nocache`), chỉ mất phần đếm lượt bấm trong lúc đó.

## 9. Mô hình dữ liệu

```mermaid
erDiagram
    links {
        text code PK
        text url
        bytea url_hash "SHA-256 của URL"
        text strategy "counter | hash | alias"
        smallint redirect "301 | 302"
        boolean dedup
        boolean lab
        timestamptz created_at
        timestamptz expires_at
        bigint clicks
    }
    click_minute {
        text code PK
        timestamptz minute PK
        bigint n
    }
    click_referrer {
        text code PK
        text referrer PK
        bigint n
    }
    links ||--o{ click_minute : "theo phút"
    links ||--o{ click_referrer : "theo nguồn"
```

Không có khoá ngoại thật từ bảng thống kê sang `links`: xoá link không phải chờ xoá hàng nghìn dòng thống kê, và worker không lỗi khi ghi cho một link vừa bị xoá.

Khi một Postgres không còn đủ, bảng `links` chia shard theo `code` rất tự nhiên (tra cứu luôn theo `code`), dùng [consistent hashing](../ch05-consistent-hashing/).

## 10. Trên Kubernetes

```mermaid
flowchart TB
    subgraph ns["namespace sd-ch08"]
        I1["Ingress short.localtest.me"] --> WEB["web ×1"]
        I2["Ingress s.localtest.me<br/>(domain ngắn)"] --> EDGE["edge ×2"]
        WEB --> EDGE
        EDGE --> API["api: Deployment 2 → 10 (HPA)"]
        API --> REDIS[("redis StatefulSet<br/>appendonly")]
        API --> PG[("postgres StatefulSet")]
        WORKER["worker ×2"] --> REDIS
        WORKER --> PG
    end
```

- Hai host riêng: `short.localtest.me` cho UI, `s.localtest.me` cho link ngắn. Dịch vụ thật cũng tách vậy, để domain ngắn chỉ làm đúng một việc và cache được mạnh.
- API là Deployment có HPA theo CPU, vì chuyển hướng là đường nóng nhất.
- Mỗi pod edge có cache riêng. Nhiều edge thì cùng một link 301 có thể bị hỏi API một lần cho mỗi edge: chấp nhận được.

## 11. Cấu trúc thư mục

```
ch08-url-shortener/
├── api/                    Node.js 22 + TypeScript, Fastify
│   └── src/
│       ├── index.ts        API quản lý, chuyển hướng, cache, phòng thí nghiệm
│       ├── codes.ts        counter (khối 100 số) và băm có muối
│       ├── base62.ts       base62 và phép xáo trộn song ánh (có test)
│       ├── validate.ts     kiểm tra URL và alias (có test)
│       └── db.ts           migration
├── worker/worker.py        Python: consumer group, cộng dồn, dọn link hết hạn
├── edge/                   nginx: cache + cân bằng tải trước domain ngắn
├── web/                    Next.js 16 (App Router), proxy /api
├── k8s/                    namespace, postgres + redis, api/worker/edge/web + HPA + ingress
├── kustomization.yaml
├── docker-compose.yml
├── scripts/smoke-test.sh
└── diagrams.html
```

## 12. Chạy bằng Docker

```bash
cd vol1/ch08-url-shortener
docker compose up --build -d
./scripts/smoke-test.sh        # 11 bước kiểm tra
open http://localhost:3000
```

Thử bằng tay:

```bash
curl -s -X POST localhost:3000/api/links -H 'content-type: application/json' \
     -d '{"url":"https://example.com/rat/dai?x=1"}'
curl -si localhost:8080/<mã> | head -8       # xem 302, X-Cache, X-Edge-Cache
curl -s localhost:3000/api/links/<mã>/stats
```

## 13. Chạy trên Kubernetes (kind)

```bash
kind create cluster --name sd
docker compose build
kind load docker-image sd-ch08/api:dev sd-ch08/worker:dev sd-ch08/edge:dev sd-ch08/web:dev --name sd
kubectl apply -k .
kubectl -n sd-ch08 rollout status deploy/api
kubectl -n sd-ch08 port-forward svc/web 3000:3000 &
kubectl -n sd-ch08 port-forward svc/edge 8080:8080 &
```

Link ngắn trả về sẽ có dạng `http://s.localtest.me/<mã>` (giá trị `SHORT_BASE`); khi dùng port-forward, thay bằng `localhost:8080`.

## 14. Bài thực hành

1. **301 và 302**: tạo hai link tới cùng một URL, một 301 một 302. Bấm hàng loạt 200 lần mỗi link, so sánh `X-Edge-Cache`, số replica trả lời và số lượt bấm được đếm.
2. **Xoá link 301**: bấm vài lần cho edge giữ, rồi xoá. `curl` ngay: vẫn 301 từ edge cho tới hết 300 giây. Làm lại với 302: 404 ngay.
3. **Va chạm**: chạy phòng thí nghiệm với mã 2 ký tự nhiều lần. Ghi lại số lần thử lại khi bảng đầy dần. Thử tới khi gần hết 3.844 mã.
4. **Dò mã**: `for i in $(seq 200); do curl -s -o /dev/null localhost:8080/zz$i; done` hai lần. Lần hai, số "Lần đọc DB khi chuyển hướng" không tăng nhờ cache "không tồn tại" (và edge giữ 404).
5. **Xáo trộn**: tạo 5 link liên tiếp bằng counter, quan sát mã. Đổi `scramble` trong `base62.ts` thành trả về `n` và xem mã đoán được ra sao.
6. **Worker dừng**: `docker compose stop worker`, bấm 100 lần, xem "Sự kiện còn trong stream". Chạy lại worker, lượt bấm được đếm bù.
7. **Đếm hai lần**: đặt `ACK_DELAY_S=10` cho worker, bấm 50 lần, `docker compose kill worker` trong 10 giây đó, rồi chạy lại. Sau ~30 giây, link có hơn 50 lượt bấm.
8. **Redis sập**: `docker compose stop redis`. Chuyển hướng vẫn chạy (`X-Cache: nocache`), tạo link vẫn chạy, nhưng lượt bấm lúc đó không được đếm.
9. **Giới hạn tốc độ**: gửi 70 lệnh tạo trong một phút, xem lệnh thứ mấy bị 429.

## 15. Phát triển không dùng Docker

```bash
# Postgres (user/db/password: short) và Redis đang chạy ở máy
cd api && npm install && npm test && npm run build && SHORT_BASE=http://localhost:8080 npm start
cd worker && pip install -r requirements.txt && python worker.py
cd web && npm install && API_URL=http://localhost:8080 npm run dev   # cổng 3000
```

Không chạy edge thì API ở cổng 8080 đóng luôn vai domain ngắn (không có cache edge).

## 16. Giới hạn cố ý của project

- Next.js proxy gọi API thay cho trình duyệt, nên API thấy IP của Next.js chứ không phải IP người dùng: giới hạn tốc độ thật phải đặt ở lớp đứng trước (ingress, edge) hoặc proxy phải chuyển tiếp IP gốc.
- Không có tài khoản người dùng: ai cũng xoá được link nào.
- Không kiểm tra URL đích có độc hại không (dịch vụ thật quét danh sách lừa đảo, mã độc).
- Đếm lượt bấm ít nhất một lần, có thể đếm dư (mục 7).
- Một Postgres, một Redis, không replica.

## 17. Câu hỏi tự kiểm tra

1. Đọc:ghi là 100:1. Nếu thành 1:1 (vd dịch vụ dán văn bản), thiết kế nên đổi chỗ nào?
2. Vì sao xáo trộn bằng phép nhân mod 62⁷ không làm trùng mã? Điều kiện gì của `K` làm nó đúng?
3. Bạn cần đổi đích của một link đã phát hành dạng 301. Làm được không, và mất bao lâu để mọi người thấy đích mới?
4. Băm với 7 ký tự: khi nào nên đổi sang 8 ký tự? Đo bằng chỉ số nào?
5. Vì sao lượt bấm đi qua stream thay vì `UPDATE links SET clicks = clicks + 1` ngay trong lúc chuyển hướng?
6. Edge giữ 404 trong 60 giây. Có link vừa tạo đúng mã đó thì sao? Project xử lý ở lớp nào, và còn chỗ nào chưa xử lý?
7. Muốn đếm "số người khác nhau" bấm vào link (không phải số lượt), bạn sẽ dùng cấu trúc dữ liệu gì để không phải lưu mọi IP?
