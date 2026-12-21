# Chương 5 · Băm nhất quán (consistent hashing)

> Tập 1, chương 5. Code, giải thích và sơ đồ ở đây đều do repo này tự viết; không chép nội dung sách.
> Xem sơ đồ phóng to được: mở [`diagrams.html`](./diagrams.html) trong trình duyệt.

## 1. Bài toán

Khi dữ liệu không còn vừa một máy, ta chia nó ra nhiều node (cache, DB shard, hàng đợi…). Câu hỏi đầu tiên: **key này nằm ở node nào?** Router phải trả lời được ngay, không cần tra bảng khổng lồ.

Cách dễ nghĩ nhất là `node = hash(key) % N`. Chia rất đều, nhưng có một điểm chết: **đổi N là gần như mọi key đổi chỗ**. Từ 4 lên 5 node, khoảng 80% key phải chuyển (đo ở mục 4). Với cache, đó là một trận "cache miss" hàng loạt đổ thẳng xuống DB; với kho dữ liệu, đó là cả cụm phải chép lại dữ liệu.

```mermaid
flowchart LR
    subgraph Truoc["Trước: 4 node, node = hash % 4"]
        K1["key A → hash 13 → node 1"]
        K2["key B → hash 22 → node 2"]
        K3["key C → hash 31 → node 3"]
    end
    subgraph Sau["Sau: 5 node, node = hash % 5"]
        J1["key A → hash 13 → node 3 ✗"]
        J2["key B → hash 22 → node 2 ✓"]
        J3["key C → hash 31 → node 1 ✗"]
    end
    Truoc -->|"thêm 1 node"| Sau
    Sau --> X["≈ 80% key đổi chỗ<br/>cache trống, DB chịu tải dồn"]
```

Băm nhất quán đặt mục tiêu khác: **khi thêm hay bớt 1 node, chỉ khoảng 1/N số key phải di chuyển**, và chỉ di chuyển từ/đến đúng node vừa thay đổi.

Project này dựng:

- Thư viện Go cài 3 cách chia: `hash % N`, **vòng băm có node ảo (vnode)**, và **rendezvous hashing**, kèm test chứng minh tính chất trên.
- Một **router** Go đứng trước 5 **cache node**, lưu mỗi key ở **2 node** (bản sao), tự **cân bằng lại** dữ liệu khi node vào/ra, tự **loại node sập** và chép lại bản sao bị thiếu.
- **Giao diện React** vẽ vòng băm sống: các vnode, các key, đường đi tìm chủ của một key; bấm thêm/bớt node và xem bao nhiêu key đổi chủ.
- **Trình mô phỏng** so sánh 3 cách chia trên số node, vnode, key tuỳ chọn.
- Docker Compose để chạy trên máy, và manifest Kubernetes dùng **StatefulSet + headless Service** để router tự phát hiện node.

## 2. Kiến trúc

```mermaid
flowchart LR
    B[Trình duyệt / curl] -->|":3000"| N["nginx<br/>UI tĩnh + reverse proxy /api"]
    N --> R["Router (Go)<br/>giữ vòng băm<br/>đọc/ghi, cân bằng lại"]
    R -->|"PUT/GET /kv/key"| C1[("node-1")]
    R --> C2[("node-2")]
    R --> C3[("node-3")]
    R --> C4[("node-4")]
    R -.->|"dự phòng, thêm từ UI"| C5[("node-5")]
    R -.->|"/healthz mỗi 2 giây"| C1
```

| Thành phần | Công nghệ | Vì sao chọn |
|---|---|---|
| Router, cache node | **Go**, chỉ thư viện chuẩn (`net/http`, `hash/fnv`, `sort`…) | Băm nhất quán là bài toán thuật toán thuần, Go viết gọn và chạy nhanh; không cần thư viện ngoài nên build không phải tải gì. Ảnh Docker là `scratch`, chỉ chứa 2 file chạy. Anh đang học Go. |
| Dữ liệu | Map trong bộ nhớ mỗi node, có **số phiên bản** | Chương này nói về *chia* dữ liệu, không phải *lưu bền*; kho key-value đầy đủ là chương 6. |
| Giao diện | **React + Vite + TypeScript**, SVG tự vẽ | Vòng băm cần vẽ theo dữ liệu thật; SVG đủ dùng, không cần thư viện biểu đồ. |
| Proxy | **nginx** | Phục vụ file tĩnh và chuyển `/api` sang router, giống chương 1 và 4. |
| Triển khai | Docker Compose; Kubernetes với **StatefulSet** | Node cần tên cố định để giữ vị trí trên vòng (mục 8). |

