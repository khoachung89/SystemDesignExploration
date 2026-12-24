# Chương 9 · Web crawler

> Tập 1, chương 9. Code, giải thích và sơ đồ ở đây đều do repo này tự viết; không chép nội dung sách.
> Xem sơ đồ phóng to được: mở [`diagrams.html`](./diagrams.html) trong trình duyệt.

## 1. Bài toán

Một crawler bắt đầu từ vài URL gốc (seed), tải trang, rút link, rồi lặp lại cho tới khi hết việc hoặc chạm giới hạn. Làm cho 10 trang thì một vòng `while` là đủ. Làm cho hàng tỉ trang thì phải trả lời được:

- **Hàng đợi đặt ở đâu** khi có hàng tỉ URL và nhiều máy cùng lấy việc?
- **Lịch sự**: không dội hàng trăm request vào cùng một website mỗi giây, và tôn trọng `robots.txt`.
- **Không làm lại việc cũ**: một URL đã thấy thì bỏ qua, nhưng tập "đã thấy" lớn tới mức không nhét vừa một `SET` thường.
- **Không lưu rác**: cùng một bài viết xuất hiện ở nhiều địa chỉ (mirror, tham số theo dõi, chữ hoa chữ thường).
- **Không bị lừa vào bẫy**: những trang sinh link vô tận, ví dụ một cuốn lịch cho phép bấm "tháng sau" mãi mãi.
- **Không chết theo một máy**: một crawler đột ngột tắt thì việc của nó phải được người khác nhặt lại.

Project này dựng một crawler nhỏ nhưng có đủ các mảnh trên, cùng một "internet giả" (`fakeweb`) để bạn thấy từng vấn đề xảy ra thật, đo được, mà không phải bò ra internet thật.

## 2. Ước lượng nhanh

Giả sử mục tiêu là 1 tỉ trang mỗi tháng (dùng cách tính ở [chương 2](../ch02-back-of-the-envelope-estimation/)):

| Đại lượng | Tính | Kết quả |
|---|---|---|
| Trang/giây trung bình | 1e9 ÷ (30 × 86 400) | ≈ 400 |
| Lúc cao điểm (×2) | | ≈ 800 |
| Dung lượng HTML/tháng | 1e9 × 500 KB | ≈ 500 TB |
| Giữ 5 năm | 500 TB × 12 × 5 | ≈ 30 PB |
| Bloom filter cho 10 tỉ URL, sai 1% | ≈ 9,6 bit/URL | ≈ 12 GB |

Con số cuối là lý do dùng Bloom filter: lưu 10 tỉ URL dạng chuỗi (trung bình ~80 byte) cần ~800 GB, còn Bloom chỉ cần ~12 GB và vẫn trả lời "chắc chắn chưa thấy" hoặc "có lẽ đã thấy".

## 3. Kiến trúc

```mermaid
flowchart LR
    UI["Web UI<br/>React + nginx :3000"] -->|/api| API["API điều khiển<br/>FastAPI :8000"]
    API --> R[("Redis<br/>frontier · Bloom · robots cache<br/>cấu hình · số liệu")]
    API --> PG[("PostgreSQL<br/>pages · contents · links")]
    subgraph Crawlers["Crawler × N (Python asyncio)"]
        C1["crawler-1<br/>6 task"]
        C2["crawler-2<br/>6 task"]
    end
    C1 & C2 <--> R
    C1 & C2 --> PG
    C1 & C2 -->|HTTP| FW["fakeweb (Go)<br/>news · shop · blog · mirror · slow · trap"]
    API -.->|/__stats| FW
```

