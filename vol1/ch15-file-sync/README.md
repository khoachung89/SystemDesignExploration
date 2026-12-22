# Chương 15 · Lưu trữ và đồng bộ file (Rương)

> Tập 1, chương 15. Code, giải thích và sơ đồ ở đây đều do repo này tự viết; không chép nội dung sách.
>
> Xem sơ đồ phóng to được: mở [`diagrams.html`](./diagrams.html) trong trình duyệt.

**Rương** là một kho file cá nhân nhỏ: tải file lên từ trình duyệt, đồng bộ một thư mục giữa nhiều máy, giữ lịch sử phiên bản, có thùng rác, và không bao giờ ghi đè mất dữ liệu khi hai máy cùng sửa. Tên, giao diện và màu sắc là của riêng project này.

## 1. Bài toán

Người dùng muốn:

- Đặt file vào một thư mục trên máy A và thấy nó xuất hiện trên máy B sau vài giây.
- Sửa một file lớn mà không phải tải lại cả file.
- Xem và lấy lại phiên bản cũ; lấy lại file đã xoá.
- Khi hai máy cùng sửa một file (ví dụ một máy đang mất mạng), không bản nào bị mất.

Yêu cầu phi chức năng quan trọng nhất là **không mất dữ liệu**. Nhanh hay tiết kiệm băng thông đều đứng sau điều đó.

## 2. Ước lượng nhanh

Giả định của riêng project này, chỉ để thấy độ lớn:

| Đại lượng | Giả định | Kết quả |
|---|---|---|
| Người dùng đăng ký | 50 triệu, 10 triệu hoạt động mỗi ngày | |
| Lượt lưu file mỗi ngày | 2 lần cho mỗi người hoạt động | 20 triệu lần/ngày ≈ **230 lần/giây**, giờ cao điểm ~**500/giây** |
| Cỡ thay đổi mỗi lần | 500 KB trung bình | ~10 TB/ngày dữ liệu mới **trước** khi bỏ trùng |
| Dung lượng dùng | 2 GB/người trung bình | ~100 PB logic; bỏ trùng và nén giảm đáng kể |
| Kết nối giữ mở (long poll) | mỗi máy đang bật 1 kết nối, ~15 triệu máy | phần lớn tải của API là **giữ kết nối**, không phải CPU |

Hai kết luận: (1) metadata (đường dẫn, phiên bản, danh sách block) nhỏ và cần nhất quán, hợp với cơ sở dữ liệu quan hệ; byte file thì lớn, cần một kho riêng rẻ và dễ mở rộng. (2) Kênh báo thay đổi phải rẻ khi “không có gì xảy ra”, vì đó là trạng thái của gần như mọi kết nối.

## 3. Kiến trúc

```mermaid
flowchart LR
  subgraph Clients["Máy khách"]
    B["Trình duyệt<br/>React + Web Crypto"]
    S1["ruong-sync<br/>máy 1"]
    S2["ruong-sync<br/>máy 2"]
  end
  N["nginx<br/>một cửa vào"]
  subgraph API["API (Node.js + Fastify), nhiều bản"]
    A1["api #1"]
    A2["api #2"]
  end
  BS[("Kho block (Go)<br/>sha256 → gzip")]
  PG[("PostgreSQL<br/>files · versions · changes")]
  R[("Redis<br/>pub/sub báo thay đổi")]
  GC["Dọn rác<br/>(ROLE=gc)"]

  B & S1 & S2 -->|"/api/*"| N
  B & S1 & S2 -->|"/blocks/* (link đã ký)"| N
  N --> A1 & A2
  N -->|"PUT/GET block"| BS
  A1 & A2 --> PG
  A1 & A2 -->|"hỏi thiếu block nào"| BS
  A1 & A2 <-->|"publish / subscribe"| R
  GC --> PG
  GC -->|"liệt kê, xoá block mồ côi"| BS
```

Ba ý chính:

