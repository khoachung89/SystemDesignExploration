# Chương 14 · Chia sẻ video

> Tập 1, chương 14. Code, giải thích và sơ đồ ở đây đều do repo này tự viết; không chép nội dung sách.
> Xem sơ đồ phóng to được: mở [`diagrams.html`](./diagrams.html) trong trình duyệt.

Ứng dụng mẫu tên **Thước Phim**: người dùng đăng video, hệ thống mã hoá thành nhiều mức chất lượng, người xem phát mượt theo tốc độ mạng của mình.

## 1. Bài toán

- **Đăng**: file video có thể nặng vài GB, mạng người đăng có thể rớt giữa chừng. Không được bắt họ gửi lại từ đầu.
- **Xử lý**: file gốc (đủ định dạng, đủ kích cỡ, có khi quay dọc) phải thành một bộ file chuẩn mà mọi trình duyệt phát được, ở nhiều độ phân giải.
- **Xem**: video bắt đầu phát trong 1–2 giây, tự hạ chất lượng khi mạng yếu thay vì đứng hình, tua tới đâu cũng được.
- **Chi phí**: băng thông phát video là khoản tốn nhất. Phải để phần lớn lượt tải rơi vào CDN, không vào máy chủ gốc.

Hai luồng có tính chất rất khác nhau, nên được thiết kế riêng: **luồng đăng và xử lý** (ít, nặng CPU, chậm vài phút cũng được) và **luồng xem** (rất nhiều, chỉ đọc file tĩnh, phải nhanh).

## 2. Ước lượng nhanh

5 triệu người xem mỗi ngày, mỗi người xem 5 video, trung bình 5 phút mỗi video; cứ 100 người xem có 1 người đăng một video 5 phút.

| Đại lượng | Tính | Kết quả |
|---|---|---|
| Video đăng mỗi ngày | 5M / 100 | 50 000 |
| Dung lượng gốc mỗi ngày | 50 000 × 300 MB | ~15 TB |
| Dung lượng sau mã hoá (3 mức ~3,7 Mbit/s tổng) | 50 000 × 300 s × 3,7 Mbit/s / 8 | ~7 TB |
| Giờ CPU mã hoá mỗi ngày | 50 000 × 5 phút × 3 mức, mã hoá ~nhanh gấp 4 lần thời lượng/1 lõi | ~3 100 giờ lõi, cỡ 130 lõi chạy liên tục |
| Băng thông phát | 25M lượt × 300 s × ~1,5 Mbit/s trung bình / 86 400 s | ~130 Gbit/s trung bình |

Bài học: mã hoá cần một **đàn worker co giãn**, còn băng thông phát lớn đến mức chỉ CDN gánh nổi. Máy chủ ứng dụng thì nhẹ nhàng: nó chỉ ký đường link và lưu metadata.

## 3. Kiến trúc

```mermaid
flowchart LR
  U["Trình duyệt<br/>(React + hls.js)"] -->|"/api"| N["nginx"]
  U -->|"/storage: gửi từng phần<br/>qua link có chữ ký"| N
  U -->|"/cdn: phát HLS"| N
  N --> A["app ×2 (Python FastAPI)<br/>metadata, ký link, đếm lượt xem"]
  N --> B["blobstore (Go)<br/>raw: riêng tư · processed: công khai"]
  N -. "cache đoạn video<br/>(vai CDN)" .-> B
  B -->|"upload xong → sự kiện"| A
  A --> P[("PostgreSQL<br/>videos, tasks")]
  A -->|"XADD việc"| R[("Redis<br/>stream việc, lượt xem chờ ghi")]
  R --> W["worker ×N (Python + ffmpeg)"]
  W -->|"tải file gốc, đẩy bản mã hoá"| B
  W --> P
```