| Thành phần | Công nghệ | Vai trò |
|---|---|---|
| `fakeweb/` | Go, chỉ thư viện chuẩn | Sáu website giả trong một tiến trình, phân biệt theo header `Host`. Đo khoảng cách giữa hai request vào cùng một host để kiểm tra crawler có lịch sự không. |
| `crawler/crawl/worker.py` | Python 3.13, asyncio, httpx | Lấy host từ frontier, tải trang, phân tích, đẩy link mới. Không giữ trạng thái riêng nên thêm bao nhiêu bản cũng được. |
| `crawler/crawl/api.py` | FastAPI | Gieo URL, đổi cấu hình lúc đang chạy, xem số liệu, xoá dữ liệu. |
| Redis 7 | | Frontier (hàng đợi theo host + lịch "khi nào host được tải tiếp"), Bloom filter, cache robots.txt, chống trùng nội dung. |
| PostgreSQL 17 | | Kết quả: trang nào, kết quả gì, nội dung, đồ thị link. |
| `web/` | React 19 + Vite, nginx | Bảng điều khiển: frontier theo host, độ lịch sự, luồng sự kiện, danh sách trang. |

Ngôn ngữ chọn theo việc: crawler là việc chờ mạng, asyncio của Python làm gọn; fakeweb cần chạy nhanh, đóng gói thành một file nhị phân nên dùng Go.

## 4. Vòng đời của một URL

```mermaid
flowchart TD
    L["Link tìm thấy trong trang"] --> N["Chuẩn hoá URL"]
    N -->|không hợp lệ| X1["bỏ"]
    N --> B{"Bloom filter:<br/>đã thấy?"}
    B -->|có lẽ đã thấy| X2["bỏ (seen_before)"]
    B -->|chắc chắn chưa| D{"độ sâu ≤ max_depth?<br/>host chưa vượt max_pages_per_host?"}
    D -->|không| X3["bỏ (bẫy / quá sâu)"]
    D -->|có| F["Vào frontier: q:&lt;host&gt;"]
    F --> T["Crawler nhận host khi tới giờ"]
    T --> RB{"robots.txt cho phép?"}
    RB -->|không| O1["ghi: robots"]
    RB -->|có| G["GET, giới hạn thời gian và dung lượng"]
    G -->|3xx| O2["ghi: redirect<br/>đích quay lại bước chuẩn hoá"]
    G -->|lỗi / 5xx| O3["ghi: error"]
    G -->|không phải HTML| O4["ghi: not_html"]
    G -->|HTML| H{"SHA-256 nội dung<br/>đã có?"}
    H -->|có| O5["ghi: duplicate, trỏ tới bản gốc"]
    H -->|chưa| O6["ghi: stored<br/>rút link → quay lại đầu"]
```

## 5. Frontier: hàng đợi theo host

Một hàng đợi chung cho mọi URL sẽ có vấn đề: trang chủ của một website thường có hàng trăm link nội bộ, nên hàng đợi sẽ toàn URL của cùng một host. Các crawler lấy liền nhau và dội vào host đó.

Cách ở đây là **mỗi host một hàng đợi**, cộng một sorted set ghi **thời điểm sớm nhất host đó được tải tiếp**:

```mermaid
flowchart LR
    subgraph Redis
        Q1["q:news.test (ZSET)<br/>URL, điểm = độ ưu tiên"]
        Q2["q:shop.test"]
        Q3["q:slow.test"]
        Z["hosts:ready (ZSET)<br/>news.test → 10:00:00.200<br/>shop.test → 10:00:00.150<br/>slow.test → 10:00:01.000"]
        BZ["hosts:busy, hosts:inflight (HASH)<br/>host → lượt thuê, URL đang tải"]
    end
    W["crawler"] -->|"TAKE (Lua): host có điểm ≤ bây giờ,<br/>chuyển sang busy, lấy 1 URL"| Z
    W -->|"RELEASE (Lua): điểm = bây giờ + delay"| Z
```

