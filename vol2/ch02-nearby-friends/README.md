# Chương 2 · Bạn bè ở gần ("Gần Nhau")

> Tập 2, chương 2. Code, giải thích và sơ đồ ở đây đều do repo này tự viết; không chép nội dung sách.
> Xem sơ đồ phóng to được: mở [`diagrams.html`](./diagrams.html) trong trình duyệt.

"Gần Nhau" là một ứng dụng nhỏ: bạn chọn một người dùng mẫu, đặt vị trí của mình trên một màn hình radar, và thấy ngay những người bạn đang ở trong bán kính (mặc định 5 km). Khi bạn bè di chuyển, chấm của họ trên radar dịch theo trong vài mili giây. Ba trăm "người dùng giả" do bộ mô phỏng điều khiển đi lại quanh Hà Nội để màn hình luôn có chuyển động.

## 1. Bài toán

Khác với chương trước (địa điểm gần), ở đây **cả hai phía đều di chuyển**. Một quán cà phê đứng yên nên có thể dựng chỉ mục và đọc nhiều lần. Một người bạn thì đổi vị trí vài giây một lần, nên dữ liệu "ai đang ở đâu" gần như chỉ có ý nghĩa trong vài phút.

Yêu cầu của bản mẫu:

- Mỗi người chỉ thấy **bạn bè của mình**, không thấy người lạ.
- Cập nhật **gần như tức thì**: khi bạn bè trong bán kính di chuyển, màn hình đổi trong khoảng một giây.
- Khi bạn bè ra khỏi bán kính, họ biến khỏi danh sách (tin `gone`).
- Vị trí cũ hơn 10 phút coi như hết hạn (người đó đã tắt app).
- Lưu lịch sử vị trí để vẽ lại đường đi, nhưng việc ghi lịch sử **không được làm chậm** đường cập nhật trực tiếp.
- Thêm số máy chủ WebSocket khi số người kết nối tăng, và khởi động lại một máy mà người dùng chỉ thấy kết nối lại trong vài giây.

## 2. Ước lượng nhanh

Giả sử 100 triệu người dùng hằng ngày, 10% bật tính năng cùng lúc, mỗi người gửi vị trí 30 giây một lần, trung bình 400 bạn và khoảng 10% số bạn đang trực tuyến:

| Đại lượng | Cách tính | Kết quả |
|---|---|---|
| Người đang kết nối | 100 triệu × 10% | 10 triệu kết nối WebSocket |
| Tin vị trí gửi lên | 10 triệu ÷ 30 s | ~334 nghìn tin/giây |
| Số bạn trực tuyến của mỗi người | 400 × 10% | ~40 |
| Tin đẩy xuống (trước khi lọc khoảng cách) | 334 nghìn × 40 | ~13 triệu tin/giây |
| Máy chủ WebSocket (giả sử 100 nghìn kết nối mỗi máy) | 10 triệu ÷ 100 nghìn | ~100 máy |

Con số đáng chú ý là dòng thứ tư: **mỗi tin gửi lên nhân ra hàng chục tin phải chuyển nội bộ**. Vì vậy phần khó nhất không phải lưu trữ mà là **định tuyến tin nhắn** giữa các máy: ai đang giữ kết nối của người nào, và làm sao chuyển tin tới đúng máy đó.

Lưu trữ thì nhỏ: vị trí hiện tại chỉ cần một khoá Redis cho mỗi người (khoảng 100 byte), 10 triệu người là ~1 GB.

## 3. Kiến trúc