| Thành phần | Công nghệ | Vai trò |
|---|---|---|
| UI | React + Vite, hls.js | Trang chủ, trang xem có chọn chất lượng và số liệu phát, trang đăng có gửi nối tiếp, trang theo dõi dây chuyền |
| Cổng + CDN | nginx | Phục vụ UI; chuyển `/api`, `/storage`; `/cdn` là bộ đệm đứng trước kho file công khai |
| API | Python, FastAPI | Tạo video, ký link upload, nhận sự kiện từ kho, đếm lượt xem, trả trạng thái |
| Kho file | Go (chỉ thư viện chuẩn) | Kho object kiểu S3 thu nhỏ: link có chữ ký, upload nhiều phần nối tiếp được, đọc theo `Range`, báo sự kiện |
| Worker | Python + ffmpeg | Chạy từng bước của đồ thị xử lý: đọc file, mã hoá, ảnh, ghép danh sách phát |
| Hàng đợi | Redis Streams | Mỗi bước là một tin; consumer group chia việc cho worker |
| CSDL | PostgreSQL 17 | Video, trạng thái từng bước (nguồn sự thật), tổng lượt xem |

## 4. Đăng video: byte không đi qua API

```mermaid
sequenceDiagram
  participant U as Trình duyệt
  participant A as API
  participant B as blobstore
  participant P as PostgreSQL
  U->>A: POST /api/videos {title, filename, size}
  A->>P: INSERT video (awaiting_upload)
  A-->>U: start_url (POST, ký HMAC, hết hạn sau 60 phút)
  U->>B: POST start_url
  B-->>U: upload_id
  par 3 phần song song
    U->>B: PUT /uploads/{id}/parts/1
    U->>B: PUT /uploads/{id}/parts/2
    U->>B: PUT /uploads/{id}/parts/3
  end
  Note over U,B: rớt mạng? GET /uploads/{id} → các phần đã có, chỉ gửi phần thiếu
  U->>B: POST /uploads/{id}/complete {parts: N}
  B->>B: ghép phần 1..N thành raw/v/{id}/source.mp4
  B->>A: POST /internal/storage-events (có chữ ký)
  A->>P: video → uploaded, tạo các bước xử lý
  A->>A: XADD bước đầu tiên
```

- **Link có chữ ký**: `HMAC-SHA256(bí mật, "PHƯƠNG THỨC\nbucket\nkey\nhạn")`. Chỉ ai giữ bí mật (API, worker) mới tạo được; link chỉ cho đúng một phương thức trên đúng một file, đến đúng một thời điểm. Kho không cần biết người dùng là ai. Đây đúng là ý tưởng của presigned URL trên S3.
- **Nhiều phần, nối tiếp được**: mỗi phần 5 MB ghi trọn vẹn hoặc không ghi gì (file tạm rồi đổi tên), nên gửi lại một phần là an toàn. Trình duyệt lưu `upload_id` vào `localStorage` theo tên, cỡ và ngày sửa của file; chọn lại đúng file đó thì chỉ các phần còn thiếu được gửi.
- **Ghép khi đủ**: `complete` từ chối nếu thiếu phần nào (đã đo: gửi 16/31 phần rồi complete → `400 missing part 2`). Gọi `complete` hai lần cũng vô hại.
- **Sự kiện, không phải lời hứa của client**: API chỉ coi video là đã upload khi chính kho báo (có chữ ký), nên người dùng không thể “báo xong” cho một file chưa gửi. Sự kiện gửi lại nhiều lần cũng không tạo việc trùng, vì câu `UPDATE … WHERE status='awaiting_upload'` chỉ đúng một lần.
- **Sự kiện không được mất**: kho ghi “chưa báo” ngay trong hồ sơ upload trước khi trả lời trình duyệt. Báo hỏng cả 8 lần đầu, hoặc kho khởi động lại giữa chừng, thì một vòng lặp mỗi phút quét các hồ sơ còn nợ và báo lại cho tới khi API nhận. Đây là ý tưởng outbox của [chương thanh toán](../../vol2/ch11-payment-system/).
- Phần upload dở quá 24 giờ bị kho dọn đi, giống quy tắc vòng đời “huỷ multipart upload chưa xong” của S3.