- `TAKE` là một script Lua, chạy nguyên khối trong Redis: lấy host đầu tiên đã tới giờ, đánh dấu đang bận, dời điểm của nó thêm 30 s (hạn thuê), trả về URL có điểm nhỏ nhất của host đó. URL rời `q:<host>` nhưng được chép sang `hosts:inflight` cho tới khi tải xong. Hai crawler không bao giờ cùng cầm một host.
- `RELEASE` trả host về `hosts:ready` với điểm = bây giờ + khoảng giãn cách. Giãn cách lấy từ `Crawl-delay` trong robots.txt nếu có, không thì từ cấu hình `default_delay_ms`.
- Một crawler chết giữa chừng thì host và URL nó cầm vẫn nằm trong `hosts:busy` và `hosts:inflight`. Hết hạn thuê, `TAKE` của crawler khác giao lại **đúng URL đó** trước khi lấy URL mới. Một URL được giao tối đa 3 lần, để một trang làm sập crawler không khoá host mãi mãi.
- Mỗi lượt thuê có một mã riêng. Crawler chậm quá 30 s rồi mới `RELEASE` thì mã không còn khớp, nên không nhả nhầm host người khác đang cầm.
- Còn một khe nhỏ: khi đang đưa link mới vào frontier, crawler ghi Bloom filter rồi mới đẩy vào hàng đợi. Chết đúng giữa hai việc đó thì link ấy bị coi là đã thấy và mất.

Nhờ vậy **độ song song nằm ở số host**, không phải số request vào một host: 12 task của hai crawler cùng chạy, nhưng mỗi host luôn chỉ có tối đa một request tại một thời điểm.

Trong hệ thật, frontier còn có **độ ưu tiên** (trang quan trọng tải trước, ví dụ theo PageRank hoặc tần suất thay đổi) và nằm phần lớn trên đĩa, chỉ đầu hàng đợi ở RAM. Project này chỉ có độ ưu tiên đơn giản: trang nông trước, URL có query string chờ thêm một chút.

## 6. Lịch sự với website

```mermaid
sequenceDiagram
    participant C as crawler
    participant R as Redis
    participant S as slow.test
    C->>R: TAKE → slow.test, /page/0
    C->>R: robots:slow.test có trong cache?
    R-->>C: chưa
    C->>S: GET /robots.txt
    S-->>C: Crawl-delay: 1
    C->>R: lưu robots:slow.test (1 giờ)
    Note over C: vừa gọi host xong, chờ 1 s trước trang đầu
    C->>S: GET /page/0
    S-->>C: 200 (sau 400 ms)
    C->>R: RELEASE slow.test, sẵn sàng lúc now + 1000 ms
    Note over R: trong 1 s đó, crawler khác nhận host khác
```

Bên `fakeweb` ghi lại khoảng cách giữa hai request liên tiếp vào mỗi host, ngay khi request tới, và đếm `too_fast` khi khoảng cách ngắn hơn `Crawl-delay`. Đo thật trên một lượt crawl:

| Host | Request | Khoảng cách ngắn nhất | Yêu cầu | Quá nhanh |
|---|---|---|---|---|
| news.test | 66 | 203 ms | 200 ms (mặc định) | 0 |
| shop.test | 63 | 204 ms | 200 ms | 0 |
| blog.test | 61 | 203 ms | 200 ms | 0 |
| slow.test | 14 | 1004 ms | 1000 ms (Crawl-delay) | 0 |

Lần đầu đo, slow.test có `too_fast = 1`: crawler tải robots.txt xong là tải trang đầu luôn, hai request cách nhau vài mili giây. Đó là lý do có bước "vừa gọi host xong, chờ trước trang đầu" ở sơ đồ trên.

**robots.txt** được cache 1 giờ trong Redis (`robots:<host>`). Nếu robots.txt trả 5xx, crawler coi như cấm hết trong 60 s rồi thử lại, vì website đang có vấn đề thì càng không nên tải thêm. Nếu 4xx (thường là 404), coi như website không đặt luật nào, cho phép hết.

## 7. Chuẩn hoá URL

Cùng một trang có thể mang nhiều địa chỉ. Trước khi hỏi Bloom filter, mọi URL đi qua `normalize()`:

