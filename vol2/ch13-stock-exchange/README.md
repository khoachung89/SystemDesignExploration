# Chương 13 · Sàn giao dịch chứng khoán ("Phiên Chợ")

> Tập 2, chương 13. Code, giải thích và sơ đồ ở đây đều do repo này tự viết; không chép nội dung sách.
>
> Xem sơ đồ phóng to được: mở [`diagrams.html`](./diagrams.html) trong trình duyệt.

"Phiên Chợ" là một sàn chứng khoán thu nhỏ với ba mã giả lập (MAY, GOM, GIO). Người dùng đặt lệnh mua/bán, sàn khớp lệnh theo thứ tự ưu tiên giá rồi đến thời gian, đẩy bảng giá trực tiếp ra trình duyệt, và lưu lịch sử để vẽ nến. Bài toán của chương xoay quanh bốn câu hỏi:

1. **Ai được khớp trước?** Hai người cùng bán một giá: người đặt trước được khớp trước. Muốn công bằng như vậy thì mọi lệnh phải đi qua **một hàng đợi duy nhất có đánh số thứ tự**.
2. **Một hàng đợi duy nhất thì chịu được bao nhiêu?** Ở đây: một luồng ghi, giữ sổ lệnh trong RAM, ghi nhật ký kiểu **gom nhóm** (nhiều lệnh dùng chung một lần fsync).
3. **Máy khớp lệnh chết thì sao?** Ở đây: một **máy dự phòng nóng** chép nhật ký và khớp lại y hệt, nên khi lên làm máy chính nó đã có sẵn đúng sổ lệnh. Không được để hai máy cùng tưởng mình là máy chính: dùng **epoch** (nhiệm kỳ).
4. **Ai cần lịch sử thì lấy ở đâu?** Không hỏi máy khớp lệnh. Một dịch vụ báo cáo chép mọi sự kiện sang PostgreSQL, ngoài đường đi của lệnh.

## 1. Chạy thử

```bash
docker compose up --build -d
./scripts/smoke-test.sh          # 12 bước kiểm tra (xóa dữ liệu lab và cho máy chính sập 1 lần)
open http://localhost:3013
```

1. Tab **Sàn**: chọn mã, nhìn sổ lệnh nhảy theo robot giao dịch. Bấm một dòng giá để lấy giá đó vào phiếu lệnh, đặt mua hoặc bán từ tài khoản `nd01`…`nd20`.
2. Đặt một lệnh giá ngoài biên độ ±7% hoặc sai bước giá: cổng từ chối ngay, máy khớp lệnh không hề thấy lệnh đó.
3. Tab **Cụm máy khớp lệnh**: bấm "Cho máy này sập 5 giây" ở máy chính. Khoảng 1,5 giây sau máy dự phòng được nâng lên; khi máy cũ sống lại, nó tự lùi xuống làm dự phòng.
4. Tab **Thí nghiệm**: bắn 3.000 lệnh với số luồng song song khác nhau, xem số lệnh mỗi lần fsync tăng lên. Rồi "Kiểm tra".

## 2. Các thành phần

| Thành phần | Công nghệ | Vai trò |
|---|---|---|
| `web` | React + Vite, nginx | Bảng giá, phiếu lệnh, nến, màn hình cụm máy và thí nghiệm. Nhận dữ liệu thị trường qua Server-Sent Events |
| `gateway` ×2 | Go (chỉ thư viện chuẩn) | Cửa duy nhất cho client: kiểm tra rủi ro, giới hạn tốc độ theo tài khoản, tìm máy chính, gửi lại an toàn bằng mã lệnh client, quyết định khi nào nâng máy dự phòng |
| `engine-a`, `engine-b` | Go (chỉ thư viện chuẩn) | Bộ đánh số + nhật ký + máy khớp lệnh. Một máy chính, một máy dự phòng nóng. Nhật ký là file trên ổ đĩa riêng của mỗi máy |
| `reporter` | Python, FastAPI, psycopg | Chép mọi sự kiện sang PostgreSQL: giao dịch, vòng đời lệnh, nến 1 phút |
| `postgres` | PostgreSQL 17 | Kho báo cáo. Đường khớp lệnh không bao giờ chờ nó |
| `bots` | Go | Một robot tạo lập thị trường cho mỗi mã, vài robot mua bán chủ động. Tốc độ chỉnh được lúc đang chạy |

Ba vai `engine`, `gateway`, `bots` là cùng một file chạy `phiencho`, chọn vai bằng tham số đầu tiên.

