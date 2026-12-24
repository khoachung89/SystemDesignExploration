# Chương 6 · Key-value store phân tán (kiểu Dynamo)

> Tập 1, chương 6. Code, giải thích và sơ đồ ở đây đều do repo này tự viết; không chép nội dung sách.
> Xem sơ đồ phóng to được: mở [`diagrams.html`](./diagrams.html) trong trình duyệt.

## 1. Bài toán

Một bảng `key → value` trên một máy thì dễ: `HashMap` trong RAM, thêm file log để không mất khi tắt máy. Khó là khi dữ liệu và lưu lượng vượt quá một máy, và **máy nào cũng có thể chết bất cứ lúc nào**. Lúc đó ta muốn:

- **Chia dữ liệu** ra nhiều node, thêm node là thêm sức chứa (đã làm ở [chương 5](../ch05-consistent-hashing/)).
- **Giữ nhiều bản sao** để một vài node chết không mất dữ liệu và vẫn đọc/ghi được.
- **Chọn được mức nhất quán**: có lúc cần đọc chắc chắn thấy bản mới nhất, có lúc chỉ cần nhanh.
- **Không có điểm chết duy nhất**: không leader, node nào cũng nhận request được.
- **Tự sửa**: node quay lại sau sự cố, dữ liệu lệch giữa các bản sao, tất cả phải tự khớp lại mà không cần người can thiệp.

Project này dựng một cụm 5 node như vậy, đủ các cơ chế chính, và cho phép bạn **làm sập node, cắt mạng, xoá dữ liệu** ngay trên UI để xem hệ thống phản ứng.

```mermaid
flowchart LR
    subgraph need["Muốn có"]
        A["Chứa nhiều hơn 1 máy"]
        B["Sống sót khi máy chết"]
        C["Luôn ghi được"]
        D["Tự khớp lại dữ liệu"]
    end
    subgraph how["Cơ chế trong project"]
        A1["Vòng băm + vnode"]
        B1["N bản sao trên N node khác nhau"]
        C1["Quorum R/W + sloppy quorum + hinted handoff"]
        D1["Vector clock, read repair, anti-entropy (Merkle)"]
    end
    A --> A1
    B --> B1
    C --> C1
    D --> D1
```

## 2. CAP nói gì với thiết kế này

Khi mạng bị chia cắt (P), một hệ phân tán buộc phải chọn: **từ chối request** để không ai đọc phải dữ liệu cũ (C, nhất quán), hoặc **vẫn phục vụ** và chấp nhận các bên tạm thời lệch nhau (A, sẵn sàng). Không có lựa chọn "cả hai" trong lúc mạng đứt.

Project này nghiêng về **AP**, giống giỏ hàng của một trang bán hàng: thà để khách thêm hàng được rồi gộp sau, còn hơn báo lỗi. Nhưng mức nghiêng chỉnh được cho từng request bằng R và W (mục 5): đặt W = N thì ghi sẽ thất bại thay vì để lệch.

```mermaid
flowchart TB
    P["Mạng bị chia cắt giữa hai nhóm node"]
    P --> C["Chọn C: nhóm thiểu số từ chối ghi<br/>→ dữ liệu không lệch, nhưng người dùng thấy lỗi"]
    P --> A["Chọn A: cả hai nhóm vẫn nhận ghi<br/>→ không lỗi, nhưng có thể sinh 2 phiên bản song song"]
    A --> R["Sau khi nối lại mạng: vector clock phát hiện xung đột,<br/>ứng dụng gộp (mục 6)"]
```

## 3. Kiến trúc

```mermaid
flowchart LR
    U["Trình duyệt"] --> W["web (nginx + React)"]
    W -- "/api/* → node bất kỳ" --> KV(("kv"))
    W -- "/n/node-K/* → đúng node K" --> N1
    KV -.-> N1 & N2 & N3 & N4 & N5
    subgraph cluster["5 node ngang hàng (Go, chỉ thư viện chuẩn)"]
        N1["node-1"] <--> N2["node-2"] <--> N3["node-3"] <--> N4["node-4"] <--> N5["node-5"]
        N5 <--> N1
    end
    N1 --- D1[("WAL + SSTable")]
    N2 --- D2[("WAL + SSTable")]
    N3 --- D3[("WAL + SSTable")]
    N4 --- D4[("WAL + SSTable")]
    N5 --- D5[("WAL + SSTable")]
```

