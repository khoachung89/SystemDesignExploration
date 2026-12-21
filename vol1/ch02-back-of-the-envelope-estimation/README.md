# Chương 2 · Ước lượng nhanh (back-of-the-envelope estimation)

> Tập 1, chương 2. Code, giải thích và sơ đồ ở đây đều do repo này tự viết; không chép nội dung sách.
> Xem sơ đồ phóng to được: mở [`diagrams.html`](./diagrams.html) trong trình duyệt.

## 1. Bài toán

Trước khi vẽ kiến trúc, bạn cần biết hệ thống **lớn cỡ nào**: bao nhiêu request mỗi giây, bao nhiêu dữ liệu mỗi năm, tốn bao nhiêu băng thông, cần bao nhiêu máy. Không cần chính xác, chỉ cần đúng **bậc độ lớn** (10 hay 1.000 hay 100.000) để biết:

- Một database có chịu nổi không, hay phải chia (shard)?
- Có cần cache không, cache to cỡ nào?
- Băng thông ra có phải là chi phí chính không?

Chương này không có "hệ thống" để mở rộng như chương 1. Thay vào đó, project là một **bàn làm việc ước lượng**:

| Trang | Làm gì |
|---|---|
| **Ước lượng** | Nhập DAU, số lượt đọc/ghi, kích thước dữ liệu… → ra QPS, lưu trữ, băng thông, cache, số server. Mỗi bước hiện công thức, phép tính, và kết quả **tính nhẩm** kèm % sai lệch. |
| **Đo thực tế** | Chạy đo độ trễ thật trên máy bạn: tra RAM, băm, nén, đọc/ghi đĩa, Redis, PostgreSQL (có index và không index). |
| **Bảng tra** | Lũy thừa của 2, quy đổi thời gian, bảng "số 9" độ sẵn sàng, và máy tính độ sẵn sàng khi ghép nối tiếp/dự phòng. |

## 2. Kiến trúc

```mermaid
flowchart LR
    U[Trình duyệt] -->|HTTP :3000| W["Next.js 16<br/>(trang + proxy /api/*)"]
    W -->|"API_URL<br/>đọc lúc chạy"| A["FastAPI (Python 3.13)<br/>estimator · availability · bench"]
    A -->|lưu kịch bản| P[(PostgreSQL 17<br/>bảng scenarios)]
    A -->|"đo độ trễ<br/>SELECT, INSERT, scan"| P
    A -->|đo PING, GET| R[(Redis 7)]
    CLI["python -m app.cli"] -.dùng chung code.-> A
```

| Thành phần | Công nghệ | Vì sao chọn |
|---|---|---|
| Giao diện | **Next.js 16** (App Router, React 19, TypeScript) | Anh đang học Next.js; trang Bảng tra là *server component* gọi API ngay trên server, trang Ước lượng là *client component* tính lại khi gõ. |
| Proxy (BFF) | Route handler `app/api/[...path]/route.ts` | Trình duyệt chỉ nói chuyện với Next.js, không cần CORS. `API_URL` đọc lúc chạy nên một image dùng cho mọi môi trường. |
| API | **Python + FastAPI + Pydantic** | Tính toán số học dễ đọc nhất trong Python; Pydantic kiểm tra dữ liệu vào; có thêm CLI dùng chung code. |
| DB | **PostgreSQL 17** | Lưu kịch bản dưới dạng `JSONB`; đồng thời là "đối tượng đo" cho phép tra theo khoá chính và quét toàn bảng. |
| Cache | **Redis 7** | Chỉ dùng làm đối tượng đo độ trễ mạng + bộ nhớ. |

**Không có Kubernetes ở chương này.** Đây là một công cụ nhỏ, một người dùng; k8s không dạy thêm điều gì mới so với chương 1 (đã có đủ manifest ở `vol1/ch01-.../k8s`).

## 3. Phương pháp ước lượng

### 3.1 Từ người dùng tới mọi con số