```mermaid
flowchart LR
  U[Trình duyệt] -->|HTTP + SSE| W[nginx web]
  W --> G1[gateway 1]
  W --> G2[gateway 2]
  G1 -->|lệnh| EA
  G2 -->|lệnh| EA
  subgraph Cụm khớp lệnh
    EA[engine-a<br/>máy chính<br/>nhật ký trên đĩa]
    EB[engine-b<br/>máy dự phòng nóng<br/>nhật ký trên đĩa]
    EA -. chép nhật ký .-> EB
  end
  G1 -. hỏi trạng thái 0,3 s .-> EB
  R[reporter] -->|sự kiện| G1
  R --> PG[(PostgreSQL<br/>giao dịch, lệnh, nến)]
  B[bots] -->|lệnh| W
```

## 3. Đường đi của một lệnh

```mermaid
sequenceDiagram
  participant C as Client
  participant G as gateway
  participant S as Bộ đánh số (máy chính)
  participant J as Nhật ký (đĩa)
  participant D as Máy dự phòng
  participant M as Sổ lệnh (RAM)
  C->>G: mua 15 MAY giá 25.500
  G->>G: kiểm tra rủi ro, gán mã lệnh client nếu thiếu
  G->>S: lệnh
  S->>S: gom các lệnh đang chờ, đánh số seq liên tiếp
  S->>J: ghi cả nhóm, 1 lần fsync
  S->>M: khớp từng lệnh theo đúng thứ tự seq
  D->>S: cho tôi nhật ký sau seq N
  S-->>D: các dòng mới
  D->>S: cho tôi nhật ký sau seq N+k (nghĩa là đã lưu tới N+k)
  S-->>G: sự kiện: đã nhận, khớp, khớp hết
  G-->>C: trạng thái lệnh và độ trễ
```

Ba điểm đáng chú ý:

- **Bộ đánh số là người ghi duy nhất.** Không có khóa giữa các lệnh, không có giao dịch cơ sở dữ liệu. Thứ tự seq chính là thứ tự công bằng.
- **Ghi rồi mới khớp.** Lệnh có trong nhật ký trước khi chạm vào sổ lệnh, nên sau khi sập chỉ cần chạy lại nhật ký là có lại đúng sổ lệnh.
- **Nhật ký lưu lệnh đầu vào, không lưu kết quả.** Máy khớp lệnh là hàm thuần: cùng chuỗi lệnh, cùng giờ ghi trong nhật ký thì ra cùng kết quả. Trong `internal/market` không có chỗ nào đọc đồng hồ, mạng hay số ngẫu nhiên. Test `TestReplayIsDeterministic` cho 20.000 lệnh ngẫu nhiên vào hai trạng thái và so dấu vân tay.

## 4. Sổ lệnh và khớp lệnh

Mỗi mã có hai phía: phía mua xếp giá **cao nhất** trước, phía bán xếp giá **thấp nhất** trước. Trong một mức giá, lệnh nằm trong một danh sách theo thứ tự đến (FIFO). Lệnh mới đi vào sẽ ăn dần phía đối diện cho đến khi hết khối lượng hoặc hết giá chấp nhận được.

```mermaid
flowchart TB
  subgraph Phía bán - giá thấp nhất trước
    A3["25.600: [nd05 20]"]
    A2["25.500: [nd01 10] → [nd02 10]"]
  end
  subgraph Phía mua - giá cao nhất trước
    B1["25.400: [nd07 30]"]
    B2["25.350: [nd08 5] → [nd09 12]"]
  end
  N["Lệnh mới: nd03 mua 15 giá 25.500"] --> A2
  A2 --> K["Khớp nd01 10 @25.500<br/>Khớp nd02 5 @25.500<br/>nd02 còn 5 nằm lại"]
```

Quy tắc trong `internal/market/state.go`:

| Quy tắc | Cách làm ở đây |
|---|---|
| Giá khớp | Giá của lệnh **đang nằm chờ**. Người mua đặt 25.600 mà gặp người bán 25.500 thì trả 25.500 |
| Giữ tiền | Lệnh mua giữ `giá × khối lượng` ngay khi vào sổ. Khớp được giá tốt hơn thì phần chênh trả lại ngay |
| Giữ cổ phiếu | Lệnh bán giữ đủ cổ phiếu. Không có bán khống |
| GTC / IOC | GTC nằm chờ trong sổ. IOC khớp được bao nhiêu thì khớp, phần còn lại hủy ngay |
| Tự khớp | Một tài khoản không bao giờ khớp với chính mình: phần còn lại của lệnh mới bị hủy (`self_trade`) |
| Gửi trùng | `client_id` trùng trong cùng tài khoản thì trả về lệnh cũ (`duplicate`), không tạo lệnh thứ hai |

