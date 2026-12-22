# Chương 9 · Lưu trữ đối tượng ("Hầm Chứa")

> Tập 2, chương 9. Code, giải thích và sơ đồ ở đây đều do repo này tự viết; không chép nội dung sách.

> Xem sơ đồ phóng to được: mở [`diagrams.html`](./diagrams.html) trong trình duyệt.

Hầm Chứa là một kho lưu trữ đối tượng nhỏ: bạn tạo bucket, đẩy file lên theo một khóa (ví dụ `anh/2026/hoa.jpg`), đọc lại, liệt kê theo "thư mục", giữ nhiều phiên bản, tải file lớn theo từng phần và chia sẻ bằng liên kết có hạn dùng. Bên dưới, mỗi file được cắt thành chunk 4 MB và rải lên **6 node dữ liệu**, theo một trong hai cách: **3 bản sao** hoặc **mã xóa 4+2**.

Mục tiêu học:

- Tách **siêu dữ liệu** (tên, phiên bản, chunk nằm ở đâu, trong PostgreSQL) khỏi **dữ liệu** (byte thật, trên node dữ liệu). Hai phần này lớn lên theo hai cách rất khác nhau.
- Vì sao mã xóa 4+2 chịu được **mất 2 node** như 3 bản sao nhưng chỉ tốn **×1,5** dung lượng thay vì ×3, và cái giá phải trả là gì.
- Node dữ liệu ghi **nối đuôi vào file lớn** (pack) thay vì mỗi chunk một file, và vì sao vậy phải có bước **nén lại** để lấy chỗ trống.
- Dữ liệu hỏng âm thầm (bit rot) được phát hiện bằng **checksum** và sửa bằng **kiểm tra định kỳ** (scrub).
- Đọc đúng phần cần (Range), liệt kê kiểu thư mục không cần thư mục thật, tải nhiều phần song song, liên kết ký sẵn.

## 1. Chạy thử

```bash
cd vol2/ch09-object-storage
docker compose up --build -d
./scripts/smoke-test.sh          # 12 bước, xem mục 15
```

Mở http://localhost:3009.

- Tab **Bucket**: tạo bucket (chọn cách lưu và có giữ phiên bản không), kéo thả file để tải lên, bấm vào thư mục để đi xuống, bấm tên file để mở qua liên kết ký sẵn, xem và xóa phiên bản.
- Tab **Phòng thí nghiệm**: tắt/bật từng node, làm hỏng một bản sao, đọc và xem bản nào lỗi, chạy kiểm tra, dọn rác, nén file pack, xem chi phí lưu trữ thật của mỗi cách.

Gọi API trực tiếp (mọi lệnh dưới `/api` cần header `x-access-key`):

```bash
K="x-access-key: hamchua-demo"
curl -H "$K" -H 'content-type: application/json' -d '{"name":"anh","durability":"ec4+2","versioning":true}' localhost:3009/api/buckets
curl -H "$K" -T hoa.jpg localhost:3009/api/buckets/anh/objects/2026/hoa.jpg
curl -H "$K" localhost:3009/api/buckets/anh/objects/2026/hoa.jpg -o ve.jpg
curl -H "$K" -r 0-99 localhost:3009/api/buckets/anh/objects/2026/hoa.jpg | xxd | head
curl -H "$K" "localhost:3009/api/buckets/anh/objects?delimiter=/"
```

## 2. Các thành phần

| Thành phần | Công nghệ | Vai trò |
|---|---|---|
| `web` | React + Vite, nginx 1.29 | Giao diện; nginx chuyển `/api` và `/p` sang API mà **không đệm** thân yêu cầu hay phản hồi |
| `api` ×2 | Node.js 22, TypeScript, Fastify 5 | Nhận và trả byte theo dòng chảy, cắt chunk, chọn node, mã hóa 4+2, ghi siêu dữ liệu, chạy dọn rác và kiểm tra nền |
| `dn1`…`dn6` | Go, chỉ thư viện chuẩn | Node dữ liệu: cất chunk vào file pack, kiểm CRC khi đọc, nén pack |
| `postgres` | PostgreSQL 17 | Bucket, đối tượng, phiên bản, vị trí từng chunk, lượt tải nhiều phần, hàng chờ xóa |