## 5. Xử lý: một đồ thị các bước

```mermaid
flowchart LR
  I["inspect<br/>ffprobe: thời lượng, kích cỡ, có tiếng?"] --> T["thumbnail"]
  I --> S["storyboard<br/>dải 10 khung"]
  I --> R2["r240"]
  I --> R3["r360"]
  I --> R7["r720"]
  R2 --> K["package<br/>master.m3u8"]
  R3 --> K
  R7 --> K
  T --> PB["publish"]
  S --> PB
  K --> PB
```

- Mỗi bước là một dòng trong bảng `tasks` với `deps`. Khi một bước xong, worker khoá các dòng của video đó (`SELECT … FOR UPDATE`), tìm bước nào đã đủ điều kiện, chuyển nó sang `queued` rồi `XADD`. Hai bản mã hoá xong cùng lúc trên hai máy thì vẫn chỉ một máy xếp `package`.
- Năm bước sau `inspect` **chạy song song trên nhiều worker**. Đo trên máy chạy thử (4 lõi, 2 worker × 2 luồng): clip 60 giây 720p xong cả đồ thị sau 23,5 giây, trong khi cộng thời gian của từng bước là 64 giây.
- `inspect` **bỏ các mức cao hơn nguồn**: nguồn 360p thì `r720` chuyển thành `skipped` (không phóng to video). Mức 240p luôn được giữ để file nhỏ vẫn phát được.
- **Nhận việc đúng một lần**: `UPDATE tasks SET status='running' … WHERE status='queued'`. Tin trùng trong stream (do gửi lại) thì câu này trả 0 dòng và worker chỉ việc bỏ qua.
- **Thử lại**: lỗi thì xếp lại tối đa 3 lần (chờ tăng dần), quá 3 lần thì bước và video thành `failed`; trang xem có nút “Thử lại các bước lỗi”. Biến `FAIL_ONCE=thumbnail` cho worker làm lỗi lần đầu của một bước để xem cơ chế này chạy.
- **Worker chết giữa chừng**: mỗi bước đang chạy gửi nhịp tim 5 giây/lần. Quá 30 giây không có nhịp tim thì một worker khác trả bước đó về hàng đợi. Đã thử: `kill -9` một worker đang mã hoá 720p, 28 giây sau bước đó được giao lại và xong ở lần 2.
- Mọi bước đều ghi đè đầu ra của chính nó, nên chạy lại một bước (dù trùng) không làm hỏng gì. Đây là điều kiện để “ít nhất một lần” là đủ.

## 6. Mã hoá và HLS

```mermaid
flowchart TB
  SRC["source.mp4<br/>1280×720, 60 s"] --> F1["ffmpeg → 240p<br/>400 kbit/s"]
  SRC --> F2["ffmpeg → 360p<br/>800 kbit/s"]
  SRC --> F3["ffmpeg → 720p<br/>2 500 kbit/s"]
  F1 --> P1["240p/index.m3u8<br/>seg_0000.ts … (4 s/đoạn)"]
  F2 --> P2["360p/index.m3u8<br/>seg_0000.ts …"]
  F3 --> P3["720p/index.m3u8<br/>seg_0000.ts …"]
  P1 & P2 & P3 --> M["master.m3u8<br/>BANDWIDTH, RESOLUTION, CODECS từng mức"]
```

- Mỗi mức: H.264 (profile main) + AAC 96 kbit/s, cắt thành đoạn 4 giây (HLS, MPEG-TS).
- **Khung khoá ép cứ 4 giây ở mọi mức** (`-force_key_frames`, `-sc_threshold 0`), nên các mức cắt đoạn đúng cùng thời điểm. Trình phát nhảy từ 720p xuống 240p ở ranh giới đoạn bất kỳ mà không vấp.
- `BANDWIDTH` trong `master.m3u8` là **bitrate đỉnh thật của đoạn nặng nhất** cộng 10%, đo từ file đã mã hoá, không phải con số mục tiêu. Trình phát dựa vào số này để chọn mức.
- Thứ tự đẩy lên kho: các đoạn trước, danh sách phát sau, nên ai đọc thấy danh sách phát là chắc chắn tải được mọi đoạn trong đó.
- Số đo thật (clip 60 giây, máy 4 lõi, preset `veryfast`, ba mức chạy cùng lúc nên tranh CPU với nhau):

