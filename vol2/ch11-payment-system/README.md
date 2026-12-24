# Chương 11 · Hệ thống thanh toán ("Cổng Trả")

> Tập 2, chương 11. Code, giải thích và sơ đồ ở đây đều do repo này tự viết; không chép nội dung sách.
>
> Xem sơ đồ phóng to được: mở [`diagrams.html`](./diagrams.html) trong trình duyệt.

"Cổng Trả" là phần thanh toán của một sàn bán hàng nhỏ có ba người bán. Người mua trả một lần cho cả giỏ hàng; sàn chia tiền cho từng người bán, giữ 5% hoa hồng, trả phí cho cổng thanh toán, rồi mỗi ngày đối chiếu sổ của mình với file quyết toán của cổng thanh toán.

Cổng thanh toán ở đây là **đồ giả** viết bằng Go: không có thẻ thật, không có tiền thật. Nó có đủ những thói xấu của một cổng thật mà phía người bán phải chịu được: lúc quá tải, webhook đến trễ, đến hai lần, hoặc không bao giờ đến.

Điều chương này muốn bạn cảm thấy: **trong thanh toán, "gần đúng" là sai**. Mỗi đồng phải được ghi đúng một lần, kể cả khi mạng chập chờn, máy chủ khởi động lại giữa chừng, hay cổng thanh toán gửi một tin ba lần.

## 1. Chạy thử

```bash
docker compose up --build -d
./scripts/smoke-test.sh          # 11 bước kiểm tra (xóa dữ liệu lab trước khi chạy)
open http://localhost:3011
```

1. **Cửa hàng:** thêm hàng của hai người bán vào giỏ, bấm Thanh toán.
2. Trình duyệt sang **trang của cổng thanh toán giả**; chọn "Thanh toán thành công" (hoặc bị từ chối, không đủ tiền, xử lý chậm).
3. Quay về **Đơn hàng**: thấy webhook đến, trạng thái đổi, bút toán Nợ/Có hiện ra. Thử hoàn một nửa.
4. **Sổ cái:** tổng Nợ luôn bằng tổng Có; ví từng người bán.
5. **Đối soát:** chạy đối soát; cài một lỗi vào file quyết toán rồi chạy lại.
6. **Thí nghiệm:** làm cổng thanh toán trục trặc, bắn vài trăm lần trả, xem sổ sách có còn đúng.

## 2. Các thành phần

| Thành phần | Công nghệ | Vai trò |
|---|---|---|
| `web` | React 19 + Vite, nginx | Cửa hàng và các trang quản trị; nginx chuyển `/api` vào API và mở `/psp/pay/` (chỉ trang thanh toán) cho trình duyệt |
| `api` ×2 | Python 3.13, FastAPI | Nhận đơn, gọi cổng thanh toán, nhận webhook, ghi sổ, đối soát. Mỗi bản chạy thêm một vòng lặp nền |
| `psp` | Go, chỉ thư viện chuẩn | Cổng thanh toán giả: phiên trả tiền, trang thanh toán, webhook có chữ ký, hoàn tiền, file quyết toán, nút gây lỗi |
| `postgres` | PostgreSQL 17 | Đơn, hộp thư sự kiện, outbox, sổ cái kép, ví người bán, kết quả đối soát |

```mermaid
flowchart LR
  B[Người mua<br/>trình duyệt] -->|/api| W[web<br/>nginx]
  B -->|/psp/pay/...| W
  W --> A1[api #1]
  W --> A2[api #2]
  W -->|chỉ trang thanh toán| P[psp<br/>cổng thanh toán giả]
  A1 & A2 -->|tạo phiên, hỏi trạng thái,<br/>hoàn tiền, tải file quyết toán| P
  P -->|webhook có chữ ký| A1 & A2
  A1 & A2 --> PG[(PostgreSQL<br/>đơn, inbox, outbox,<br/>sổ cái, ví, đối soát)]
```

Một điều cố ý: API của cổng thanh toán (`/v1/...`) và nút gây lỗi (`/admin/...`) **không** đi qua nginx. Trình duyệt chỉ thấy trang thanh toán. Số tiền luôn do máy chủ tính từ giá trong `catalog.py`; trình duyệt chỉ gửi mã sản phẩm và số lượng.

