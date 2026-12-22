# Chương 3 · Bản đồ và tìm đường ("Lối Đi")

> Tập 2, chương 3. Code, giải thích và sơ đồ ở đây đều do repo này tự viết; không chép nội dung sách.
>
> Xem sơ đồ phóng to được: mở [`diagrams.html`](./diagrams.html) trong trình duyệt.

"Lối Đi" là một ứng dụng bản đồ thu nhỏ chạy trên một **thành phố bịa ra** (tên phố, cầu, chợ, trường đều là tên tự đặt). Bạn bấm điểm A và B, hệ thống vẽ đường đi, báo thời gian có tính kẹt xe, và 250 chiếc xe mô phỏng liên tục gửi điểm GPS về để cập nhật tốc độ thật trên từng đoạn đường.

Mục tiêu học: thấy rõ bốn mảnh ghép mà mọi ứng dụng bản đồ đều có.

1. **Dữ liệu đường được cắt thành ô (tile)**, để máy tìm đường chỉ tải đúng phần cần.
2. **Ảnh bản đồ được vẽ sẵn theo ô** và nằm trong cache (CDN), vì mọi người cùng xem một ảnh.
3. **Luồng GPS** từ hàng nghìn xe đi qua một hàng đợi, được khớp vào đoạn đường, rồi thành tốc độ thật.
4. **Tìm đường có tính giao thông** và tính lại thời gian khi đang đi.

---

## 1. Chạy thử

```bash
docker compose up --build -d
./scripts/smoke-test.sh          # 10 bài kiểm tra qua cổng web
```

Mở http://localhost:3000.

- Gõ "hoa sua" vào ô A (không cần dấu), chọn một kết quả; gõ "cho" vào ô B.
- Hoặc bấm thẳng lên bản đồ: lần đầu là A, lần hai là B.
- Bật "Gây kẹt xe", bấm vào giữa đường vừa vẽ, đợi khoảng một phút rồi bấm lại A/B: đường đổi.
- Tích "Theo dõi chuyến đi" để thấy thời gian còn lại được tính lại mỗi 10 giây.

Dừng: `docker compose down -v`.

## 2. Các thành phần

| Thành phần | Công nghệ | Vai trò |
|---|---|---|
| `web` | React + Vite, nginx 1.29 | Giao diện; nginx là cổng vào và đóng vai CDN cho ảnh bản đồ |
| `builder` | Python | Dựng thành phố, cắt dữ liệu đường thành 52 ô JSON, nạp tên phố vào PostgreSQL |
| `objstore` | nginx | Thay cho S3/GCS: phục vụ file ô dữ liệu đường |
| `router` ×2 | Go (chỉ thư viện chuẩn) | Tìm đường A*, giữ LRU các ô đã tải, đọc tốc độ thật từ Redis |
| `tiles` | Go (cùng image) | Vẽ ảnh PNG 256 px cho bản đồ nền và lớp giao thông |
| `api` | Python FastAPI | Tìm kiếm tên, nhận điểm GPS, quản lý vùng kẹt |
| `traffic` | Python | Đọc luồng GPS, khớp điểm vào đoạn đường, tính tốc độ trung bình |
| `sim` | Python | 250 xe tự lái theo đường do router chỉ, gửi GPS theo lô |
| `db` | PostgreSQL 17 + pg_trgm | Tên phố, địa điểm, chỉ mục trigram cho tìm kiếm gần đúng |
| `redis` | Redis 7 | Stream `gps`, hash tốc độ `traffic:{ô}`, danh sách vùng kẹt |