```mermaid
flowchart LR
  U["Trình duyệt / curl"] --> W["web<br/>nginx: UI tĩnh<br/>proxy /api, /p không đệm"]
  W --> A1["api #1"]
  W --> A2["api #2"]
  A1 --> PG[("PostgreSQL<br/>siêu dữ liệu")]
  A2 --> PG
  A1 --> DN["6 node dữ liệu<br/>dn1 … dn6"]
  A2 --> DN
  subgraph DN["Node dữ liệu (Go)"]
    D1["dn1<br/>pack-000001.dat …"]
    D2["dn2"]
    D3["dn3"]
    D4["dn4"]
    D5["dn5"]
    D6["dn6"]
  end
```

API không giữ trạng thái gì quan trọng trong bộ nhớ (chỉ danh sách node đang sống và vài chunk "bị nghi"), nên chạy bao nhiêu bản cũng được.

## 3. Siêu dữ liệu và dữ liệu đi hai đường

Một đối tượng 20 MB trong bucket mã xóa sinh ra:

- **1 dòng** trong `objects` (khóa, phiên bản, cỡ, etag, kiểu nội dung, cách lưu);
- **5 dòng** trong `chunks` (4 MB mỗi chunk), mỗi dòng có mảng `placement` 6 phần tử: node nào giữ mảnh thứ mấy;
- **30 mảnh** 1 MB trên 6 node (mỗi node 5 mảnh).

Siêu dữ liệu nhỏ, cần truy vấn (liệt kê theo tiền tố, tìm phiên bản), cần giao dịch: hợp với cơ sở dữ liệu quan hệ. Dữ liệu thì to, chỉ cần "ghi một lần, đọc theo khóa": hợp với file nối đuôi trên đĩa. Hệ thống thật thường cũng tách đúng như vậy, rồi chia nhỏ phần siêu dữ liệu ra nhiều máy khi nó lớn.

```mermaid
erDiagram
  buckets ||--o{ objects : "chứa"
  objects ||--o{ chunks : "cắt thành"
  buckets ||--o{ uploads : "đang tải lên"
  uploads ||--o{ upload_parts : "gồm"
  buckets {
    bigint id PK
    text name UK
    bool versioning
    text durability "replica3 | ec4+2"
  }
  objects {
    bigint id PK
    bigint bucket_id FK
    text key
    text version_id
    bool is_latest "chỉ 1 dòng true mỗi khóa"
    bool delete_marker
    bigint size
    text etag "sha256"
  }
  chunks {
    bigint object_id FK
    int seq
    text chunk_id
    int size
    text_arr placement "node của từng bản/mảnh"
  }
  upload_parts {
    text upload_id FK
    int part_no
    jsonb chunks
  }
  gc_queue {
    bigint id PK
    text chunk_id
    text durability
    text_arr placement "những node còn phải xóa"
  }
```

Chỉ mục duy nhất `objects_latest (bucket_id, key) WHERE is_latest` bảo đảm mỗi khóa chỉ có **một** phiên bản mới nhất, kể cả khi hai yêu cầu ghi cùng lúc.

## 4. Đường ghi

```mermaid
sequenceDiagram
  participant C as Client
  participant A as api
  participant N as 6 node dữ liệu
  participant P as PostgreSQL
  C->>A: PUT /objects/2026/hoa.jpg (dòng byte)
  loop mỗi 4 MB đọc được
    A->>A: tính sha256 dần, cắt chunk
    A->>A: xếp hạng node cho chunk (rendezvous hash)
    A->>N: PUT mảnh/bản sao song song
    N-->>A: 201 (sau khi fsync)
    A->>A: đủ số tối thiểu chưa? (2/3 hoặc 5/6)
  end
  A->>P: 1 giao dịch: dòng objects + dòng chunks
  P-->>A: commit
  A-->>C: 200 etag, version_id
```

Điểm cần để ý:

- **Byte không bao giờ nằm trọn trong bộ nhớ.** API đọc từ dòng yêu cầu, gom đủ 4 MB thì đẩy đi. File 2 GB chỉ cần vài chunk trong RAM.
- **Chọn node bằng rendezvous hash**: mỗi node có một điểm `sha1(chunk_id + node)`, lấy những node điểm cao nhất. Không cần bảng phân công; thêm node chỉ làm dời những chunk mà node mới thắng.
- **Ghi đủ số tối thiểu là thành công**: 3 bản sao cần 2; mã xóa 4+2 cần 5 (k+1). Chỗ còn thiếu được ghi rỗng trong `placement` và chunk vào danh sách "bị nghi" để sửa sau.
- **Siêu dữ liệu ghi sau cùng.** Nếu API chết giữa chừng, các mảnh đã ghi thành mảnh mồ côi (không ai trỏ tới), sẽ bị dọn ở mục 9. Không bao giờ có chuyện siêu dữ liệu trỏ vào byte chưa có.

## 5. Ba bản sao và mã xóa 4+2

```mermaid
flowchart TB
  subgraph R["3 bản sao: chunk 4 MB"]
    RC["chunk"] --> R1["dn2: 4 MB"]
    RC --> R2["dn5: 4 MB"]
    RC --> R3["dn1: 4 MB"]
  end
  subgraph E["Mã xóa 4+2: chunk 4 MB"]
    EC["chunk"] --> S0["mảnh dữ liệu 0<br/>1 MB"]
    EC --> S1["mảnh dữ liệu 1"]
    EC --> S2["mảnh dữ liệu 2"]
    EC --> S3["mảnh dữ liệu 3"]
    EC --> P0["mảnh chẵn lẻ 4<br/>1 MB"]
    EC --> P1["mảnh chẵn lẻ 5"]
  end
```

Mã xóa ở đây là Reed–Solomon trên trường GF(2⁸), viết tay trong `api/src/erasure.ts`:

- 4 mảnh dữ liệu là chính các byte gốc chia 4. 2 mảnh chẵn lẻ là tổ hợp tuyến tính của 4 mảnh kia, với hệ số lấy từ ma trận Cauchy.
- Ma trận 6×4 (đơn vị 4×4 chồng lên 2 hàng Cauchy) có tính chất: **bất kỳ 4 hàng nào cũng khả nghịch**. Nên mất bất kỳ 2 trong 6 mảnh, ta lấy 4 mảnh còn lại, nghịch đảo ma trận con 4×4, nhân ra là có lại dữ liệu.
- Phép cộng trong GF(2⁸) là XOR, phép nhân tra bảng log/exp, nên không có số nào tràn ra ngoài một byte.

| | 3 bản sao | Mã xóa 4+2 |
|---|---|---|
| Đo được (mục 12) | 20 MB → 60 MB, **×3** | 20 MB → 30 MB, **×1,5** |
| Chịu mất | 2 node | 2 node |
| Đọc lúc bình thường | 1 node, 1 lần đọc 4 MB | 4 node, 4 lần đọc 1 MB |
| Đọc khi thiếu mảnh | chuyển sang bản khác | phải đọc mảnh chẵn lẻ rồi **tính toán** để ghép |
| Ghi tối thiểu | 2/3 | 5/6 |
| Sửa một mảnh hỏng | chép lại 4 MB | đọc 4 mảnh, tính lại 1 mảnh |
| Hợp với | dữ liệu nóng, file nhỏ | dữ liệu lớn, ít đọc, cần rẻ |

Cái giá của mã xóa thấy rõ trong số đo: đọc 20 MB khi tắt 2 node mất **281 ms** (phải ghép lại), còn 3 bản sao chỉ **114 ms**. Và mã xóa 4+2 cần **ít nhất 5 node đang sống để ghi**: với 4 node, API trả 503.

## 6. Đường đọc