## 3. Một lần trả tiền đi qua những đâu

```mermaid
sequenceDiagram
  participant B as Trình duyệt
  participant A as api
  participant DB as PostgreSQL
  participant P as Cổng TT giả
  participant W as Vòng lặp nền
  B->>A: POST /api/checkouts (Idempotency-Key)
  A->>DB: lưu đơn trạng thái created
  A->>P: POST /v1/sessions (merchant_ref = id đơn)
  P-->>A: session id, pay_url
  A->>DB: đơn sang pending
  A-->>B: pay_url
  B->>P: mở trang thanh toán, chọn kết quả
  P-->>B: chuyển về /ket-qua/id-đơn
  P->>A: webhook payment.succeeded (chữ ký HMAC)
  A->>DB: một giao dịch gồm inbox, đơn sang succeeded, outbox
  A-->>P: 200
  W->>DB: lấy dòng outbox (SKIP LOCKED)
  W->>DB: một giao dịch gồm bút toán kép, ví người bán, đánh dấu outbox xong
```

Ba chỗ đáng dừng lại:

- **Đơn được lưu trước khi gọi cổng thanh toán.** Dòng đơn được lưu kèm luôn giờ thử lại (`next_try_at` = bây giờ + 15 giây). Nếu API chết ngay lúc đang gọi, quá giờ đó vòng lặp nền tìm thấy đơn `created` và gọi lại. Lần gọi lại an toàn vì `merchant_ref` là id đơn: cổng thanh toán thấy mã cũ thì trả lại đúng phiên cũ, không tạo phiên thứ hai.
- **Trình duyệt quay về không có nghĩa là đã trả.** Trang `/ket-qua/...` chỉ hiển thị; trạng thái thật đến từ webhook (hoặc từ việc tự hỏi lại, mục 6). Kẻ gian có thể gõ thẳng địa chỉ trang kết quả.
- **Ghi sổ tách khỏi việc nhận webhook.** Webhook chỉ đổi trạng thái và để lại một dòng outbox. Ghi sổ là việc của vòng lặp nền. Webhook vì thế trả lời nhanh, và việc ghi sổ có thể thử lại mà không bắt cổng thanh toán gửi lại.

## 4. Trạng thái của một đơn

```mermaid
stateDiagram-v2
  [*] --> created: lưu đơn
  created --> pending: cổng TT tạo phiên
  created --> failed: thử 6 lần đều lỗi
  pending --> succeeded: payment.succeeded
  pending --> failed: payment.failed
  succeeded --> partially_refunded: hoàn một phần
  succeeded --> refunded: hoàn hết
  partially_refunded --> partially_refunded: hoàn thêm
  partially_refunded --> refunded: hoàn nốt
```

Mỗi lần đổi trạng thái đều khóa dòng đơn (`SELECT ... FOR UPDATE`) và kiểm tra mũi tên có hợp lệ không. Một webhook `payment.failed` đến muộn sau khi đơn đã `succeeded` bị bỏ qua và ghi lại hiệu lực `ignored:succeeded->failed`, chứ không lật đơn về thất bại.

## 5. Chống trùng ở mọi tầng

Thanh toán có nhiều chỗ một việc bị làm hai lần. Mỗi chỗ có một khóa riêng:

| Chỗ có thể trùng | Khóa chặn | Ở đâu |
|---|---|---|
| Người mua bấm hai lần, hoặc trình duyệt gửi lại | `Idempotency-Key` duy nhất trong `checkouts`; cùng khóa khác giỏ → 409 | `payments.create_checkout` |
| API gọi lại cổng thanh toán sau khi hết thời gian chờ | `merchant_ref` = id đơn; cổng TT trả lại phiên cũ | `psp.createSession` |
| Cổng TT gửi webhook hai lần hoặc gửi lại sau lỗi | Khóa chính `inbox.event_id` | `payments.apply_event` |
| Vòng lặp nền xử lý một dòng outbox hai lần | `ledger_txns.ref` duy nhất (`pay:<đơn>`, `refund:<id>`) | `ledger.post` |
| Hai bản API cùng lấy một dòng outbox | `FOR UPDATE SKIP LOCKED` | `worker.process_outbox` |
| Hoàn tiền gửi lại | `refunds.idem_key` duy nhất, và cổng TT nhớ `merchant_ref` của lần hoàn | `payments.request_refund` |