## 3. Vòng băm hoạt động thế nào

**Bước 1: biến mọi thứ thành một con số trên vòng tròn.** Hàm băm cho ra số 64 bit; hình dung trục số từ 0 đến 2⁶⁴−1 uốn thành vòng tròn, điểm cuối nối với điểm đầu. Cả **node** lẫn **key** đều được băm lên cùng vòng đó.

**Bước 2: key thuộc về node đầu tiên gặp được khi đi theo chiều kim đồng hồ.** Router giữ danh sách các điểm đã sắp xếp, nên tìm chủ chỉ là một lần tìm kiếm nhị phân: `O(log số điểm)`.

**Bước 3: thêm node chỉ "cắt" một đoạn vòng.** Node mới rơi vào giữa hai điểm cũ, nó chỉ lấy các key nằm trong đoạn ngay trước nó, từ đúng một node láng giềng. Mọi key khác giữ nguyên chủ. Bớt node thì ngược lại: đoạn của nó nhập vào node kế tiếp.

```mermaid
sequenceDiagram
    participant K as key "user:00042"
    participant H as Hàm băm
    participant V as Vòng (danh sách điểm đã sắp xếp)
    K->>H: FNV-1a 64 bit + trộn SplitMix64
    H-->>K: 0x6b3f… (≈ 41,9% vòng)
    K->>V: tìm điểm đầu tiên ≥ 0x6b3f… (tìm nhị phân)
    V-->>K: node-3#57 → chủ chính là node-3
    K->>V: đi tiếp, bỏ qua điểm của node-3
    V-->>K: node-1#12 → bản sao ở node-1
```

### Node ảo (vnode)

Nếu mỗi node chỉ có **1 điểm**, các đoạn vòng dài ngắn rất ngẫu nhiên: node xui có thể ôm gấp đôi, gấp ba node khác. Cách chữa là đặt mỗi node ở **nhiều điểm** (`node-1#0`, `node-1#1`, …). Nhiều đoạn nhỏ cộng lại thì đều hơn, độ lệch giảm theo khoảng `1/√(số vnode)`.

Số đo từ trình mô phỏng (4 node, trung bình 8 cụm khác tên):

| vnode mỗi node | 1 | 5 | 10 | 25 | 50 | 100 | 200 | 500 |
|---|---|---|---|---|---|---|---|---|
| Độ lệch chuẩn phần vòng | 80% | 52% | 25% | 16% | 10% | 8,5% | 5,5% | 3,5% |

```mermaid
pie showData title 1 vnode mỗi node: phần vòng (%) của node-1..4
    "node-1" : 12.5
    "node-2" : 67.7
    "node-3" : 9.2
    "node-4" : 10.5
```

```mermaid
pie showData title 100 vnode mỗi node: phần vòng (%) của cùng 4 node
    "node-1" : 24.7
    "node-2" : 27.7
    "node-3" : 20.6
    "node-4" : 26.9
```

Hai biểu đồ trên là số thật do `Ring.Share()` tính cho đúng 4 tên `node-1`…`node-4`: với 1 vnode, node-2 ôm hơn hai phần ba vòng.

Đổi lại, nhiều vnode thì vòng nhiều điểm hơn (tốn RAM ở router, lâu hơn một chút khi dựng lại vòng). 100–200 vnode mỗi node là mức hay gặp.

### Trọng số

Máy mạnh gấp đôi thì cho **gấp đôi số vnode**. Router nhận `weight` khi thêm node (`node-3:2=http://…` trong biến `NODES`, hoặc chọn ×2, ×3 trên UI); phần vòng của node tăng theo đúng tỉ lệ.

### Bản sao

Đi tiếp theo chiều kim đồng hồ và lấy thêm các node **khác nhau** (bỏ qua vnode của node đã chọn). Với `REPLICAS=2`, mỗi key ở chủ chính và node kế tiếp. Nếu không bỏ qua, hai vnode liền nhau của cùng một máy sẽ làm "bản sao" nằm chung máy, máy chết là mất cả hai.

## 4. So sánh 3 cách chia