```mermaid
flowchart TD
    DAU[DAU] --> WD[Ghi/ngày = DAU × ghi/người]
    DAU --> RD[Đọc/ngày = DAU × đọc/người]
    WD --> WQ[QPS ghi = ghi/ngày ÷ 86.400]
    RD --> RQ[QPS đọc = đọc/ngày ÷ 86.400]
    WQ --> PW[QPS ghi cao điểm = × hệ số cao điểm]
    RQ --> PR[QPS đọc cao điểm = × hệ số cao điểm]
    WD --> SD[Dữ liệu/ngày = ghi/ngày × byte/lượt ghi]
    SD --> SY[Dữ liệu/năm = × 365]
    SY --> ST[Tổng lưu trữ = × số năm × số bản sao]
    SD --> IN[Băng thông vào = dữ liệu/ngày ÷ 86.400]
    RQ --> EG[Băng thông ra = QPS đọc × byte/phản hồi]
    RD --> CA[Cache = đọc/ngày × byte/phản hồi × phần nóng]
    PW --> SV
    PR --> SV["Số server = QPS cao điểm ÷ (QPS/máy × mức tải mục tiêu)"]
```

Ba thói quen giúp tính nhanh và ít sai:

1. **Làm tròn 1 chữ số có nghĩa** trước khi nhân chia: 4,7 triệu → 5 triệu; 86.400 → 10⁵.
2. **Viết theo lũy thừa của 10**, cộng trừ số mũ thay vì nhân chia số dài: `2 × 10⁷ ÷ 10⁵ = 2 × 10² = 200`.
3. **Ghi rõ giả định** (hệ số cao điểm, kích thước bản ghi, số bản sao). Người nghe sẽ tranh luận giả định, không phải phép tính.

### 3.2 Tính nhẩm sai bao nhiêu?

```mermaid
flowchart LR
    A["Đầu vào thật<br/>4,7 triệu DAU · 86.400 s"] -->|làm tròn 1 chữ số| B["Đầu vào nhẩm<br/>5 triệu · 100.000 s"]
    A --> C[Kết quả chính xác]
    B --> D[Kết quả nhẩm]
    C --> E{"Sai lệch %"}
    D --> E
    E -->|"< 15%"| G[Xanh: dùng được]
    E -->|"15–40%"| Y[Vàng: vẫn đúng bậc]
    E -->|"> 40%"| R[Đỏ: xem lại giả định]
```

Mỗi dòng trong bảng "Từng bước tính" có cột **Tính nhẩm** tô màu theo quy tắc trên. Riêng việc lấy 1 ngày ≈ 10⁵ giây đã làm QPS thấp hơn thật khoảng 14%: chấp nhận được khi chỉ cần bậc độ lớn, nhưng nên biết là mình đang *ước thấp*.

### 3.3 Ví dụ: dịch vụ rút gọn URL (số giả định của repo)

5 triệu DAU, mỗi người tạo 0,2 link/ngày và mở 4 link/ngày, bản ghi 300 B, giữ 10 năm, 3 bản sao, cao điểm gấp 4.

| Bước | Tính nhẩm | Kết quả |
|---|---|---|
| QPS ghi | 10⁶ ÷ 10⁵ = 10 | 12 req/s (cao điểm ~46) |
| QPS đọc | 2 × 10⁷ ÷ 10⁵ = 200 | 231 req/s (cao điểm ~926) |
| Dữ liệu/ngày | 10⁶ × 300 B = 300 MB | 300 MB |
| Tổng lưu trữ | 300 MB × 365 × 10 × 3 ≈ 3 TB | 3,3 TB |
| Cache phần nóng | 2 × 10⁷ × 300 B × 0,2 | 1,2 GB |
| Server ứng dụng | ~1.000 ÷ (5.000 × 0,6) < 1 | 2 máy (tối thiểu để dự phòng) |

Kết luận rút ra: lưu lượng nhỏ, **một PostgreSQL + Redis là đủ**; điểm cần thiết kế kỹ là sinh mã ngắn không trùng, không phải mở rộng hạ tầng. Tỉ lệ đọc/ghi 20:1 cho thấy cache rất đáng giá.

Chạy lại ngay bằng CLI:

```bash
cd api && python -m app.cli url-shortener
python -m app.cli url-shortener --dau 5e8     # thử 100 lần lớn hơn
```

## 4. Độ trễ: đo thay vì học thuộc

```mermaid
sequenceDiagram
    participant B as Trình duyệt
    participant N as Next.js
    participant A as FastAPI
    participant R as Redis
    participant P as PostgreSQL
    B->>N: POST /api/benchmark?scale=0.3
    N->>A: chuyển tiếp
    Note over A: khoá: mỗi lúc chỉ 1 lượt đo
    A->>A: dict, SHA-256, zlib, đọc/ghi file + fsync
    A->>R: PING, GET 1 KB (lặp N lần)
    A->>P: SELECT 1 · tra khoá chính · INSERT+COMMIT · quét 100k dòng
    A-->>N: p50 / p99 / trung bình (ns)
    N-->>B: vẽ thanh trên thang log
```

Các con số độ trễ phụ thuộc phần cứng, nên trang **Đo thực tế** đo trên chính máy chạy API. Cách đọc kết quả:

- **Thang log**: mỗi vạch gấp 10 lần. Tra RAM và quét toàn bảng cách nhau 4–5 bậc, tức chục nghìn lần.
- **p50 và p99**: p50 là trường hợp thường gặp; p99 cho biết "đuôi" chậm, thứ người dùng thật sự cảm nhận khi một trang gọi nhiều dịch vụ.
- **Mạng nội bộ đắt hơn RAM cả trăm lần**: một lần `GET` Redis tốn hàng chục µs dù dữ liệu nằm sẵn trong RAM, vì phải đi qua mạng.
- **Index quyết định tất cả**: tra khoá chính chỉ vài chục µs, còn quét toàn bảng 100k dòng mất hàng chục ms.
- **fsync** cho biết giá của việc "ghi chắc chắn xuống đĩa", nền tảng của mỗi lần `COMMIT`.

Bảng "thường gặp" trên trang chỉ là khoảng rộng để so sánh, không phải chuẩn.

## 5. Độ sẵn sàng

```mermaid
flowchart LR
    subgraph NT["Nối tiếp: request cần đi qua tất cả"]
        direction LR
        L1["LB 99,99%"] --> A1["API 99,9%"] --> D1["DB 99,95%"]
    end
    subgraph SS["Song song: chỉ chết khi mọi bản cùng chết"]
        direction TB
        A2["API bản 1: 99,9%"]
        A3["API bản 2: 99,9%"]
    end
    NT --> T1["≈ 99,84% → ~14 giờ chết/năm"]
    SS --> T2["1 − 0,001² = 99,9999%"]
```

- Nối tiếp: **nhân** các độ sẵn sàng. Càng nhiều thành phần bắt buộc, tổng càng thấp hơn thành phần yếu nhất.
- Song song (dự phòng): xác suất *cùng hỏng* là tích các xác suất hỏng. Giả định này chỉ đúng khi các bản hỏng **độc lập** (khác máy, khác ổ điện, khác vùng).
- Mỗi số 9 thêm vào cắt thời gian chết cho phép đi 10 lần: 3 số 9 ≈ 8,8 giờ/năm, 4 số 9 ≈ 53 phút/năm.

Thử trên trang **Bảng tra**: nhập `99.99, 99.9, 99.95`, đổi số bản sao từ 1 lên 2 để thấy tổng nhảy từ ~99,84% lên ~99,9999%.

## 6. Cấu trúc thư mục

```
ch02-back-of-the-envelope-estimation/
├── docker-compose.yml
├── api/                     # Python 3.13 + FastAPI
│   ├── app/
│   │   ├── units.py         # làm tròn, định dạng byte/bps/thời gian, lũy thừa của 2
│   │   ├── estimator.py     # mô hình Scenario → 16 bước tính + bản tính nhẩm
│   │   ├── presets.py       # 5 hệ thống mẫu (số giả định của repo)
│   │   ├── availability.py  # số 9, nối tiếp, song song
│   │   ├── bench.py         # đo độ trễ thật
│   │   ├── db.py            # lưu kịch bản (psycopg 3 + pool)
│   │   ├── main.py          # HTTP API
│   │   └── cli.py           # dùng từ dòng lệnh
│   └── tests/               # pytest
├── web/                     # Next.js 16
│   ├── app/page.tsx         # Ước lượng (client component)
│   ├── app/benchmark/       # Đo thực tế
│   ├── app/cheatsheet/      # Bảng tra (server component) + máy tính độ sẵn sàng
│   └── app/api/[...path]/   # proxy sang API
├── db/schema.sql
└── scripts/smoke-test.sh
```