```mermaid
flowchart TB
  G["GET khóa (có thể kèm Range)"] --> M["Tra objects + chunks<br/>(1 truy vấn mỗi bảng)"]
  M --> O{"Chunk nào chồng lên<br/>khoảng byte cần?"}
  O --> RC{"Cách lưu"}
  RC -->|"3 bản sao"| R1["Đọc từ node sống đầu tiên"]
  R1 -->|"lỗi / CRC sai"| R2["Thử bản tiếp theo<br/>đánh dấu chunk bị nghi"]
  RC -->|"4+2"| E1["Đọc 4 mảnh dữ liệu"]
  E1 -->|"thiếu mảnh"| E2["Đọc thêm mảnh chẵn lẻ<br/>giải mã Reed–Solomon<br/>đánh dấu bị nghi"]
  R1 --> S["Cắt đúng khoảng byte<br/>đẩy ra dòng phản hồi"]
  R2 --> S
  E1 --> S
  E2 --> S
```

- **Range** chỉ đọc các chunk chồng lên khoảng cần. Đọc 100 byte giữa file 20 MB chỉ chạm 1 chunk.
- Node dữ liệu kiểm **CRC32** mỗi lần đọc. Sai thì trả `500` kèm `x-corrupt: 1`; API chuyển sang bản khác, người dùng vẫn nhận đúng byte.
- Chunk nào gặp lỗi khi đọc được đưa vào danh sách "bị nghi". Vòng sửa chạy mỗi 3 giây, **đọc hết** các chunk bị nghi (vì một bản hỏng vẫn "tồn tại") và ghi lại bản tốt.
- `If-None-Match` với etag cũ trả `304`; `HEAD` trả cỡ và etag mà không đọc chunk nào.

## 7. Node dữ liệu: file pack nối đuôi

Mỗi chunk một file thì 10 triệu chunk là 10 triệu file: hệ thống file tốn inode, sao lưu và liệt kê đều chậm. Node dữ liệu ở đây gom chunk vào **file pack** (mặc định 64 MB, chạy thử dùng 8 MB), chỉ ghi nối đuôi:

```
pack-000003.dat
┌──────┬──────┬───────┬──────┬─────┬───────┬──────────┐
│ HCR1 │ loại │ dài id│  id  │ dài │ crc32 │ dữ liệu… │  ← một bản ghi
└──────┴──────┴───────┴──────┴─────┴───────┴──────────┘
 loại: 1 = ghi, 2 = xóa (bia mộ)
```

- **Chỉ mục trong bộ nhớ**: `id → (pack, vị trí, độ dài, crc)`. Khởi động lại thì quét các pack để dựng lại; một bản ghi bị cắt cụt ở cuối (máy tắt giữa chừng) bị bỏ và file được cắt về chỗ đúng.
- **Xóa** chỉ ghi thêm một bia mộ. Byte cũ vẫn nằm đó, được tính vào `garbage_bytes`.
- **Nén** (`/admin/compact`): chép các bản ghi còn sống sang pack mới, xóa pack cũ. Lúc nén, node tạm chặn ghi cho đơn giản; hệ thống thật nén từng pack một và vẫn cho ghi.

```mermaid
flowchart LR
  subgraph T["Trước khi nén"]
    P1["pack-1<br/>A ✓ B ✗ C ✓"]
    P2["pack-2<br/>B' ✓ D ✗ (bia mộ B, D)"]
  end
  subgraph S["Sau khi nén"]
    P3["pack-3<br/>A C B'"]
  end
  T -->|"chép bản sống, xóa pack cũ"| S
```

Số đo (mục 12): sau một loạt ghi đè, sửa bản hỏng và xóa (trong đó có một đối tượng 20 MB mã xóa), 6 node có tổng **62,6 MB rác**. Nén xong, rác về **0**, đĩa giảm đúng chừng đó, và mọi đối tượng còn lại vẫn đọc đúng.

## 8. Kiểm tra định kỳ và sửa

Dữ liệu có thể hỏng mà không ai biết cho tới lúc đọc, có khi là nhiều năm sau. Hầm Chứa có ba lớp:

1. **Khi đọc**: CRC sai thì đọc bản khác và đánh dấu chunk bị nghi.
2. **Sửa chunk bị nghi** mỗi 3 giây: đọc hết các bản, ghi lại bản hỏng hoặc thiếu.
3. **Quét toàn bộ** mỗi phút ở chế độ nhanh (chỉ hỏi node "có chunk này không"). Chế độ sâu (đọc hết, node kiểm CRC) chạy khi bấm nút hoặc gọi `POST /api/lab/scrub {"deep":true}`.