| | `hash % N` | Vòng băm + vnode | Rendezvous (HRW) |
|---|---|---|---|
| Ý tưởng | Lấy phần dư | Key thuộc điểm kế tiếp trên vòng | Mỗi node chấm điểm `hash(node + key)`, điểm cao nhất thắng |
| Tải đều (4 node, 20.000 key) | Rất đều (≈ 0,7%) | Đều vừa (≈ 8–11% với 100 vnode) | Rất đều (≈ 1%) |
| Key đổi chủ khi thêm node thứ 5 | **≈ 80%** | ≈ 21% (lý tưởng 20%) | ≈ 20% |
| Key đổi chủ khi bớt 1 node | ≈ 75% | ≈ 25–27% | ≈ 25% |
| Chi phí tra 1 key | `O(1)` | `O(log(N × vnode))`, ≈ 80 ns | `O(N)`, ≈ 275 ns với 4 node, tăng theo số node |
| Bộ nhớ ở router | Không | N × vnode điểm | Không |
| Dùng khi | Số node không bao giờ đổi | Cụm lớn, đổi node thường xuyên | Cụm nhỏ đến vừa, muốn code đơn giản |

Các con số trên đo bằng tab **Mô phỏng so sánh** (và `GET /api/simulate`). Chạy lại sẽ lệch chút ít; thời gian tra key tuỳ máy.

```mermaid
flowchart TD
    A{"Số node có<br/>thay đổi không?"} -->|"Không bao giờ"| M["hash % N<br/>đơn giản, đều nhất"]
    A -->|"Có"| B{"Bao nhiêu node?"}
    B -->|"Vài chục trở xuống"| R["Rendezvous<br/>không cần giữ vòng, rất đều"]
    B -->|"Hàng trăm, hoặc cần trọng số<br/>và tra key cực nhanh"| C["Vòng băm + vnode"]
    C --> D{"Tải vẫn lệch?"}
    D -->|"Có"| E["Tăng vnode,<br/>hoặc đặt trọng số theo sức máy"]
```

## 5. Đường đi của đọc và ghi

```mermaid
sequenceDiagram
    participant U as Client
    participant R as Router
    participant P as Chủ chính (node-3)
    participant S as Bản sao (node-1)
    U->>R: PUT /api/kv/user:00042 "…"
    R->>R: tra vòng → [node-3, node-1]<br/>phiên bản = thời gian hiện tại (ns)
    par ghi song song
        R->>P: PUT /kv/user:00042?version=…
        R->>S: PUT /kv/user:00042?version=…
    end
    P-->>R: applied
    S-->>R: applied
    R-->>U: acks = [node-1, node-3]
    U->>R: GET /api/kv/user:00042
    R->>P: GET /kv/user:00042
    alt node-3 trả lời
        P-->>R: giá trị
    else node-3 sập hoặc không có
        R->>S: GET /kv/user:00042
        S-->>R: giá trị
    end
    R-->>U: giá trị + served_by
```

- **Ghi** tới mọi chủ cùng lúc; trả 200 nếu ít nhất một node nhận, 503 nếu không node nào nhận. (Đọc/ghi theo *quorum* là chủ đề chương 6.)
- **Đọc** thử lần lượt chủ chính rồi bản sao.
- Mỗi giá trị mang **số phiên bản**. Node từ chối bản cũ hơn bản đang có ("ghi sau thắng"), nhờ vậy việc chép dữ liệu khi cân bằng lại không bao giờ đè dữ liệu mới bằng dữ liệu cũ.

## 6. Thêm, bớt node và cân bằng lại

Khi vòng đổi, router làm một lượt **cân bằng lại** (`rebalance`):

1. Hỏi mọi node còn sống (kể cả node vừa rời vòng nhưng chưa tắt) danh sách key và phiên bản.
2. Với từng key, tra chủ trên **vòng mới** và tìm bản mới nhất đang có ở đâu.
3. Chép bản mới nhất tới chủ nào còn thiếu.
4. Chỉ khi đã có ít nhất một chủ giữ key, mới xoá bản ở các node không còn là chủ. Không bao giờ xoá bản cuối cùng.

Vì làm dựa trên *dữ liệu thật đang nằm ở đâu*, không phải so hai vòng, cùng một thủ tục vừa dùng để chuyển dữ liệu khi thêm node, vừa để rút dữ liệu khỏi node sắp bỏ, vừa để **chép lại bản sao bị mất** khi node sập.

