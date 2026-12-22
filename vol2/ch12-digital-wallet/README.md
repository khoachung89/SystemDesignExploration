# Chương 12 · Ví điện tử ("Túi Gọn")

> Tập 2, chương 12. Code, giải thích và sơ đồ ở đây đều do repo này tự viết; không chép nội dung sách.
>
> Xem sơ đồ phóng to được: mở [`diagrams.html`](./diagrams.html) trong trình duyệt.

"Túi Gọn" là một ví điện tử nhỏ: mở ví, nạp tiền, chuyển tiền giữa các ví. Bài toán của chương không nằm ở giao diện mà ở ba câu hỏi:

1. Khi ví nằm rải trên **nhiều shard**, làm sao chuyển tiền giữa hai shard mà không mất, không nhân đôi một đồng, kể cả khi máy chết giữa chừng?
2. Làm sao **chứng minh** được số dư hiện tại là đúng? Ở đây: số dư không phải là một cột được sửa đi sửa lại, mà là kết quả cộng dồn một nhật ký chỉ ghi thêm (event sourcing).
3. Muốn đọc nhanh (danh sách ví, lịch sử) mà không làm chậm đường ghi thì sao? Ở đây: tách bảng đọc riêng, dựng từ nhật ký (CQRS).

## 1. Chạy thử

```bash
docker compose up --build -d
./scripts/smoke-test.sh          # 12 bước kiểm tra (xóa dữ liệu lab trước khi chạy)
open http://localhost:3012
```

1. Tab **Thí nghiệm** → "Tạo ví mẫu" (24 ví, mỗi ví 1.000.000 ₫, rải trên 3 shard).
2. Tab **Ví**: chuyển tiền giữa hai ví *khác màu shard*. Xem các bước "trừ nguồn → cộng đích". Bấm "Gửi" thêm vài lần: vẫn một lần chuyển.
3. Khóa một ví rồi chuyển tiền vào nó: thấy bước cộng bị từ chối và bước hoàn tiền.
4. Bấm số ví để sang tab **Nhật ký**: kéo thanh trượt để xem số dư ở bất kỳ sự kiện nào trong quá khứ.
5. Quay lại **Thí nghiệm**: bật lỗi (gateway chết, shard trả 503), bắn vài trăm lần chuyển, rồi "Kiểm tra bất biến".

## 2. Các thành phần

| Thành phần | Công nghệ | Vai trò |
|---|---|---|
| `web` | React 19 + Vite, nginx | Giao diện; nginx chuyển `/api` vào gateway. Trình duyệt không bao giờ gọi thẳng shard |
| `gateway` ×2 | Rust (axum) | API cho giao diện, điều phối chuyển tiền (saga), bộ chiếu ra bảng đọc, phòng thí nghiệm |
| `shard-0..2` | Rust (axum), cùng một chương trình | Mỗi shard giữ trạng thái nhóm ví của mình trong RAM, là **người ghi duy nhất** cho nhóm đó |
| `postgres` | PostgreSQL 17 | Nhật ký sự kiện và bản chụp của từng shard; bảng saga; bảng đọc |

Cùng một file chạy (`tuigon`) đóng hai vai: `tuigon shard` hoặc `tuigon gateway`.

```mermaid
flowchart LR
  B[Trình duyệt] --> W[web<br/>nginx]
  W --> G1[gateway #1]
  W --> G2[gateway #2]
  G1 & G2 -->|lệnh theo băm số ví| S0[shard 0]
  G1 & G2 --> S1[shard 1]
  G1 & G2 --> S2[shard 2]
  S0 -->|ghi thêm| E0[(nhật ký shard 0)]
  S1 -->|ghi thêm| E1[(nhật ký shard 1)]
  S2 -->|ghi thêm| E2[(nhật ký shard 2)]
  G1 & G2 -->|saga| T[(transfers)]
  E0 & E1 & E2 -->|bộ chiếu đọc| P[bộ chiếu<br/>chạy ở 1 gateway]
  P --> V[(bảng đọc<br/>view_accounts, view_history)]
  G1 & G2 -->|danh sách, lịch sử| V
```

