# Chương 1 · Tìm địa điểm gần ("Quanh Đây")

> Tập 2, chương 1. Code, giải thích và sơ đồ ở đây đều do repo này tự viết; không chép nội dung sách.
> Xem sơ đồ phóng to được: mở [`diagrams.html`](./diagrams.html) trong trình duyệt.

"Quanh Đây" là một ứng dụng nhỏ: bạn đứng ở một điểm, chọn bán kính, và nó trả về các quán ăn, cà phê, cây xăng... gần nhất. Chủ cửa hàng có thể thêm, dời hoặc xoá địa điểm của mình. Bên trong, cùng một truy vấn được trả lời bằng ba cách: **geohash**, **quadtree** và **SQL thuần**, để bạn so được tốc độ và hiểu vì sao.

## 1. Bài toán

- Người dùng gửi `(vĩ độ, kinh độ, bán kính)`, nhận danh sách địa điểm sắp theo khoảng cách.
- Đọc nhiều hơn ghi rất nhiều: hàng triệu lượt tìm mỗi ngày, nhưng chủ cửa hàng chỉ sửa vài nghìn lần.
- Địa điểm mới hoặc vừa sửa không cần hiện ra ngay lập tức; chậm vài giây là chấp nhận được.
- Chi tiết một địa điểm (tên, giờ mở cửa, đánh giá) được xem nhiều lần, ít đổi, nên rất hợp để đệm.

Ngoài phạm vi: chỉ đường, bản đồ nền, xếp hạng theo sở thích cá nhân.

## 2. Ước lượng nhanh

Giả sử 100 triệu người dùng mỗi ngày, mỗi người tìm 5 lần:

| Đại lượng | Tính | Kết quả |
|---|---|---|
| Lượt tìm/giây trung bình | 100 tr × 5 / 86 400 | ≈ 5 800 QPS |
| Đỉnh (×3) | 5 800 × 3 | ≈ 17 000 QPS |
| Số địa điểm | ví dụ 200 triệu | |
| Bộ nhớ cho chỉ mục vị trí | 200 tr × (8 B id + 16 B toạ độ) | ≈ 5 GB, vừa RAM một máy |
| Ghi | vài nghìn thay đổi/ngày | gần như không đáng kể |

Kết luận: chỉ mục vị trí **nhỏ đủ để nằm trọn trong RAM** của mỗi máy chủ. Thay vì chia nhỏ (shard) chỉ mục, ta nhân bản nó ra nhiều máy y hệt nhau và đặt sau bộ cân bằng tải. Repo này dùng 200 000 địa điểm giả lập; con số đo được nằm ở mục 7.

## 3. Kiến trúc

```mermaid
flowchart LR
    U[Trình duyệt<br/>React + canvas] --> N[nginx<br/>web + định tuyến]
    N -- "/v1/* tìm kiếm" --> L1[LBS replica 1<br/>Rust]
    N -- "/v1/*" --> L2[LBS replica 2<br/>Rust]
    N -- "/api/* chi tiết, ghi" --> P[Place service<br/>Python FastAPI]
    P -- "ghi + outbox<br/>cùng giao dịch" --> DB[(PostgreSQL<br/>nguồn sự thật)]
    P -- "đệm chi tiết" --> R[(Redis)]
    P -- "chuyển outbox<br/>XADD places:events" --> R
    L1 -- "nạp lúc khởi động" --> DB
    L2 -- "nạp lúc khởi động" --> DB
    R -- "XREAD luồng thay đổi" --> L1
    R -- "XREAD" --> L2
```

Hai dịch vụ tách theo kiểu tải:

- **LBS (Location-Based Service, Rust/axum)**: chỉ đọc, không trạng thái riêng, giữ toàn bộ chỉ mục trong RAM. Muốn chịu thêm tải thì thêm replica.
- **Place service (Python/FastAPI)**: chi tiết địa điểm và mọi thao tác ghi. Tải nhẹ, 2 replica là đủ.