```mermaid
flowchart LR
  E1[webhook ev_42] --> I{INSERT inbox<br/>ON CONFLICT DO NOTHING}
  E2[webhook ev_42<br/>gửi lại] --> I
  I -->|dòng mới| S[đổi trạng thái + outbox]
  I -->|đã có| D[trả 200, không làm gì]
  S --> O[outbox] --> L{INSERT ledger_txns<br/>ref = pay:id ON CONFLICT}
  L -->|mới| P[ghi bút toán + ví]
  L -->|đã có| N[bỏ qua]
```

Để ý: với webhook trùng, API vẫn trả **200**. Cổng thanh toán chỉ cần biết ta đã nhận; trả lỗi chỉ khiến nó gửi thêm.

## 6. Khi webhook không bao giờ đến

Cổng thanh toán thử gửi mỗi webhook tối đa 7 lần, chờ 1, 2, 4… giây giữa các lần. Nhưng nó có thể bỏ cuộc, hoặc (trong lab) không gửi gì cả. Vì vậy vòng lặp nền cứ khoảng 2,5 giây tìm những đơn `pending` quá 30 giây và **tự hỏi** `GET /v1/sessions/{id}`. Câu trả lời được đưa qua đúng đường của webhook, với mã sự kiện `poll:<phiên>:<trạng thái>`, nên nếu webhook thật đến sau thì bị chặn bởi trạng thái chứ không ghi sổ lần hai.

Lab có số đo cho việc này ở mục 10.

## 7. Chữ ký webhook

Ai cũng có thể gửi POST tới `/api/psp/webhook`. Cổng thanh toán ký mỗi webhook:

```
Psp-Signature: t=1766391059,v1=<hex HMAC-SHA256(bí mật, "1766391059." + body)>
```

API tính lại HMAC trên đúng các byte nhận được, so bằng `hmac.compare_digest` (không lộ thông tin qua thời gian so), và từ chối chữ ký cũ hơn 5 phút để một webhook bị ai đó chép lại không dùng được về sau. Smoke test gửi một webhook giả và nhận 400.

## 8. Sổ cái kép

Mỗi bút toán có ít nhất hai dòng, **tổng Nợ bằng tổng Có**. Cơ sở dữ liệu tự bảo vệ điều đó:

- Ràng buộc trên từng dòng: mỗi dòng chỉ có Nợ hoặc Có, không âm.
- Một *constraint trigger* hoãn tới lúc commit: giao dịch nào lệch Nợ/Có thì cả giao dịch bị hủy.
- Một trigger khác cấm `UPDATE` và `DELETE` trên `ledger_entries`. Muốn sửa sai thì ghi bút toán đảo, không xóa dòng cũ.

| Tài khoản | Loại | Ý nghĩa |
|---|---|---|
| `psp_clearing` | Tài sản | Tiền cổng thanh toán đang giữ hộ, chưa chuyển về |
| `bank` | Tài sản | Tiền đã về tài khoản ngân hàng của sàn |
| `psp_fees` | Chi phí | Phí cổng thanh toán (1,5%) |
| `seller:<id>` | Nợ phải trả | Sàn còn nợ người bán bao nhiêu |
| `commission` | Doanh thu | Hoa hồng 5% của sàn |

Ví dụ thật từ smoke test: giỏ 790.000 ₫, gồm 420.000 ₫ của Gốm Bến Nước và 370.000 ₫ của Trà Đồi Mây.

| Tài khoản | Nợ | Có |
|---|---:|---:|
| Cổng TT còn giữ | 778.150 | |
| Phí cổng TT | 11.850 | |
| Người bán Gốm Bến Nước | | 399.000 |
| Người bán Trà Đồi Mây | | 351.500 |
| Hoa hồng sàn | | 39.500 |
| **Tổng** | **790.000** | **790.000** |