```mermaid
sequenceDiagram
    participant UI as UI / admin
    participant R as Router
    participant Old as Các node cũ
    participant New as node-5
    UI->>R: POST /api/nodes {"name":"node-5"}
    R->>R: vòng mới = vòng cũ + 100 điểm của node-5<br/>(đổi vòng trước, ghi mới đi đúng chỗ ngay)
    R->>Old: GET /keys (danh sách key + phiên bản)
    R->>New: GET /keys
    loop mỗi key có chủ thay đổi
        R->>Old: GET /kv/key (bản mới nhất)
        R->>New: PUT /kv/key?version=…
        R->>Old: DELETE /kv/key ở node không còn là chủ
    end
    R-->>UI: keys_moved ≈ 20%, copies, deletes, thời gian
```

Báo cáo của mỗi lượt hiện trên UI: **key đổi chủ chính** (so vòng cũ với vòng mới), **bản sao đã chép**, **bản sao đã xoá**. Ví dụ một lần chạy với 4.000 key: thêm node-5 làm 807 key (20%) đổi chủ chính, chép 1.558 bản (gồm cả bản sao), xoá 1.558 bản ở node cũ, mất khoảng 0,25 giây.

**Bỏ node khỏi vòng** (nút "Bỏ khỏi vòng" hoặc `DELETE /api/nodes/node-5`) là **rút êm**: node vẫn chạy nên dữ liệu của nó được chép đi trước, sau đó nó rỗng.

## 7. Khi một node sập

```mermaid
flowchart TD
    A["Router gọi /healthz<br/>mỗi 2 giây"] --> B{"node-2 trả lời?"}
    B -->|"có"| A
    B -->|"không, lần thứ 3 liên tiếp"| C["Đánh dấu node-2 sập"]
    C --> D["Bỏ node-2 khỏi vòng<br/>(AUTO_EVICT=true)"]
    D --> E["Cân bằng lại:<br/>key của node-2 giờ có chủ mới"]
    E --> F["Chép từ bản sao còn sống<br/>tới chủ mới → lại đủ 2 bản"]
    C -.->|"trong lúc chờ"| G["Đọc vẫn được:<br/>router thử bản sao"]
```

Vì mỗi key có 2 bản ở 2 node khác nhau, mất 1 node không mất key nào. Sau lượt cân bằng lại, cụm quay về trạng thái mỗi key đủ 2 bản. Node sập rồi bật lại sẽ **trống** (dữ liệu trong RAM) và đứng ngoài vòng; bấm "Thêm vào vòng" để nó nhận lại phần của mình.

Nếu 2 node giữ cùng một key sập cùng lúc, key đó mất. Muốn chịu được nhiều hơn thì tăng `REPLICAS`.

## 8. Trên Kubernetes

```mermaid
flowchart LR
    I[Ingress<br/>hashring.localtest.me] --> W[web<br/>nginx + UI]
    W --> RS["Service router"]
    RS --> R1["router #1"]
    RS --> R2["router #2"]
    R1 -.->|"SRV _http._tcp.cache…<br/>mỗi 5 giây"| HS["Headless Service cache<br/>(clusterIP: None)"]
    R2 -.-> HS
    HS --- S0["cache-0"]
    HS --- S1["cache-1"]
    HS --- S2["cache-2"]
    HS --- S3["cache-3"]
    subgraph SS["StatefulSet cache (replicas: 4)"]
        S0
        S1
        S2
        S3
    end
```

- **StatefulSet**, không phải Deployment: pod có tên cố định `cache-0`, `cache-1`… Tên đó chính là thứ được băm lên vòng. Pod khởi động lại vẫn mang tên cũ nên vẫn giữ đúng đoạn vòng. Với Deployment, mỗi lần restart là một tên ngẫu nhiên mới, vòng sẽ xáo trộn liên tục.
- **Headless Service** trả về một bản ghi DNS cho mỗi pod *đang sẵn sàng*. Router đặt `DISCOVER_SERVICE` và tra bản ghi SRV mỗi 5 giây; pod mới xuất hiện thì vào vòng, pod biến mất thì ra khỏi vòng.
- **Thu nhỏ êm:** `kubectl scale statefulset cache --replicas=3` xoá `cache-3`. Pod rời DNS ngay nhưng nhờ `preStop` ngủ 15 giây nó vẫn phục vụ thêm một lúc; router kịp thấy nó biến mất, bỏ khỏi vòng và **chép dữ liệu của nó đi** trong lúc còn đọc được. Hành động `sleep` của `preStop` cần Kubernetes 1.30 trở lên (ảnh `scratch` không có lệnh `sleep`).
- **2 router** cùng tự tìm node nên dựng ra cùng một vòng. Hai router có thể cân bằng lại cùng lúc; việc chép là an toàn nhờ số phiên bản, và `REBALANCE_EVERY=60s` dọn các bản thừa nếu có. Trên Kubernetes, nút thêm/bớt node trên UI bị khoá; thay vào đó dùng `kubectl scale`.