Ví nằm ở shard nào: `fnv1a(số ví) % 3`. Gateway và shard dùng chung hàm này; shard từ chối lệnh cho ví không thuộc mình (mã 421).

## 3. Event sourcing: số dư là kết quả, nhật ký là sự thật

Mỗi shard xử lý lệnh theo ba bước, dưới **một khóa duy nhất**:

1. **Quyết định** (`decide`): nhìn trạng thái trong RAM, hoặc ra một sự kiện, hoặc từ chối ("không đủ số dư", "ví đang bị khóa"), hoặc báo "bước này đã làm rồi".
2. **Ghi** sự kiện xuống PostgreSQL với số thứ tự kế tiếp (`seq` là khóa chính).
3. **Áp** (`apply`) sự kiện vào RAM.

Ghi lỗi thì bước 3 không chạy: RAM không bao giờ đi trước đĩa.

```mermaid
sequenceDiagram
  participant G as gateway
  participant S as shard (một khóa)
  participant DB as PostgreSQL
  G->>S: Debit TG-1 120.000, mã lần chuyển tr_7
  S->>S: decide: số dư đủ, chưa thấy debit tr_7
  S->>DB: INSERT seq 42 debited
  DB-->>S: ok
  S->>S: apply: số dư −120.000, nhớ debit tr_7
  S-->>G: applied, seq 42
  G->>S: Debit lần nữa (gửi lại)
  S->>S: decide: đã có debit tr_7
  S-->>G: duplicate
```

`apply` là hàm thuần: không đọc giờ, không gọi mạng, không sinh số ngẫu nhiên. Vì vậy:

- **Khởi động lại** = nạp bản chụp mới nhất + phát lại phần sự kiện sau nó.
- **Kiểm chứng** = dựng lại từ đầu và so "dấu vân tay" (băm FNV của trạng thái) với trạng thái đang chạy. Nút "Dựng lại và so" làm đúng việc đó.
- **Du hành thời gian** = phát lại tới sự kiện thứ N. Tab Nhật ký dùng việc này để cho xem số dư ở bất kỳ thời điểm nào.
- Nhật ký **chỉ được ghi thêm**: trigger trong PostgreSQL chặn `UPDATE` và `DELETE`.

| Sự kiện | Ý nghĩa |
|---|---|
| `opened` | Mở ví |
| `deposited` / `withdrawn` | Nạp / rút, kèm mã yêu cầu để chống trùng |
| `debited` | Bước 1 của chuyển khác shard: trừ ví nguồn |
| `credited` | Bước 2: cộng ví đích |
| `refunded` | Bù trừ: trả lại ví nguồn khi ví đích từ chối |
| `moved` | Chuyển trong cùng shard: trừ và cộng trong **một** sự kiện |
| `frozen_set` | Khóa / mở khóa ví |

Tại sao một khóa? Vì một shard chỉ có một người ghi, không bao giờ có hai lệnh cùng nhìn thấy "số dư còn 100" rồi cùng trừ. Cái giá là mỗi shard chỉ xử lý tuần tự; muốn nhanh hơn thì thêm shard. Bản thật thường gom nhiều lệnh vào một lần ghi đĩa (group commit) để mỗi shard đi nhanh hơn; đây là bài thực hành 8.

## 4. Chuyển tiền giữa hai shard: saga

Cùng shard thì dễ: một sự kiện `moved`, nguyên tử. Khác shard thì không có giao dịch nào phủ cả hai, nên chia thành các bước, mỗi bước là một lệnh nguyên tử ở một shard, có **mã lần chuyển** để gửi lại bao nhiêu lần cũng chỉ làm một lần:

```mermaid
stateDiagram-v2
  [*] --> started: lưu lần chuyển
  started --> done: cùng shard, moved
  started --> debited: trừ nguồn được
  started --> failed: nguồn từ chối (không đủ, bị khóa)
  debited --> done: cộng đích được
  debited --> refunding: đích từ chối (bị khóa, không tồn tại)
  refunding --> refunded: hoàn nguồn
```