Hai bên nói chuyện qua một **luồng thay đổi** (Redis Stream `places:events`), không gọi nhau trực tiếp.

## 4. Geohash: biến toạ độ thành chuỗi

Geohash chia đôi thế giới liên tục, xen kẽ theo kinh độ rồi vĩ độ. Mỗi lần chia cho 1 bit (trái/phải, dưới/trên). Gom 5 bit thành một ký tự base32. Chuỗi càng dài thì ô càng nhỏ, và **hai điểm có chung tiền tố thì thường ở gần nhau**.

```mermaid
flowchart TD
    A["Toàn cầu<br/>kinh độ -180..180"] -->|"bit 1: kinh độ ≥ 0?"| B["Nửa đông"]
    B -->|"bit 2: vĩ độ ≥ 0?"| C["Đông bắc"]
    C -->|"... 5 bit"| D["ký tự 1: w"]
    D -->|"thêm 5 bit"| E["w7"]
    E --> F["w7e"]
    F --> G["w7er (Hà Nội, ô ~39 × 20 km)"]
    G --> H["w7er8 (~4,9 × 4,9 km)"]
    H --> I["w7er8e (~1,2 × 0,6 km)"]
```

Kích thước ô (ở xích đạo, càng lên cao chiều ngang càng hẹp lại):

| Độ dài | Cỡ ô xấp xỉ | Dùng cho bán kính |
|---|---|---|
| 4 | 39 km × 20 km | đến ~20 km |
| 5 | 4,9 km × 4,9 km | đến ~2 km |
| 6 | 1,2 km × 0,6 km | đến ~500 m |
| 7 | 153 m × 153 m | đến ~100 m |

**Truy vấn**: chọn độ dài sao cho ô lớn hơn bán kính, lấy ô chứa tâm **và 8 ô xung quanh** (vì điểm gần có thể nằm bên kia ranh giới ô), gom tất cả địa điểm trong 9 ô đó, tính khoảng cách thật bằng công thức haversine, lọc theo bán kính rồi sắp xếp.

```mermaid
flowchart LR
    Q["lat, lng, bán kính"] --> P1["chọn độ dài<br/>(ô ≥ bán kính)"]
    P1 --> P2["mã hoá tâm<br/>vd w7er8e"]
    P2 --> P3["thêm 8 ô láng giềng"]
    P3 --> P4["gom id trong 9 ô<br/>(HashMap ô → id)"]
    P4 --> P5["haversine từng ứng viên"]
    P5 --> P6["lọc ≤ bán kính,<br/>sắp, cắt limit"]
```

Vì sao phải xét láng giềng: hai điểm cách nhau 2 mét nhưng nằm hai bên một đường chia ô có thể không chung tiền tố nào cả. Ví dụ quanh kinh tuyến 0 hoặc xích đạo, hai ô sát nhau có ký tự đầu khác hẳn.

Cập nhật rất rẻ: thêm, dời hay xoá một địa điểm chỉ là bỏ id khỏi ô cũ, thêm vào ô mới. Vì thế LBS áp thay đổi geohash **ngay khi nhận sự kiện**.

## 5. Quadtree: chia ô theo mật độ

Geohash chia ô đều bất kể chỗ đông hay vắng. Quadtree thì chia theo dữ liệu: bắt đầu bằng một ô bao cả vùng, hễ ô nào chứa quá 100 điểm thì tách thành 4 ô con. Phố cổ Hà Nội bị chia rất sâu (ô nhỏ), còn ruộng đồng thì vài ô to là đủ.

```mermaid
flowchart TD
    R["Gốc: cả vùng<br/>200 000 điểm"] --> NW["Tây bắc"]
    R --> NE["Đông bắc"]
    R --> SW["Tây nam"]
    R --> SE["Đông nam"]
    NE --> NE1["... tách tiếp vì > 100 điểm"]
    NE1 --> L1["Lá: 87 điểm"]
    NE1 --> L2["Lá: 100 điểm"]
    NE1 --> L3["Lá: 12 điểm"]
    NE1 --> L4["Lá: 0 điểm"]
    SW --> L5["Lá: 64 điểm (vùng thưa, ô to)"]
```