```mermaid
flowchart LR
  U[Trình duyệt] --> W[nginx web<br/>cổng vào + cache ảnh]
  W -->|/v1/route, /v1/eta| R1[router 1]
  W --> R2[router 2]
  W -->|/tiles, /traffic| T[tiles<br/>vẽ PNG]
  W -->|/api, /v1/locations| A[api FastAPI]
  B[builder<br/>chạy một lần] -->|52 file JSON| O[(objstore<br/>file ô dữ liệu)]
  B -->|tên phố, địa điểm| P[(PostgreSQL)]
  R1 -->|tải ô khi cần| O
  R2 --> O
  T --> O
  A --> P
  A -->|XADD gps| RD[(Redis)]
  S[sim: 250 xe] -->|lô GPS| A
  S -->|xin đường| R1
  TR[traffic worker] -->|XREADGROUP| RD
  TR -->|HSET traffic:ô| RD
  TR -->|tải ô một lần| O
  R1 -->|đọc tốc độ thật| RD
  T -->|đọc tốc độ thật| RD
```

## 3. Thành phố bịa ra

`builder/app/city.py` dựng thành phố từ một hạt giống cố định (seed 7), nên lần nào chạy cũng ra đúng một thành phố.

- Lưới đường hơi lệch cho tự nhiên, bước khoảng 260 m, hình tròn.
- Một con sông cong chữ S chia đôi thành phố; chỉ **4 cây cầu** nối hai bờ.
- Cứ 6 hàng có một đại lộ (50 km/h); đường nhỏ 30 km/h; 5% đường nhỏ là một chiều.
- Một vành đai ngoài 70 km/h, qua sông bằng cầu riêng.
- 208 địa điểm: chợ, trường, bệnh viện, công viên...

Kết quả đo: **2.665 nút, 4.970 đoạn đường**, 204 đoạn một chiều, 93 tên phố. Dựng mất 0,2–0,3 giây.

Vì sao bịa? Để ví dụ chạy được mà không cần tải dữ liệu bản đồ thật hàng trăm MB, và để thấy rõ hiệu ứng "nút cổ chai": sông chỉ có 4 cầu, nên kẹt một cầu là đủ đổi đường cả thành phố.

## 4. Cắt dữ liệu đường thành ô

Máy tìm đường không cần cả thế giới trong bộ nhớ. Nó chỉ cần vùng quanh A, quanh B và dải ở giữa.

`builder/app/tiles.py` chia theo lưới 0,02° (khoảng 2,2 km × 2,1 km ở vĩ độ này). Mỗi ô là một file JSON:

```json
{ "tile": "1051_5292",
  "nodes": [[id, lat, lng], ...],
  "edges": [[edgeId, từ_nút, tới_nút, ô_của_nút_đích, dài_m, km/h, loại, tên], ...] }
```

Điểm mấu chốt: mỗi đoạn đường ghi luôn **ô chứa nút đích**. Khi A* đi tới mép ô, nó biết ngay phải tải ô nào tiếp, không cần chỉ mục toàn cục.

Kết quả đo: **52 ô, 9.736 đoạn có hướng, tổng 832 KB**, cộng `manifest.json` (khung bao, đường sông).

```mermaid
flowchart TB
  subgraph Builder
    G[Đồ thị đường<br/>2.665 nút] --> C{Nút thuộc ô nào?<br/>floor lat/0.02, floor lng/0.02}
    C --> F1[1050_5290.json]
    C --> F2[1050_5291.json]
    C --> F3[... 52 file]
    G --> M[manifest.json]
  end
  F1 & F2 & F3 & M --> O[(objstore)]
  O -->|GET khi A* chạm tới| RT[router: LRU 40 ô]
```

## 5. Tìm đường: A* trên thời gian

`router/internal/graph/route.go`

1. **Bám đường (snap)**: tìm nút gần A nhất trong 3×3 ô quanh nó. Xa hơn 1.500 m thì trả 404 "không có đường gần đó".
2. **A\***: chi phí là **giây**, không phải mét. Mỗi đoạn tốn `dài / tốc_độ`, trong đó tốc độ là tốc độ thật (nếu có số liệu dưới 5 phút) hoặc tốc độ giới hạn.
3. **Ước lượng còn lại**: khoảng cách đường chim bay chia cho 70 km/h (tốc độ nhanh nhất trong thành phố). Ước lượng không bao giờ lớn hơn thực tế, nên A* vẫn ra đường tối ưu.
4. **Gom chỉ dẫn**: các đoạn liền nhau cùng tên phố gộp thành một bước.