Mỗi bước, gateway:

1. Khóa dòng lần chuyển bằng `SELECT ... FOR UPDATE SKIP LOCKED` (gateway khác đang giữ thì bỏ qua, không chờ).
2. Gửi lệnh tới shard.
3. Shard trả `applied` hoặc `duplicate` → sang trạng thái kế; `rejected` → nhánh thất bại hoặc hoàn tiền; lỗi mạng / 503 → giữ nguyên, tăng số lần thử.
4. Ghi trạng thái mới và một dòng vào nhật ký bước (`steps`), commit.

Nếu gateway chết **giữa bước 2 và bước 4**, shard đã ghi nhưng saga chưa biết. Vòng lặp nền (chạy ở mọi gateway, mỗi 0,7 giây) nhặt các lần chuyển còn dở quá 1 giây và gửi lại đúng bước đó; shard trả `duplicate`, saga đi tiếp. Không cần biết lần trước dừng ở đâu.

```mermaid
sequenceDiagram
  participant G1 as gateway 1
  participant S0 as shard nguồn
  participant S2 as shard đích
  participant DB as bảng transfers
  participant G2 as gateway 2 (vòng lặp nền)
  G1->>DB: tr_7 started (khóa dòng)
  G1->>S0: debit tr_7
  S0-->>G1: applied
  Note over G1: chết trước khi lưu
  Note over DB: tr_7 vẫn started, khóa được nhả
  G2->>DB: nhặt tr_7 (dở quá 1 giây)
  G2->>S0: debit tr_7
  S0-->>G2: duplicate
  G2->>DB: tr_7 debited
  G2->>S2: credit tr_7
  S2-->>G2: applied
  G2->>DB: tr_7 done
```

Ba điều cố ý:

- **Hoàn tiền không được phép thất bại.** Shard nhận `refund` kể cả khi ví nguồn đã bị khóa, chỉ cần chính nó từng ghi `debit` cho lần chuyển đó.
- **Không có bước "giữ chỗ"**: bước 1 trừ thật. Trong lúc saga còn dở, tiền "đang trên đường": đã rời ví nguồn mà chưa tới ví đích. Kiểm tra bất biến tính riêng khoản này (mục 6).
- Khách gửi lại cùng **Idempotency-Key** thì nhận lại đúng lần chuyển cũ (200); cùng khóa mà khác người nhận hay số tiền thì 409.

## 5. Bảng đọc (CQRS)

Đường ghi chỉ biết "ví này, sự kiện này". Danh sách ví kèm số dư, lịch sử từng ví, lọc, sắp xếp… đều đọc từ **bảng đọc** do bộ chiếu dựng:

```mermaid
flowchart LR
  subgraph Ghi
    C[lệnh] --> SH[shard] --> EV[(nhật ký)]
  end
  subgraph Đọc
    EV -->|đọc tuần tự theo seq| PR[bộ chiếu]
    PR -->|cùng giao dịch| VA[(view_accounts)]
    PR -->|cùng giao dịch| VH[(view_history)]
    PR -->|cùng giao dịch| CU[(con trỏ seq)]
    VA & VH --> Q[API đọc]
  end
```

- Chỉ **một** gateway chạy bộ chiếu, nhờ khóa tư vấn `pg_try_advisory_lock`; gateway đó chết thì kết nối đứt, khóa nhả, gateway kia nhận ghế.
- Con trỏ (đã chiếu tới seq nào) được lưu **cùng giao dịch** với bảng đọc: chết giữa chừng không chiếu trùng, không sót.
- Bộ chiếu chỉ tiến khi thấy đúng seq kế tiếp. Nếu thấy hở (một lệnh đang ghi chưa commit), nó dừng ở đó và chờ lượt sau.
- Bảng đọc **chậm hơn** nhật ký một chút. Giao diện luôn hiện độ trễ ("bảng đọc đang trễ N sự kiện"). Muốn số dư chính xác tuyệt đối (trước khi cho rút tiền chẳng hạn) thì hỏi thẳng shard; trang chi tiết ví làm vậy.