| Thành phần | Vai trò | Công nghệ |
|---|---|---|
| `kvnode` (×5) | Vừa lưu dữ liệu, vừa làm **coordinator** cho request gửi tới nó. Gossip, read repair, hinted handoff, anti-entropy chạy nền | Go 1.27, chỉ thư viện chuẩn |
| Lưu trữ mỗi node | Memtable + WAL + SSTable + Bloom filter + compaction (mục 8) | File JSON lines, tự viết |
| `web` | UI + reverse proxy. `/api` tới node bất kỳ, `/n/<node>` tới đúng node để chọn coordinator và giả lập sự cố | React 19 + Vite, nginx |

Không có router hay leader riêng như chương 5: **mọi node đều biết vòng băm** (danh sách thành viên tĩnh trong `SEEDS`), nên node nào nhận request cũng tự tính được N node phụ trách key.

## 4. Chia dữ liệu và chọn bản sao

Mỗi key được băm lên vòng (64 vnode mỗi node). Đi theo chiều kim đồng hồ từ vị trí key, gặp **N node khác nhau đầu tiên** thì đó là danh sách phụ trách (*preference list*). Mặc định N = 3.

```mermaid
flowchart LR
    K["hash(cart:alice)"] --> V1["vnode của node-4"] --> V2["vnode của node-4 (bỏ qua, trùng)"] --> V3["vnode của node-1"] --> V4["vnode của node-2"]
    V4 --> L["Danh sách phụ trách: node-4, node-1, node-2"]
```

Nếu một node trong danh sách đang chết, coordinator đi tiếp trên vòng để lấy **node dự phòng** (mục 7).

## 5. Quorum: N, R, W

- **N**: số bản sao của mỗi key.
- **W**: coordinator trả lời "ghi xong" khi có W node xác nhận.
- **R**: coordinator trả lời đọc khi có R node phản hồi, rồi gộp kết quả.

Coordinator luôn gửi tới cả N node; R và W chỉ quyết định **chờ bao nhiêu** trước khi trả lời. Phần còn lại vẫn chạy nền.

```mermaid
sequenceDiagram
    participant C as Client
    participant K as node-3 (coordinator)
    participant A as node-4
    participant B as node-1
    participant D as node-2
    C->>K: PUT cart:alice (W=2)
    par gửi tới cả 3 bản sao
        K->>A: /internal/put
        K->>B: /internal/put
        K->>D: /internal/put
    end
    A-->>K: ok
    B-->>K: ok
    K-->>C: 200, acks=2 (đủ W)
    D-->>K: ok (đến muộn, không ai phải chờ)
```

| Cấu hình | Ý nghĩa |
|---|---|
| R + W > N (ví dụ 2 + 2 > 3) | Tập node đọc và tập node ghi **luôn giao nhau** ít nhất 1 node, nên đọc chắc chắn gặp bản ghi mới nhất (nếu không có sự cố giữa chừng) |
| W = 1, R = N | Ghi rất nhanh, đọc chậm |
| W = N, R = 1 | Đọc rất nhanh, nhưng chỉ cần 1 bản sao chết là ghi thất bại |
| R + W ≤ N | Nhanh nhất, chấp nhận đọc phải bản cũ một lúc |

UI cho bạn đổi R và W cho từng request và hiện ngay bản sao nào đã trả lời.

## 6. Vector clock: biết phiên bản nào mới hơn

Thời gian đồng hồ máy không đáng tin giữa các node (lệch giờ, chỉnh NTP). Thay vào đó mỗi phiên bản mang một **vector clock**: bộ đếm theo từng node đã từng làm coordinator cho lần ghi đó, ví dụ `{node-1: 3, node-2: 1}`.

- Ghi kèm **context** (vector clock lấy từ lần đọc trước). Coordinator tăng bộ đếm của chính nó lên 1.
- So hai phiên bản: nếu mọi bộ đếm của A ≤ của B thì A **cũ hơn** B, bỏ A. Nếu mỗi bên có một bộ đếm lớn hơn bên kia thì hai bên **song song** (*concurrent*): không ai thắng, giữ cả hai làm *siblings*.