```mermaid
flowchart TD
  S[Nhận from, to] --> SN[Bám vào nút gần nhất<br/>trong 3×3 ô]
  SN -->|xa hơn 1,5 km| E404[404 không có đường]
  SN --> PQ[Hàng đợi ưu tiên<br/>f = g giây + h ước lượng]
  PQ --> POP[Lấy nút có f nhỏ nhất]
  POP -->|là đích| OUT[Dựng đường, gom bước,<br/>tính lại thời gian nếu đường trống]
  POP --> NB[Duyệt các đoạn đi ra]
  NB --> TL{Ô của nút kế<br/>đã có trong LRU?}
  TL -->|chưa| DL[Tải từ objstore<br/>chung một lần tải]
  TL -->|có| SP[Tốc độ thật từ Redis<br/>cache 5 giây mỗi ô]
  DL --> SP
  SP --> PQ
```

Kết quả đo (máy sandbox, router chạy trực tiếp, LRU 40 ô):

| Chuyến | Dài | Có kẹt | Nếu trống | Ô dùng | Nút duyệt | Tính mất |
|---|---|---|---|---|---|---|
| Ngắn, cùng bờ | 7,3 km | 687 s | 605 s | 16 | 491 | 6,5 ms |
| Trung bình, qua sông | 14,8 km | 1.219 s | 1.099 s | 35 | 1.566 | 53 ms |
| Chéo thành phố | 22,9 km | 1.328 s | 1.239 s | 43 | 1.693 | 46 ms |

Gọi lại chuyến trung bình qua nginx khi ô đã nằm trong LRU: **19–28 ms**.

Nhận xét thật: ước lượng 70 km/h khá yếu vì phần lớn thành phố chỉ 30 km/h, nên A* duyệt gần hết các nút. Xem bài thực hành 6.

## 6. LRU ô dữ liệu và chuyện "40 < 52"

Mỗi router giữ tối đa `TILE_CACHE` ô. Trong lúc đo, LRU là 40 trong khi thành phố có 52 ô, nên chuyến dài liên tục đẩy ô cũ ra:

```
routes 320, tile_fetches 1.714, tiles_evicted 1.674, tile_hits 446.208
```

Tỉ lệ trúng vẫn trên 99,6% vì mỗi chuyến chạm cùng một ô hàng trăm lần. Docker compose và k8s đặt `TILE_CACHE=60` để cả thành phố nằm vừa. Với bản đồ thật cả nước, bạn không bao giờ chứa hết, nên LRU và việc chia vùng router theo địa lý mới quan trọng.

## 7. Ảnh bản đồ và CDN

`router/cmd/tiles` vẽ PNG 256 px theo chuẩn Web Mercator (`/tiles/{z}/{x}/{y}.png`), chỉ dùng thư viện chuẩn Go. Dưới mức phóng 13 thì ẩn đường nhỏ cho bản đồ đỡ rối.

Có hai loại ảnh với hai cách cache khác nhau:

| Ảnh | Đổi khi nào | Cache ở nginx | Cache-Control |
|---|---|---|---|
| Bản đồ nền `/tiles/` | Chỉ khi dựng lại thành phố | 1 ngày | max-age 86400 |
| Lớp giao thông `/traffic/` | Liên tục theo xe | 15 giây | max-age 15 |

`proxy_cache_lock on`: nếu 100 người cùng mở một ô mới, chỉ 1 yêu cầu đi xuống máy vẽ, 99 người còn lại đợi ảnh đó.

Đo được: vẽ một ô mất **17–44 ms**; lấy lại từ cache nginx **0,34 ms** (ô 22 KB). Nghĩa là cache nhanh hơn khoảng 50–130 lần, và máy vẽ chỉ làm việc một lần cho mỗi ô.