```mermaid
flowchart LR
  U[Trình duyệt<br/>React radar] -->|HTTP /api| W[nginx web]
  U <-->|WebSocket /ws| W
  W -->|/api| API[API FastAPI<br/>x2]
  W -->|/ws, giữ kết nối lâu| GW1[Gateway WS 1]
  W --> GW2[Gateway WS 2]
  GW1 <-->|PUBLISH / SUBSCRIBE| PS1[(Redis pub/sub<br/>shard 1)]
  GW1 <--> PS2[(Redis pub/sub<br/>shard 2)]
  GW2 <--> PS1
  GW2 <--> PS2
  GW1 -->|pos:uid, loc:history| R[(Redis chính<br/>vị trí + stream)]
  GW2 --> R
  GW1 -->|danh sách bạn| API
  GW2 --> API
  API --> DB[(PostgreSQL<br/>người dùng, bạn bè, lịch sử)]
  H[Worker lịch sử] -->|đọc stream| R
  H -->|COPY theo lô| DB
  SIM[Bộ mô phỏng<br/>300 người] <-->|WebSocket| W
```

| Thành phần | Công nghệ | Việc làm |
|---|---|---|
| web | React + Vite, phục vụ bằng nginx | Radar vẽ bằng canvas, chọn người, thêm/bớt bạn. nginx chuyển `/api` sang API và nâng cấp `/ws` thành WebSocket |
| gateway | Node.js 22 + TypeScript, thư viện `ws`, `ioredis` | Giữ kết nối WebSocket, nhận vị trí, đăng ký kênh của bạn bè, lọc theo khoảng cách rồi đẩy tin xuống |
| pubsub-1, pubsub-2 | Redis 7 | Hai shard pub/sub, chia kênh bằng băm nhất quán (giống chương 5 tập 1) |
| redis | Redis 7 | Vị trí mới nhất `pos:{id}` có TTL 10 phút, stream `loc:history` |
| api | Python FastAPI | Đăng nhập (ký token), danh sách bạn, tìm người, thêm/bớt bạn, lịch sử |
| history | Python, cùng image với api | Đọc stream theo consumer group, ghi lô vào PostgreSQL, xoá bản ghi quá 7 ngày |
| db | PostgreSQL 17 | Người dùng, quan hệ bạn bè, lịch sử vị trí |
| sim | Node.js, cùng image với gateway | 300 người dùng giả, mỗi người một kết nối WebSocket thật |

Vì sao gateway dùng Node.js? Việc của nó gần như chỉ là chờ mạng: giữ nhiều socket, chuyển chuỗi JSON từ chỗ này sang chỗ kia. Vòng lặp sự kiện một luồng của Node xử lý kiểu việc này rất gọn, và code TypeScript dễ đọc cho người mới học. Phần nghiệp vụ "ít thay đổi" (bạn bè, lịch sử) nằm ở Python để tách rõ hai loại tải.

## 4. Kết nối và chuẩn bị

Khi bạn mở radar, trình duyệt gọi `POST /api/login` để lấy token đã ký (HMAC-SHA256, hết hạn sau 24 giờ), rồi mở `ws://.../ws?token=...`. Gateway kiểm tra chữ ký ngay lúc nâng cấp kết nối. Token sai thì trả `401` và đóng socket, không tốn thêm tài nguyên.

```mermaid
sequenceDiagram
  participant B as Trình duyệt
  participant N as nginx
  participant G as Gateway
  participant A as API
  participant P as Redis pub/sub
  participant R as Redis chính
  B->>A: POST /api/login {user_id}
  A-->>B: token đã ký
  B->>N: GET /ws?token=... (Upgrade)
  N->>G: chuyển tiếp, giữ kết nối
  G->>G: kiểm tra chữ ký token
  G->>A: GET /internal/friends/{id} (kèm mã bí mật nội bộ)
  A-->>G: danh sách id bạn bè
  G->>P: SUBSCRIBE loc:{bạn 1} loc:{bạn 2} ...
  G->>R: MGET pos:{bạn 1} pos:{bạn 2} ...
  G-->>B: hello, rồi nearby (bạn trong bán kính)
```

Hai chi tiết nhỏ nhưng quan trọng:

- **Đăng ký trước, đọc sau.** Gateway gọi `SUBSCRIBE` rồi mới `MGET` vị trí đã lưu. Nếu làm ngược lại, một cập nhật đến đúng lúc giữa hai bước sẽ bị lỡ. Theo thứ tự này, tệ nhất là thấy một cập nhật hai lần, vô hại.
- **Tin đến trong lúc đang chuẩn bị phải chờ.** Trình duyệt có thể gửi vị trí ngay khi socket mở, trước khi gateway tải xong danh sách bạn. Mỗi kết nối có một promise `ready`; mọi tin đến sớm đều `await ready` rồi mới xử lý.

API nội bộ `/internal/friends/{id}` yêu cầu header bí mật và **không** được nginx công khai ra ngoài; smoke test kiểm tra điều này.

## 5. Một lần di chuyển đi qua hệ thống

```mermaid
sequenceDiagram
  participant A as Trình duyệt của An (gateway 1)
  participant G1 as Gateway 1
  participant R as Redis chính
  participant P as Shard sở hữu kênh loc:An
  participant G2 as Gateway 2
  participant B as Trình duyệt của Bình (gateway 2)
  A->>G1: {t: loc, lat, lng}
  G1->>G1: quá 1 tin mỗi giây thì bỏ
  par cùng lúc
    G1->>R: SET pos:An EX 600
    G1->>R: XADD loc:history
    G1->>P: PUBLISH loc:An
  end
  G1-->>A: nearby (danh sách của chính An)
  P-->>G2: tin trên kênh loc:An
  G2->>G2: tính khoảng cách tới Bình
  alt trong bán kính
    G2-->>B: friend {id: An, d: 152}
  else vừa ra khỏi bán kính
    G2-->>B: gone {id: An}
  else vẫn ở xa
    G2->>G2: chỉ ghi nhớ, không gửi
  end
```

Mỗi người có đúng một kênh `loc:{id}`. Người gửi chỉ cần **publish một lần**, không cần biết bạn bè của mình đang ở gateway nào. Gateway nào đang giữ ít nhất một người bạn của An thì đã đăng ký kênh `loc:An`, nên tự nhận được tin.

**Lọc khoảng cách nằm ở phía nhận**, vì chỉ gateway của Bình biết Bình đang ở đâu và bán kính Bình chọn là bao nhiêu. Cái giá là gateway nhận cả những tin của bạn ở xa rồi vứt đi. Trong bản mẫu, gateway 1 nhận khoảng 3.600 tin "trong bán kính" trên 22.700 tin vị trí, tức phần lớn tin bị lọc bỏ ngay tại chỗ, không đi xuống trình duyệt.

Mỗi gateway giữ một bộ đếm tham chiếu cho từng kênh: hai người trên cùng một gateway cùng là bạn của An thì gateway chỉ đăng ký `loc:An` **một lần**, và chỉ huỷ khi người cuối cùng cần kênh đó ngắt kết nối.

## 6. Chia shard pub/sub bằng băm nhất quán

Một máy Redis pub/sub có giới hạn về băng thông và CPU. Bản mẫu chạy hai shard; gateway dùng vòng băm (100 nút ảo cho mỗi shard, băm MD5) để quyết định kênh nào thuộc shard nào. Mọi gateway có cùng danh sách shard nên luôn đồng ý với nhau mà không cần trao đổi.

```mermaid
flowchart TB
  subgraph Vòng băm
    direction LR
    K1[loc:7] -->|đi theo chiều kim đồng hồ| S1((shard 1))
    K2[loc:8] --> S2((shard 2))
    K3[loc:42] --> S1
    K4[loc:1337] --> S2
  end
  G1[Gateway 1] -.mỗi shard một kết nối PUBLISH và một kết nối SUBSCRIBE.-> S1
  G1 -.-> S2
  G2[Gateway 2] -.-> S1
  G2 -.-> S2
```