| Mức | Bitrate TB | Thời gian mã hoá | Nhanh gấp thời lượng |
|---|---|---|---|
| 240p | ~544 kbit/s | 15,7 s | 3,8× |
| 360p | ~953 kbit/s | 16,7 s | 3,6× |
| 720p | ~2 690 kbit/s | 22,1 s | 2,7× |

## 7. Xem video: CDN và phát thích ứng

```mermaid
sequenceDiagram
  participant P as hls.js
  participant C as nginx /cdn (bộ đệm)
  participant B as blobstore (gốc)
  P->>C: GET master.m3u8
  C->>B: (MISS) GET /b/processed/v/2/master.m3u8
  C-->>P: max-age=60
  P->>P: đo băng thông, chọn 360p trước
  P->>C: GET 360p/index.m3u8, seg_0000.ts
  C-->>P: seg_0000.ts (HIT, max-age=1 năm, immutable)
  Note over P: mạng nhanh lên → đoạn tiếp theo lấy 720p
  P->>C: GET 720p/seg_0001.ts
```

- Đoạn video **không bao giờ đổi** (video mới có id mới), nên được cache 1 năm, `immutable`. Danh sách phát nhỏ, cache 60 giây.
- `proxy_cache_lock on`: nghìn người xem cùng mở một video mới thì gốc chỉ nhận **một** yêu cầu cho mỗi đoạn; số còn lại chờ bản trong cache.
- Đọc theo `Range` được hỗ trợ ở cả kho lẫn bộ đệm (trả `206`), nên tua tới giữa video không phải tải lại từ đầu.
- Bucket `raw` (file gốc) là riêng tư: đọc không có chữ ký trả `403`. Chỉ `processed` mới công khai.
- Trang xem hiện mức đang phát, ước lượng băng thông của hls.js, độ dài bộ đệm, số khung rớt; có thể cố định một mức để so sánh. Dải storyboard bên dưới là 10 khung nhỏ trong một ảnh; bấm vào để tua.

## 8. Đếm lượt xem

```mermaid
flowchart LR
  V["5 giây đầu đã phát"] -->|"POST /view"| A["API: HINCRBY views:pending id 1"]
  A --> H[("Redis hash<br/>views:pending")]
  J["worker, mỗi 5 s"] -->|"RENAME → views:flushing:worker"| H
  J -->|"UPDATE videos SET views = views + n"| P[("PostgreSQL")]
```

- Một video nổi có thể nhận hàng nghìn lượt mỗi giây. Ghi thẳng vào một dòng PostgreSQL thì các lệnh khoá dòng xếp hàng chờ nhau. Cộng trong Redis rồi ghi một lần mỗi 5 giây thì PostgreSQL chỉ thấy một lệnh cho mỗi video.
- `RENAME` là nguyên tử: lượt xem đến trong lúc đang ghi sẽ rơi vào hash mới, không bị mất. Nếu worker chết sau `RENAME`, hash `views:flushing:<tên>` vẫn còn và được ghi ở lần sau của chính worker đó (giới hạn đã biết: worker khác không nhặt hộ).
- Lượt xem chỉ được tính sau 5 giây phát, không phải khi mở trang.

## 9. Mô hình dữ liệu

```mermaid
erDiagram
  videos ||--o{ tasks : "có các bước"
  videos {
    bigint id PK
    text title
    text channel
    text status "awaiting_upload, uploaded, processing, ready, failed"
    text raw_key "v/{id}/source.mp4"
    double duration_s
    int width
    int height
    jsonb renditions "ladder, storyboard"
    bigint views
  }
  tasks {
    bigint video_id PK
    text name PK "inspect, r240, package, ..."
    text_array deps
    text status "waiting, queued, running, done, skipped, failed"
    int attempts
    text worker
    timestamptz heartbeat_at
    jsonb output
  }
```