## 9. Cấu trúc thư mục

```
ch05-consistent-hashing/
├── server/                      # Go, chỉ thư viện chuẩn
│   ├── internal/ring/           # Hash, Modulo, Ring (vnode, trọng số), Rendezvous + test
│   ├── internal/sim/            # mô phỏng so sánh 3 cách chia
│   ├── internal/store/          # map trong RAM có số phiên bản
│   ├── cmd/router/              # API, thành viên cụm, health check, tự phát hiện, rebalance
│   ├── cmd/cachenode/           # node lưu trữ
│   └── Dockerfile               # build 2 file chạy vào ảnh scratch
├── web/                         # React + Vite: vòng băm sống, mô phỏng
├── k8s/                         # namespace, StatefulSet cache, router, web + ingress
├── kustomization.yaml
├── docker-compose.yml
└── scripts/smoke-test.sh
```

## 10. Chạy bằng Docker

```bash
cd vol1/ch05-consistent-hashing
docker compose up --build -d
./scripts/smoke-test.sh          # 9 bước kiểm tra, có tắt thử node-2
```

Mở http://localhost:3000. Router cũng mở ở `127.0.0.1:8080` để gọi thẳng bằng curl:

```bash
curl -X POST "localhost:8080/api/seed?count=1000"
curl -X PUT --data 'xin chào' localhost:8080/api/kv/greeting
curl localhost:8080/api/kv/greeting
curl -X POST -H 'content-type: application/json' -d '{"name":"node-5"}' localhost:8080/api/nodes
curl "localhost:8080/api/simulate?nodes=10&vnodes=50&keys=50000"
```

Biến môi trường của router:

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `NODES` | | Node trong vòng lúc khởi động: `tên=url,…`, thêm `:trọng_số` sau tên nếu cần |
| `SPARE_NODES` | | Node dự phòng, biết địa chỉ nhưng chưa vào vòng |
| `VNODES` | 100 | Số vnode cho mỗi đơn vị trọng số |
| `REPLICAS` | 2 | Số node giữ mỗi key |
| `AUTO_EVICT` | true | Tự bỏ node sập khỏi vòng và chép lại bản sao |
| `HEALTH_INTERVAL` | 2s | Chu kỳ gọi `/healthz` |
| `DISCOVER_SERVICE` | | Tên headless Service để tự tìm node (Kubernetes) |
| `REBALANCE_EVERY` | tắt | Cân bằng lại định kỳ để sửa lệch |

## 11. Chạy trên Kubernetes (kind)

```bash
cd vol1/ch05-consistent-hashing
docker build -t sd-ch05/server:dev server
docker build -t sd-ch05/web:dev web
kind create cluster --name sd-ch05
kind load docker-image sd-ch05/server:dev sd-ch05/web:dev --name sd-ch05
# cài ingress-nginx cho kind theo hướng dẫn của dự án ingress-nginx, rồi:
kubectl apply -k .
kubectl -n sd-ch05 get pods
# Không dùng ingress: kubectl -n sd-ch05 port-forward svc/web 3000:80

# Thêm và bớt node bằng cách đổi số pod:
kubectl -n sd-ch05 scale statefulset cache --replicas=5
kubectl -n sd-ch05 logs deploy/router | grep "rebalance done"
```

## 12. Bài thực hành