Số đo thật với 300 người mô phỏng: gateway 1 đăng ký **3.278 kênh**, chia **1.743 / 1.535** cho hai shard. Unit test kiểm tra rằng khi thêm shard thứ ba, chỉ khoảng một phần ba số kênh đổi chủ, và mọi kênh đổi chủ đều chuyển sang **shard mới**, không xáo trộn giữa hai shard cũ.

Thêm shard trong thực tế vẫn cần cẩn thận: trong lúc các gateway chưa cùng nhận danh sách mới, một bên publish lên shard mới còn bên kia đăng ký ở shard cũ. Cách an toàn là cho gateway đăng ký ở **cả hai** shard trong thời gian chuyển, rồi mới bỏ shard cũ. Bản mẫu không làm phần này (xem mục 16).

## 7. Hai lỗi thật gặp khi làm bản mẫu

Hai lỗi dưới đây chỉ lộ ra khi chạy nhiều lần với hai gateway; ghi lại vì đó đúng là kiểu lỗi hay gặp với hệ thống giữ kết nối lâu.

**Mất đăng ký khi kết nối pub/sub về 0 kênh.** Khi người cuối cùng trên gateway 2 ngắt, gateway gửi `UNSUBSCRIBE` làm kết nối không còn kênh nào. Nếu ngay sau đó có người mới vào và gateway gửi `SUBSCRIBE`, thư viện client đôi khi không gửi lại lệnh đó: sổ sách của gateway ghi "đã đăng ký" nhưng Redis thì không. Kiểm tra bằng `CLIENT LIST` thấy kết nối của gateway 2 có `sub=0` trong khi đang có người dùng. Cách sửa: mỗi kết nối luôn giữ một kênh "neo" `gw:anchor` không ai publish, và các lệnh đăng ký/huỷ trên một kết nối chạy lần lượt qua một hàng đợi.

**Heartbeat cắt mọi kết nối mỗi 30 giây.** Gateway ping từng socket 30 giây một lần và cắt socket không trả lời. Nhưng khi dùng `ws` ở chế độ `noServer`, thư viện **không** tự phát sự kiện `connection`, nên socket mới không bao giờ được đánh dấu "còn sống" và bị cắt ở lần ping đầu. Dấu hiệu: bộ mô phỏng kết nối lại 300 lần mỗi 30 giây. Cách sửa: tự `wss.emit("connection", ...)` sau khi nâng cấp. Sau khi sửa, trong 70 giây số lần kết nối đứng yên ở 300.

## 8. Thêm và bớt bạn khi đang trực tuyến

```mermaid
sequenceDiagram
  participant U as An
  participant A as API
  participant DB as PostgreSQL
  participant E as Redis (kênh friends:changed)
  participant G as Mọi gateway
  U->>A: POST /api/me/friends/42
  A->>DB: INSERT friendships (a, b) ON CONFLICT DO NOTHING
  A->>E: PUBLISH friends:changed {a: An, b: 42}
  E-->>G: tin thay đổi
  G->>G: gateway nào đang giữ An hoặc 42?
  G->>A: tải lại danh sách bạn của người đó
  G->>G: đăng ký kênh mới, huỷ kênh cũ
  G-->>U: nearby mới
```

Quan hệ bạn bè được lưu một dòng duy nhất với `a < b`, nên "An là bạn của Bình" và "Bình là bạn của An" không thể lệch nhau. Gateway không tự sửa danh sách theo nội dung tin, mà luôn tải lại từ API, để nguồn sự thật chỉ có một.

## 9. Lịch sử vị trí: tách đường nóng và đường lạnh

```mermaid
flowchart LR
  G[Gateway] -->|XADD, không chờ DB| S[(Stream loc:history<br/>giới hạn độ dài)]
  S -->|XREADGROUP theo lô 2000| H[Worker lịch sử]
  H -->|COPY| T[(location_history)]
  H -->|XACK + XDEL| S
  H -->|10 phút một lần| D[Xoá bản ghi quá 7 ngày]
```