Sau mỗi lệnh, sáu bất biến phải đúng (tab Thí nghiệm, nút Kiểm tra): tổng tiền và tổng cổ phiếu không đổi so với số đã nạp, tiền đang giữ đúng bằng tổng các lệnh mua còn mở, cổ phiếu đang giữ đúng bằng các lệnh bán còn mở, sổ không bị chéo (giá mua cao nhất < giá bán thấp nhất), không tài khoản nào âm.

## 5. Nhật ký và ghi nhóm

Mỗi dòng nhật ký là `{seq, ts, cmd, crc}`. Lúc khởi động, máy đọc từ đầu và dừng ở dòng đầu tiên sai CRC hoặc sai số thứ tự, rồi **cắt bỏ phần đuôi** đó: đó là một lần ghi dở dang lúc sập. Test `TestTornTailIsCut` giả lập đúng tình huống này.

fsync mất khoảng 0,2 ms trên máy thử (`/stats` → `avg_sync_us`). Nếu mỗi lệnh một lần fsync thì trần là vài nghìn lệnh/giây. Bộ đánh số làm khác: lấy hết các lệnh đang chờ trong kênh (tối đa 512), ghi chung một lần, fsync một lần. Càng đông người gửi cùng lúc, mỗi lần fsync càng chở được nhiều lệnh.

Số đo thật (máy thử, chạy không Docker, 3.000 lệnh mỗi lần, fsync bật, có máy dự phòng chép đồng bộ một nửa):

| Gửi song song | Lệnh/giây | p50 | p99 | Lệnh mỗi lần fsync |
|---|---|---|---|---|
| 1 | 723 | 1,11 ms | 3,58 ms | 1,0 |
| 4 | 1.845 | 2,15 ms | 5,29 ms | 2,0 |
| 16 | 5.542 | 2,56 ms | 9,33 ms | 7,7 |
| 64 | 9.677 | 5,46 ms | 22,30 ms | 23,3 |

Độ trễ ở đây tính từ cổng, gồm cả HTTP giữa cổng và máy chính và chờ máy dự phòng. Sàn thật bỏ HTTP, dùng mạng riêng, ghi nhật ký vào bộ nhớ dùng chung và đo bằng micro giây. Ý tưởng thì giống: một người ghi, gom nhóm, không chờ gì không cần thiết.

## 6. Máy dự phòng nóng và chuyển máy chính

Máy dự phòng hỏi máy chính liên tục: "cho tôi nhật ký sau seq N" (chờ tối đa 1 giây nếu chưa có gì mới). Mỗi câu hỏi cũng là lời báo "tôi đã lưu tới N". Máy chính dùng điều đó để làm **sao chép nửa đồng bộ**: sau khi ghi một nhóm, nó chờ tối đa 200 ms cho tới khi máy dự phòng báo đã có nhóm đó, rồi mới trả lời client. Nếu máy dự phòng mất kết nối hơn 2 giây, máy chính thôi chờ và chạy một mình.

```mermaid
stateDiagram-v2
  [*] --> MáyChính: ROLE=primary, epoch 1
  [*] --> DựPhòng: ROLE=standby
  DựPhòng --> MáyChính: gateway gọi /admin/promote<br/>(không thấy máy chính 1,5 s)<br/>epoch + 1
  MáyChính --> DựPhòng: gateway gọi /admin/follow<br/>(có máy chính epoch cao hơn)<br/>xóa nhật ký, chép lại từ đầu
  MáyChính --> Sập: crash
  DựPhòng --> Sập: crash
  Sập --> MáyChính: khởi động lại với vai đã lưu trong node.json
  Sập --> DựPhòng: khởi động lại với vai đã lưu trong node.json
```

Gateway hỏi `/stats` của từng máy mỗi 0,3 giây và giữ ba luật:

1. Máy chính là máy **đang trả lời, vai primary, epoch cao nhất**.
2. Một máy primary khác có epoch thấp hơn (máy cũ vừa sống lại) bị bảo làm dự phòng. Nó **xóa nhật ký của mình và chép lại** từ máy chính mới, vì những dòng nó ghi một mình trước khi chết chưa từng được ai xác nhận.
3. Không có máy chính nào trả lời quá 1,5 giây thì nâng máy dự phòng có seq cao nhất lên, epoch tăng 1.