```mermaid
flowchart LR
  subgraph Thanh toán
    T1["Nợ: Cổng TT còn giữ (số tiền − phí)<br/>Nợ: Phí cổng TT<br/>Có: từng người bán (phần − 5%)<br/>Có: Hoa hồng sàn"]
  end
  subgraph Hoàn tiền
    T2["Nợ: từng người bán, theo tỷ lệ<br/>Nợ: Hoa hồng sàn, theo tỷ lệ<br/>Có: Cổng TT còn giữ (cả số hoàn)"]
  end
  subgraph Quyết toán khớp
    T3["Nợ: Ngân hàng<br/>Có: Cổng TT còn giữ"]
  end
  T1 --> T2 --> T3
```

Hoàn tiền lấy lại từ người bán và từ hoa hồng theo đúng tỷ lệ đã chia; phần lẻ do làm tròn dồn vào người bán cuối để các phần cộng lại đúng bằng số hoàn. Cổng thanh toán không trả lại phí, nên sau một lần hoàn, "Cổng TT còn giữ" giảm đúng bằng số hoàn còn phí vẫn nằm ở Chi phí.

**Ví người bán** (`wallets`) là số dư tính sẵn của tài khoản `seller:<id>`, cập nhật trong cùng giao dịch với bút toán. Lab kiểm tra ví luôn bằng tổng Có − Nợ của tài khoản đó.

## 9. Đối soát

Mỗi ngày cổng thanh toán cho tải một file CSV: từng lần thu và lần hoàn, số tiền, phí, số thực chuyển. Đối soát so từng dòng với sổ của ta:

```mermaid
flowchart TB
  F[File quyết toán của cổng TT] --> M{So theo loại + merchant_ref}
  O[Đơn đã trả và lần hoàn<br/>trong ngày, theo sổ ta] --> M
  M -->|khớp số tiền và phí| OK[khớp]
  M -->|họ có, ta có đơn nhưng chưa ghi sổ| X1[Thiếu trong sổ ta]
  M -->|họ có, ta không biết đơn nào| X2[Giao dịch lạ ở cổng TT]
  M -->|ta có, họ không có| X3[Thiếu ở cổng TT]
  M -->|số tiền khác| X4[Lệch số tiền]
  M -->|phí khác 1,5%| X5[Lệch phí]
  OK -->|chỉ khi không có vấn đề nào| PO[Ghi nhận tiền về ngân hàng<br/>ref payout:ngày]
```

Tab Đối soát có ba nút cài lỗi vào file kế tiếp: bỏ sót một dòng, sai số tiền một dòng (+1.000 ₫), thêm một giao dịch không rõ của ai. Cả ba đều bị bắt (mục 10). Tiền chỉ được ghi nhận về ngân hàng khi khớp hết, và chỉ một lần mỗi ngày.

Đối soát ở đây chỉ phát hiện; người vận hành xử lý từng dòng. Bản thật còn cần một hàng việc cho bộ phận tài chính và cách đánh dấu đã xử lý.

## 10. Số đo khi chạy

Chạy trực tiếp (không Docker): PostgreSQL 16, cổng thanh toán Go, hai bản API Python sau nginx, 16 luồng bắn cùng lúc. Mỗi lần trả gồm: tạo đơn, gửi lại cùng khóa (giả lập bấm hai lần), rồi trả trên trang của cổng TT.

**Không có lỗi, 300 lần trả (80% thành công), rồi hoàn 10% số đơn đã trả:**

| | |
|---|---|
| Tốc độ | 117–123 lần trả/giây |
| Tạo đơn (gồm gọi cổng TT) | p50 khoảng 70 ms, p99 khoảng 117 ms |
| Kết quả | 214 đã trả, 23 đã hoàn, 63 bị từ chối |
| Cùng khóa trả về cùng đơn | 300/300 |
| Sổ cái | Nợ = Có = 387.352.900 ₫; ví khớp sổ |
| Đối soát | 260 dòng, khớp 260, ghi nhận 176.102.900 ₫ về ngân hàng; "Cổng TT còn giữ" về đúng 0 |

**Bật mức nặng, 300 lần trả:** 30% lần tạo phiên bị 503, 30% webhook bị mất, 30% gửi hai lần, lần gửi đầu của mọi webhook thất bại, trễ 200 ms.

| Thời điểm | Đã trả | Thất bại | Còn chờ | Biết qua webhook | Biết do tự hỏi |
|---|---:|---:|---:|---:|---:|
| ngay sau khi bắn | 125 | 26 | 130 (+19 chưa có phiên) | 151 | 0 |
| sau 30 giây | 142 | 31 | 127 | 151 | 22 |
| sau 60 giây | 178 | 37 | 85 | 151 | 64 |