| Trước | Sau | Vì sao |
|---|---|---|
| `HTTP://Shop.TEST:80/a` | `http://shop.test/a` | scheme và host không phân biệt hoa thường; cổng mặc định bỏ đi |
| `http://shop.test/a/./b/../c` | `http://shop.test/a/c` | rút gọn `.` và `..` |
| `http://shop.test/p?b=2&a=1` | `http://shop.test/p?a=1&b=2` | sắp xếp tham số |
| `http://shop.test/p?id=3&utm_source=mail` | `http://shop.test/p?id=3` | bỏ tham số theo dõi (`utm_*`, `fbclid`, `gclid`, `ref`, `sessionid`) |
| `http://shop.test/p#reviews` | `http://shop.test/p` | phần `#` không bao giờ gửi tới server |
| `mailto:…`, `javascript:…`, URL > 300 ký tự | bỏ | không phải trang web |

Shop giả cố tình rải đủ các kiểu link trên. Bài kiểm tra số 5 trong `smoke-test.sh` xác nhận không URL "bẩn" nào lọt vào bảng `pages`.

## 8. Bloom filter: "đã thấy URL này chưa?"

```mermaid
flowchart LR
    U["http://news.test/article/7"] --> H["blake2b → h1, h2"]
    H --> P["k = 7 vị trí:<br/>(h1 + i·h2) mod m"]
    P --> BM["Redis bitmap seen:bloom<br/>m = 2²⁴ bit = 2 MB"]
    BM -->|"cả 7 bit đều 1"| Y["có lẽ đã thấy → bỏ"]
    BM -->|"có ít nhất 1 bit 0"| N["chắc chắn chưa thấy → bật 7 bit, đưa vào frontier"]
```

- Kiểm tra và bật bit nằm trong một script Lua, nên hai crawler cùng gặp một URL thì chỉ một người được đưa nó vào frontier.
- **Sai một chiều**: Bloom có thể nói "đã thấy" khi thật ra chưa (bỏ sót một trang), nhưng không bao giờ nói "chưa thấy" khi đã thấy (không tải trùng). Với crawler, bỏ sót một ít chấp nhận được, tải trùng mới tốn kém.
- Xác suất báo nhầm ≈ (1 − e^(−k·n/m))^k. Với m = 2²⁴, k = 7, sau 360 URL con số này nhỏ tới mức không đáng kể; tới 1 triệu URL thì khoảng 0,2%. UI hiện con số này theo số URL thật.
- Bloom không xoá được phần tử. Muốn "quên" URL để crawl lại theo chu kỳ thì người ta dùng nhiều Bloom theo thời gian, hoặc counting Bloom filter.

## 9. Chống trùng nội dung

URL khác nhau vẫn có thể cùng nội dung: `mirror.test` chép lại toàn bộ bài của `blog.test`, chỉ khác menu điều hướng.

1. Bộ phân tích HTML gom chữ trong trang, **bỏ chữ nằm trong thẻ `<a>`** (menu, link "bài trước / bài sau").
2. Băm SHA-256 phần chữ đó.
3. `SET content:<hash> <url> NX` trong Redis: ai đặt được trước thì là bản gốc, người sau ghi `duplicate` và trỏ `duplicate_of` về bản gốc. Trang trùng không được rút link nữa, vì link của nó đã được rút ở bản gốc.

Lần đầu chạy, số trang trùng bằng 0: menu của mirror khác blog nên hash khác. Bỏ chữ trong link thì 57 trang blog/mirror được nhận ra là trùng. Hash chính xác như vậy chỉ bắt được bản sao y hệt; hệ thật dùng SimHash hoặc MinHash để bắt cả trang "gần giống".

## 10. Bẫy crawler

`trap.test/calendar/2026/1` có link sang tháng sau, tháng sau có link sang tháng sau nữa, cứ thế mãi. Hai lớp chặn:

| Lớp | Cấu hình | Đo được |
|---|---|---|
| Độ sâu tối đa | `max_depth = 6` | trap.test dừng ở 7 trang |
| Số URL tối đa mỗi host | `max_pages_per_host = 200` | đặt `max_depth = 1000`, `max_pages_per_host = 50`: dừng ở 50 trang, 1 URL bị chặn |

Giới hạn theo độ sâu chặn được bẫy nhưng cũng chặn luôn website sâu thật. Giới hạn theo host chặn được bẫy ở bất kỳ độ sâu nào nhưng cắt website lớn. Hệ thật thường kết hợp cả hai, cộng với phát hiện mẫu URL lặp (`/calendar/\d+/\d+`) và danh sách chặn do người duyệt.

## 11. Vài điều nhỏ nhưng cần

- **Cache DNS**: tra DNS mỗi request rất chậm khi tải hàng nghìn trang/giây. Crawler giữ kết quả tra trong bộ nhớ 5 phút. Biến `HOST_OVERRIDE` (`*.test=fakeweb:8080`) cho mọi host `.test` trỏ về fakeweb, vẫn gửi đúng header `Host`, giống như DNS trả về địa chỉ của fakeweb.
- **Giới hạn mỗi lần tải**: timeout 5 s, tối đa 1 MB, đọc dạng stream và cắt khi vượt (`too_big`). Một trang trả về vô tận không giữ được task mãi.
- **Chỉ phân tích HTML**: `Content-Type` khác `text/html` thì ghi `not_html` và không đọc thân.
- **Redirect**: không tự đi theo; ghi `redirect` rồi đưa URL đích qua chuẩn hoá và Bloom như một link bình thường. Nhờ vậy URL đích cũng được kiểm tra robots và giãn cách.
- **`rel="nofollow"`** và `<meta name="robots" content="nofollow">` được tôn trọng.
- **Cấu hình nóng**: crawler đọc hash `config` trong Redis mỗi lần lấy việc, nên đổi giãn cách, độ sâu, tạm dừng trên UI là có hiệu lực ngay.

## 12. Mô hình dữ liệu

```mermaid
erDiagram
    pages {
        text url PK
        text host
        int depth
        int status
        text outcome "stored, duplicate, robots, redirect, error, not_html, too_big, trap"
        text title
        text content_hash FK
        text duplicate_of
        int links_found
        int bytes
        int fetch_ms
        text worker
        timestamptz fetched_at
    }
    contents {
        text content_hash PK
        text first_url
        text body "chữ đã tách khỏi HTML"
    }
    links {
        text src FK
        text dst
    }
    pages ||--o| contents : "content_hash"
    pages ||--o{ links : "src"
```

Trong Redis:

| Khoá | Kiểu | Nội dung |
|---|---|---|
| `q:<host>` | ZSET | URL chờ tải của host đó, điểm = độ ưu tiên (nhỏ thì tải trước) |
| `hosts:ready` | ZSET | host → thời điểm được tải tiếp (ms) |
| `hosts:busy` | HASH | host → mã lượt thuê của crawler đang cầm |
| `hosts:inflight`, `hosts:tries` | HASH | host → URL đang tải dở và số lần đã giao |
| `seen:bloom` | STRING (bitmap) | Bloom filter 2²⁴ bit |
| `robots:<host>` | STRING, TTL 1 h | luật robots.txt đã phân tích |
| `content:<sha256>` | STRING | URL đầu tiên có nội dung đó |
| `host_count`, `depth`, `stats`, `events` | HASH / LIST | số liệu cho UI |
| `config` | HASH | cấu hình đổi được lúc chạy |

## 13. Mở rộng và chịu lỗi

```mermaid
flowchart TB
    subgraph K8s["Kubernetes · namespace sd-ch09"]
        ING["Ingress<br/>crawler.localtest.me"] --> WEB["web (nginx)"]
        WEB --> API["api"]
        HPA["HPA 2–8 theo CPU"] -.-> CR["crawler Deployment"]
        CR --> RS[("redis StatefulSet")]
        CR --> PS[("postgres StatefulSet")]
        CR --> FWS["fakeweb Service"]
        API --> RS
        API --> PS
    end
```