```mermaid
sequenceDiagram
  participant G as gateway
  participant A as engine-a (chính, epoch 2)
  participant B as engine-b (dự phòng)
  Note over A: sập
  G->>A: /stats (không trả lời)
  G->>G: chờ 1,5 s
  G->>B: /admin/promote
  B-->>G: primary, epoch 3
  G->>B: gửi lại các lệnh chưa có trả lời (cùng client_id)
  B-->>G: lệnh nào đã chép kịp thì "duplicate", còn lại khớp mới
  Note over A: sống lại, tưởng mình vẫn chính, epoch 2
  G->>A: /admin/follow (máy chính B, epoch 3)
  A->>A: xóa nhật ký, chép lại từ B
```

Số đo thật (bắn 3.000–4.000 lệnh với 8 luồng, cho máy chính sập giữa chừng):

- Từ lúc sập đến lúc máy dự phòng nhận lệnh: khoảng 1,8 giây (1,5 giây chờ + 0,3 giây chu kỳ hỏi). Lệnh chậm nhất mất 2,1 giây, có 8 lệnh phải gửi lại, **không lệnh nào báo lỗi**.
- 4 lệnh được trả lời `duplicate`: máy dự phòng đã chép kịp nhưng client chưa nhận được trả lời. Mã lệnh client chặn được đặt trùng.
- Máy cũ sống lại với 4.178 lệnh trong nhật ký, máy mới lên với 4.175. Ba lệnh chênh lệch là những lệnh máy cũ đã ghi nhưng chưa ai xác nhận; client của chúng không nhận được trả lời nên gửi lại, và chúng được khớp mới trên máy mới. Máy cũ bỏ ba dòng đó khi chép lại.
- Sau đó máy dự phòng và máy chính có cùng dấu vân tay trạng thái, tất cả bất biến đúng.
- Chạy lại nhật ký khi khởi động: 17.394 lệnh trong 146 ms.

## 7. Kiểm tra rủi ro trước giao dịch

Mọi kiểm tra rẻ được làm ở gateway, trước khi lệnh tới bộ đánh số, để rác không chiếm chỗ trên đường ghi duy nhất:

| Kiểm tra | Ở đâu | Vì sao |
|---|---|---|
| Mã có tồn tại, bên mua/bán hợp lệ, khối lượng 1–5.000 | gateway | Rẻ, không cần trạng thái |
| Giá là bội số của bước giá, nằm trong biên độ ±7% quanh giá tham chiếu | gateway | Giống cách sàn trong nước giới hạn giá trong phiên |
| Giới hạn tốc độ theo tài khoản (token bucket, 200 lệnh/giây) | gateway | Một tài khoản không làm nghẽn cả sàn. Mỗi gateway đếm riêng |
| Đủ tiền / đủ cổ phiếu | máy khớp lệnh | Cần số dư đúng tại seq đó, chỉ máy chính biết |

**Lệnh thị trường** được đổi thành lệnh IOC ở mép biên độ (mua thì ở giá trần, bán thì ở giá sàn). Nó vẫn khớp ngay ở giá tốt nhất đang có, nhưng không bao giờ quét sổ tới mức giá vô lý khi sổ mỏng.

## 8. Dữ liệu thị trường và kho báo cáo

```mermaid
flowchart LR
  M[Máy chính<br/>sự kiện trong RAM] -->|SSE 10 lần/giây:<br/>độ sâu mã vừa đổi + giao dịch mới| G[gateway] --> W[Trình duyệt]
  M -->|/events?after=N| G2[gateway] --> R[reporter<br/>giữ khóa advisory]
  R -->|1 giao dịch PG mỗi lô:<br/>dòng mới + con trỏ| PG[(PostgreSQL)]
  PG --> H[/history/trades<br/>/history/candles<br/>/history/orders/]
```