```mermaid
sequenceDiagram
  participant B as Trình duyệt
  participant N as nginx (CDN)
  participant T as tiles (Go)
  participant O as objstore
  B->>N: GET /tiles/14/13010/7213.png
  N->>N: Tra cache, MISS
  N->>T: chuyển tiếp
  T->>O: tải ô dữ liệu đường nếu chưa có
  T-->>N: PNG, X-Render-Ms 44
  N-->>B: PNG, X-Cache-Status MISS
  B->>N: cùng ô, người khác
  N-->>B: PNG từ đĩa, X-Cache-Status HIT
```

## 8. Luồng GPS: từ xe tới tốc độ đoạn đường

Xe không gửi từng điểm. Mỗi xe đo 4 giây một lần, gom 3 điểm, 12 giây gửi một lô. 250 xe nghĩa là khoảng 21 yêu cầu/giây thay vì 63.

```mermaid
sequenceDiagram
  participant S as Xe (sim)
  participant A as api
  participant R as Redis stream gps
  participant W as traffic worker
  participant H as Redis traffic:ô
  S->>A: POST /v1/locations, 3 điểm
  A->>A: bỏ điểm cũ hơn 5 phút hoặc tương lai hơn 30 s
  A->>R: XADD gps MAXLEN 200000
  A-->>S: 202 accepted
  W->>R: XREADGROUP traffic, 2000 mục
  W->>W: so với điểm trước của cùng xe, tính tốc độ
  W->>W: khớp vào đoạn gần nhất cùng hướng, trong 35 m
  W->>W: trung bình trượt EWMA hệ số 0,3
  W->>H: mỗi 2 s, HSET traffic:ô đoạn "kmh,thời_điểm"
  W->>R: XACK
```

Vì sao trả 202 chứ không phải 200: API chỉ hứa "đã nhận vào hàng đợi", chưa hứa "đã xử lý". Nếu worker chết, các mục chưa XACK vẫn nằm trong nhóm và được đọc lại khi worker lên (`backlog` ở đầu vòng lặp).

**Khớp điểm vào đường (map matching)** ở `api/app/matcher.py`: lưới 0,001° để tra nhanh; chọn đoạn gần nhất **có hướng giống hướng xe đi**. Nhờ đó xe trên làn đi về không bị tính vào làn đi tới.

Đo sau vài phút chạy: **29.719 điểm nhận, 29.466 khớp được (99,2%)**, 1.929 đoạn có tốc độ thật, 251 xe, độ trễ hàng đợi 0. Toàn bộ Redis dùng 3,6 MB.

## 9. Tìm đường có tính kẹt xe

Router đọc `traffic:{ô}` cho từng ô nó chạm tới (cache 5 giây mỗi ô) và bỏ qua số liệu cũ hơn 5 phút. Nếu Redis chết, router dùng tốc độ giới hạn và vẫn trả đường.

Mỗi kết quả có hai con số:

- `duration_s`: theo tốc độ thật lúc này.
- `freeflow_s`: cùng đường đó nếu đường trống.

Giao diện vẽ thêm đường "nếu trống" bằng nét đứt màu tím, để bạn thấy khi nào hệ thống chọn đường khác vì kẹt.

**Thử nghiệm kẹt xe** (đo thật): tạo vùng kẹt bán kính 600 m ở giữa chuyến 21.01,105.80 → 21.05,105.88. Xe đi qua vùng đó chạy 20% tốc độ.

| Thời điểm | Thời gian trên đường cũ | Đường tốt nhất mới |
|---|---|---|
| Trước khi kẹt | 1.165 s | |
| +30 s | 1.171 s | |
| +1 phút | 1.193 s | |
| +2 phút | 1.249 s | 1.181 s, đường khác dài 14.752 m |