1. **Thấy 80% và 20%.** Tab *Mô phỏng*, giữ 4 node, so cột "key đổi chủ khi thêm 1 node" giữa `hash % N` và vòng băm. Tăng lên 20 node: `hash % N` gần 95%, vòng băm gần 5%.
2. **Vnode làm tải đều hơn.** Trong tab mô phỏng, đổi vnode thành 1 rồi 500 và xem cột độ lệch chuẩn cùng biểu đồ dưới cùng.
3. **Thêm node trên cụm thật.** Tab *Cụm đang chạy*, ghi 1.000 key mẫu, bấm "Thêm vào vòng" ở node-5. Xem khung "Lần cân bằng lại gần nhất": khoảng 20% key đổi chủ chính. Trên vòng, các vạch màu của node-5 chen vào giữa các node cũ.
4. **Chỉ láng giềng bị ảnh hưởng.** Tra key `user:00042` trước và sau khi thêm node-5. Nếu key đổi chủ, chủ mới luôn là node-5, không bao giờ là một node cũ khác.
5. **Trọng số.** Đổi node-1 sang ×3. Phần vòng của nó lên khoảng 3 lần node khác, số key theo sau.
6. **Node sập.** `docker compose stop node-2`. Sau khoảng 6 giây node-2 chuyển "sập" và rời vòng. Đọc lại vài key: vẫn đọc được, và mọi key vẫn đủ 2 bản (smoke test bước 7 kiểm tra đúng việc này). `docker compose start node-2` rồi bấm "Thêm vào vòng".
7. **Mất bản sao thì sao?** Đặt `REPLICAS: "1"` trong `docker-compose.yml`, chạy lại, ghi key, tắt một node: các key của nó mất hẳn. Đây là lý do cần bản sao.
8. **Tại sao trộn băm?** Trong `server/internal/ring/hash.go`, tạm bỏ `mix64` và chạy `go test ./...`. Với tên vnode giống nhau như `node-1#0`, `node-1#1`, FNV thô cho các điểm dồn cục, độ lệch tải tăng rõ.
9. **Benchmark.** `cd server && go test -bench . ./internal/ring/` so thời gian tra key của vòng băm và rendezvous; thử tăng số node trong benchmark lên 100.

## 13. Phát triển không dùng Docker

```bash
cd server
go test ./...
for i in 1 2 3 4 5; do NAME=node-$i LISTEN=:808$i go run ./cmd/cachenode & done
NODES="node-1=http://localhost:8081,node-2=http://localhost:8082,node-3=http://localhost:8083,node-4=http://localhost:8084" \
SPARE_NODES="node-5=http://localhost:8085" go run ./cmd/router

cd ../web && npm install && npm run dev      # http://localhost:5173, /api chuyển sang :8080
BASE=http://localhost:8080 STOP_NODE="…" START_NODE="…" ../scripts/smoke-test.sh
```

## 14. Giới hạn cố ý của project

Để giữ trọng tâm vào băm nhất quán, project bỏ qua mấy thứ mà kho dữ liệu thật phải có (phần lớn là nội dung chương 6):

- **Xoá không để lại dấu (tombstone).** Nếu đúng lúc cân bằng lại có người xoá key, bản sao cũ có thể được chép quay lại.
- **Ghi tới mọi chủ, không có quorum**, không có "hinted handoff" khi chủ đang sập.
- **Phiên bản dựa trên đồng hồ** của router. Hai router lệch giờ có thể làm bản ghi sau thua bản ghi trước.
- **Cân bằng lại liệt kê toàn bộ key** của mọi node. Ổn với vài chục nghìn key; hệ thống lớn sẽ chỉ quét các đoạn vòng bị đổi chủ, hoặc dùng cây Merkle để so khác biệt.
- Dữ liệu chỉ nằm trong RAM.

## 15. Câu hỏi tự kiểm tra

1. Với 10 node, thêm node thứ 11 thì khoảng bao nhiêu phần trăm key đổi chủ với `hash % N`? Với vòng băm?
2. Vì sao chỉ 1 vnode mỗi node lại dễ lệch tải, và tăng vnode thì tốn gì?
3. Khi chọn bản sao, vì sao phải bỏ qua các vnode của node đã chọn?
4. Router đổi vòng *trước* rồi mới chép dữ liệu. Nếu làm ngược lại (chép xong mới đổi vòng) thì ghi mới trong lúc chép sẽ đi đâu?
5. Vì sao bước cân bằng lại chỉ xoá bản ở node cũ *sau khi* chủ mới đã có dữ liệu?
6. Vì sao node lưu trữ trên Kubernetes nên là StatefulSet?
7. Rendezvous không cần giữ vòng, tại sao không dùng nó cho cụm 1.000 node?
8. Một node có ổ cứng gấp 3 node khác. Bạn cấu hình vòng thế nào?