```mermaid
flowchart TB
  S["Với mỗi chunk"] --> C{"Bản/mảnh i ổn?<br/>node sống, có chunk,<br/>(sâu) CRC đúng"}
  C -->|"ổn hết"| OK["bỏ qua"]
  C -->|"có cái hỏng"| G{"Còn đủ bản tốt?<br/>(≥1 bản, hoặc ≥4 mảnh)"}
  G -->|"không"| L["báo mất dữ liệu"]
  G -->|"có"| B["Dựng lại bản/mảnh hỏng<br/>từ bản tốt"]
  B --> W{"Node cũ còn sống?"}
  W -->|"có"| W1["Ghi đè tại chỗ"]
  W -->|"không"| W2["Ghi sang node khác<br/>chưa giữ chunk này"]
  W1 --> U["Cập nhật placement"]
  W2 --> U
```

Một điểm đáng để ý khi chạy thử: tắt hẳn `dn4` rồi quét, **8 chunk** 3 bản sao được chép sang node khác, nhưng **5 chunk** mã xóa không đi đâu được vì 6 mảnh đã chiếm cả 6 node. Với mã xóa, số node phải **nhiều hơn hẳn** số mảnh thì mới có chỗ dựng lại. Cụm thật có hàng trăm node cho mỗi nhóm 6 mảnh.

## 9. Dọn rác và chunk mồ côi

Ghi đè, xóa, xóa phiên bản, hủy lượt tải nhiều phần, tải lại một phần: tất cả đều làm có chunk không ai dùng nữa. API **không xóa ngay** trên node, mà trong cùng giao dịch với việc đổi siêu dữ liệu, chép danh sách chunk vào `gc_queue`. Vòng dọn rác (mỗi 5 giây) mới đi xóa trên node:

- Node đang tắt thì giữ lại tên node đó trong hàng chờ, lần sau xóa tiếp.
- Nhờ làm trong giao dịch, không có cảnh siêu dữ liệu đã đổi mà quên mất chunk cũ, hay ngược lại.

Chunk **mồ côi** là chunk nằm trên node mà không dòng nào trỏ tới: lượt ghi không đủ số tối thiểu, node tắt lúc bản sao được dời đi chỗ khác. `POST /api/lab/orphans` liệt kê chunk trên từng node, so với `chunks`, `upload_parts` và `gc_queue`, rồi xóa những chunk lạ **đã cũ hơn 10 phút** (để không xóa nhầm chunk của lượt ghi đang chạy; id chunk bắt đầu bằng thời điểm tạo). Khi chạy thử: `dn4` bật lại sau khi bị thay thế còn giữ 10 chunk cũ; dọn xong còn đúng 5 chunk vẫn được trỏ tới.

## 10. Phiên bản

```mermaid
sequenceDiagram
  participant C as Client
  participant A as api
  C->>A: PUT ghi-chu.txt "bản 1"
  A-->>C: version v1 (mới nhất)
  C->>A: PUT ghi-chu.txt "bản 2"
  A-->>C: version v2 (mới nhất), v1 vẫn còn
  C->>A: DELETE ghi-chu.txt
  A-->>C: tạo dấu xóa m3 (mới nhất)
  C->>A: GET ghi-chu.txt
  A-->>C: 404
  C->>A: GET ghi-chu.txt?versionId=v1
  A-->>C: "bản 1"
  C->>A: DELETE ghi-chu.txt?versionId=m3
  A-->>C: bỏ dấu xóa, v2 lại là mới nhất
```

- Bucket **không giữ phiên bản**: ghi đè thì phiên bản cũ đi thẳng vào hàng chờ xóa, `version_id` luôn là `"null"`.
- Bucket **giữ phiên bản**: mỗi lần ghi là một dòng mới; `DELETE` chỉ thêm **dấu xóa**. Muốn xóa hẳn thì xóa theo `versionId`; nếu đó là bản mới nhất, bản liền trước được đưa lên.
- Bật giữ phiên bản rồi tắt đi thì các bản cũ **vẫn còn** cho tới khi bị xóa từng cái.