Gateway chỉ thêm vào stream Redis, việc tốn chưa đến một mili giây. Worker đọc theo **consumer group**: nếu worker chết giữa chừng, các tin đã đọc nhưng chưa `XACK` vẫn nằm trong danh sách chờ và được đọc lại khi worker khởi động. Ghi bằng `COPY` theo lô thay vì từng `INSERT`.

Số đo: sau khoảng 40 phút chạy với 300 người mô phỏng, bảng có **131.113 dòng, 13 MB** cả chỉ mục, và độ trễ của worker luôn bằng 0.

## 10. Số đo thật

Đo trên máy chạy thử, không dùng Docker (xem mục 15), với 300 người mô phỏng gửi vị trí 3 giây một lần:

| Đo gì | Kết quả |
|---|---|
| An ở gateway 1 di chuyển, Bình ở gateway 2 nhận tin `friend` (30 lần) | p50 **1,6 ms**, p90 4,8 ms, lớn nhất 8,8 ms |
| Gửi vị trí, nhận lại `nearby` của chính mình qua nginx (12 lần) | 1–5 ms |
| Bộ nhớ gateway giữ 300 kết nối, 3.278 kênh | 121 MB |
| Bộ nhớ gateway không có kết nối nào | 79 MB |
| Kết nối lại sau khi sửa heartbeat, trong 70 giây | 0 |
| Smoke test và kiểm tra WebSocket chạy 15 lần liên tiếp | 15/15 đạt |

Độ trễ thấp vì mọi thứ chạy trên một máy. Qua mạng thật, mỗi chặng (trình duyệt → gateway → Redis → gateway → trình duyệt) cộng thêm thời gian truyền, nhưng thiết kế không có bước nào phải chờ cơ sở dữ liệu.

## 11. Mô hình dữ liệu

```mermaid
erDiagram
  users ||--o{ friendships : "a hoặc b"
  users ||--o{ location_history : "có"
  users {
    bigint id PK
    text name
    float home_lat "khu vực sinh sống, dùng khi tạo dữ liệu mẫu"
    float home_lng
  }
  friendships {
    bigint a PK "a nhỏ hơn b"
    bigint b PK
    timestamptz since
  }
  location_history {
    bigint user_id "chỉ mục (user_id, at giảm dần)"
    float lat
    float lng
    timestamptz at
  }
```

Trong Redis:

| Khoá | Kiểu | Ý nghĩa |
|---|---|---|
| `pos:{id}` | chuỗi JSON, TTL 600 s | Vị trí mới nhất. Hết hạn nghĩa là người đó đã ngừng gửi |
| `loc:history` | stream | Hàng đợi ghi lịch sử |
| `loc:{id}` | kênh pub/sub (ở shard) | Tin di chuyển của một người |
| `friends:changed` | kênh pub/sub | Thông báo quan hệ bạn bè vừa đổi |

Dữ liệu mẫu: 5.000 người với tên tiếng Việt, 45.579 quan hệ bạn bè. Người 1 đến 20 là người bạn chọn trên giao diện; mỗi người có khoảng 60 bạn trong số người 21 đến 820, và bộ mô phỏng điều khiển người 21 trở đi.

## 12. Trên Kubernetes

```mermaid
flowchart TB
  I[Ingress gannhau.localtest.me<br/>timeout 3600 s cho WebSocket] --> WEB[web x2]
  WEB --> API[api x2]
  WEB --> GW[gateway x3 đến x20<br/>HPA theo CPU 60%]
  GW --> PS[StatefulSet pubsub x2<br/>pubsub-0.pubsub, pubsub-1.pubsub]
  GW --> R[(redis)]
  API --> PG[(postgres StatefulSet)]
  HIS[history x1] --> R
  HIS --> PG
  SIM[sim x1] --> GW
```

Những điểm riêng cho WebSocket:

- **Shard pub/sub là StatefulSet với service headless**, nên mỗi shard có tên cố định `pubsub-0.pubsub`, `pubsub-1.pubsub`. Vòng băm dựa trên địa chỉ shard; nếu dùng một service cân bằng tải thông thường thì mỗi lệnh có thể rơi vào một shard khác nhau và tin bị lạc.
- **Thu nhỏ chậm.** Mỗi lần xoá một pod gateway, hàng nghìn người phải kết nối lại cùng lúc. HPA chỉ bớt tối đa một pod mỗi 2 phút, và chỉ khi tải đã thấp suốt 10 phút.
- **Cập nhật cuốn chiếu với `maxUnavailable: 0`** và `preStop` chờ 5 giây để pod rời khỏi danh sách endpoint trước khi đóng socket. Khi nhận SIGTERM, gateway đóng mọi socket với mã `1001` ("đang khởi động lại"). Trình duyệt kết nối lại sau một khoảng chờ tăng dần (0,5 s, 1 s, 2 s... tối đa 15 s) nhân với một hệ số ngẫu nhiên, để hàng nghìn người không dồn vào cùng một lúc.

## 13. Cấu trúc thư mục

```
ch02-nearby-friends/
├── docker-compose.yml
├── kustomization.yaml
├── k8s/                 namespace, dữ liệu (postgres, redis, pubsub), ứng dụng
├── gateway/             Node.js + TypeScript
│   └── src/
│       ├── main.ts      WebSocket, xử lý vị trí, đẩy tin
│       ├── pubsub.ts    chia shard, đếm tham chiếu kênh
│       ├── ring.ts      vòng băm nhất quán
│       ├── geo.ts       khoảng cách haversine
│       ├── token.ts     token ký HMAC
│       └── sim.ts       bộ mô phỏng 300 người
├── api/                 Python FastAPI + worker lịch sử
│   └── app/             api.py, db.py, history.py, seed.py, token.py
├── web/                 React + Vite, nginx template
└── scripts/
    ├── smoke-test.sh
    └── ws-check.mjs     kiểm tra WebSocket giữa hai gateway
```

## 14. Chạy bằng Docker

```bash
docker compose up --build -d
./scripts/smoke-test.sh          # mặc định BASE=http://localhost:3000
```

Mở http://localhost:3000, chọn một người, bấm lên radar để đặt vị trí. Bấm "Đi dạo" để vị trí tự di chuyển, hoặc tìm tên một người để kết bạn.

## 15. Chạy trên Kubernetes (kind)

```bash
kind create cluster --name gannhau
for i in api gateway web; do docker build -t sd-v2-ch02-$i:dev ./$i && kind load docker-image sd-v2-ch02-$i:dev --name gannhau; done
kubectl apply -k .
kubectl -n sd-v2-ch02 get pods -w
kubectl -n sd-v2-ch02 port-forward svc/web 3000:80
```

Nếu cụm có ingress-nginx, mở http://gannhau.localtest.me thay cho port-forward.

## 16. Bài thực hành