```mermaid
flowchart TB
    V0["{node-1:2}<br/>apple,banana"]
    V0 -- "ghi qua node-1 khi mạng đứt" --> V1["{node-1:3}<br/>apple,banana,cherry"]
    V0 -- "ghi qua node-2 khi mạng đứt" --> V2["{node-1:2, node-2:1}<br/>apple,banana,durian"]
    V1 --> X{"So sánh: không ai ≥ ai<br/>→ 2 siblings"}
    V2 --> X
    X -- "client gộp, ghi lại với context đã gộp {node-1:3, node-2:1}" --> V3["{node-1:3, node-2:1, node-3:1}<br/>apple,banana,cherry,durian"]
```

Ai gộp? **Ứng dụng**, vì chỉ nó hiểu dữ liệu. UI dùng cách đơn giản: hợp các phần tử cách nhau bởi dấu phẩy (như giỏ hàng). Hệ thống khác có thể chọn "ghi sau thắng" (LWW) cho dễ, đổi lại có thể mất một lần ghi.

Một điểm dễ quên: **xoá** cũng là một phiên bản (tombstone) có vector clock. Nếu xoá thẳng, một bản sao cũ chưa biết lệnh xoá sẽ "hồi sinh" key qua read repair. Tombstone chỉ được dọn khi compaction và đã đủ cũ (5 phút trong project).

## 7. Khi node chết: phát hiện, sloppy quorum, hinted handoff

**Phát hiện bằng gossip.** Mỗi giây, mỗi node tăng *heartbeat* của mình và trao đổi bảng thành viên với 2 node ngẫu nhiên. Nếu heartbeat của X không tăng quá `FAIL_AFTER` (4 giây), mọi node lần lượt coi X là chết. Không cần một máy trung tâm theo dõi; tin lan dần như tin đồn.

**Sloppy quorum + hinted handoff.** Khi một node trong danh sách phụ trách đang chết, coordinator gửi bản sao đó cho node kế tiếp trên vòng kèm ghi chú *"giữ hộ node-2"* (hint). Lần ghi vẫn đủ W. Khi node-2 sống lại, node giữ hộ gửi trả rồi xoá hint.

```mermaid
sequenceDiagram
    participant K as node-1 (coordinator)
    participant O as node-2 (chủ, đang chết)
    participant S as node-3 (dự phòng)
    K-xO: /internal/put (gossip đã báo chết, bỏ qua)
    K->>S: /internal/put, hint_for=node-2
    S-->>K: ok (tính vào W)
    Note over S: giữ hint, chưa trộn vào dữ liệu của mình
    O->>O: sống lại, heartbeat tăng
    S->>O: /internal/putmany (trả hint)
    O-->>S: ok
    Note over S: xoá hint, ghi sự kiện "trả hint"
```

Đổi lại, sloppy quorum làm yếu đảm bảo R + W > N: trong lúc có hint, W node đã ghi có thể không nằm trong R node sẽ đọc.

## 8. Lưu trữ trên từng node: kiểu LSM

Mỗi node lưu bằng một động cơ LSM nhỏ (`internal/storage`), ý tưởng giống Cassandra, RocksDB:

```mermaid
flowchart LR
    W["Ghi"] --> WAL["WAL (append, fsync)"] --> M["Memtable (RAM)"]
    M -- "đủ FLUSH_EVERY key" --> S1["SSTable mới (đã sắp xếp, bất biến)"]
    S1 --> CP{"Đủ COMPACT_AT bảng?"}
    CP -- có --> S2["Compaction: gộp tất cả,<br/>bỏ phiên bản cũ và tombstone hết hạn"]
    R["Đọc"] --> M
    R --> BF{"Bloom filter của từng SSTable:<br/>key có thể có không?"}
    BF -- "chắc chắn không" --> SKIP["Bỏ qua bảng, không đọc đĩa"]
    BF -- "có thể có" --> IDX["Tra chỉ mục → đọc 1 dòng"]
```