1. **Tách metadata khỏi byte.** API chỉ giữ “file này, phiên bản này gồm các block nào”. Byte nằm ở kho block, và máy khách gửi/nhận byte **thẳng với kho block** bằng link do API ký, nên API không phải chuyển hàng terabyte.
2. **Block được đặt tên bằng chính SHA-256 của nó.** Cùng nội dung thì cùng tên, nên lưu một lần cho mọi file, mọi phiên bản, mọi người dùng.
3. **Một nhật ký thay đổi theo người dùng** (`changes`) là nguồn sự thật cho đồng bộ. Redis chỉ dùng để “đánh thức” các yêu cầu đang chờ.

| Thành phần | Công nghệ | Vì sao |
|---|---|---|
| Kho block | Go, chỉ thư viện chuẩn | Dịch vụ nhỏ, I/O nhiều; kiểm tra hash khi nhận, nén gzip khi lưu |
| API + dọn rác + client đồng bộ | Node.js 22, TypeScript, Fastify, `pg`, `ioredis` | Giữ hàng nghìn long poll với ít bộ nhớ; client và trình duyệt dùng chung code cắt chunk |
| Metadata | PostgreSQL 17 | Giao dịch + `SELECT … FOR UPDATE` cho kiểm tra phiên bản; mảng `text[]` cho danh sách block |
| Báo thay đổi | Redis pub/sub | Rẻ, không cần bền: mất tin chỉ làm chậm tối đa một vòng long poll |
| Giao diện | React 19 + Vite | Cắt chunk và băm SHA-256 ngay trong trình duyệt |
| Cửa vào | nginx | Một origin cho UI, API và block nên không cần CORS |

## 4. Tải lên: chỉ gửi những gì máy chủ chưa có

```mermaid
sequenceDiagram
  autonumber
  participant C as Máy khách
  participant A as API
  participant K as Kho block
  participant D as PostgreSQL
  C->>C: Cắt file thành chunk (CDC), băm SHA-256 từng chunk
  C->>A: POST /api/blocks/check {hashes}
  A->>K: /internal/missing
  K-->>A: các hash chưa có
  A-->>C: missing[] kèm link PUT đã ký (15 phút)
  loop chỉ các chunk còn thiếu, 4 luồng song song
    C->>K: PUT /blocks/{sha}?exp&sig  (thân = byte của chunk)
    K->>K: băm lại thân, khác tên → 400, đã có → 200 bỏ qua
  end
  C->>A: POST /api/files/commit {path, base_version, blocks[]}
  A->>K: kiểm tra lại: mọi block đã có?
  A->>D: BEGIN, SELECT file FOR UPDATE, so base_version
  A->>D: INSERT versions, UPDATE files, INSERT changes, COMMIT
  A->>A: PUBLISH "có thay đổi của người X"
  A-->>C: {status: saved, version}
```

Vì sao an toàn:

- **Kho block tự kiểm tra hash.** Không ai ghi đè được một block bằng nội dung khác, kể cả khi có link hợp lệ.
- **Link ký riêng cho phương thức và hash** (`HMAC("PUT\n<hash>\n<hạn>")`): link đọc không dùng để ghi được, link của block này không dùng cho block khác.
- **Commit chỉ thành công khi mọi block đã nằm trong kho.** Một file không bao giờ trỏ tới byte không tồn tại.
- **Block được ghi ra file tạm rồi đổi tên** (atomic), nên đứt mạng giữa chừng không để lại block hỏng.

Tải lên lại sau khi đứt mạng là miễn phí: lần sau `check` chỉ trả về những chunk chưa kịp gửi.

## 5. Cắt theo nội dung (CDC) thay vì khối cố định

Nếu cắt file thành khối 64 KB cố định, chèn **một** byte ở đầu file làm mọi khối sau đó lệch đi một byte, mọi hash đổi, và phải gửi lại cả file. Rương cắt **theo nội dung**: một hàm băm cuộn (“gear hash”) chạy qua từng byte, chỉ phụ thuộc ~32 byte gần nhất; chỗ nào các bit cao của nó bằng 0 thì cắt.