- **Thêm crawler**: `docker compose up -d --scale crawler=4` hoặc để HPA tự thêm pod. Không cần chia việc trước, vì mọi crawler cùng lấy từ một frontier.
- **Một crawler chết**: đã thử `kill -9` một trong hai crawler 3 giây sau khi bắt đầu. Crawler còn lại xong việc sau 16 s, vẫn lưu đủ 201 trang như khi không có sự cố. Host mà crawler chết đang cầm được nhả khi hết hạn thuê.
- **Redis là điểm nghẽn và điểm hỏng duy nhất** của bản mẫu này. Ở quy mô lớn, frontier được chia theo host cho nhiều máy (băm host như [chương 5](../ch05-consistent-hashing/)), mỗi máy giữ phần frontier của mình trên đĩa, và crawler nằm gần (về địa lý) với các website nó tải.
- **fakeweb chỉ chạy 1 bản** trên Kubernetes: nó đếm khoảng cách giữa các request theo host, hai bản sẽ mỗi bản chỉ thấy một nửa.

## 14. Cấu trúc thư mục

```
ch09-web-crawler/
├── fakeweb/            internet giả (Go): 6 host + /__stats
├── crawler/
│   ├── crawl/
│   │   ├── worker.py     vòng lặp crawl (asyncio)
│   │   ├── api.py        API điều khiển (FastAPI)
│   │   ├── frontier.py   TAKE / RELEASE / PUSH bằng Lua
│   │   ├── bloom.py      Bloom filter trên bitmap Redis
│   │   ├── robots.py     đọc và cache robots.txt
│   │   ├── normalize.py  chuẩn hoá URL
│   │   └── config.py     cấu hình nóng + schema Postgres
│   ├── tests/            pytest: normalize, bloom, robots
│   └── Dockerfile        một image cho cả crawler và API
├── web/                React + Vite, nginx chuyển /api
├── k8s/                namespace, data (Postgres, Redis), app
├── kustomization.yaml
├── docker-compose.yml
└── scripts/smoke-test.sh
```

## 15. Chạy bằng Docker

```bash
cd vol1/ch09-web-crawler
docker compose up --build -d
./scripts/smoke-test.sh          # 10 bước kiểm tra, ~30 s
```

Mở http://localhost:3000, bấm **Gieo 6 URL mẫu** và xem frontier rỗng dần. fakeweb nằm ở http://localhost:8090 (gửi header `Host`, ví dụ `curl -H 'Host: shop.test' localhost:8090/robots.txt`), API ở http://localhost:8000/docs.

## 16. Chạy trên Kubernetes (kind)

```bash
kind create cluster --name sd
for s in fakeweb crawler web; do
  docker build -t sd-ch09/$s:dev ./$s && kind load docker-image sd-ch09/$s:dev --name sd
done
kubectl apply -k .
kubectl -n sd-ch09 port-forward svc/web 3000:80
BASE=http://localhost:3000 ./scripts/smoke-test.sh
kubectl -n sd-ch09 scale deploy/crawler --replicas=4
```

## 17. Bài thực hành