- **WAL** giúp không mất ghi khi node bị kill hay mất điện: mỗi lần ghi đều fsync rồi mới trả lời, lúc khởi động đọc lại WAL vào memtable. Dòng cuối bị ghi dở thì cắt bỏ, vì lần ghi đó chưa được báo OK. Cái giá là mỗi lần ghi chờ đĩa một lần; hệ thật thường gom nhiều lần ghi vào một fsync (group commit). Đã thử: tắt cả 5 node rồi bật lại, số key mỗi node giữ nguyên.
- **SSTable** chỉ ghi một lần, nên ghi luôn là ghi tuần tự. Đổi lại một key có thể nằm rải trên nhiều bảng, nên đọc phải xem nhiều nơi.
- **Bloom filter** (~10 bit mỗi key, 7 hàm băm) trả lời "chắc chắn không có" để bỏ qua bảng. Lần chạy thử: 257 lần bỏ qua, 11 lần dương tính giả.
- **Compaction** gộp bảng lại để đọc nhanh hơn và dọn rác.

UI hiện số key trong memtable, số SSTable, số lần Bloom bỏ qua, và có nút Flush, Compact để xem tận mắt.

## 9. Tự sửa: read repair và anti-entropy

Có hai lớp, bổ sung cho nhau:

**Read repair**: khi đọc, coordinator đã có trong tay phiên bản từ nhiều bản sao. Bản nào thiếu hoặc cũ hơn kết quả đã gộp thì được gửi bản đúng ngay sau khi trả lời client. Rẻ, nhưng chỉ sửa key **có người đọc**.

**Anti-entropy bằng cây Merkle**: định kỳ (30 giây trong compose), mỗi node chọn một node khác và so toàn bộ dữ liệu hai bên cùng phụ trách. So từng key thì quá tốn, nên mỗi bên dựng một cây băm:

```mermaid
flowchart TB
    R["Gốc = hash(con trái, con phải)"] --> L1["hash(...)"] & L2["hash(...)"]
    L1 --> B0["bucket 0..15"] & B1["bucket 16..31"]
    L2 --> B2["bucket 32..47"] & B3["bucket 48..63"]
    B0 -.-> K0["mỗi bucket = hash các (key, digest phiên bản)<br/>key vào bucket theo 6 bit đầu của hash"]
```

1. So **gốc**. Giống nhau thì xong, chỉ tốn 1 phép so (đây là trường hợp thường gặp).
2. Khác thì đi xuống nhánh nào khác, bỏ qua nhánh giống.
3. Tới lá: chỉ trao đổi **key trong các bucket lệch**, kéo bản thiếu về, đẩy bản của mình sang.

Đo trong lần chạy thử: xoá sạch node-5 (164 key), chạy anti-entropy với 4 node còn lại thì kéo về đủ 164 key; với node-3 chỉ cần so 31 hash và trao đổi 4/64 bucket. Lần chạy kế tiếp, mọi cặp chỉ so đúng 1 hash (gốc khớp).

## 10. Đọc và ghi đi qua những bước nào

```mermaid
sequenceDiagram
    participant C as Client
    participant K as Coordinator
    participant A as Bản sao 1
    participant B as Bản sao 2
    participant D as Bản sao 3 (bản cũ)
    C->>K: GET cart:alice (R=2)
    par
        K->>A: /internal/get
        K->>B: /internal/get
        K->>D: /internal/get
    end
    A-->>K: {node-1:3}
    D-->>K: {node-1:2}
    K->>K: Gộp: {node-1:3} mới hơn → 1 phiên bản
    K-->>C: value + context {node-1:3}
    B-->>K: {node-1:3}
    K->>D: read repair: gửi {node-1:3}
```

## 11. Trên Kubernetes

- **StatefulSet** `kv` 5 pod: tên ổn định `kv-0…kv-4`, mỗi pod một PersistentVolume riêng cho WAL và SSTable, khởi động lại vẫn còn dữ liệu.
- **Headless Service** `kv`: mỗi pod có DNS riêng `kv-0.kv.sd-ch06.svc.cluster.local`, dùng làm danh sách `SEEDS`. `publishNotReadyAddresses` để các node tìm thấy nhau ngay lúc khởi động.
- **podAntiAffinity**: cố gắng đặt các pod lên các máy khác nhau, để 3 bản sao không chết chung một máy.
- **PodDisruptionBudget** `maxUnavailable: 1`: khi bảo trì máy, Kubernetes chỉ được rút từng pod một, nên với N=3, W=2 mọi key vẫn ghi được.