**Truy vấn k gần nhất** dùng tìm kiếm ưu tiên (best-first): đưa các ô vào một hàng đợi theo khoảng cách nhỏ nhất từ tâm tới ô, lần lượt mở ô gần nhất. Khi đã có đủ k kết quả và ô tiếp theo còn xa hơn kết quả thứ k, dừng. Nhờ vậy nó chỉ ghé khoảng 20 ô dù bán kính là 200 m hay 5 km.

```mermaid
sequenceDiagram
    participant Q as Truy vấn
    participant H as Hàng đợi ưu tiên
    participant T as Quadtree
    Q->>H: đẩy gốc (khoảng cách 0)
    loop đến khi hàng đợi rỗng
        H->>Q: lấy ô gần nhất
        alt ô xa hơn kết quả thứ k hoặc ngoài bán kính
            Q->>Q: dừng
        else ô là lá
            Q->>T: tính khoảng cách từng điểm, giữ k tốt nhất
        else ô trong
            Q->>H: đẩy 4 ô con kèm khoảng cách tới ô
        end
    end
```

Cái giá: quadtree **khó sửa tại chỗ** khi nhiều luồng cùng đọc. Ở đây mỗi replica dựng lại cả cây trong một luồng riêng mỗi `QT_REBUILD_S` giây (30 giây trên k8s, 10 giây trong compose) rồi tráo vào. Dựng 200 000 điểm mất khoảng 30 ms. Hệ quả: địa điểm mới hiện ngay ở tìm kiếm geohash nhưng phải chờ lần dựng kế tiếp mới hiện ở tìm kiếm quadtree. Giao diện ghi rõ cây được dựng bao lâu trước.

## 6. Luồng ghi: outbox và luồng thay đổi

Chủ cửa hàng sửa địa điểm thì phải đảm bảo mọi replica LBS đều biết, kể cả khi một bước nào đó sập giữa chừng.

```mermaid
sequenceDiagram
    participant O as Chủ cửa hàng
    participant P as Place service
    participant DB as PostgreSQL
    participant R as Redis
    participant L as Mỗi LBS replica
    O->>P: PATCH /api/places/42 (toạ độ mới)
    P->>DB: BEGIN, UPDATE places, INSERT outbox, COMMIT
    P->>R: DEL place:42 (bỏ đệm chi tiết)
    P-->>O: 200 OK
    P->>DB: SELECT outbox ... FOR UPDATE SKIP LOCKED
    P->>R: XADD places:events {op, id, lat, lng, ...}
    P->>DB: DELETE các dòng outbox đã gửi
    R-->>L: XREAD trả sự kiện
    L->>L: dời id 42 sang ô geohash mới
    Note over L: quadtree nhận ở lần dựng lại kế tiếp
```

- **Outbox giao dịch**: ghi địa điểm và ghi "cần phát sự kiện" trong cùng một giao dịch. Nếu tiến trình chết trước khi gửi tới Redis, dòng outbox vẫn còn và sẽ được gửi sau. Không có trường hợp DB đã đổi mà sự kiện bị mất.
- **SKIP LOCKED**: hai replica Place service cùng chuyển outbox mà không gửi trùng một dòng.
- **Gửi ít nhất một lần**: nếu sập sau XADD nhưng trước DELETE, sự kiện có thể bị gửi hai lần. LBS áp sự kiện theo kiểu ghi đè (upsert/xoá theo id), nên áp hai lần vẫn ra cùng kết quả.
- **Khởi động LBS không mất sự kiện**: replica đọc id cuối của stream (XREVRANGE) *trước*, rồi mới nạp toàn bộ từ PostgreSQL, rồi đọc stream từ id đó. Thay đổi xảy ra trong lúc nạp sẽ được áp lại, vô hại vì áp lặp không sao.
- **Redis mất dữ liệu hoặc khởi động lại**: LBS phát hiện luồng hỏng, nạp lại từ PostgreSQL. Đã thử: tắt Redis rồi bật lại, cả hai replica thấy địa điểm mới sau khoảng 1 giây.