## 6. Bất biến: thế nào là "sổ đúng"

Nút "Kiểm tra bất biến" (`GET /api/lab/check`) tính lại từ nhật ký của cả ba shard:

| Bất biến | Cách kiểm |
|---|---|
| Tổng số dư + tiền đang trên đường = tổng nạp − tổng rút | "Đang trên đường" = Σ(trừ − cộng − hoàn) theo từng lần chuyển |
| Không ví nào âm | Đếm trong trạng thái của từng shard |
| Không bước nào bị ghi hai lần | Mỗi (loại sự kiện, mã lần chuyển) xuất hiện tối đa một lần; mỗi mã nạp/rút cũng vậy |
| Không lần chuyển nào vừa được cộng vừa được hoàn | Không mã nào có cả `credited` lẫn `refunded` |
| Lần chuyển đã xong khớp với sự kiện | `done` khác shard ⇔ trừ = cộng = số tiền; `refunded` ⇔ trừ = hoàn; `failed` ⇔ không có gì |
| Bảng đọc khớp trạng thái thật | So từng ví, sau khi chờ bảng đọc đuổi kịp |
| Dựng lại từ nhật ký ra đúng trạng thái đang chạy | Mỗi shard dựng lại hai cách (từ đầu, từ bản chụp) và so dấu vân tay |

Bất biến đầu tiên đúng **ở mọi thời điểm**, kể cả lúc hàng trăm lần chuyển còn dở. Đó là cách nói chính xác của "không mất, không đẻ ra tiền".

## 7. Số đo khi chạy

Chạy trực tiếp (không Docker): PostgreSQL 16, 3 shard, 2 gateway, 24 ví × 1.000.000 ₫, 16 luồng cùng lúc. Mỗi lần chuyển chọn ngẫu nhiên hai ví và 1–200.000 ₫; khoảng một phần ba rơi vào cùng shard.

**Không gây lỗi, 1.000 lần chuyển, khóa sẵn 2 ví, mỗi lần gửi hai lần cùng khóa:**

| | |
|---|---|
| Tốc độ | 987 lần chuyển/giây |
| Thời gian một lần chuyển (đến khi xong) | p50 11,8 ms, p99 25,4 ms |
| Kết quả | 638 xong, 92 hoàn lại (ví đích bị khóa), 270 bị từ chối (ví nguồn hết tiền hoặc bị khóa) |
| Gửi lại ra đúng lần cũ | 1.000/1.000 |
| Bất biến | đủ 7/7 |

**Gateway "chết" 30% ngay sau mỗi bước shard ghi xong, shard trả 503 cho 20% lệnh và trễ thêm 2 ms, 1.000 lần chuyển:**

| Thời điểm | Còn dở | Tiền đang trên đường | Bất biến |
|---|---:|---:|---|
| ngay sau khi bắn (1,03 giây) | 242 | 10.282.091 ₫ | đủ 7/7 |
| sau 5 giây | 17 | 829.570 ₫ | đủ 7/7 |
| sau 10 giây | 1 | 0 ₫ | đủ 7/7 |
| sau 15 giây | 0 | 0 ₫ | đủ 7/7 |

- 286 lần chuyển có ít nhất một bước được shard báo "đã có từ trước": đúng là các lần gateway "chết" sau khi shard đã ghi. Không bước nào bị ghi hai lần.
- 346 lần chuyển phải thử lại vì shard trả 503; lần nhiều nhất thử 6 lần.

**Tắt hẳn shard 1 (`kill -9`) nửa giây sau khi bắt đầu bắn 2.000 lần chuyển, bật lại sau 1,5 giây:**

- Lúc bắn xong: 367 lần chuyển còn ở `started`, 147 ở `debited` (tiền đã rời ví nguồn, chưa tới đích).
- Shard 1 khởi động lại, phát lại 1.017 sự kiện từ nhật ký, rồi các lần chuyển dở tự đi tiếp. Vài giây sau: không còn lần nào dở, đủ 7/7 bất biến.