- **Dữ liệu thị trường** là một luồng Server-Sent Events. Mỗi 100 ms máy chính gửi độ sâu 10 mức giá của các mã vừa thay đổi, cộng các giao dịch mới. Khi máy chính đổi, gateway đóng luồng và trình duyệt tự nối lại.
- **Reporter** đọc sự kiện theo số thứ tự `eseq`. Mỗi lô sự kiện được ghi trong **một giao dịch PostgreSQL cùng với con trỏ**, nên sập giữa chừng thì lô đó hoặc vào hết hoặc không vào gì, không bao giờ đếm hai lần. Nến 1 phút được cộng dồn bằng `INSERT … ON CONFLICT DO UPDATE` (cao = lớn nhất, thấp = nhỏ nhất, đóng = giá cuối).
- Chạy hai reporter thì chỉ bản giữ `pg_try_advisory_lock` chép, bản kia đứng chờ.
- Vì sự kiện là kết quả tất định của nhật ký, máy dự phòng sinh ra **cùng dãy eseq** với máy chính. Sau khi chuyển máy chính, reporter đọc tiếp đúng chỗ cũ.

## 9. Kubernetes

```bash
docker compose build                                    # tạo image sd-v2-ch13-*
kind load docker-image sd-v2-ch13-engine sd-v2-ch13-reporter sd-v2-ch13-web
kubectl apply -k .
kubectl -n sd-v2-ch13 get pods -w
# giao diện: http://<node>:30313
```

- `engine` là **StatefulSet 2 bản**, mỗi pod có PVC riêng cho nhật ký. `ROLE=auto`: pod `engine-0` khởi động làm máy chính, `engine-1` làm dự phòng chép từ `engine-0.engine-hl`. Hai pod được khuyên nằm trên hai node khác nhau.
- Không có HPA cho engine: đường khớp lệnh chỉ có một người ghi. Muốn nhanh hơn thì làm máy đó nhanh hơn, hoặc chia mã ra nhiều cụm (mỗi cụm một nhóm mã), chứ không thêm bản sao.
- `gateway` 2 bản, `reporter` 2 bản (một chép, một chờ), `bots` 1 bản, `web` NodePort 30313.
- Vai và epoch được lưu trong `node.json` trên PVC, nên pod khởi động lại vẫn nhớ mình đã được nâng hay bị hạ.

## 10. Bài thực hành

1. **Ưu tiên thời gian.** Từ `nd01` và `nd02` đặt bán cùng giá, rồi từ `nd03` mua nhiều hơn tổng của một người. Xem ai khớp trước trong bảng "Khớp lệnh vừa xong".
2. **Giá khớp.** Đặt mua ở giá cao hơn giá bán tốt nhất. Lệnh khớp ở giá nào? Tiền đang giữ của bạn thay đổi thế nào?
3. **IOC so với GTC.** Đặt cùng một lệnh mua lớn, một lần GTC, một lần IOC. Phần không khớp đi đâu?
4. **Ghi nhóm.** Tắt robot, bắn 3.000 lệnh với 1, 4, 16, 64 luồng. Vẽ lại bảng ở mục 5 trên máy bạn. Sửa `FSYNC: "0"` trong compose: tốc độ đổi thế nào, và bạn mất gì?
5. **Chuyển máy chính.** Bật robot 150 lệnh/giây, cho máy chính sập 5 giây. Xem nhật ký chuyển đổi, rồi bấm Kiểm tra.
6. **Chuyển giao có kế hoạch.** Bấm "Chuyển giao có kế hoạch". Khác gì với sập: có lệnh nào phải gửi lại không?
7. **Không chờ máy dự phòng.** Đặt `REPL_WAIT_MS: "0"`, lặp lại bài 5 nhiều lần. Có lúc nào máy mới thiếu lệnh mà client đã nhận "khớp" chưa? Vì sao với 200 ms thì hiếm hơn nhưng vẫn không phải là không thể?
8. **Reporter chết.** `docker compose stop reporter`, bắn 2.000 lệnh, rồi `start` lại. Nến và lịch sử lệnh có đủ không?

## 11. Phát triển không dùng Docker

```bash
cd engine && go test ./... && go build -o phiencho ./cmd/phiencho
DATA_DIR=./data-a NODE_NAME=engine-a ROLE=primary PORT=7000 ./phiencho engine &
DATA_DIR=./data-b NODE_NAME=engine-b ROLE=standby LEADER=http://127.0.0.1:7000 PORT=7001 ./phiencho engine &
ENGINES=http://127.0.0.1:7000,http://127.0.0.1:7001 ./phiencho gateway &   # :8080
./phiencho bots &                                                           # :7100
# PostgreSQL chạy sẵn, có database phiencho
cd ../reporter && pip install -r requirements.txt && python -m pytest -q
DATABASE_URL=postgresql://postgres@127.0.0.1:5432/phiencho GATEWAY=http://127.0.0.1:8080 uvicorn app.main:app --port 8000 &
cd ../web && npm install && npm run dev      # :5173, /api chuyển tới :8080
```