## 11. Liệt kê kiểu thư mục, tải nhiều phần, liên kết ký sẵn

**Thư mục không có thật.** Khóa chỉ là chuỗi. `?prefix=list/&delimiter=/` gom các khóa có cùng đoạn trước dấu `/` tiếp theo thành một "tiền tố chung":

```
khóa thật                  prefix=list/ delimiter=/
list/a/1                   →  thư mục  list/a/
list/a/2                   →  (gộp vào list/a/)
list/a/b/3                 →  (gộp vào list/a/)
list/c/4                   →  thư mục  list/c/
list/d.txt                 →  đối tượng list/d.txt
```

Phân trang bằng **khóa cuối cùng đã thấy** (`after`), không bằng `OFFSET`, nên trang thứ 1000 tốn như trang đầu. Gặp một thư mục, truy vấn nhảy thẳng qua cả thư mục đó (`khóa > "list/a/" + ký tự lớn nhất`), không đọc từng khóa bên trong.

**Tải nhiều phần**: `POST .../uploads/<khóa>` lấy `upload_id`, `PUT /api/uploads/<id>/parts/<n>` từng phần (song song, phần lỗi thì gửi lại riêng phần đó), rồi `POST .../complete {"parts":[1,2,3]}`. Bước hoàn tất chỉ **nối siêu dữ liệu**, không chép byte. Etag là `sha256(etag các phần) + "-số phần"`. Giao diện tự dùng cách này cho file trên 8 MB, 3 phần chạy cùng lúc.

**Liên kết ký sẵn**: `POST .../presign/<khóa>` trả về `/p/<bucket>/<khóa>?exp=…&sig=…`, với `sig = HMAC-SHA256(bí mật, "GET\nbucket\nkhóa\nexp")`. Máy chủ không lưu danh sách liên kết nào; chữ ký chứng minh liên kết do mình cấp, và thời hạn nằm trong phần được ký nên không sửa được. Giao diện mở file bằng liên kết 5 phút, nên trình duyệt tải trực tiếp mà không cần khóa truy cập.

## 12. Số đo khi chạy

Chạy trực tiếp trên một máy (không Docker): 6 node Go, 1 API, PostgreSQL 16, qua nginx 1.24. Số liệu từ chính lần chạy đó.

| Thử | Kết quả |
|---|---|
| Ghi 20 MB, 3 bản sao | 393 ms, 5 chunk |
| Ghi 20 MB, mã xóa 4+2 | 345 ms, 5 chunk × 6 mảnh |
| Dung lượng thật | 3 bản sao ×3,0; mã xóa ×1,5 (đếm từ `placement`) |
| Đọc 20 MB khi tắt dn1, dn2 | mã xóa 281 ms, ghép lại từ mảnh chẵn lẻ; 3 bản sao 114 ms |
| Ghi khi chỉ còn 4 node | 3 bản sao: thành công; mã xóa: 503 "chỉ ghi được 4/6 bản, cần ít nhất 5" |
| Đọc khi tắt 3 node | mã xóa: 503 "chỉ còn 3/4 mảnh" |
| Làm hỏng bản sao đầu, đọc | đúng từng byte, báo dn5 `corrupt`; vòng sửa sửa xong trong ~3 s |
| Làm hỏng bản thứ hai (không ai đọc tới) | chỉ quét sâu phát hiện, sửa 1 chunk |
| Tắt hẳn dn4, quét | sửa 8 chunk 3 bản sao; 5 chunk 4+2 không có node trống để dời |
| dn4 quay lại, dọn chunk mồ côi | xóa 10 chunk lạ, còn 5 chunk vẫn được trỏ tới |
| Sau các lần ghi đè, sửa và xóa: dọn rác, nén | 62,6 MB rác trên 6 node về 0 |
| Tải 30 MB thành 3 phần song song | ghép đúng từng byte, phần thừa (số 9) vào hàng chờ xóa |
| 500 đối tượng 1 KB, 16 luồng | ~500/giây, p50 29 ms, p99 118 ms (3 bản sao) |