Bố cục file trong kho: `raw/v/{id}/source.mp4` và `processed/v/{id}/{thumb.jpg, storyboard.jpg, master.m3u8, 240p/…, 360p/…, 720p/…}`. Xoá video là xoá dòng trước, file sau: nếu hỏng giữa chừng thì chỉ còn file mồ côi (dọn được), không có video hiện trên trang mà mất file.

## 10. Trên Kubernetes

```mermaid
flowchart LR
  I["Ingress<br/>body tối đa 20 MB, không đệm"] --> W["web ×2 (nginx + cache)"]
  W --> A["app ×2"]
  W --> B["blobstore (StatefulSet + PVC 10 Gi)"]
  WK["worker ×2–10<br/>HPA theo CPU 70%"] --> B
  WK --> PG[("postgres")]
  WK --> RD[("redis")]
  A --> PG
  A --> RD
```

- Worker yêu cầu 1 lõi, giới hạn 2 lõi, một luồng mỗi pod; HPA thêm pod khi CPU trung bình vượt 70%, giảm chậm (chờ 5 phút) để không tắt pod đang mã hoá dở. Thư mục làm việc là `emptyDir`.
- Khi chạy trên cloud thật, StatefulSet `blobstore` được thay bằng S3/GCS/Azure Blob, và `web` không cần tự cache vì đã có CDN thật.

## 11. Cấu trúc thư mục

```
ch14-video-sharing/
├── blobstore/                    Go, chỉ thư viện chuẩn
│   ├── internal/sign/            ký và kiểm link (HMAC-SHA256)
│   └── cmd/blobstore/            object, multipart nối tiếp, Range, sự kiện; có test
├── app/                          Python: một image, hai vai
│   ├── app/api.py                API
│   ├── app/worker.py             worker: các bước, nhịp tim, dọn việc kẹt, ghi lượt xem, tạo clip mẫu
│   ├── app/dag.py                đồ thị bước và luật chuyển trạng thái
│   ├── app/media.py              ffprobe/ffmpeg: đọc file, HLS, ảnh, master playlist
│   ├── app/signing.py            ký link, khớp từng byte với bản Go
│   └── tests/
├── web/                          React + hls.js; nginx (cổng + bộ đệm CDN)
├── k8s/
├── scripts/smoke-test.sh
└── docker-compose.yml
```

## 12. Chạy bằng Docker

```bash
cd vol1/ch14-video-sharing
docker compose up --build -d
./scripts/smoke-test.sh          # cần ffmpeg trên máy để tạo clip thử
```

Mở http://localhost:3000. Lần đầu khởi động, worker tự tạo hai clip tổng hợp và đưa chúng qua đúng đường upload như người dùng thật (khoảng 15–30 giây).

## 13. Chạy trên Kubernetes (kind)

```bash
docker build -t sd-ch14-blobstore:latest blobstore
docker build -t sd-ch14-app:latest app
docker build -t sd-ch14-web:latest web
kind create cluster --name sd
kind load docker-image sd-ch14-blobstore:latest sd-ch14-app:latest sd-ch14-web:latest --name sd
kubectl apply -k .
kubectl -n sd-ch14 rollout status deploy/app
kubectl -n sd-ch14 port-forward svc/web 3000:80
```

## 14. Bài thực hành