Chạy không Docker thì máy sập không tự khởi động lại. Bọc engine trong vòng lặp `while true; do ./phiencho engine; sleep 0.5; done` để thay cho `restart: unless-stopped`.

## 12. Đã kiểm tra những gì

- `go test ./...`: 6 test (ưu tiên giá–thời gian và thanh toán, IOC/hủy/tự khớp/bước giá/đủ cổ phiếu, chống gửi trùng, chạy lại 20.000 lệnh ngẫu nhiên cho cùng kết quả, cắt đuôi nhật ký ghi dở, dừng ở dòng sai CRC). `go vet` sạch.
- `pytest`: 1 test cộng dồn nến.
- `npm run build` sạch.
- Chạy toàn bộ không Docker (2 engine trong vòng lặp tự khởi động lại, gateway, bots, reporter, PostgreSQL 16, nginx 1.24 với cấu hình tạo từ template): `smoke-test.sh` **12/12**, gồm cả bước cho máy chính sập giữa lúc bắn 3.000 lệnh.
- `docker compose config` hợp lệ; manifest Kubernetes qua `kubernetes-validate` 1.33; 6 sơ đồ Mermaid đều parse được.
- **Chưa** build image hay chạy `docker compose up` (Docker Hub bị chặn trong môi trường viết repo), **chưa** chạy trên cụm Kubernetes thật, **chưa** mở giao diện trong trình duyệt.

## 13. Giới hạn cố ý

- **Chọn máy chính không dùng đồng thuận.** Gateway quyết định dựa trên việc gọi được hay không. Nếu mạng chia đôi sao cho gateway không thấy máy chính nhưng máy chính vẫn sống, sẽ có lúc hai máy primary; epoch giúp gateway chỉ gửi lệnh cho máy mới, nhưng máy cũ vẫn có thể nhận lệnh từ ai đó gọi thẳng vào nó. Hệ thống thật dùng Raft/Paxos hoặc một dịch vụ khóa có fencing token cho việc này.
- Máy bị hạ thì **xóa và chép lại toàn bộ** nhật ký. Đơn giản và an toàn cho lab; bản thật chỉ cắt phần đuôi chưa được xác nhận.
- Nhật ký là JSON trên một file, giữ toàn bộ trong RAM. Không có snapshot, không xoay vòng file.
- Một giá tham chiếu cố định cho cả ngày, không có phiên mở cửa/đóng cửa, không khớp lệnh định kỳ (ATO/ATC), không có lệnh dừng.
- Không có thanh toán bù trừ T+2, phí, thuế. Tiền và cổ phiếu chuyển ngay khi khớp.
- Không có đăng nhập: chọn tài khoản trong danh sách.

## 14. Câu hỏi tự kiểm tra

1. Vì sao bộ đánh số phải là **một** người ghi? Nếu có hai bộ đánh số cho cùng một mã thì quy tắc "ai đến trước khớp trước" hỏng ở đâu?
2. Nhật ký lưu lệnh đầu vào thay vì kết quả khớp. Điều gì phải đúng về máy khớp lệnh để cách này dùng được? Tìm trong code một chỗ có thể vô tình phá điều đó (gợi ý: duyệt `map` trong Go).
3. Vì sao giờ của lệnh (`ts`) được bộ đánh số gán và ghi vào nhật ký, chứ không để máy dự phòng tự đọc đồng hồ khi chạy lại?
4. Ghi nhóm làm độ trễ p50 tăng nhưng tổng số lệnh/giây tăng mạnh. Với một sàn, bạn tối ưu cái nào trước?
5. Máy chính sập, 3 lệnh nó đã ghi nhưng máy dự phòng chưa chép. Client của 3 lệnh đó thấy gì? Nếu client **đã** nhận "khớp" thì sao, và cấu hình nào làm khả năng đó nhỏ đi?
6. Vì sao máy cũ sống lại phải xóa nhật ký của mình thay vì gửi phần thừa sang máy mới?
7. Kiểm tra "đủ tiền" có thể chuyển ra gateway cho nhanh không? Điều gì sẽ sai?
8. Reporter ghi con trỏ và dữ liệu trong cùng một giao dịch. Nếu ghi con trỏ ở giao dịch riêng, sau đó thì chuyện gì có thể xảy ra khi sập?