## 7. So sánh ba cách tìm (số đo thật)

Đo trên máy chạy thử, 200 000 địa điểm, tâm ở trung tâm Hà Nội (khu dày đặc nhất), limit 20. Thời gian là thời gian tính trên máy chủ, không tính mạng.

| Bán kính | Geohash | Quadtree | SQL thuần (B-tree lat, lng) |
|---|---|---|---|
| 200 m | 2,9 ms · độ dài 6 · 10 494 ứng viên | 0,08 ms · ghé 24 ô | 5,6 ms · lọc 5 283 dòng |
| 1 km | 18,9 ms · độ dài 5 · 48 924 ứng viên | 0,05 ms · ghé 24 ô | 12,9 ms · lọc 18 276 dòng |
| 5 km | 17,7 ms · độ dài 4 · 67 763 ứng viên | 0,08 ms · ghé 24 ô | 33,5 ms · lọc 49 530 dòng |

Trên 60 truy vấn ngẫu nhiên khắp các thành phố (bán kính 200 m đến 10 km), cả ba cách trả **đúng cùng danh sách, cùng thứ tự** (0 sai lệch). Trung bình: geohash 5,2 ms, quadtree 0,07 ms, SQL 13,0 ms.

Đọc bảng thế nào:

- **Geohash** nhanh ở chỗ thưa nhưng chậm ở chỗ đông: 9 ô phủ diện tích lớn hơn nhiều so với hình tròn tìm kiếm, và nó phải tính khoảng cách cho *mọi* điểm trong 9 ô đó. Ở phố cổ, 9 ô độ dài 5 chứa gần 50 000 điểm.
- **Quadtree** gần như không phụ thuộc mật độ vì ô tự co lại ở chỗ đông và việc tìm dừng ngay khi đủ k kết quả.
- **SQL thuần** với B-tree trên `(lat, lng)` chỉ thu hẹp được theo vĩ độ; mọi kinh độ trong dải đó vẫn phải lọc. Một CSDL thật sẽ dùng chỉ mục không gian (PostGIS GiST, hoặc chính geohash làm cột chỉ mục).

Geohash vẫn rất được dùng vì **đơn giản, cập nhật tức thì và dễ chia shard theo tiền tố**. Cách cải thiện ở chỗ đông: chọn độ dài mịn hơn và lấy nhiều vòng láng giềng hơn, hoặc dừng sớm khi đã đủ kết quả trong ô gần.

## 8. Đệm chi tiết địa điểm

Tìm kiếm trả về tên, loại, toạ độ, đánh giá, đủ để vẽ danh sách. Khi bấm vào một địa điểm, giao diện gọi `GET /api/places/{id}`:

```mermaid
flowchart LR
    A["GET /api/places/42"] --> B{"Redis có<br/>place:42?"}
    B -- "có (hit)" --> C["trả ngay"]
    B -- "không (miss)" --> D["đọc PostgreSQL"]
    D --> E["SET place:42<br/>TTL 300 s"]
    E --> C
    W["PATCH / DELETE 42"] --> X["DEL place:42"]
```

Kiểu cache-aside: đọc trượt thì nạp và đặt TTL, ghi thì xoá khoá. Phản hồi có trường `cache: hit|miss` để bạn thấy.

## 9. Mô hình dữ liệu

```mermaid
erDiagram
    places {
        bigserial id PK
        text name
        text category
        float8 lat
        float8 lng
        real rating
        text address
        text hours
        timestamptz updated_at
    }
    outbox {
        bigserial id PK
        text op "upsert hoặc delete"
        bigint place_id
        timestamptz at
    }
    places ||--o{ outbox : "mỗi thay đổi"
```

Trong RAM của mỗi LBS:

- `places: HashMap<id, Place>`: tên, loại, toạ độ, đánh giá.
- `cells[p]: HashMap<geohash, HashSet<id>>` cho độ dài 3 đến 7.
- `quad: Arc<QuadSnapshot>`: cây dựng sẵn, chỉ chứa (id, lat, lng).

Với 200 000 địa điểm có 54 ô độ dài 3, 1 421 ô độ dài 4, khoảng 14 000 ô độ dài 5, 27 000 ô độ dài 6 và 84 000 ô độ dài 7. Quadtree có 4 525 lá, 1 508 nút trong, sâu nhất 20 tầng.

**Một bài học về bộ nhớ**: mặc định, glibc cho mỗi luồng bận một vùng heap riêng. Việc dựng lại quadtree trên luồng phụ để lại hàng trăm MB không trả về được: một replica chạy với 200 000 địa điểm lên tới khoảng 750 MB. Đặt `MALLOC_ARENA_MAX=2` giữ nó quanh 300 MB. Image đã đặt sẵn biến này.

## 10. Trên Kubernetes

```mermaid
flowchart TB
    I[Ingress<br/>quanhday.localtest.me] --> W[web ×2<br/>nginx + React]
    W --> SL[Service lbs]
    W --> SP[Service places]
    SL --> L["lbs ×3..12<br/>HPA theo CPU 60%"]
    SP --> P[places ×2]
    P --> PG[(postgres<br/>StatefulSet + PVC)]
    P --> RD[(redis)]
    L --> PG
    L --> RD
```

- LBS có `readinessProbe` trên `/healthz`, trả 503 cho tới khi nạp xong mọi địa điểm. Pod mới chỉ nhận truy vấn khi chỉ mục đã đầy đủ.
- HPA co giãn LBS từ 3 đến 12 replica theo CPU. Không cần shard vì mỗi replica giữ trọn dữ liệu.
- Place service 2 replica; cả hai cùng chuyển outbox, SKIP LOCKED tránh trùng.

## 11. Cấu trúc thư mục

```
vol2/ch01-proximity-service/
├── lbs/                 Rust: geohash, quadtree, chỉ mục, API tìm kiếm
│   └── src/{geo,quadtree,index,main}.rs
├── places/              Python FastAPI: chi tiết, ghi, outbox, dữ liệu giả lập
│   ├── app/{api,db,outbox,seed,config}.py
│   └── tests/
├── web/                 React + Vite, bản đồ canvas tự vẽ, nginx
├── k8s/                 namespace, data (postgres, redis), app (places, lbs + HPA, web, ingress)
├── scripts/smoke-test.sh
├── docker-compose.yml
├── kustomization.yaml
└── diagrams.html
```

## 12. Chạy bằng Docker

```bash
cd vol2/ch01-proximity-service
docker compose up --build -d
./scripts/smoke-test.sh          # mặc định BASE=http://localhost:3000
```

Mở http://localhost:3000. Lần đầu, Place service sinh 200 000 địa điểm giả quanh Hà Nội, TP HCM, Đà Nẵng, Hải Phòng, Cần Thơ và vùng nông thôn (khoảng 10 giây). LBS chỉ báo sẵn sàng sau khi nạp xong.

Muốn thêm replica: `docker compose up -d --scale lbs=4`.

## 13. Chạy trên Kubernetes (kind)

```bash
kind create cluster --name sd
for s in lbs places web; do docker build -t sd-v2-ch01-$s:latest ./$s; kind load docker-image sd-v2-ch01-$s:latest --name sd; done
kubectl apply -k .
kubectl -n sd-v2-ch01 rollout status deploy/lbs
kubectl -n sd-v2-ch01 port-forward svc/web 3000:80
BASE=http://localhost:3000 ./scripts/smoke-test.sh
```

HPA cần metrics-server. Nếu cụm chưa có, LBS cứ ở 3 replica.

## 14. Bài thực hành