1. Đăng một file vài trăm MB, bấm “Dừng” ở khoảng 40%, tải lại trang, chọn lại đúng file. Bao nhiêu phần được báo là “đã có sẵn”?
2. Trong DevTools → Network, xem các yêu cầu `PUT …/parts/N`: chúng đi tới đâu? API có nhận byte nào không?
3. Mở trang “Dây chuyền xử lý” rồi đăng một video. Bước nào chạy song song? Tăng worker: `docker compose up -d --scale worker=4` và đăng lại; thời gian thay đổi thế nào, vì sao không giảm tuyến tính?
4. Trong lúc đang mã hoá 720p: `docker compose kill worker` (một bản). Sau bao lâu bước đó chạy lại, ở worker nào?
5. Chạy worker với `FAIL_ONCE=r360`. Bước đó hiện “lần 2” ra sao? Đặt `MAX_ATTEMPTS=1` thì sao?
6. Trên trang xem, cố định 240p rồi 720p; so “ước lượng băng thông” và “bộ đệm phía trước”. Dùng DevTools giới hạn mạng “Slow 4G” với chế độ tự động: hls.js chọn mức nào?
7. `curl -I http://localhost:3000/cdn/v/1/240p/seg_0000.ts` hai lần: so `X-Cache-Status`. Vì sao đoạn video được cache 1 năm còn `master.m3u8` chỉ 60 giây?
8. Đổi `LADDER` trong `app/config.py` thêm mức `(1080, 5000)` và đăng một video 1080p. File nào thay đổi ngoài `config.py`? (Gợi ý: không cái nào.)
9. Bấm phát một video 20 lần trong 5 giây rồi xem cột “lượt xem chờ ghi” trên trang dây chuyền.

## 15. Phát triển không dùng Docker

```bash
# cần PostgreSQL, Redis, ffmpeg
cd blobstore && go test ./... && SIGNING_SECRET=dev DATA_DIR=/tmp/blobs LISTEN=:9000 \
  NOTIFY_URL=http://localhost:8000/internal/storage-events go run ./cmd/blobstore

cd app && pip install -r requirements.txt && python -m pytest -q tests
export DATABASE_URL=postgresql://video:video@localhost:5432/video REDIS_URL=redis://localhost:6379/0 \
       BLOB_URL=http://localhost:9000 SIGNING_SECRET=dev API_URL=http://localhost:8000
uvicorn app.api:app --port 8000
python -m app.worker            # mở thêm terminal để chạy thêm worker

cd web && npm install && npm run dev
```

## 16. Giới hạn cố ý của project

- Không có đăng nhập; “kênh” chỉ là một ô chữ. Thực tế link upload chỉ được ký cho người đã đăng nhập, kèm hạn mức.
- Chỉ H.264 + HLS/TS. Hệ thống lớn thêm VP9/AV1, gói CMAF (fMP4) dùng chung cho HLS và DASH, và chọn bitrate theo độ phức tạp từng cảnh.
- Không bảo vệ nội dung (DRM, link phát có hạn); đoạn video công khai với ai biết đường dẫn.
- Kho file một bản, không nhân bản; cache CDN chỉ là một nginx.
- Không kiểm duyệt nội dung, không phụ đề, không phát trực tiếp.
- Mỗi worker tự tải file gốc về; với file vài GB nên mã hoá theo từng khúc thời gian song song rồi ghép.

## 17. Câu hỏi tự kiểm tra

1. Vì sao trình duyệt gửi file thẳng tới kho thay vì qua API? Link có chữ ký ngăn được những gì, không ngăn được gì?
2. Điều gì xảy ra nếu sự kiện “upload xong” từ kho tới API bị mất? Hệ thống ở đây xử lý ra sao, và còn lỗ hổng nào?
3. Hai bản mã hoá xong cùng lúc trên hai máy. Chỉ ra dòng code bảo đảm `package` không bị xếp hai lần.
4. Vì sao phải ép khung khoá cùng nhịp ở mọi mức? Bỏ đi thì người xem thấy gì khi đổi mức?
5. Một video lên trang nhất, 50 000 người mở cùng lúc. Lần lượt kể ra những gì chạm tới máy gốc.
6. Ước lượng mục 2 cho thấy ~130 lõi mã hoá. Nếu lượt đăng tăng gấp 5 vào tối thứ Bảy, bạn để hàng đợi dài ra hay thêm máy? Đánh đổi là gì?
7. Đếm lượt xem bằng Redis có thể sai ở những tình huống nào? Có quan trọng không?