```mermaid
flowchart TB
    ING["Ingress kvstore.localtest.me"] --> WEB["Deployment web (nginx)"]
    WEB -- "kv.sd-ch06.svc… (mọi pod)" --> HS["Headless Service kv"]
    WEB -- "kv-2.kv.sd-ch06.svc… (một pod)" --> P2
    HS --> P0["kv-0"] & P1["kv-1"] & P2["kv-2"] & P3["kv-3"] & P4["kv-4"]
    P0 --- V0[("PVC data-kv-0")]
    P1 --- V1[("PVC data-kv-1")]
    P2 --- V2[("PVC data-kv-2")]
    P3 --- V3[("PVC data-kv-3")]
    P4 --- V4[("PVC data-kv-4")]
```

Danh sách thành viên là tĩnh: đổi số replica cũng phải sửa `SEEDS` và khởi động lại, rồi để anti-entropy chép dữ liệu sang chỗ mới. Thêm, bớt node nóng là phần đã làm ở chương 5.

## 12. Cấu trúc thư mục

```
ch06-key-value-store/
├── server/                    Go, chỉ thư viện chuẩn
│   ├── cmd/kvnode/
│   │   ├── main.go            HTTP API, chế độ giả lập sự cố
│   │   ├── members.go         gossip, phát hiện node chết, gọi node khác
│   │   ├── coordinator.go     quorum, sloppy quorum, hinted handoff, read repair
│   │   └── antientropy.go     so cây Merkle, trao đổi bucket lệch
│   ├── internal/ring/         vòng băm, danh sách phụ trách
│   ├── internal/vclock/       vector clock
│   ├── internal/storage/      WAL, memtable, SSTable, Bloom filter, compaction
│   └── internal/merkle/       cây Merkle 64 bucket
├── web/                       React + nginx
├── k8s/                       StatefulSet, headless Service, PDB, web, ingress
├── docker-compose.yml
├── kustomization.yaml
└── scripts/smoke-test.sh
```

## 13. Chạy bằng Docker

```bash
cd vol1/ch06-key-value-store
docker compose up --build -d
open http://localhost:3000          # UI
./scripts/smoke-test.sh             # 9 bước kiểm tra
```

Gọi thẳng API (node-1 ở cổng 7001, node-5 ở 7005):

```bash
curl -X PUT localhost:7001/kv/cart:alice -d '{"value":"apple"}'
curl localhost:7003/kv/cart:alice                     # đọc qua node khác, trả về context
curl -X PUT 'localhost:7002/kv/cart:alice?w=3' -d '{"value":"apple,banana","context":{"node-1":1}}'
curl localhost:7001/admin/status                      # thành viên, hint, thống kê LSM
curl 'localhost:7001/admin/owners?key=cart:alice'     # N node phụ trách key
```

Dữ liệu nằm trong volume `data-1…data-5`; `docker compose down -v` để xoá hết.

## 14. Chạy trên Kubernetes (kind)

```bash
kind create cluster --name sd
docker compose build
kind load docker-image sd-ch06/kvnode:dev sd-ch06/web:dev --name sd
kubectl apply -k .
kubectl -n sd-ch06 rollout status statefulset/kv
kubectl -n sd-ch06 port-forward svc/web 3000:80
NODES="kv-0 kv-1 kv-2 kv-3 kv-4" ./scripts/smoke-test.sh
# Xoá thật một pod: StatefulSet tạo lại kv-2 với đúng tên và đúng volume cũ
kubectl -n sd-ch06 delete pod kv-2
```

## 15. Bài thực hành

