# Chương 7 · Sinh ID duy nhất trong hệ phân tán

> Tập 1, chương 7. Code, giải thích và sơ đồ ở đây đều do repo này tự viết; không chép nội dung sách.
> Xem sơ đồ phóng to được: mở [`diagrams.html`](./diagrams.html) trong trình duyệt.

## 1. Bài toán

Trên một máy với một database, `id SERIAL` là xong. Khi có nhiều server cùng tạo bản ghi (nhiều DB shard, nhiều service, nhiều datacenter), ta cần ID:

- **Duy nhất toàn cục**: hai máy khác nhau không bao giờ cấp trùng một số.
- **Vừa 64 bit** (một `BIGINT`) để làm khoá chính gọn, index nhỏ.
- **Gần như tăng theo thời gian**: sắp xếp theo ID ≈ sắp xếp theo thời điểm tạo, để index B-tree chèn vào cuối thay vì chèn lung tung.
- **Rất nhanh và không phụ thuộc một điểm chết**: cấp hàng chục nghìn ID mỗi giây mà không phải hỏi một máy trung tâm cho từng ID.

Không cách nào đạt tốt cả bốn mà không đánh đổi. Project này dựng **6 cách** chạy song song trên cùng một cụm 3 replica, để bạn đo và so sánh trực tiếp.

```mermaid
flowchart LR
    subgraph want["Yêu cầu"]
        U["Duy nhất toàn cục"]
        S["64 bit"]
        O["Tăng theo thời gian"]
        F["Nhanh, không có điểm chết"]
    end
    subgraph pick["Cách nào đáp ứng tốt nhất"]
        SF["Snowflake: cả bốn,<br/>đổi lại phải quản lý worker ID và đồng hồ"]
    end
    U --> SF
    S --> SF
    O --> SF
    F --> SF
```

## 2. Sáu cách, đặt cạnh nhau

| Cách | Duy nhất nhờ đâu | 64 bit | Tăng dần | Gọi DB mỗi ID | Điểm yếu chính |
|---|---|---|---|---|---|
| `ticket` | Một sequence trong Postgres | ✅ | ✅ tuyệt đối | 1 lần | DB là nút cổ chai và điểm chết duy nhất |
| `ticket_pair` | Hai sequence lẻ/chẵn (bước 2), mỗi replica lấy một bên | ✅ | ⚠️ chỉ trong một bên | 1 lần | Thêm máy phải đổi bước nhảy; hai bên lệch nhau |
| `segment` | Mỗi lần xin DB cả một khối 1000 số, cấp dần trong RAM | ✅ | ⚠️ tăng trong một replica | ~1/1000 | Khởi động lại mất phần còn lại của khối (lỗ hổng số) |
| `uuid4` | 122 bit ngẫu nhiên | ❌ 128 bit | ❌ | 0 | To, ngẫu nhiên, làm index phân mảnh |
| `uuid7` | 48 bit thời gian + ngẫu nhiên | ❌ 128 bit | ✅ theo ms | 0 | Vẫn 128 bit |
| `snowflake` | thời gian + datacenter + worker + bộ đếm | ✅ | ✅ theo ms (gần đúng giữa các máy) | 0 (chỉ thuê worker ID) | Cần worker ID không trùng, cần đồng hồ không chạy lùi |

```mermaid
quadrantChart
    title Tốc độ và mức phụ thuộc DB
    x-axis "Phụ thuộc DB nhiều" --> "Không phụ thuộc DB"
    y-axis "Chậm" --> "Nhanh"
    quadrant-1 "Lý tưởng"
    quadrant-2 "Nhanh nhưng dựa DB"
    quadrant-3 "Tránh khi tải lớn"
    quadrant-4 "Độc lập nhưng chậm"
    ticket: [0.1, 0.1]
    ticket_pair: [0.15, 0.12]
    segment: [0.55, 0.6]
    uuid4: [0.95, 0.75]
    uuid7: [0.95, 0.7]
    snowflake: [0.88, 0.95]
```

### Số đo thật trong sandbox (một replica, 20.000 ID)