Đường cũ chậm dần vì phải đợi xe mô phỏng thật sự đi qua và gửi số liệu về. Đây là bản chất của dữ liệu giao thông từ GPS: không ai "báo" kẹt, hệ thống tự nhận ra từ tốc độ.

## 10. Theo dõi chuyến đi và đề xuất đường mới

Khi bật "Theo dõi chuyến đi", mỗi 10 giây trình duyệt:

1. Gửi danh sách đoạn của đường đang đi lên `POST /v1/eta` để tính lại thời gian (không tìm đường mới, rất nhẹ).
2. Hỏi `/v1/route` xem có đường mới nhanh hơn không.
3. Chỉ gợi ý đổi đường nếu nhanh hơn **ít nhất 60 giây**. Ngưỡng này tránh việc cứ vài giây lại nhảy đường vì chênh vài giây.

```mermaid
sequenceDiagram
  participant B as Trình duyệt
  participant R as router
  participant H as Redis traffic
  loop mỗi 10 giây
    B->>R: POST /v1/eta, danh sách đoạn đang đi
    R->>H: tốc độ thật các ô liên quan
    R-->>B: thời gian còn lại
    B->>R: GET /v1/route?traffic=1
    R-->>B: đường tốt nhất lúc này
    B->>B: nhanh hơn 60 s trở lên thì gợi ý đổi
  end
```

## 11. Tìm kiếm tên phố không dấu

Người dùng gõ "hoa sua" chứ ít ai gõ "Hoa Sữa". `text.plain()` bỏ dấu, đổi đ thành d, viết thường. Cột `plain` có chỉ mục **trigram** (`pg_trgm`), nên gõ sai một chữ vẫn ra:

```sql
-- p = 'hoa sua' (đã bỏ dấu); làm tương tự với bảng places rồi gộp lại
SELECT name, similarity(plain, p)
       + CASE WHEN plain LIKE p || '%' THEN 1      -- bắt đầu bằng chữ đã gõ: ưu tiên nhất
              WHEN plain LIKE '%' || p || '%' THEN 0.5
              ELSE 0 END AS score
FROM streets
WHERE plain % p OR plain LIKE '%' || p || '%'      -- % là "giống nhau đủ nhiều" theo trigram
ORDER BY score DESC LIMIT 8;
```

Kết quả: "hoa sua" ra Phố Hoa Sữa, Đường Hoa Sữa, Đại lộ Hoa Sữa; "benh vien" ra các bệnh viện.

## 12. Dữ liệu được lưu ở đâu

```mermaid
erDiagram
  STREETS {
    text name PK
    text plain "không dấu, chỉ mục trigram"
    text cls "local, avenue, ring, bridge"
    float lat
    float lng
    int segments
  }
  PLACES {
    int id PK
    text name
    text plain "chỉ mục trigram"
    text kind
    float lat
    float lng
  }
```

| Nơi | Khoá | Nội dung | Sống bao lâu |
|---|---|---|---|
| objstore | `routing/{ô}.json` | Nút và đoạn đường của ô | Tới lần dựng lại |
| Redis | `gps` (stream) | Điểm GPS thô | Giữ 200.000 mục mới nhất |
| Redis | `traffic:{ô}` (hash) | đoạn → "km/h,thời điểm" | 10 phút sau xe cuối |
| Redis | `traffic:stats` | Số điểm nhận, khớp, số xe | Ghi đè mỗi 2 s |
| Redis | `incidents` (hash) | Vùng kẹt do người dùng tạo | Tự xoá khi hết hạn |

Ý chính: dữ liệu đường (ít đổi, đọc nhiều) nằm ở dạng file tĩnh rẻ và dễ nhân bản; dữ liệu giao thông (đổi liên tục, mất cũng không sao) nằm trong bộ nhớ.

## 13. API