```mermaid
flowchart TB
  subgraph F["Khối cố định 64 KB"]
    direction LR
    f1["A"] --- f2["B"] --- f3["C"] --- f4["D"]
    g1["+A'"] --- g2["B'"] --- g3["C'"] --- g4["D'"]
  end
  subgraph CDC["Cắt theo nội dung"]
    direction LR
    c1["A"] --- c2["B"] --- c3["C"] --- c4["D"]
    d1["+A'"] --- d2["B"] --- d3["C"] --- d4["D"]
  end
  F -. "chèn 1 byte ở đầu: mọi khối đổi" .-> X["gửi lại 4/4"]
  CDC -. "chèn 1 byte ở đầu: chỉ khối đầu đổi" .-> Y["gửi lại 1/4"]
```

Tham số trong [`api/src/chunker.ts`](api/src/chunker.ts): tối thiểu 16 KB, trung bình ~64 KB, tối đa 256 KB. Trước mốc 64 KB dùng mặt nạ khó (ít điểm cắt), sau mốc đó dùng mặt nạ dễ, để cỡ chunk dồn về gần mức trung bình.

Số đo trong repo này (unit test và thử thật):

| Thử | Cắt theo nội dung | Khối cố định 64 KB |
|---|---|---|
| Chèn 1 byte vào đầu file 4 MB (`npm test`) | **1 / 54** chunk mới | **65 / 65** khối mới |
| Chèn 9 byte vào giữa file 3 MB, qua `ruong-sync` | gửi **1** chunk (~100 KB) trên 40 | (cả nửa sau file) |

Cùng một file `chunker.ts` được dùng ở API, ở client đồng bộ và trong trình duyệt (`web/src/chunker.ts` là bản sao; một test bắt buộc hai file giống hệt nhau), nên mọi máy cắt ra cùng chunk cho cùng nội dung và bỏ trùng được với nhau.

## 6. Đồng bộ: nhật ký thay đổi và long poll

```mermaid
sequenceDiagram
  participant M2 as Máy 2 (đang chờ)
  participant A2 as api #2
  participant R as Redis
  participant A1 as api #1
  participant M1 as Máy 1
  M2->>A2: GET /api/changes?cursor=41&wait=25
  A2->>A2: không có seq > 41 → giữ yêu cầu
  M1->>A1: POST /api/files/commit
  A1->>A1: ghi changes seq=42 trong cùng giao dịch
  A1->>R: PUBLISH ruong:changes "an"
  R-->>A2: "an"
  A2->>A2: đánh thức các yêu cầu của "an", đọc lại changes
  A2-->>M2: [{seq 42, put, /bao-cao.bin, v2}], cursor=42
  M2->>A2: GET /api/files/7/download?version=2  (hoặc tải theo manifest)
  M2->>A2: GET /api/changes?cursor=42&wait=25
```

- Máy khách nhớ **cursor** (seq cuối đã áp dụng). Mất kết nối, tắt máy một tuần, bật lại: chỉ cần hỏi “sau 42 có gì”.
- Thay đổi được ghi **trong cùng giao dịch** với phiên bản mới, nên không thể có phiên bản mà thiếu dòng nhật ký.
- Redis chỉ mang chữ “có gì đó đổi cho người X”. Mất tin nhắn thì yêu cầu vẫn hết hạn sau 25 giây và tự đọc lại, nên không mất thay đổi, chỉ chậm hơn.
- Trong smoke test, long poll trả về **18 ms** sau khi một yêu cầu khác lưu file.

Client đồng bộ [`api/src/sync.ts`](api/src/sync.ts) có hai vòng: một vòng quét thư mục mỗi 1–2 giây (file nào đổi cỡ hoặc thời gian sửa thì cắt, kiểm tra, gửi, commit), một vòng giữ long poll và tải về thay đổi từ máy khác. Hai vòng dùng chung một khoá để không bao giờ cùng chạm vào thư mục.

## 7. Xung đột: không ai ghi đè ai

Mỗi lần lưu, máy khách gửi `base_version` = phiên bản nó đã thấy trước khi sửa. Máy chủ khoá dòng file (`FOR UPDATE`) và so:

```mermaid
flowchart TD
  S["commit(path, base_version, blocks)"] --> Q{"File đang ở<br/>phiên bản nào?"}
  Q -->|"bằng base_version"| OK["Lưu thành phiên bản +1"]
  Q -->|"chưa có file và base = 0"| NEW["Tạo file, v1"]
  Q -->|"khác, hoặc đã bị xoá"| C["Lưu nội dung này thành file mới:<br/>tên (bản xung đột từ máy-X thời-gian).đuôi"]
  C --> L["Máy gửi đổi tên file của mình theo bản xung đột,<br/>rồi tải bản của máy chủ về đúng tên cũ"]
```

Kết quả thử thật với hai máy (`may-3`, `may-4`): tắt máy 4, sửa `chung.txt` trên máy 3, sửa cùng file trên máy 4 khi còn tắt, rồi bật máy 4 lên. Sau vài giây **cả hai máy** có:

- `chung.txt` = bản của máy 3 (người lưu trước thắng tên file),
- `chung (bản xung đột từ may-4 2026-12-22 035513).txt` = bản của máy 4.

Không có gì bị mất; người dùng tự quyết định gộp thế nào. Client cũng **không bao giờ tải đè lên một file có sửa chưa gửi**: nó để vòng gửi biến bản đó thành bản xung đột trước.

## 8. Phiên bản, thùng rác và dọn rác

- **Phiên bản** chỉ là một dòng `versions` chứa mảng hash. Giữ 10 bản gần nhất (`KEEP_VERSIONS`). Khôi phục bản cũ = lưu lại mảng đó thành bản mới; không tải lên byte nào.
- **Xoá** chỉ đặt `deleted_at`; file nằm trong thùng rác 30 ngày (`TRASH_DAYS`) rồi mới bị xoá hẳn.
- **Dọn rác block** theo kiểu đánh dấu và quét:

```mermaid
flowchart TD
  L["Khoá advisory 1516<br/>(chỉ một bộ dọn chạy)"] --> P["Xoá hẳn file trong thùng rác quá hạn"]
  P --> LS["Liệt kê block trong kho (kèm tuổi)"]
  LS --> M["Đánh dấu: mọi hash có trong versions"]
  M --> O{"Block không ai trỏ tới?"}
  O -->|"không"| K1["Giữ"]
  O -->|"có, nhưng tuổi < GC_GRACE_S"| K2["Giữ: có thể là block vừa tải lên,<br/>file chưa kịp commit"]
  O -->|"có, và đủ già"| DEL["Xoá khỏi kho"]
```

Thứ tự quan trọng: **liệt kê kho trước, đọc tham chiếu sau.** Block nào được tải lên và commit xen giữa hai bước thì hoặc còn quá trẻ để xoá, hoặc đã có tham chiếu.

Số đo khi chạy thật: một block tải lên mà không commit được giữ lại ở lần dọn đầu (`kept_young: 1`) và bị xoá sau thời gian chờ; lưu một file 12 lần thì còn 10 phiên bản (v3–v12) và lần dọn sau xoá đúng 2 block của v1, v2; gọi dọn hai lần cùng lúc thì chỉ một lần chạy (`ran: true` / `ran: false`).

## 9. Mô hình dữ liệu

```mermaid
erDiagram
  files ||--o{ versions : "có"
  files ||--o{ changes : "ghi vào"
  files {
    bigint id PK
    text owner
    text path "duy nhất khi chưa xoá"
    int version "bản hiện tại"
    bigint size
    timestamptz deleted_at "NULL = còn"
  }
  versions {
    bigint file_id PK
    int version PK
    bigint size
    text_arr blocks "các sha256, theo thứ tự"
    int_arr block_sizes
    text device
  }
  changes {
    bigint seq PK "cursor đồng bộ"
    text owner
    bigint file_id
    text path
    text kind "put, delete, undelete, move, conflict"
    int version
  }
```