**Bản chụp và dựng lại** (khoảng 30 ví mỗi shard):

| Shard | Sự kiện | Dựng từ đầu | Từ bản chụp | Kích thước bản chụp |
|---|---:|---|---|---:|
| 0 | 2.347 | 11 ms | bản chụp #1.487 + 860 sự kiện, 4 ms | 36 KB |
| 1 | 2.123 | 8 ms | #1.431 + 692 sự kiện, 4 ms | 35 KB |
| 2 | 2.461 | 8 ms | #1.564 + 897 sự kiện, 5 ms | 38 KB |

Cả hai cách đều ra đúng dấu vân tay của trạng thái đang chạy. Khởi động lại shard 2 sau đó: nạp bản chụp #1.564, phát lại 897 sự kiện, 5 ms.

Bản chụp lớn dần chủ yếu vì tập "các bước đã làm" (để chống trùng) giữ mọi mã lần chuyển từ trước tới nay. Bản thật cho mã hết hạn sau một thời gian (bài thực hành 6).

## 8. Kubernetes

```bash
kind create cluster
docker compose build
kind load docker-image sd-v2-ch12-server:latest sd-v2-ch12-web:latest
kubectl apply -k .
# giao diện: http://<node-ip>:30312
```

```mermaid
flowchart TB
  subgraph ns[namespace sd-v2-ch12]
    WEB[Deployment web<br/>NodePort 30312] --> GW[Deployment gateway<br/>2–6 bản, HPA]
    GW -->|shard-N.shard...:8081| SH[StatefulSet shard<br/>3 bản cố định<br/>shard-0, shard-1, shard-2]
    HS[Service headless shard] -.- SH
    GW --> PG[(StatefulSet postgres<br/>PVC 2Gi)]
    SH --> PG
  end
```

- Shard là **StatefulSet** để tên pod cố định; chương trình lấy số shard từ phần cuối tên (`shard-2` → 2). Gateway gọi thẳng từng pod qua Service headless.
- Shard **không** tự co giãn. Số shard quyết định ví nằm ở đâu; đổi từ 3 lên 4 là phải chia lại ví (xem mục 11).
- Gateway thì không giữ trạng thái: tự co giãn 2–6 bản theo CPU.

## 9. Bài thực hành

1. **Bấm hai lần.** Ở tab Ví, bấm "Gửi" ba lần liền. Xem tab Lần chuyển: một lần. Bấm "Lần chuyển mới" rồi gửi: lần thứ hai.
2. **Gateway chết giữa chừng.** Đặt "Gateway chết" 50%, chuyển một lần khác shard. Mở tab Lần chuyển: thấy dòng "đã có từ trước (bỏ qua)" trong các bước.
3. **Tắt một shard.** `docker compose kill shard-1` rồi bắn 500 lần. Kiểm tra bất biến: vẫn đúng, nhưng có tiền "đang trên đường". `docker compose start shard-1`, đợi vài giây, kiểm tra lại.
4. **Du hành thời gian.** Chọn một ví nhận nhiều lần chuyển, kéo thanh trượt. Vì sao trang này không dùng bản chụp?
5. **Sửa sổ.** `UPDATE shard0_events SET body = ... WHERE seq = 1;` trong psql. Rồi thử chèn một dòng với seq bị nhảy cóc và khởi động lại shard: nó từ chối nạp ("nhật ký bị hở").
6. **Bản chụp phình to.** Đếm số phần tử `done` trong bản chụp. Đề xuất cách bỏ bớt mã cũ mà gửi lại muộn vẫn không bị làm hai lần.
7. **Giữ chỗ thay vì trừ thật.** Viết lại saga theo kiểu "giữ tiền ở nguồn → cộng đích → xác nhận hoặc nhả". Ví nguồn thấy số dư gì trong lúc giữ? Bất biến nào phải đổi?
8. **Group commit.** Shard đang ghi mỗi sự kiện một lần. Gom các lệnh đến trong 2 ms vào một `INSERT` nhiều dòng. Đo lại tốc độ; cái gì phải giữ nguyên để kết quả vẫn đúng?
9. **Thêm shard thứ tư.** Liệt kê các bước để chuyển ví sang shard mới mà không dừng hệ thống. (Gợi ý: băm nhất quán ở chương 5 của tập 1.)