| Phương thức | Đường dẫn | Mô tả |
|---|---|---|
| GET | `/v1/route?from=lat,lng&to=lat,lng&traffic=1` | Đường đi; 400 nếu toạ độ sai, 404 nếu không có đường |
| POST | `/v1/eta` `{edges}` | Tính lại thời gian cho đường đang đi |
| GET | `/v1/manifest` | Khung bao thành phố, số ô |
| GET | `/v1/stats` | Số liệu LRU của router (gọi thẳng router) |
| GET | `/tiles/{z}/{x}/{y}.png` | Ảnh bản đồ nền |
| GET | `/traffic/{z}/{x}/{y}.png` | Ảnh lớp giao thông trong suốt |
| GET | `/api/search?q=` | Tìm tên phố và địa điểm |
| POST | `/v1/locations` `{driver, points}` | Gửi lô GPS, tối đa 200 điểm; trả 202 |
| GET/POST/DELETE | `/api/incidents` | Vùng kẹt mô phỏng |
| GET | `/api/traffic` | Số liệu worker giao thông |

## 14. Kubernetes

```bash
kind create cluster
for s in builder objstore router api web; do
  docker build -t sd-v2-ch03-$s:latest ./$s && kind load docker-image sd-v2-ch03-$s:latest
done
kubectl apply -k .
kubectl -n sd-v2-ch03 port-forward svc/web 3000:80
```

```mermaid
flowchart TB
  subgraph ns[namespace sd-v2-ch03]
    WEB[web Deployment<br/>NodePort 30303] --> RT[router Deployment<br/>HPA 2-12 theo CPU]
    WEB --> TI[tiles Deployment ×2]
    WEB --> API[api Deployment ×2]
    subgraph OS[objstore Deployment ×2]
      INIT[init: builder MODE=tiles] --> ED[(emptyDir)]
      ED --> NG[nginx]
    end
    RT --> NG
    TI --> NG
    JOB[Job load-names<br/>builder MODE=db] --> PG[(postgres StatefulSet)]
    API --> PG
    API --> RD[(redis)]
    TRF[traffic ×1] --> RD
    SIM[sim ×1] --> API
  end
```

Một vài lựa chọn đáng chú ý:

- **objstore dựng ô ngay trong init container**: thành phố sinh từ seed cố định nên mọi pod có cùng file, không cần ổ đĩa dùng chung. Thực tế bạn sẽ dùng S3 và một Job dựng ô theo lịch.
- **router tự co giãn theo CPU**: tìm đường là việc thuần tính toán và không giữ trạng thái gì quan trọng, nên thêm pod là xong.
- **traffic chỉ 1 pod**: worker nhớ điểm cuối của từng xe để tính tốc độ. Hai pod chia nhau stream thì mỗi pod chỉ thấy một nửa số điểm của mỗi xe. Muốn mở rộng thì chia stream theo xe (`gps:0..N`), mỗi pod một phần.

## 15. Bài thực hành

1. **Cache hoạt động thế nào**: `curl -sI localhost:3000/tiles/14/13010/7213.png` hai lần, xem `X-Cache-Status` đổi từ MISS sang HIT. Làm tương tự với `/traffic/`, đợi 16 giây rồi gọi lại.
2. **Nút cổ chai**: tạo vùng kẹt bán kính 800 m quanh một cây cầu. Sau 2 phút, tìm đường qua sông và xem đường chuyển sang cầu khác.
3. **LRU quá nhỏ**: đặt `TILE_CACHE: "8"` cho router, chạy lại, tìm vài chuyến dài và xem `tiles_evicted` trong `docker compose exec router wget -qO- localhost:8080/v1/stats`.
4. **Redis chết**: `docker compose stop redis`. Tìm đường vẫn chạy (theo tốc độ giới hạn, `live_segments` về 0); gửi GPS thì lỗi. Bật lại và xem số liệu quay về.
5. **Worker chết giữa chừng**: `docker compose stop traffic` 1 phút rồi `start`. Xem `/api/traffic`: `lag` tăng rồi về 0, không mất điểm nào.
6. **Ước lượng mạnh hơn**: trong `route.go`, đổi hằng số `maxKmh` dùng cho ước lượng từ 70 xuống 40. `nodes_expanded` giảm mạnh nhưng có lúc ra đường không tối ưu. Vì sao?
7. **Lô GPS lớn hơn**: đổi sim gửi 60 giây một lần. Số yêu cầu/giây giảm, nhưng bản đồ giao thông phản ứng chậm hơn bao lâu?
8. **Tăng xe**: `SIM_DRIVERS=1000`. Theo dõi `lag` và CPU của `traffic`. Khi nào cần chia stream?
9. **Ngưỡng đổi đường**: hạ ngưỡng 60 giây trong `App.tsx` xuống 5 giây, bật theo dõi chuyến đi và quan sát đường gợi ý nhảy qua lại.