| Cách | ID/giây | Thời gian mỗi ID | Gọi DB |
|---|---|---|---|
| snowflake | ~4,58 triệu | ~0,22 µs | 0 |
| uuid4 | ~2,69 triệu | ~0,37 µs | 0 |
| uuid7 | ~2,42 triệu | ~0,41 µs | 0 |
| segment | ~1,31 triệu | ~0,76 µs | 19 |
| ticket | ~11,7 nghìn | ~85 µs | 20.000 |

Con số tuyệt đối tuỳ máy. Điều đáng nhớ là **khoảng cách**: hỏi DB cho từng ID chậm hơn sinh ID trong RAM khoảng **400 lần**. Nút "Đo" trên UI chạy lại phép đo này trên máy của bạn.

## 3. Kiến trúc

```mermaid
flowchart LR
    B["Trình duyệt<br/>React"] --> N["nginx<br/>phục vụ UI + cân bằng /api"]
    N -->|round-robin,<br/>gặp 503 thì thử bản khác| I1["idgen-1<br/>Rust/axum"]
    N --> I2["idgen-2"]
    N --> I3["idgen-3"]
    I1 & I2 & I3 -->|"thuê worker ID 2 giây/lần<br/>sequence, khối segment"| P[("PostgreSQL<br/>worker_leases<br/>ticket_seq, ticket_odd/even<br/>id_segments")]
```

- **idgen** (Rust, axum): mỗi replica giữ trong RAM trạng thái Snowflake và bộ đệm segment. Không lưu ID nào đã cấp.
- **PostgreSQL**: chỉ làm 3 việc: cho thuê worker ID, cấp sequence cho `ticket`, cấp khối cho `segment`. Với Snowflake/UUID, DB **không nằm trên đường cấp ID**.
- **nginx**: phục vụ UI và chia `/api` cho các replica. Replica nào trả 503 (vd đồng hồ lùi), nginx tự chuyển sang bản khác.
- **UI**: bảng thuê worker ID, nút làm lệch đồng hồ từng replica, so sánh 6 cách, bộ giải mã ID và bài thử trùng lặp.

## 4. Snowflake: 64 bit chia thế nào

```mermaid
flowchart LR
    A["1 bit<br/>dấu = 0"] --- B["41 bit<br/>ms kể từ epoch"] --- C["5 bit<br/>datacenter"] --- D["5 bit<br/>worker"] --- E["12 bit<br/>bộ đếm trong ms"]
```