Kho block không có bảng nào: tên file **là** hash (`ab/cd/abcd….gz`, chia 65 536 thư mục theo 4 ký tự đầu). Chỉ mục GIN trên `versions.blocks` giúp trả lời “block này còn ai dùng không” mà không quét toàn bảng.

## 10. Trên Kubernetes

```mermaid
flowchart LR
  I["Ingress<br/>ruong.localtest.me"] --> W["web ×2<br/>(nginx + UI)"]
  W --> API["api ×2–8<br/>HPA theo CPU"]
  W --> BS["blockstore<br/>StatefulSet + PVC 5Gi"]
  API --> PG["postgres<br/>StatefulSet"]
  API --> R["redis"]
  GC["gc ×1"] --> PG
  GC --> BS
```

- API không giữ trạng thái nên chạy nhiều bản; mọi bản nghe cùng kênh Redis nên long poll ở bản nào cũng được đánh thức.
- `gc` dùng chung image với API (`ROLE=gc`); khoá advisory bảo đảm có lỡ chạy hai bản cũng không quét trùng.
- Ingress tăng `proxy-read-timeout` lên 70 giây cho long poll.

## 11. Cấu trúc thư mục

```
ch15-file-sync/
├── blockstore/        Go: kho block theo hash (PUT/GET có ký, /internal/* cho API)
├── api/
│   └── src/
│       ├── chunker.ts   cắt theo nội dung (dùng chung với web)
│       ├── api.ts       REST + long poll
│       ├── gc.ts        dọn rác block
│       ├── sync.ts      client đồng bộ thư mục (ruong-sync)
│       └── *.test.ts
├── web/               React: tải lên, lịch sử, thùng rác, phòng thử CDC, thống kê
├── k8s/  kustomization.yaml
├── scripts/smoke-test.sh
└── docker-compose.yml
```

## 12. Chạy bằng Docker

```bash
cd vol1/ch15-file-sync
docker compose up --build -d
./scripts/smoke-test.sh                 # cần curl, jq
```

Mở http://localhost:3000, đăng nhập bằng một tên bất kỳ (bản demo không có mật khẩu).

Muốn xem hai “máy” đồng bộ với nhau (người dùng `an`):

```bash
docker compose --profile sync up -d
cp ~/some-file.pdf demo-sync/may-1/
ls demo-sync/may-2/                     # vài giây sau file xuất hiện ở đây
docker compose logs -f sync-may-1 sync-may-2
```

## 13. Chạy trên Kubernetes (kind)

```bash
docker build -t sd-ch15-blockstore:dev blockstore
docker build -t sd-ch15-api:dev api
docker build -t sd-ch15-web:dev web
kind create cluster --name sd
kind load docker-image sd-ch15-blockstore:dev sd-ch15-api:dev sd-ch15-web:dev --name sd
kubectl apply -k .
kubectl -n sd-ch15 rollout status deploy/api
kubectl -n sd-ch15 port-forward svc/web 3000:80
```

## 14. Bài thực hành

1. Tải một file vài MB lên qua giao diện, rồi tải lại **đúng file đó** dưới tên khác. Thanh tiến trình báo “thiếu” bao nhiêu chunk?
2. Mở tab “Thử cắt chunk”: chèn 7 byte ở 0%, 50%, 99% của file 16 MB. So số chunk phải gửi lại giữa hai cách cắt. Thử “xoá 1000 byte” thì sao?
3. Mở giao diện ở hai tab (hoặc hai trình duyệt) cùng một tên. Xoá file ở tab này, nhìn cột “Thay đổi mới” ở tab kia. Trong DevTools → Network, yêu cầu `/api/changes` giữ bao lâu khi không có gì xảy ra?
4. Chạy hai client đồng bộ, dừng một cái (`docker compose stop sync-may-2`), sửa cùng một file ở cả hai thư mục rồi bật lại. Ở mỗi thư mục có những file nào?
5. Lưu một file 12 lần, mở “Lịch sử”. Còn bao nhiêu phiên bản? Khôi phục bản cũ nhất còn lại: có chunk nào phải tải lên không?
6. Trên tab “Tiết kiệm dung lượng”, so ba con số: dữ liệu mọi phiên bản, sau bỏ trùng, thực sự trên đĩa. Vì sao file văn bản nén tốt còn ảnh JPEG thì gần như không?
7. Tải một block lên bằng tay mà không commit (xem `scripts/smoke-test.sh` để biết cách), bấm “Chạy dọn rác ngay” hai lần cách nhau hơn `GC_GRACE_S` giây. Block đó ra sao ở mỗi lần?
8. Đổi một byte trong một link `PUT /blocks/...?sig=` rồi gửi lại. Đổi phần hash nhưng giữ chữ ký thì sao? Gửi thân không khớp hash thì sao?
9. `docker compose stop redis` rồi sửa file trên một máy. Máy kia nhận thay đổi sau bao lâu? Vì sao vẫn nhận được?