- Cổng TT đếm 123 lần trả 503; vòng lặp nền thử lại với thời gian chờ tăng dần, và mọi đơn đều có phiên.
- 64 webhook bị mất, đúng 64 kết quả được tìm lại bằng cách tự hỏi.
- 46 webhook bị gửi hai lần, cộng 197 lần gửi lại sau lỗi: inbox chỉ có 151 sự kiện, không đơn nào bị ghi sổ hai lần.
- 85 đơn còn chờ là những người mua chưa bao giờ trả: lúc bắn, phiên của họ chưa tạo được (503), nên lab không mở trang thanh toán cho họ. Đó là đúng; bản thật sẽ cho phiên hết hạn.
- Mọi kiểm tra của lab đều đạt: Nợ = Có, không ghi sổ trùng, mọi đơn đã trả đều có bút toán, ví khớp sổ.

**Đối soát với file có lỗi cài sẵn** (200 lần trả, 181 dòng): bỏ sót một dòng → 1 "Thiếu ở cổng TT"; sai số tiền → 1 "Lệch số tiền" (ta 1.165.000, họ 1.166.000); giao dịch lạ → 1 "Giao dịch lạ ở cổng TT". Cả ba lần đều không ghi nhận tiền về. Lần chạy sạch kế tiếp khớp 181/181 và ghi nhận 118.280.275 ₫; chạy thêm lần nữa không ghi nhận lần hai.

Thử phá sổ cái trực tiếp bằng SQL: `UPDATE ledger_entries ...` bị từ chối ("sổ cái chỉ được ghi thêm"); một giao dịch chỉ có dòng Nợ 5 ₫ bị hủy lúc commit ("unbalanced: debit 5 credit 0").

## 11. Kubernetes

```bash
kind create cluster
docker compose build
kind load docker-image sd-v2-ch11-api:latest sd-v2-ch11-web:latest sd-v2-ch11-psp:latest
kubectl apply -k .
# giao diện: http://<node-ip>:30311  (cổng thanh toán giả đặt sẵn địa chỉ localhost:30311 để chuyển trình duyệt về)
```

```mermaid
flowchart TB
  subgraph ns[namespace sd-v2-ch11]
    WEB[Deployment web<br/>NodePort 30311] --> API[Deployment api<br/>2–8 bản, HPA]
    WEB -->|/psp/pay/| PSP[Deployment psp<br/>1 bản, giữ phiên trong RAM]
    API --> PSP
    PSP -->|webhook| API
    API --> PG[(StatefulSet postgres<br/>PVC 2Gi)]
    SEC[Secret congtra<br/>khóa API, bí mật webhook] -.-> API & PSP
  end
```

- API không giữ trạng thái; vòng lặp nền chạy trong mọi bản, và `SKIP LOCKED` chia việc giữa chúng. Không cần một "leader".
- Cổng thanh toán giả giữ phiên trong RAM nên chỉ chạy một bản; khởi động lại là mất phiên (chấp nhận được cho đồ giả).

## 12. Bài thực hành

1. **Bấm hai lần.** Trong DevTools, chép lệnh `fetch` tạo đơn rồi chạy lại hai lần. Cùng id đơn. Đổi giỏ, giữ khóa: 409.
2. **API chết giữa chừng.** Đặt "Tạo phiên bị lỗi 503" = 80%, thanh toán một giỏ. Tab Đơn hàng hiện "đang chờ cổng thanh toán", rồi tự sang "chờ người mua trả". Đếm số lần thử trong cột `create_tries`.
3. **Mất webhook.** Đặt "Webhook bị mất" = 100%, trả một đơn. Đơn đứng ở "chờ người mua trả" khoảng 30 giây rồi tự thành "đã trả"; dòng sự kiện ghi "tự hỏi lại".
4. **Webhook đến hai lần.** Đặt "gửi hai lần" = 100%. Đếm dòng trong bảng sự kiện của đơn (một) và trong log của cổng TT (hai).
5. **Thứ tự lộn xộn.** Đọc `payments.move`. Nếu `payment.failed` đến sau `payment.succeeded` thì sao? Viết một test.
6. **Thử sửa sổ.** Chạy `UPDATE ledger_entries SET debit = debit + 1 WHERE id = 1;` trong psql. Rồi thử chèn một giao dịch lệch.
7. **Hoàn lẻ.** Hoàn 1 ₫ cho một đơn hai người bán. Xem bút toán chia 1 ₫ thế nào, và vì sao tổng vẫn đúng.
8. **Đối soát.** Cài từng loại lỗi, chạy đối soát. Rồi tự sửa một đơn trong database để tạo "Thiếu trong sổ ta".
9. **Hết hạn phiên.** Đề xuất cách cho đơn `pending` quá 30 phút thành `failed` mà không sai khi người mua trả ở giây cuối.