## 16. Phát triển không dùng Docker

```bash
# PostgreSQL và Redis chạy sẵn trên máy
cd builder && pip install -r requirements.txt
TILES_DIR=/tmp/routing DATABASE_URL=postgresql://... python -m app.main
cd /tmp && mkdir -p obj && ln -s /tmp/routing obj/routing && python3 -m http.server 8090 -d obj
cd router && TILES_URL=http://localhost:8090/routing go run ./cmd/router   # :8080
cd router && TILES_URL=http://localhost:8090/routing go run ./cmd/tiles    # :8081
cd api && pip install -r requirements.txt && uvicorn app.api:app --port 8000
cd api && python -m app.traffic      # cửa sổ khác
cd api && python -m app.sim          # cửa sổ khác
cd web && npm install && npm run dev # Vite chuyển /api, /v1, /tiles tới đúng cổng
```

Kiểm thử: `cd builder && pytest` (5 bài), `cd api && pytest` (3 bài), `cd router && go vet ./...`.

## 17. Đã kiểm tra những gì

- Mọi thành phần chạy trực tiếp trên máy (PostgreSQL 16, Redis 7, nginx 1.24) sau một nginx dùng chung cấu hình với image: smoke test **10/10**.
- Thử nghiệm kẹt xe ở mục 9 và số liệu ở các mục 5, 7, 8 đều đo trong lúc 250 xe mô phỏng đang chạy.
- `docker compose config` hợp lệ; các file k8s qua kiểm tra schema Kubernetes 1.33.
- **Chưa kiểm tra**: build image và chạy `docker compose up` (sandbox không tải được image từ Docker Hub), chạy trên cụm k8s thật, mở giao diện trong trình duyệt thật.

## 18. Giới hạn cố ý

- Không có làn đường, cấm rẽ, đèn giao thông. Thời gian rẽ coi như 0.
- Bản đồ nền vẽ đơn giản, không có nhãn chữ trên ảnh.
- Một thành phố, không có chia vùng giữa các router. Bản thật sẽ cho mỗi nhóm router phụ trách một vùng và nối các vùng bằng đồ thị rút gọn.
- Tìm đường A* thường. Hệ thống thật dùng kỹ thuật tiền xử lý (Contraction Hierarchies, ALT...) để trả lời trong vài ms trên đồ thị hàng trăm triệu nút.
- Không có xác thực người gửi GPS.

## 19. Câu hỏi tự kiểm tra

1. Vì sao chi phí A* tính bằng giây thay vì mét? Khi nào hai cách cho cùng kết quả?
2. Vì sao mỗi đoạn đường lưu sẵn ô của nút đích?
3. Ảnh bản đồ nền và ảnh giao thông nên có thời gian cache khác nhau thế nào, và vì sao?
4. Tại sao API nhận GPS trả 202 thay vì 200? Nếu worker chết thì điểm GPS đi đâu?
5. Map matching mà bỏ qua hướng đi thì sai ở chỗ nào?
6. Router làm gì khi Redis không trả lời? Như vậy có đúng không?
7. Ngưỡng 60 giây khi đổi đường giải quyết vấn đề gì?
8. Muốn chạy 3 pod `traffic` thì phải đổi thiết kế stream thế nào?