1. **Hai tab, hai gateway.** Mở hai tab, chọn hai người là bạn của nhau. Ô thông tin trên giao diện cho biết mỗi tab đang ở gateway nào. Di chuyển ở tab này, xem tab kia nhận tin.
2. **Xem kênh chia shard.** `docker compose exec pubsub-1 redis-cli pubsub numsub loc:7` rồi thử với shard 2. Chỉ một shard có người đăng ký.
3. **Tắt một gateway.** `docker stop sd-v2-ch02-gateway-1`. Trình duyệt kết nối lại vào gateway còn lại sau vài giây. Bật lại và xem số kết nối ở `/stats` của từng gateway.
4. **Gửi quá nhanh.** Chép `scripts/ws-check.mjs` thành một script nhỏ gửi 10 tin vị trí liên tiếp không nghỉ. Bộ đếm `dropped_rate` ở `/stats` của gateway tăng 9; chỉ tin đầu được xử lý.
5. **Vị trí hết hạn.** Đặt `LOC_TTL_S=30` cho gateway, chọn người, đặt vị trí rồi đóng tab. Sau 30 giây, người đó biến khỏi danh sách của bạn bè ở lần cập nhật kế tiếp.
6. **Worker lịch sử chết.** `docker compose stop history`, đi dạo một lúc, xem `XLEN loc:history` tăng. Bật lại và xem nó giảm về gần 0.
7. **Kết bạn trực tiếp.** Từ người 1, tìm và kết bạn với một người đang hiện trên radar của người khác. Không cần tải lại trang, người mới xuất hiện ngay.
8. **Tái hiện lỗi heartbeat.** Bỏ dòng `wss.emit("connection", ...)` trong `main.ts`, build lại, rồi xem `connects` ở `/stats` tăng thêm 300 mỗi 30 giây.
9. **Đo độ trễ.** Sửa `ws-check.mjs` để ghi thời điểm gửi và nhận, chạy 30 lần, so sánh khi hai người cùng gateway và khác gateway.

## 17. Phát triển không dùng Docker

Cần Node 22, Python 3.12, PostgreSQL và ba tiến trình Redis (một chính, hai pub/sub):

```bash
# API và worker
cd api && python -m venv .venv && . .venv/bin/activate && pip install -r requirements.txt
DATABASE_URL=postgresql://... REDIS_URL=redis://localhost:6379/0 uvicorn app.api:app --port 8000
python -m app.history

# Gateway (chạy hai bản với PORT khác nhau)
cd gateway && npm install && npm run build && npm test
PORT=8080 REDIS_URL=redis://localhost:6379/0 PUBSUB_URLS=redis://localhost:6380/0,redis://localhost:6381/0 API_URL=http://localhost:8000 node dist/main.js

# Giao diện
cd web && npm install && npm run dev
```

## 18. Giới hạn cố ý

- **Không xử lý đổi số shard khi đang chạy.** Đổi `PUBSUB_URLS` cần khởi động lại mọi gateway cùng lúc (xem mục 6).
- **Pub/sub của Redis không lưu tin.** Gateway mất kết nối với shard trong vài giây thì lỡ các tin trong khoảng đó. Ở đây chấp nhận được, vì tin vị trí kế tiếp đến sau vài giây.
- **Không có vị trí "chỉ cho bạn thân" hay chế độ ẩn.** Bất kỳ bạn nào cũng thấy nhau.
- **Token tự ký, không có tài khoản thật.** Chọn người mẫu là đăng nhập.
- **Lọc khoảng cách ở phía nhận** nên gateway nhận cả tin của bạn ở xa. Với người có hàng nghìn bạn, nên chia kênh theo ô địa lý (ví dụ geohash) thay vì theo người.
- Docker image, compose và Kubernetes chưa chạy thử thật; các thành phần đã chạy trực tiếp trên máy (xem mục 10).

## 19. Câu hỏi tự kiểm tra

1. Vì sao mỗi người có một kênh riêng mà không phải mỗi gateway một kênh? Mỗi cách tốn gì khi số bạn trung bình là 400?
2. Gateway đăng ký kênh trước rồi mới đọc vị trí đã lưu. Điều gì xảy ra nếu đảo thứ tự?
3. Shard pub/sub chạy sau một service cân bằng tải bình thường thì hỏng ở đâu?
4. Vì sao HPA của gateway được đặt thu nhỏ chậm hơn nhiều so với phóng to?
5. Worker lịch sử chết giữa chừng sau khi đọc nhưng trước khi `XACK`. Dữ liệu có mất không, có bị ghi trùng không?
6. Một người có 5.000 bạn và 3.000 người trong số đó cùng ở một thành phố. Tải trên gateway của họ thay đổi thế nào, và bạn sẽ đổi thiết kế ra sao?
7. TTL 10 phút của `pos:{id}` vừa dài vừa ngắn ở điểm nào?