1. **Tắt lịch sự**: đặt giãn cách mặc định = 0 rồi crawl lại. Cột "Khoảng cách ngắn nhất" tụt xuống vài mili giây; slow.test vẫn giữ 1 s vì nó có `Crawl-delay` riêng.
2. **Tăng giãn cách lên 1000 ms**: tổng thời gian crawl tăng bao nhiêu? Vì sao không tăng gấp 5 lần dù giãn cách tăng gấp 5? (Gợi ý: các host chạy song song.)
3. **Rơi vào bẫy**: đặt độ sâu tối đa = 1000 và số URL mỗi host = 100000, gieo `http://trap.test/`, xem cột "Đã thấy" của trap.test tăng mãi. Rồi đặt lại số URL mỗi host = 50.
4. **Giết một crawler giữa chừng**: `docker compose kill crawler` khi đang chạy với 2 bản, rồi `docker compose up -d --scale crawler=2`. Có URL nào bị mất không?
5. **Thêm crawler**: `--scale crawler=6`. Tốc độ (trang/giây) có tăng tuyến tính không? Với 6 host và giãn cách 200 ms, tốc độ tối đa lý thuyết là bao nhiêu?
6. **Bloom báo nhầm**: trong `bloom.py`, giảm `m` xuống 2¹⁰ bit rồi crawl lại. Số trang lưu được giảm vì Bloom nói "đã thấy" quá nhiều.
7. **Trùng nội dung**: sửa `LinkParser` để tính cả chữ trong link, chạy lại, xem số trang trùng của mirror.test về 0.
8. **Thêm một host** vào `fakeweb/main.go`, ví dụ một trang trả về 10 MB, và xem crawler ghi `too_big`.
9. **robots.txt lỗi**: cho shop.test trả 503 ở `/robots.txt`. Crawler xử lý thế nào và sau bao lâu thì thử lại?

## 18. Phát triển không dùng Docker

```bash
# Postgres (user/db/password: crawl, encoding UTF8) và Redis đang chạy ở máy
cd fakeweb && LISTEN=:8090 go run . &
cd crawler && python -m venv .venv && . .venv/bin/activate && pip install -r requirements.txt
export REDIS_URL=redis://localhost:6379 DATABASE_URL=postgresql://crawl:crawl@localhost:5432/crawl \
       FAKEWEB_URL=http://localhost:8090 HOST_OVERRIDE='*.test=localhost:8090'
uvicorn crawl.api:app --port 8000 &
NODE_NAME=crawler-1 python -m crawl.worker &
NODE_NAME=crawler-2 python -m crawl.worker &
pytest -q
cd ../web && npm install && npm run dev      # http://localhost:5173, chuyển /api sang :8000
```

Lưu ý: tạo database với encoding UTF8. Một cụm Postgres tạo bằng `initdb` không chỉ định locale có thể ra `SQL_ASCII`, khi đó psycopg trả cột `text` về dạng `bytes`.

## 19. Giới hạn cố ý của project

- Không chạy JavaScript trong trang: trang dựng bằng JS sẽ thấy trống. Hệ thật dùng trình duyệt không giao diện (headless) cho những trang này, và tốn hơn nhiều.
- Không crawl lại theo chu kỳ, không ưu tiên trang quan trọng.
- Không lưu HTML gốc, chỉ lưu tiêu đề, chữ đã tách và hash, ngay trong Postgres. Hệ thật lưu HTML vào object storage.
- Một Redis duy nhất cho frontier; xem mục 13 về cách chia khi lớn.
- Chống trùng chỉ bắt bản sao y hệt, không bắt trang gần giống.

## 20. Câu hỏi tự kiểm tra

1. Vì sao frontier xếp theo host thay vì một hàng đợi chung? Điều gì xảy ra nếu chỉ có 1 host và 12 task?
2. Bloom filter sai theo chiều nào, và vì sao chiều đó chấp nhận được với crawler?
3. Cần bao nhiêu bit để lưu 1 tỉ URL với tỉ lệ báo nhầm 1%?
4. Vì sao crawler không tự đi theo redirect mà đưa URL đích quay lại frontier?
5. Chống trùng bằng SHA-256 bỏ sót trường hợp nào? SimHash xử lý chúng ra sao?
6. Một crawler chết khi đang cầm host. Hạn thuê 30 s quá dài hay quá ngắn? Nếu đặt 1 s thì sao?
7. Muốn crawl lại mỗi trang tin tức mỗi giờ nhưng trang giới thiệu công ty mỗi tháng, bạn đổi frontier thế nào?
8. Vì sao kiểm tra robots.txt phải làm ở bước tải (sau khi lấy URL ra), chứ không ở bước đưa URL vào frontier?