1. **Quorum**: ghi với W=1 qua node-1, đọc R=1 qua node khác vài lần. Có lần nào không thấy giá trị mới? Đổi sang R=2, W=2 rồi thử lại.
2. **Làm sập chủ của key**: bấm "Làm sập" trên một node trong danh sách phụ trách, chờ 5 giây, ghi với W=3. Xem node nào "giữ hộ". Bật lại và xem nhật ký "trả hint".
3. **Tạo xung đột**: đọc key để lấy context, "Cô lập" một node phụ trách, ghi qua node đó với W=1, rồi ghi qua node khác với W=1 với **cùng context cũ**. Nối lại mạng và đọc R=3. Bấm "Gộp giá trị" rồi PUT.
4. **Ghi không kèm context**: bấm "bỏ context" rồi PUT. Vì sao đọc lại có thể ra 2 siblings dù không ai cắt mạng?
5. **Read repair**: cô lập node A, ghi W=1 qua A, nối lại. Xem số key của node khác, rồi GET với R=3 và xem nhật ký.
6. **Anti-entropy**: "Xoá dữ liệu" một node, rồi bấm "Anti-entropy" trên chính node đó. Bảng kết quả cho biết bao nhiêu hash đã so và bao nhiêu bucket lệch. Bấm lần nữa.
7. **LSM**: ghi vài trăm key (vòng lặp `curl` ở mục 13), xem memtable đầy và sinh SSTable, rồi Compact. Bloom filter bỏ qua được bao nhiêu lần đọc?
8. **Mất quorum**: làm sập 3 node, ghi với W=3 (503), ghi với W=2 (sloppy quorum: thành công không?), đọc R=1.
9. **Kill thật**: `docker compose kill node-3 && docker compose start node-3`. WAL có giữ được lần ghi cuối không?

## 16. Phát triển không dùng Docker

```bash
cd server && go test ./... && go build -o /tmp/kvnode ./cmd/kvnode
SEEDS=node-1=http://127.0.0.1:7001,node-2=http://127.0.0.1:7002,node-3=http://127.0.0.1:7003,node-4=http://127.0.0.1:7004,node-5=http://127.0.0.1:7005
for i in 1 2 3 4 5; do NAME=node-$i LISTEN=127.0.0.1:700$i SEEDS=$SEEDS DATA_DIR=/tmp/kv-$i /tmp/kvnode & done
cd ../web && npm install && npm run dev                       # http://localhost:5173
```

Smoke test cần đi qua nginx của UI (dùng đường dẫn `/n/node-K`), nên khi không có Docker hãy chạy nginx với file `web/nginx/default.conf.template` đã thay biến, rồi đặt `BASE`.

## 17. Giới hạn cố ý của project

- **Thành viên tĩnh**: không thêm, bớt node khi đang chạy (xem chương 5 cho phần đó).
- **Gossip chỉ dùng để phát hiện sống/chết**, không lan truyền thay đổi thành viên.
- **Vector clock không bị cắt bớt**: hệ thống thật giới hạn số phần tử để clock không phình mãi.
- **Hint chỉ nằm trong RAM** của node giữ hộ: node đó chết thì hint mất, phải chờ anti-entropy.
- **SSTable là JSON lines** để dễ đọc bằng mắt, không nén, không chia block.
- **Không xác thực, không mã hoá** giữa các node. Đường `/admin` để giả lập sự cố; hệ thống thật không bao giờ mở ra ngoài.

## 18. Câu hỏi tự kiểm tra

1. N=3, R=2, W=2. Vì sao đọc luôn gặp ít nhất một bản ghi mới nhất? Khi nào điều đó không còn đúng?
2. Hai phiên bản `{a:2, b:1}` và `{a:1, b:2}`: cái nào mới hơn? `{a:2, b:1}` và `{a:3, b:1}` thì sao?
3. Vì sao xoá phải để lại tombstone thay vì xoá thẳng key?
4. Sloppy quorum giúp gì và làm yếu đảm bảo nào?
5. Read repair đã có rồi, tại sao vẫn cần anti-entropy?
6. Cây Merkle giúp gì so với gửi toàn bộ danh sách key và digest cho nhau?
7. Bloom filter có thể nói sai theo chiều nào: "có" hay "không"? Vì sao chiều đó chấp nhận được?
8. Vì sao gossip không cần một máy trung tâm, và đổi lại tốn gì?
9. Bạn đang thiết kế hệ thống tồn kho, không được bán quá số hàng. Bạn chọn R, W thế nào, và kho kiểu Dynamo có hợp không?