## 10. Phát triển không dùng Docker

```bash
# PostgreSQL chạy sẵn, có database tuigon
cd server && cargo build --release
export DATABASE_URL=postgresql://postgres@127.0.0.1:5432/tuigon
for i in 0 1 2; do SHARD_ID=$i PORT=808$((i+1)) ./target/release/tuigon shard & done
./target/release/tuigon gateway          # :8080, mặc định gọi shard ở 8081–8083
cd ../web && npm install && npm run dev  # :5173
cd ../server && cargo test               # 5 test của máy trạng thái
```

## 11. Đã kiểm tra những gì

- Chạy trực tiếp: PostgreSQL 16, 3 shard, 2 gateway sau nginx 1.24, giao diện build ra. Smoke test **12/12**: chống trùng khi mở ví, nạp và chuyển; 409 khi dùng lại khóa; từ chối khi không đủ tiền; hoàn tiền khi ví đích bị khóa; bảng đọc đuổi kịp; du hành thời gian; 300 lần chuyển dưới lỗi đều xong và đủ bất biến; bản chụp và dựng lại khớp.
- `cargo test`: 5 test (chống trùng từng bước, từ chối rút quá và ví bị khóa, hoàn tiền cần có bước trừ và chạy được trên ví bị khóa, phát lại ra đúng trạng thái, chia shard đều).
- Các lượt đo ở mục 7, gồm tắt hẳn một shard giữa lúc bắn.
- Trigger chặn sửa và xóa nhật ký (thử bằng psql).
- Manifest Kubernetes qua kiểm tra schema 1.33; `docker compose config` hợp lệ.

**Chưa kiểm tra:** build image Docker và `docker compose up` (sandbox không tải được image từ Docker Hub), chạy trên cụm Kubernetes thật, và mở giao diện bằng trình duyệt thật.

## 12. Giới hạn cố ý

- Ba shard dùng chung một PostgreSQL (mỗi shard một bảng). Bản thật cho mỗi shard một cụm riêng có bản sao, để một máy hỏng chỉ ảnh hưởng một phần ví.
- Một shard sống trong một tiến trình. Nếu chạy nhầm hai tiến trình cùng số shard, khóa chính `seq` sẽ chặn bản ghi thứ hai, nhưng tiến trình kia sẽ báo lỗi liên tục cho tới khi được dừng. Bản thật cần cơ chế bầu chọn (lease) cho mỗi shard.
- Mức "gateway chết" trong lab chỉ áp cho bản gateway nhận yêu cầu.
- Không đăng nhập, không phân quyền; ai mở được trang cũng chuyển tiền được. Không có hạn mức, không chống rửa tiền.
- Chỉ VND, số nguyên.

## 13. Câu hỏi tự kiểm tra

1. Vì sao shard ghi sự kiện xuống đĩa **trước** rồi mới áp vào RAM? Đảo lại thì hỏng ở đâu?
2. Tại sao `apply` không được đọc giờ hệ thống hay sinh số ngẫu nhiên?
3. Gateway chết sau khi shard đích đã cộng tiền nhưng trước khi saga lưu `done`. Chuyện gì xảy ra tiếp theo, và tại sao ví đích không được cộng hai lần?
4. Lúc bắn xong có 10 triệu đồng "đang trên đường". Người dùng nhìn thấy gì ở ví nguồn và ví đích? Có chấp nhận được không?
5. Bảng đọc trễ 50 sự kiện. Màn hình nào được phép đọc từ nó, màn hình nào thì không?
6. So event sourcing ở đây với sổ cái kép ở chương 11: mỗi cách trả lời câu hỏi "số dư này từ đâu ra" thế nào?