## 13. Phát triển không dùng Docker

```bash
# PostgreSQL chạy sẵn, có database congtra
cd psp && PSP_PUBLIC_URL=http://localhost:5173/psp go run .                 # :9000
cd api && pip install -r requirements.txt && \
  DATABASE_URL=postgresql://postgres@127.0.0.1:5432/congtra \
  PUBLIC_URL=http://localhost:5173 WEBHOOK_URL=http://127.0.0.1:8080/api/psp/webhook \
  uvicorn app.main:app --port 8080
cd web && npm install && npm run dev      # :5173, chuyển /api và /psp sẵn
cd api && pytest -q                       # 3 test; cd psp && go test ./... (3 test)
```

## 14. Đã kiểm tra những gì

- Chạy trực tiếp: PostgreSQL 16, cổng thanh toán Go, hai bản API sau nginx 1.24, giao diện build ra. Smoke test **11/11**, gồm cả webhook bị mất được tìm lại bằng cách tự hỏi.
- `go test`: 3 test (chống trùng theo `merchant_ref`, chữ ký và gửi lại webhook, không hoàn quá số đã trả). `pytest`: 3 test (chia tiền cộng đúng, chữ ký và chống phát lại).
- Hai lượt 300 lần trả (không lỗi và mức nặng) và đối soát với ba loại lỗi cài sẵn, số đo ở mục 10.
- Manifest Kubernetes qua kiểm tra schema 1.33; `docker compose config` hợp lệ.

**Chưa kiểm tra:** build image Docker và `docker compose up` (sandbox không tải được image từ Docker Hub), chạy trên cụm Kubernetes thật, và mở giao diện bằng trình duyệt thật (trang thanh toán và chuyển hướng đã thử bằng `curl`).

## 15. Giới hạn cố ý

- Không có thẻ, ví hay ngân hàng thật; không có 3-D Secure; không lưu bất kỳ dữ liệu thẻ nào.
- Không đăng nhập: ai mở được trang cũng hoàn tiền được. Bản thật cần phân quyền rõ (người mua, người bán, tài chính).
- Phiên không hết hạn (xem bài thực hành 9). Người bán chưa rút tiền ra được; ví chỉ là số dư.
- Đối soát theo ngày UTC và dùng thời điểm API nhận webhook. Một lần trả sát nửa đêm có thể rơi sang ngày khác với file của cổng TT.
- Chỉ một loại tiền (VND, không có phần lẻ), nên mọi số tiền là số nguyên. Với USD hay EUR, hãy lưu theo đơn vị nhỏ nhất (cent).

## 16. Câu hỏi tự kiểm tra

1. Vì sao lưu đơn **trước** khi gọi cổng thanh toán, chứ không phải sau?
2. Một webhook đến khi bảng `outbox` có dòng nhưng vòng lặp nền đang tắt. Tiền có mất không? Khi nào sổ được ghi?
3. Bỏ khóa chính của `inbox` thì điều gì có thể xảy ra, dù `ledger_txns.ref` vẫn duy nhất?
4. Vì sao sổ cái chỉ được ghi thêm? Nếu ghi nhầm số tiền thì sửa thế nào?
5. Cổng thanh toán báo thu 1.166.000 ₫ còn ta ghi 1.165.000 ₫. Bạn điều tra từ đâu, và có nên tự sửa sổ cho khớp không?
6. Sàn mở thêm cổng thanh toán thứ hai. Những bảng và bước nào phải đổi?