Dòng cuối cho thấy với file nhỏ, chi phí nằm ở **số vòng gọi mạng và giao dịch siêu dữ liệu**, không phải ở số byte: mỗi đối tượng 1 KB vẫn cần 3 (hoặc 6) lần ghi có fsync và 1 giao dịch PostgreSQL.

## 13. Kubernetes

```bash
docker build -t sd-v2-ch09-datanode:latest ./datanode
docker build -t sd-v2-ch09-api:latest ./api
docker build -t sd-v2-ch09-web:latest ./web
kind load docker-image sd-v2-ch09-datanode:latest sd-v2-ch09-api:latest sd-v2-ch09-web:latest
kubectl apply -k .
# giao diện ở NodePort 30309
```

```mermaid
flowchart TB
  subgraph ns["namespace sd-v2-ch09"]
    SW["Service web<br/>NodePort 30309"] --> WEB["Deployment web"]
    WEB --> SA["Service api"] --> API["Deployment api<br/>HPA 2–6"]
    API --> PG[("StatefulSet postgres<br/>PVC 2Gi")]
    API --> HS["Service datanode<br/>headless"]
    HS --> DN0[("datanode-0<br/>PVC 5Gi")]
    HS --> DN1[("datanode-1")]
    HS --> DN5[("… datanode-5")]
  end
```

- Node dữ liệu là **StatefulSet**: mỗi pod giữ tên (`datanode-0`…`datanode-5`) và ổ đĩa riêng qua các lần khởi động lại, nên `placement` trong PostgreSQL vẫn đúng.
- Service **headless** cho mỗi pod một tên DNS (`datanode-3.datanode`). `publishNotReadyAddresses` để node đang hỏng vẫn phân giải được, API thấy nó là "tắt" chứ không phải "không biết".
- `topologySpreadConstraints` cố rải 6 pod ra nhiều máy: hai mảnh của cùng một chunk trên cùng một máy thì mất máy là mất cả hai.

## 14. Bài thực hành

1. Tạo hai bucket, một 3 bản sao và một mã xóa. Tải cùng một file 50 MB vào cả hai. So bảng "Chi phí lưu trữ thật" trong phòng thí nghiệm.
2. Tắt 2 node bất kỳ. Đọc file trong cả hai bucket bằng nút "Đọc và kiểm tra". Bucket mã xóa báo gì? Tắt thêm node thứ 3 rồi đọc lại.
3. Với 2 node tắt, thử tải file mới vào bucket mã xóa. Vì sao bị từ chối mà bucket 3 bản sao thì không?
4. Làm hỏng bản thứ nhất của một file 3 bản sao, rồi đọc. Đợi 3 giây, đọc lại: cột "hỏng" của node đó có tăng nữa không?
5. Làm hỏng **bản thứ hai**. Đọc vài lần: có ai phát hiện không? Bấm "Kiểm tra nhanh", rồi "Kiểm tra sâu". Cái nào tìm ra?
6. Bật giữ phiên bản, tải cùng một khóa 3 lần, xóa, rồi xem danh sách phiên bản. Xóa hẳn dấu xóa: file quay lại chưa?
7. Tải 20 file vào một thư mục, xóa hết, bấm "Xóa chunk không dùng" rồi xem cột "rác" trên các node. Bấm "Nén file pack" và xem lại.
8. Tạo liên kết ký sẵn 10 giây bằng `curl`, mở ngay, rồi mở lại sau 15 giây. Sửa một ký tự trong khóa của liên kết và mở.
9. Đổi `CHUNK_SIZE` của API thành 256 KB, chạy lại bài 500 đối tượng 1 KB và tải một file 100 MB. Chunk nhỏ ảnh hưởng thế nào tới số dòng `chunks` và tốc độ?

## 15. Phát triển không dùng Docker