- **Bit dấu luôn 0** để ID là số dương trong mọi ngôn ngữ có `long` có dấu (Java, C#, Postgres `BIGINT`).
- **41 bit thời gian** = 2⁴¹ ms ≈ **69,7 năm**. Epoch của project là `2026-01-01` (biến `EPOCH_MS`), nên dùng được tới khoảng năm 2095. Chọn epoch gần hiện tại là để không phí sẵn mấy chục năm từ 1970.
- **5 + 5 bit** = 32 datacenter × 32 worker = 1024 máy cấp ID cùng lúc.
- **12 bit bộ đếm** = 4096 ID mỗi ms mỗi worker, tức ~4 triệu ID/giây/máy. Hết 4096 trong một ms thì đợi sang ms sau.

Muốn đổi tỉ lệ (vd ít datacenter, nhiều worker hơn) chỉ cần dời ranh giới bit. Khi nào cần nhiều hơn 1024 máy cấp ID thì nên hỏi lại: có thật cần nhiều máy cấp ID đến vậy không, hay chỉ cần nhiều máy *dùng* ID?

Vì thời gian nằm ở các bit cao, **so sánh hai ID gần bằng so sánh thời điểm tạo**. Hai máy khác nhau trong cùng một ms thì thứ tự giữa chúng không có nghĩa gì; đó là "tăng gần đúng", không phải tuyệt đối.

Bộ giải mã trên UI (và `GET /api/decode/{id}`) tách một ID bất kỳ thành 5 phần này.

## 5. Worker ID lấy ở đâu

Đây là chỗ hay làm ẩu nhất. Hai replica dùng cùng worker ID trong cùng ms là **chắc chắn ra ID trùng**. Mấy cách thường thấy và vấn đề của chúng:

- **Ghi cứng trong config**: ổn khi số máy cố định, nhưng autoscale hay copy nhầm config là trùng.
- **Băm tên pod / địa chỉ IP rồi lấy 5 bit**: 32 giá trị, vài chục pod là va chạm (bài toán ngày sinh).
- **Số thứ tự StatefulSet** (`kv-0`, `kv-1`): dùng được nếu chấp nhận StatefulSet, nhưng hai cụm khác nhau vẫn có thể cùng có pod số 0.

Project này dùng **thuê có thời hạn (lease) trong Postgres**:

```mermaid
sequenceDiagram
    participant R as Replica idgen-2
    participant DB as Postgres worker_leases
    R->>DB: Lấy dòng đang thuộc mình, nếu không thì dòng trống/hết hạn nhỏ nhất<br/>(FOR UPDATE SKIP LOCKED), gia hạn 10 giây
    DB-->>R: worker_id = 1
    loop mỗi 2 giây
        R->>DB: gia hạn thêm 10 giây
    end
    Note over R: Nhận SIGTERM
    R->>DB: trả lại worker_id (holder = NULL)
    Note over DB: Replica bị kill -9 thì không trả được,<br/>dòng tự hết hạn sau 10 giây
```

- Câu UPDATE ưu tiên **giữ lại worker ID cũ của chính mình** (`holder IS NOT DISTINCT FROM tên mình`), nên gia hạn không làm ID nhảy lung tung.
- `SKIP LOCKED` để hai replica khởi động cùng lúc không tranh nhau một dòng.
- **Tự chặn mình khi mất DB**: nếu không gia hạn được và lease sắp hết, replica ngừng cấp Snowflake (trả 503) thay vì đánh liều. Vì một replica khác có thể đã thuê lại đúng số đó.

Lưu ý: lease không phải "fencing" tuyệt đối. Nếu một replica bị treo (GC dừng, VM bị đóng băng) lâu hơn TTL rồi tỉnh dậy, trong tích tắc trước khi nó kịp nhận ra lease đã mất, nó vẫn có thể cấp vài ID. TTL 10 giây và nhịp kiểm tra 2 giây làm cửa sổ này rất nhỏ, không phải bằng 0. Hệ thống thật thường thêm một bước nữa: đợi TTL trôi qua sau khi thuê một worker ID vừa hết hạn.

## 6. Khi đồng hồ chạy lùi

NTP có thể kéo đồng hồ lùi một chút, người vận hành có thể chỉnh tay, VM có thể bị dời sang host khác. Nếu thời gian lùi về một ms **đã cấp ID**, bộ đếm có thể lặp lại và ra ID trùng.

```mermaid
flowchart TD
    A["now = giờ hệ thống + độ lệch thử nghiệm"] --> B{"now so với<br/>ms đã cấp gần nhất"}
    B -->|"lớn hơn"| C["bộ đếm = 0, cấp ID"]
    B -->|"bằng"| D{"bộ đếm < 4095?"}
    D -->|có| E["bộ đếm + 1, cấp ID"]
    D -->|không| F["quay chờ sang ms sau"] --> A
    B -->|"nhỏ hơn ≤ 5 ms"| G["đợi đồng hồ đuổi kịp<br/>(clock_waits + 1)"] --> A
    B -->|"nhỏ hơn > 5 ms"| H["từ chối: 503<br/>clock moved backwards"]
```

- Lùi **ít** (≤ 5 ms): đợi cho qua, người gọi chỉ thấy chậm vài ms.
- Lùi **nhiều**: từ chối và báo lỗi rõ ràng. nginx chuyển request sang replica khác, nên người dùng vẫn nhận được ID.

Một điểm dễ hiểu nhầm khi thử trên UI: nút **−3 ms** thường **không** làm tăng `clock_waits`. Lý do: đợi chỉ xảy ra khi giờ mới *nhỏ hơn ms đã cấp gần nhất*. Nếu replica đang rảnh, ms đã cấp gần nhất đã lùi xa vào quá khứ, lùi 3 ms vẫn còn ở sau nó. Muốn thấy đợi, phải vừa lùi vừa cấp ID dồn dập. Nút **−60 s** thì chắc chắn bị từ chối.

## 7. Segment với bộ đệm kép

`ticket` chậm vì mỗi ID là một lần đi DB. `segment` sửa bằng cách xin **cả khối**:

```mermaid
sequenceDiagram
    participant C as Người gọi
    participant S as Replica (RAM)
    participant DB as Postgres id_segments
    C->>S: next()
    S-->>C: 1001 (từ khối hiện tại 1001..2000)
    Note over S: Còn dưới 20% khối
    S-)DB: (chạy nền) UPDATE ... SET max = max + 1000 RETURNING
    DB--)S: khối dự phòng 5001..6000
    C->>S: next() ... hết khối hiện tại
    S-->>C: 5001 (chuyển sang khối dự phòng, không phải đợi DB)
```

- Xin khối mới **trước khi** hết, nên trong điều kiện bình thường không người gọi nào phải chờ DB (`sync_waits` = 0).
- Một câu `UPDATE ... RETURNING` là nguyên tử, nên hai replica không bao giờ nhận cùng một khối.
- Nếu khối dự phòng đang trên đường về, người gọi đợi nó thay vì tự xin khối khác. Như vậy ID từ một replica luôn tăng dần.
- Đánh đổi: replica khởi động lại thì phần còn lại của khối bị bỏ, tạo **lỗ hổng** trong dãy số. ID vẫn duy nhất, chỉ không liền nhau. Đừng dùng cách này nếu nghiệp vụ cần số liên tục (vd số hoá đơn theo luật).

## 8. Luồng một request

```mermaid
sequenceDiagram
    participant B as Trình duyệt
    participant N as nginx
    participant I as idgen-k
    participant DB as Postgres
    B->>N: GET /api/next?strategy=snowflake&count=4
    N->>I: chọn replica theo round-robin
    alt có worker ID và đồng hồ ổn
        I-->>N: 200 {ids, node, worker}
    else chưa thuê được worker ID hoặc đồng hồ lùi nhiều
        I-->>N: 503
        N->>I: thử replica khác
    end
    N-->>B: danh sách ID
    Note over I,DB: strategy=ticket hay segment mới chạm DB
```

## 9. Trên Kubernetes

```mermaid
flowchart TB
    subgraph ns["namespace sd-ch07"]
        ING["Ingress idgen.localtest.me"] --> W["web (nginx + UI)"]
        W --> SVC["Service idgen"]
        SVC --> D["Deployment idgen<br/>3 pod, HPA 3 → 20"]
        D --> PG[("StatefulSet postgres")]
        SEC["Secret db<br/>DATABASE_URL"] -.-> D
    end
```

- idgen là **Deployment** chứ không phải StatefulSet: pod không cần tên cố định vì worker ID đến từ lease, không đến từ tên pod.
- `NODE_NAME` lấy từ tên pod (downward API), chỉ để hiển thị và làm `holder` trong bảng lease.
- HPA tối đa **20**, thấp hơn 32 worker ID mỗi datacenter, để lúc rolling update (pod cũ chưa trả, pod mới đã xin) vẫn còn số trống.
- `terminationGracePeriodSeconds: 10` để pod kịp trả worker ID khi bị dừng.

## 10. Cấu trúc thư mục

```
ch07-unique-id-generator/
├── idgen/                 Rust/axum
│   └── src/
│       ├── main.rs        HTTP API, vòng thuê worker ID, tắt êm
│       ├── snowflake.rs   bố cục bit, xử lý đồng hồ lùi, giải mã (có unit test)
│       ├── segment.rs     bộ đệm kép
│       └── db.rs          migration, lease, sequence, khối segment
├── web/                   React + Vite, nginx (cân bằng /api)
├── k8s/                   namespace, postgres, idgen (Deployment + HPA), web + ingress
├── kustomization.yaml
├── docker-compose.yml
├── scripts/smoke-test.sh
└── diagrams.html
```

## 11. Chạy bằng Docker

```bash
cd vol1/ch07-unique-id-generator
docker compose up --build -d
./scripts/smoke-test.sh          # 9 bước kiểm tra
open http://localhost:3000
```

API thử nhanh:

```bash
curl 'localhost:3000/api/next?strategy=snowflake&count=3'
curl 'localhost:3000/api/decode/<một id ở trên>'
curl -X POST 'localhost:3000/api/bench?strategy=ticket&count=2000'
curl localhost:3000/api/workers
curl -X POST -H 'content-type: application/json' \
     -d '{"node":"idgen-2","skew_ms":-60000}' localhost:3000/api/clock
```

## 12. Chạy trên Kubernetes (kind)

```bash
kind create cluster --name sd
docker compose build
kind load docker-image sd-ch07/idgen:dev sd-ch07/web:dev --name sd
kubectl apply -k .
kubectl -n sd-ch07 rollout status deploy/idgen
kubectl -n sd-ch07 port-forward svc/web 3000:80
```

## 13. Bài thực hành

1. **Trùng lặp**: bấm "Thử trùng lặp" với từng cách. Snowflake, segment, ticket_pair, uuid7 đều phải 0 trùng trên 30.000 ID từ 3 replica. Xem cột "tăng dần trong lô" khác nhau ra sao giữa các cách.
2. **Tốc độ**: đo 6 cách. Ghi lại tỉ lệ `ticket` / `snowflake` trên máy bạn.
3. **Giải mã**: lấy một Snowflake ID, giải mã, kiểm tra thời gian khớp giờ hiện tại và worker khớp bảng lease.
4. **Đồng hồ lùi**: đặt −60 s cho `idgen-2`. Gọi `/api/next` nhiều lần: vẫn ra ID (nginx đổi replica), nhưng `refusals` của idgen-2 tăng. Bỏ độ lệch, idgen-2 phục vụ lại.
5. **Tắt êm vs chết đột ngột**: `docker compose stop idgen-3` rồi xem bảng lease (worker ID được trả ngay). Sau đó `docker compose kill -s KILL idgen-2`: dòng của nó còn tới khi hết 10 giây.
6. **Lỗ hổng segment**: lấy vài ID segment, `docker compose restart idgen-1`, lấy tiếp. Số mới nhảy sang khối sau.
7. **Hết worker ID** (trên k8s): xoá HPA (`kubectl -n sd-ch07 delete hpa idgen`) rồi `kubectl -n sd-ch07 scale deploy/idgen --replicas=34`. Hai pod thừa không thuê được số: `/api/workers` cho thấy chúng không có worker, và Snowflake trên chúng trả 503 (nginx chuyển sang pod khác).
8. **Mất DB**: `docker compose stop db`. UUID vẫn chạy; segment chạy tới hết khối; ticket lỗi ngay; Snowflake chạy thêm vài giây rồi tự chặn khi lease sắp hết.
9. **Sắp xếp theo ID**: lưu 1000 Snowflake ID vào bảng, `ORDER BY id`, so với `ORDER BY` thời gian giải mã ra.

## 14. Phát triển không dùng Docker

```bash
# Postgres đang chạy ở 127.0.0.1:5432 (user/db/password: idgen)
cd idgen && cargo test && cargo run    # cổng 8080
cd web && npm install && npm run dev   # cổng 5173, proxy /api sang :8080
```

Chạy nhiều replica: đặt `NODE_NAME` và `LISTEN` khác nhau cho từng tiến trình.

## 15. Giới hạn cố ý của project

- Một datacenter (`DATACENTER=1`); không có lease cho datacenter ID.
- Lease không có fencing token (xem mục 5).
- Không lưu lại các ID đã cấp; bài thử trùng lặp kiểm trên lô vừa sinh.
- Độ lệch đồng hồ là giả lập (cộng vào giờ hệ thống), không chạm đồng hồ thật của máy.
- Postgres một bản, không replica: nó không nằm trên đường cấp Snowflake nên chấp nhận được cho bài này.

## 16. Câu hỏi tự kiểm tra

1. Vì sao UUID v4 làm index B-tree phình và chậm hơn Snowflake dù cả hai đều duy nhất?
2. Có 50 pod cùng cấp ID. Bố cục 5/5/12 còn dùng được không? Bạn sẽ dời bit thế nào?
3. Nếu bỏ bước "tự chặn khi lease sắp hết", kịch bản cụ thể nào dẫn tới ID trùng?
4. Vì sao đợi khi đồng hồ lùi ít nhưng từ chối khi lùi nhiều, mà không đợi luôn?
5. Segment cấp 1000 số/lần. Tăng lên 100.000 thì được gì và mất gì?
6. Hai ID Snowflake từ hai máy, ID A < ID B. Có chắc A được tạo trước B không?
7. Khi nào bạn vẫn chọn `ticket` (một sequence) dù nó chậm nhất?