## 15. Phát triển không dùng Docker

```bash
# cần PostgreSQL, Redis
cd blockstore && go test ./... && SIGNING_SECRET=dev DATA_DIR=/tmp/blocks LISTEN=:9100 go run .

cd api && npm install && npm test && npm run build
export DATABASE_URL=postgres://ruong:ruong@localhost:5432/ruong REDIS_URL=redis://localhost:6379 \
       BLOCKSTORE_URL=http://localhost:9100 SIGNING_SECRET=dev
node dist/main.js                       # API trên :8080
ROLE=gc GC_GRACE_S=30 node dist/main.js # bộ dọn rác
node dist/sync.js --server http://localhost:5173 --user an --dir /tmp/may-1 --device may-1

cd web && npm install && npm run dev    # http://localhost:5173, proxy /api và /blocks
```

## 16. Giới hạn cố ý của project

- Đăng nhập chỉ bằng tên; không có chia sẻ file giữa người dùng, không phân quyền thư mục.
- Kho block một bản, một ổ đĩa. Hệ thống thật dùng object store hoặc tự nhân bản mỗi block lên nhiều máy, nhiều vùng, và thêm mã sửa lỗi (erasure coding) cho dữ liệu lạnh.
- Bỏ trùng giữa mọi người dùng giúp tiết kiệm nhưng có thể làm lộ “ai đó đã có file này”. Dịch vụ thật thường chỉ bỏ trùng trong phạm vi một người hoặc mã hoá theo người dùng.
- Client quét thư mục theo chu kỳ thay vì dùng thông báo của hệ điều hành (inotify, FSEvents); không xử lý thư mục rỗng, symlink, quyền file.
- Thư mục không phải đối tượng riêng: “thư mục” chỉ là tiền tố đường dẫn, đổi tên thư mục = đổi tên từng file.
- Tải về trong trình duyệt ghép mọi chunk trong bộ nhớ, hợp với file vừa phải, không hợp với file nhiều GB.

## 17. Câu hỏi tự kiểm tra

1. Vì sao để máy khách gửi byte thẳng tới kho block thay vì qua API? API vẫn kiểm soát được ai ghi gì bằng cách nào?
2. Kho block kiểm tra lại hash của thân yêu cầu. Nếu bỏ bước này, một người có link hợp lệ có thể làm hỏng file của người khác như thế nào?
3. Vì sao cắt theo nội dung vẫn cần cỡ tối thiểu và tối đa?
4. `base_version` làm gì? Điều gì xảy ra nếu máy khách luôn gửi phiên bản mới nhất nó đọc được ngay trước khi commit?
5. Vì sao bộ dọn rác phải liệt kê kho **trước** khi đọc tham chiếu, và vì sao vẫn cần thời gian chờ?
6. Long poll khác polling thường và WebSocket ở chỗ nào? Với 15 triệu máy đang bật, cái gì là giới hạn của mỗi bản API?
7. Redis chết thì đồng bộ còn chạy không? PostgreSQL chết thì sao?
8. Muốn chia sẻ một thư mục cho người khác cùng sửa, cần đổi gì trong mô hình dữ liệu và trong nhật ký thay đổi?