```bash
# cần PostgreSQL, Go 1.24+, Node 22
createdb hamchua

# 6 node dữ liệu
cd datanode && go build -o /tmp/datanode ./cmd/datanode
for i in 1 2 3 4 5 6; do
  DATA_DIR=/tmp/ham/dn$i NODE_ID=dn$i LISTEN=127.0.0.1:900$i /tmp/datanode &
done

# API
cd ../api && npm install && npm test
DATABASE_URL=postgresql://localhost/hamchua \
DATANODES=dn1=http://127.0.0.1:9001,dn2=http://127.0.0.1:9002,dn3=http://127.0.0.1:9003,dn4=http://127.0.0.1:9004,dn5=http://127.0.0.1:9005,dn6=http://127.0.0.1:9006 \
npm run build && npm start &

# giao diện: Vite chuyển /api và /p sang cổng 8080
cd ../web && npm install && npm run dev

BASE=http://localhost:5173 ../scripts/smoke-test.sh
```

Kiểm tra Go: `cd datanode && go vet ./... && go test ./...`.

## 16. Đã kiểm tra những gì

Đã chạy:

- `go test` cho node dữ liệu (4 bài: ghi/đọc/ghi đè/xóa, mở lại khi đuôi file bị cắt cụt, phát hiện hỏng dữ liệu, nén giải phóng chỗ và còn đúng sau khi mở lại).
- `npm test` cho mã xóa (4 bài: nghịch đảo trong GF(2⁸); mất **mọi cặp** 2 mảnh đều ghép lại được với độ dài 1, 7, 4096, 100003 byte; mất 3 mảnh thì báo lỗi; dựng lại một mảnh khớp mảnh gốc).
- Toàn bộ hệ thống chạy trực tiếp (6 node, API, PostgreSQL 16, nginx 1.24): `scripts/smoke-test.sh` **12/12** qua nginx, cộng các thử nghiệm ở mục 12.
- `docker compose config`, `kubernetes-validate --strict` (Kubernetes 1.33) cho mọi manifest, `npm run build` của giao diện, kiểm tra cú pháp mọi sơ đồ Mermaid.

Chưa chạy được trong môi trường này: build image Docker và `docker compose up` (không tải được image gốc), cụm Kubernetes thật, và mở giao diện trên trình duyệt.

## 17. Giới hạn cố ý

- Siêu dữ liệu nằm trên **một** PostgreSQL. Hệ thống thật chia nó ra theo bucket hoặc theo khoảng khóa khi vượt quá một máy.
- Danh sách node cố định trong biến môi trường; không có dịch vụ tự phát hiện node, không cân bằng lại dữ liệu khi thêm node.
- Chọn node không biết tới giá đỡ hay vùng; hệ thống thật đặt các bản/mảnh ở các giá và vùng khác nhau.
- Chỉ có một khóa truy cập dùng chung, không có người dùng, không có chính sách quyền theo bucket.
- Nén chặn ghi trên node trong lúc chạy.
- Không mã hóa dữ liệu khi lưu, không có vòng đời (tự xóa hay chuyển tầng lưu trữ sau N ngày).

## 18. Câu hỏi tự kiểm tra

1. Vì sao siêu dữ liệu được ghi **sau** khi byte đã nằm trên node, không phải trước? Nếu làm ngược lại thì sự cố nào có thể xảy ra?
2. Mã xóa 6+3 chịu được mất bao nhiêu node, tốn hệ số dung lượng bao nhiêu, cần tối thiểu bao nhiêu node để ghi theo cách tính ở đây?
3. Vì sao chunk bị nghi phải được kiểm bằng cách **đọc hết**, trong khi quét định kỳ thì chỉ hỏi "có không"?
4. Rendezvous hash khác gì vòng băm nhất quán ở chương 5 của tập 1? Khi thêm node thứ 7, chunk nào phải dời?
5. Nén file pack cần bao nhiêu đĩa trống tạm thời trong trường hợp xấu nhất?
6. Một file 1 KB và một file 1 GB: với mỗi cái, điều gì làm chậm nhất trên đường ghi?
7. Liên kết ký sẵn có thu hồi được trước hạn không? Nếu cần thu hồi thì phải đổi thiết kế thế nào?
8. Dọn chunk mồ côi đợi 10 phút. Nếu đợi 0 phút thì chuyện gì có thể xảy ra?