## 7. Chạy bằng Docker

```bash
cd vol1/ch02-back-of-the-envelope-estimation
docker compose up --build -d
./scripts/smoke-test.sh        # 9 bước kiểm tra
```

- Giao diện: http://localhost:3000
- API trực tiếp (tài liệu OpenAPI tự sinh): http://localhost:8000/docs
- Dừng: `docker compose down` (thêm `-v` để xoá dữ liệu PostgreSQL)

## 8. Bài thực hành

| # | Làm gì | Quan sát |
|---|---|---|
| 1 | Chọn "Mạng xã hội dạng feed", tăng DAU lên 10 lần | QPS, lưu trữ, số server tăng tuyến tính; cache thì sao? |
| 2 | Đổi số bản sao từ 3 xuống 1 | Lưu trữ giảm 3 lần. Đổi lại bạn mất gì? |
| 3 | Với "Chia sẻ video", đặt tỉ lệ media = 0 | Thấy ngay media chiếm gần hết lưu trữ và băng thông |
| 4 | Tăng hệ số cao điểm từ 3 lên 10 | Số server nhảy mạnh: thiết kế theo cao điểm, không theo trung bình |
| 5 | Đặt "QPS một máy" bằng con số bạn đo được ở chương 1 | Ước lượng bám sát thực tế hơn hẳn |
| 6 | Chạy **Đo thực tế** với cường độ 1.0 vài lần | p99 dao động nhiều hơn p50 — vì sao? |
| 7 | Trong PostgreSQL, chạy `EXPLAIN` cho hai truy vấn của phép đo: `... WHERE id = 42` và `... WHERE payload LIKE '%zz%'`. Sau đó `CREATE INDEX ON bench_items (payload);` và `EXPLAIN` lại | Câu đầu dùng index khoá chính, câu sau là `Seq Scan`. Thêm index trên `payload` vẫn `Seq Scan`: B-tree không giúp được mẫu `LIKE` bắt đầu bằng `%`. Index phải khớp với cách truy vấn |
| 8 | Bảng tra: ghép 5 thành phần 99,9% | Tổng còn ~99,5%: nhiều hơn 40 giờ chết/năm |

Mục 7 cần vào DB: `docker compose exec db psql -U estimator`.

## 9. Phát triển không dùng Docker

```bash
# API
cd api && python3 -m venv .venv && . .venv/bin/activate
pip install -r requirements-dev.txt
pytest                                   # 12 test
DATABASE_URL=postgresql://... REDIS_URL=redis://localhost:6379 uvicorn app.main:app --reload

# Web
cd web && npm install
API_URL=http://localhost:8000 npm run dev
```

## 10. Câu hỏi tự kiểm tra

1. Vì sao nên ước lượng theo **cao điểm** chứ không theo trung bình? Lấy hệ số cao điểm bao nhiêu là hợp lý cho một ứng dụng nội bộ công ty?
2. Khi nào ước lượng **cache** theo "20% dữ liệu đọc trong ngày" là quá cao, khi nào là quá thấp?
3. Băng thông ra 10 Gbps nghĩa là gì với chi phí đám mây? Bạn sẽ đẩy phần nào sang CDN?
4. Kết quả đo cho thấy một lần gọi Redis tốn ~50 µs. Một trang gọi 200 lần tuần tự sẽ mất bao lâu? Làm sao giảm?
5. Hai bản API "dự phòng" đặt chung một máy chủ vật lý: công thức song song còn đúng không?
6. Sai lệch 14% do lấy 1 ngày ≈ 10⁵ giây có làm thay đổi quyết định kiến trúc nào không?