1. **So ba cách**: chọn Hà Nội, bán kính 1 km, bấm "So sánh 3 cách". Rồi dời tâm ra vùng ngoại ô và so lại. Geohash thay đổi nhiều nhất, vì sao?
2. **Nhìn ô geohash**: bật lớp "Ô geohash" và phóng to dần. Để ý ranh giới giữa các ô và viền cam là 9 ô mà truy vấn thật sự quét.
3. **Nhìn lá quadtree**: bật "Lá quadtree" ở phố cổ rồi ở vùng thưa. Kích thước lá khác nhau thế nào?
4. **Độ trễ của quadtree**: thêm một địa điểm, tìm ngay bằng geohash và quadtree. Đợi qua `QT_REBUILD_S` rồi tìm lại.
5. **Đệm chi tiết**: bấm một địa điểm hai lần (miss rồi hit). Dời nó đi rồi bấm lại.
6. **Tắt một LBS**: lấy tên bằng `docker compose ps`, rồi `docker stop sd-v2-ch01-lbs-1`. Giao diện vẫn chạy vì nginx chuyển sang replica còn lại.
7. **Mất Redis**: `docker compose restart redis`, rồi thêm địa điểm. LBS nạp lại và vẫn thấy thay đổi.
8. **Outbox giữ thay đổi**: `docker compose stop redis`, sửa một địa điểm (vẫn thành công), xem bảng `outbox` có dòng chờ: `docker compose exec db psql -U quanhday -c 'select * from outbox'`. Bật Redis lại, dòng biến mất và LBS cập nhật.
9. **Bộ nhớ**: so `docker stats` của LBS khi có và không có `MALLOC_ARENA_MAX=2` (sửa trong compose).

## 15. Phát triển không dùng Docker

Cần Rust 1.97+, Python 3.13, Node 22, PostgreSQL và Redis chạy sẵn.

```bash
export DATABASE_URL=postgresql://quanhday:quanhday@localhost:5432/quanhday REDIS_URL=redis://localhost:6379/0
cd places && pip install -r requirements.txt && uvicorn app.api:app --port 8000 &
cd lbs && cargo test && QT_REBUILD_S=10 cargo run --release &
cd web && npm install && npm run dev     # http://localhost:5173
```

Kiểm thử: `cargo test` (geohash, quadtree, so chỉ mục với cách tính vét cạn) và `pytest places/tests`.

## 16. Giới hạn cố ý

- Dữ liệu giả lập, không có bản đồ nền thật. Bản đồ là canvas tự vẽ với phép chiếu đơn giản.
- Không có đăng nhập: ai cũng sửa được mọi địa điểm.
- Chỉ mục giữ hết trong RAM của mỗi replica. Với vài tỉ điểm, bạn sẽ phải shard theo tiền tố geohash.
- Quadtree dựng lại cả cây theo chu kỳ thay vì sửa tại chỗ.
- Khoảng cách tính theo đường chim bay (haversine), không theo đường đi.

## 17. Câu hỏi tự kiểm tra

1. Vì sao truy vấn geohash phải lấy cả 8 ô láng giềng? Cho một ví dụ hai điểm gần nhau mà tiền tố khác hẳn.
2. Nếu bán kính nhỏ hơn nhiều so với ô, geohash lãng phí ở đâu? Bạn chọn độ dài khác hay thêm vòng láng giềng?
3. Quadtree dừng tìm kiếm khi nào? Vì sao số ô ghé gần như không đổi theo bán kính?
4. Vì sao cập nhật quadtree tại chỗ khó hơn geohash khi có nhiều luồng đọc?
5. Outbox giải quyết lỗi gì mà "ghi DB rồi gửi Redis" không giải quyết được?
6. LBS đọc id cuối của stream *trước* khi nạp từ DB. Nếu đảo thứ tự, có thể mất thay đổi nào?
7. Chỉ mục 5 GB thì nhân bản hay chia shard? Ngưỡng nào khiến bạn đổi ý?
8. Muốn tìm "quán mở cửa lúc này, đánh giá ≥ 4" thì lọc ở LBS hay ở Place service?
