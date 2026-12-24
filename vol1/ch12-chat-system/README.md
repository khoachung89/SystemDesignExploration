# Chương 12 · Hệ thống chat

> Tập 1, chương 12. Code, giải thích và sơ đồ ở đây đều do repo này tự viết; không chép nội dung sách.
> Xem sơ đồ phóng to được: mở [`diagrams.html`](./diagrams.html) trong trình duyệt.

## 1. Bài toán

Một app nhắn tin kiểu Messenger/Zalo thu nhỏ:

- **Chat 1-1 và chat nhóm**, tin tới người nhận gần như tức thì.
- **Không mất tin, không trùng tin**: mạng chập chờn thì client gửi lại, server phải nhận ra tin đã có.
- **Thứ tự rõ ràng** trong mỗi cuộc trò chuyện, và người mất kết nối quay lại phải lấy bù được đúng phần bị lỡ.
- **Online/offline**, **đang gõ…**, **đã xem**.
- Nhiều server chat chạy song song; tắt một server thì người dùng trên đó tự chuyển sang server khác.

Điểm khác với các chương trước: kết nối là **có trạng thái**. Một WebSocket gắn với đúng một server trong suốt thời gian sống của nó, nên phải giải quyết hai câu hỏi mà HTTP không có: *client nối tới server nào* và *tin gửi cho người đang ở server khác thì đi đường nào*.

## 2. Ước lượng nhanh

Giả sử 10 triệu người dùng hoạt động mỗi ngày, mỗi người gửi 40 tin, tin trung bình 100 byte.

| Đại lượng | Tính | Kết quả |
|---|---|---|
| Tin mỗi ngày | 10M × 40 | 400 triệu |
| QPS ghi trung bình | 400M / 86 400 | ~4 600 tin/s, giờ cao điểm ×3 ≈ 14 000 |
| Dung lượng tin mỗi ngày | 400M × 100 B | ~40 GB/ngày, ~15 TB/năm (chưa tính chỉ mục, bản sao) |
| Kết nối đồng thời | giả sử 20% online cùng lúc | 2 triệu WebSocket |
| Số server chat | 2M / ~50 000 kết nối mỗi máy | ~40 máy, thêm dư để một máy chết không sao |

Bài học: **số kết nối mở** quyết định số máy chat, không phải QPS. Một kết nối rảnh chỉ tốn vài KB bộ nhớ, nhưng phải giữ suốt.

## 3. Kiến trúc

```mermaid
flowchart LR
  B1["Trình duyệt An"] -->|"HTTP /api"| N["nginx (web)"]
  B2["Trình duyệt Bình"] -->|"HTTP /api"| N
  B1 -.->|"WebSocket /ws/chat-1"| N
  B2 -.->|"WebSocket /ws/chat-2"| N
  N -->|"/api: server nào cũng được"| C1["chat-1 (Rust)"]
  N -->|"/api"| C2["chat-2 (Rust)"]
  N -.->|"/ws/chat-1 → đúng chat-1"| C1
  N -.->|"/ws/chat-2 → đúng chat-2"| C2
  C1 <-->|"pub/sub u:&lt;uid&gt;, presence, seq"| R[("Redis")]
  C2 <--> R
  C1 -->|"lưu tin, thành viên, đã đọc"| P[("PostgreSQL")]
  C2 --> P
```

| Thành phần | Công nghệ | Vai trò |
|---|---|---|
| UI | React + Vite | Hai cửa sổ chat cạnh nhau, mỗi cửa sổ là một người dùng có WebSocket riêng |
| Cổng vào | nginx | Phục vụ UI; `/api` chia đều cho mọi server; `/ws/<id>` chuyển tới đúng server `<id>` |
| Server chat | Rust (axum, tokio) | Vừa là API HTTP (không trạng thái) vừa giữ WebSocket (có trạng thái) |
| Định tuyến tin giữa server | Redis pub/sub | Mỗi người dùng có một kênh `u:<uid>`; server nào đang giữ kết nối của người đó thì subscribe kênh đó |
| Trạng thái tạm | Redis | Số thứ tự tin (`seq:<conv>`), presence, danh sách server sống (discovery) |
| Lưu lâu dài | PostgreSQL 17 | Người dùng, cuộc trò chuyện, thành viên, tin nhắn, vị trí đã đọc |
| Công cụ thử | `loadgen` (Rust) | `check` (14 kiểm tra), `load` (đo độ trễ), `failover` (tắt server) |

Chọn Rust vì server chat là chỗ giữ hàng chục nghìn kết nối lâu dài: tokio cho mỗi kết nối vài KB bộ nhớ, không có GC dừng hình làm tin đến trễ.

## 4. Chọn server: discovery

```mermaid
sequenceDiagram
  participant B as Trình duyệt
  participant N as nginx
  participant S as server bất kỳ
  participant R as Redis
  participant C as chat-2
  B->>N: POST /api/login
  N->>S: (chia đều)
  S-->>B: token
  B->>N: GET /api/connect
  N->>S: (chia đều)
  S->>R: HGETALL servers (nhịp tim 2 s/lần)
  S->>R: GET assigned:* (đã chỉ bao nhiêu client trong 3 s qua)
  S-->>B: {server: "chat-2", ws_path: "/ws/chat-2"}
  B->>N: WebSocket /ws/chat-2?token=…
  N->>C: nâng cấp lên WebSocket
  C-->>B: {"t":"hello","server":"chat-2"}
```

- Mỗi server ghi nhịp tim vào hash `servers` mỗi 2 giây: số kết nối, số người, thời điểm. Server nào im quá 6 giây coi như chết.
- `/api/connect` chọn server **ít tải nhất**. Số kết nối trong nhịp tim có thể cũ tới 2 giây, nên nếu 300 client cùng hỏi một lúc thì tất cả sẽ được chỉ tới cùng một server. Để tránh, mỗi lần chỉ client tới server X ta tăng `assigned:X` (hết hạn sau 3 giây) và cộng vào tải. Đo thật: không có bước này, 200 client chia 160/40; có bước này, 300 client chia 147/153.
- Vì sao không để nginx tự chia WebSocket? Được, nhưng khi đó ta không chọn được theo tải thật, và client cũng không biết mình đang ở server nào để báo lỗi hay chuyển đi có chủ đích.

## 5. Gửi một tin

```mermaid
sequenceDiagram
  participant A as An (trên chat-1)
  participant C1 as chat-1
  participant R as Redis
  participant P as PostgreSQL
  participant C2 as chat-2
  participant B as Bình (trên chat-2)
  A->>C1: {"t":"send","conv":1,"cid":"a-123","text":"chào"}
  C1->>P: đã có (conv, An, cid) chưa?
  alt đã có: tin gửi lại
    C1-->>A: ack duplicate=true, seq cũ (không lưu thêm, không gửi lại)
  else tin mới
    C1->>R: INCR seq:1 → 42
    C1->>P: INSERT messages(1, 42, An, "chào", cid) ON CONFLICT DO NOTHING
    C1-->>A: ack seq=42
    C1->>R: PUBLISH u:2 {msg seq 42}
    C1->>R: PUBLISH u:1 {msg seq 42} (cho các tab khác của An)
    R-->>C2: (chat-2 đang subscribe u:2)
    C2-->>B: {"t":"msg","conv":1,"seq":42,…}
  end
```

Ba quyết định đáng chú ý:

1. **`cid` do client tạo** (client id của tin). Mạng rớt ngay sau khi gửi thì client không biết tin đã tới chưa, nên client giữ mọi tin trong hàng chờ (`web/src/outbox.ts`) cho tới khi có ack, và nối lại xong thì gửi lại với cùng `cid`. Ràng buộc `UNIQUE (conv_id, sender_id, client_id)` trong PostgreSQL đảm bảo chỉ lưu một lần; server trả ack `duplicate=true` kèm số thứ tự cũ.
2. **Số thứ tự theo từng cuộc trò chuyện** (`seq`), không dùng thời gian. Giờ trên các máy lệch nhau vài ms là đủ đảo thứ tự hai tin gửi sát nhau. `INCR` của Redis là nguyên tử nên hai server cùng nhận tin cho một cuộc trò chuyện vẫn ra 41, 42 không trùng. Khi Redis mất khoá `seq:<conv>` (khởi động lại), server lấy `max(seq)` trong PostgreSQL để đặt lại bằng `SET NX`.
3. **Lưu rồi mới phát**. Ack chỉ gửi sau khi tin đã nằm trong PostgreSQL, nên ack nghĩa là "tin sẽ không mất". Pub/sub của Redis thì *không* đảm bảo giao: người nhận đang mất mạng sẽ lỡ tin đó, và sẽ lấy bù theo `seq` (mục 6).

## 6. Mất kết nối và lấy bù

```mermaid
flowchart TD
  A["WebSocket đóng"] --> B{"mã đóng?"}
  B -->|"1012: server đang tắt"| C["hỏi lại /api/connect ngay"]
  B -->|"khác: mạng rớt"| D["chờ 0.3s, 0.6s, 1.2s… tối đa 5s, có ngẫu nhiên"]
  D --> C
  C --> E["mở WebSocket tới server mới"]
  E --> F["gửi lại mọi tin chưa có ack (cùng cid)"]
  F --> G["với mỗi cuộc trò chuyện đã mở: GET /api/messages?after=seq cuối"]
  G --> H["gộp theo seq, bỏ trùng"]
```

- Client nhớ `seq` lớn nhất đã thấy của mỗi cuộc trò chuyện. Nối lại xong, hỏi `after=<seq>` là đủ: chỉ là một lần quét khoảng trên khoá chính `(conv_id, seq)`.
- **Ngẫu nhiên trong thời gian chờ** để khi một server chết, hàng nghìn client của nó không cùng đập vào discovery trong một mili giây.
- **Tắt có báo trước**: khi nhận SIGTERM, server xoá mình khỏi `servers` (để discovery không chỉ ai tới nữa), rồi đóng mọi socket với mã 1012. Đo thật: 100 client, tắt chat-2, 52 client trên đó nối lại sang chat-1 trong khoảng 1 giây, tin kiểm tra sau đó tới đủ 100/100.
- Server chết đột ngột (kill -9) thì không có mã 1012: client thấy socket đóng bất thường và đi nhánh chờ lùi. Nhịp tim của server đó hết hạn sau 6 giây nên discovery thôi chỉ tới nó.

## 7. Online, đang gõ, đã xem

```mermaid
flowchart LR
  subgraph Presence
    P1["mở socket: HSET pconn:&lt;uid&gt; &lt;server&gt;:&lt;conn&gt;, TTL 30s"] --> P2["ping 10s/lần: gia hạn TTL"]
    P2 --> P3["đóng socket: HDEL; nếu hết kết nối → offline, ghi last_seen"]
    P3 --> P4["PUBLISH presence cho người cùng cuộc trò chuyện"]
  end
  subgraph Typing
    T1["client gửi typing (tối đa 1 lần/1.5s)"] --> T2["PUBLISH cho thành viên, không lưu"]
    T2 --> T3["phía nhận tự xoá sau 3s không thấy nữa"]
  end
  subgraph Read
    R1["client gửi read conv, seq"] --> R2["UPDATE members.last_read_seq = max(cũ, seq)"]
    R2 --> R3["PUBLISH read cho thành viên"]
  end
```

- **Presence** đếm theo *kết nối*, không theo người: An mở hai tab thì đóng một tab vẫn còn online. TTL 30 giây là lưới an toàn: server chết không kịp dọn thì khoá tự hết hạn.
- **Đang gõ** là tin rẻ nhất: không lưu, mất cũng không sao, nên chỉ cần pub/sub.
- **Đã xem** lưu một con số cho mỗi (thành viên, cuộc trò chuyện): `last_read_seq`. Số tin chưa đọc = `last_seq` của cuộc trò chuyện − `last_read_seq`, không cần đếm từng tin. Tin của mình hiện "đã xem: Bình" khi `last_read_seq` của Bình ≥ `seq` của tin.
- Không phát presence vào phòng thử tải 300 người: mỗi lần một người online sẽ phải gửi 299 tin, đó là lý do các app lớn tắt presence cho nhóm đông.

## 8. Tin đi qua nhiều server như thế nào

```mermaid
flowchart TB
  subgraph chat-1
    H1["hub: uid → các kết nối cục bộ"]
  end
  subgraph chat-2
    H2["hub: uid → các kết nối cục bộ"]
  end
  R[("Redis pub/sub")]
  H1 -- "SUBSCRIBE u:1 (An có kết nối ở đây)" --> R
  H2 -- "SUBSCRIBE u:2 (Bình có kết nối ở đây)" --> R
  X["chat-1 nhận tin cho nhóm 1,2,3,4"] -- "PUBLISH u:1, u:2, u:3, u:4" --> R
  R -- "u:1" --> H1
  R -- "u:2" --> H2
```

- Kênh **theo người**, không theo cuộc trò chuyện. Một người ở 50 nhóm chỉ cần một subscription; server chỉ subscribe kênh của những người đang thực sự nối vào nó.
- Kết nối đầu tiên của một người trên server sẽ chờ Redis xác nhận đã subscribe xong rồi mới gửi `hello`, để tin đến ngay sau đó không bị lọt.
- Nhóm lớn thì một tin thành N lần publish. Với nhóm 300 người trong phòng thử tải, mỗi tin là 300 publish: đây là giới hạn của cách làm này. Nhóm rất lớn (kênh, broadcast) nên chuyển sang kênh theo nhóm, hoặc kéo tin (pull) như feed ở chương 11.
- Pub/sub của Redis không lưu tin: người không online thì không nhận gì, và đó là ý đồ. Nguồn sự thật là PostgreSQL; pub/sub chỉ là đường tắt cho người đang online. Khi cần đẩy thông báo cho người offline, đây là chỗ móc vào hệ thống thông báo ở chương 10.

## 9. Mô hình dữ liệu

```mermaid
erDiagram
  users ||--o{ members : "tham gia"
  conversations ||--o{ members : "có"
  conversations ||--o{ messages : "chứa"
  users ||--o{ messages : "gửi"
  users { bigint id PK
          text name
          text color }
  conversations { bigint id PK
                  text kind "direct | group"
                  text name
                  bigint last_seq
                  bigint last_ts }
  members { bigint conv_id PK
            bigint user_id PK
            bigint last_read_seq }
  messages { bigint conv_id PK
             bigint seq PK
             bigint sender_id
             text client_id "UNIQUE(conv_id, sender_id, client_id)"
             text body
             bigint ts }
```

- Khoá chính `(conv_id, seq)` làm luôn chỉ mục cho cả hai câu hỏi hay gặp: "50 tin mới nhất" và "các tin sau seq X".
- Ở quy mô thật, bảng `messages` là thứ phình to nhất (mục 2: ~15 TB/năm). Nó hợp với kho dạng wide-column (Cassandra, ScyllaDB, HBase) chia theo `conv_id`: ghi chỉ thêm vào cuối, đọc theo khoảng `seq`, không cần join. Project dùng PostgreSQL cho gọn; schema đã chọn sao cho chuyển sang kho đó không phải đổi cách truy vấn.

| Khoá Redis | Kiểu | Dùng cho |
|---|---|---|
| `servers` | hash | discovery: server → {sockets, users, ts} |
| `assigned:<server>` | số, TTL 3s | cân bằng khi nhiều client cùng hỏi |
| `seq:<conv>` | số | cấp số thứ tự tin |
| `mem:<conv>` | set | cache danh sách thành viên |
| `pconn:<uid>` | hash, TTL 30s | các kết nối đang mở của một người |
| `last_seen:<uid>` | số | lần cuối online |
| `u:<uid>` | kênh pub/sub | đường giao tin tới server đang giữ người đó |

## 10. Giao thức WebSocket

Mọi khung là JSON có trường `t`.

| Chiều | `t` | Trường | Ý nghĩa |
|---|---|---|---|
| client → server | `send` | conv, cid, text | gửi tin |
| | `read` | conv, seq | đã đọc tới seq |
| | `typing` | conv | đang gõ |
| | `ping` | | giữ kết nối, gia hạn presence |
| server → client | `hello` | server, uid | đã nối, biết mình ở server nào |
| | `ack` | conv, cid, seq, ts, duplicate | tin đã lưu |
| | `msg` | conv, seq, sender, text, ts, cid | tin mới |
| | `read` / `typing` / `presence` | … | sự kiện của người khác |
| | `error` | message | ví dụ: không phải thành viên |

Server đóng kết nối nếu 60 giây không nhận được gì (client ping mỗi 10 giây).

## 11. Đo thật (chạy trực tiếp, không Docker)

Hai server chat (bản debug), một Redis, một PostgreSQL, nginx phía trước, cùng một máy.

| Thử | Kết quả |
|---|---|
| `loadgen check` | 14/14 đạt: tin qua hai server trong ~40 ms, gửi lại bị nhận ra, đang gõ, đã xem, nhóm 3/3, offline rồi lấy bù, người ngoài bị chặn |
| `loadgen load … 300 10 20`: 300 kết nối, 10 người gửi 20 tin vào nhóm 300 người | 60 000/60 000 lần giao; độ trễ gửi→nhận p50 50 ms, p95 78 ms, p99 84 ms; 300 kết nối chia 147/153 |
| `loadgen failover … 100`: tắt chat-2 bằng SIGTERM | 52 client trên chat-2 nối lại sang chat-1 trong ~1 s; tin kiểm tra sau đó tới 100/100 |

Hai lỗi tìm ra nhờ đo, đã sửa: (1) discovery dồn client vào một server khi nhiều người cùng hỏi (mục 4); (2) nginx mặc định chỉ có 512–1024 kết nối mỗi worker, mà mỗi WebSocket tốn hai (phía trình duyệt và phía server), nên ~300 người là hết; ảnh `web` nâng lên 8192.

## 12. Trên Kubernetes

```mermaid
flowchart LR
  I["Ingress (timeout 3600s)"] --> W["web ×2 (nginx)"]
  W -->|"/api → chat.sd-ch12.svc"| HS["Service chat (headless)"]
  W -->|"/ws/chat-1 → chat-1.chat.sd-ch12.svc"| P1
  HS --> P0["chat-0"]
  HS --> P1["chat-1"]
  HS --> P2["chat-2"]
  P0 & P1 & P2 --> R[("Redis")]
  P0 & P1 & P2 --> PG[("PostgreSQL")]
```

- Server chat là **StatefulSet** với Service headless: mỗi pod có tên cố định (`chat-0`, `chat-1`…) và tên DNS riêng. Tên pod chính là `SERVER_ID`, nên nginx biến `/ws/chat-1` thành `chat-1.chat.sd-ch12.svc.cluster.local`. Deployment không làm được việc này vì tên pod ngẫu nhiên.
- `terminationGracePeriodSeconds: 15` để server kịp rời discovery và đóng socket với mã 1012. `PodDisruptionBudget` chỉ cho tắt một server một lúc khi bảo trì node.
- Ingress đặt timeout đọc 3600 giây; để mặc định 60 giây thì cuộc chat im lặng một phút sẽ bị cắt.
- Thêm server: `kubectl -n sd-ch12 scale statefulset chat --replicas=5`. Server mới tự xuất hiện trong discovery khi gửi nhịp tim đầu tiên; client cũ không bị dời đi, chỉ client mới được chỉ tới nó.

## 13. Cấu trúc thư mục

```
ch12-chat-system/
├── server/                 Rust: server chat + loadgen
│   ├── src/main.rs         khởi động, nhịp tim discovery, tắt có báo trước
│   ├── src/ws.rs           WebSocket: gửi tin, đã đọc, đang gõ, presence
│   ├── src/hub.rs          kết nối cục bộ + subscribe Redis theo người dùng
│   ├── src/api.rs          HTTP: login, connect (discovery), lịch sử, stats
│   ├── src/db.rs           schema, dữ liệu mẫu
│   ├── src/auth.rs         token ký HMAC
│   ├── src/proto.rs        các khung JSON
│   └── src/bin/loadgen.rs  check / load / failover
├── web/                    React UI + nginx (định tuyến /ws/<server>)
├── k8s/                    namespace, dữ liệu, ứng dụng
├── scripts/smoke-test.sh
└── docker-compose.yml
```

## 14. Chạy bằng Docker

```bash
cd vol1/ch12-chat-system
docker compose up --build -d
./scripts/smoke-test.sh
```

Mở http://localhost:3000. Mặc định cửa sổ trái là An, phải là Bình; đổi người ở ô chọn. Người dùng mẫu: An, Bình, Chi, Dũng, Mai; nhóm "Nhóm dự án" (An, Bình, Chi, Dũng) và "Cả nhà" (cả 5).

Đo tải và thử tắt server:

```bash
docker compose --profile tools run --rm loadgen load http://web 300 10 20
docker compose --profile tools run --rm loadgen failover http://web 100 30 &
sleep 3 && docker compose stop chat-2      # trong lúc failover đang chờ
docker compose start chat-2
```

## 15. Chạy trên Kubernetes (kind)

```bash
docker build -t sd-ch12-chat-server:latest server
docker build -t sd-ch12-chat-web:latest web
kind create cluster --name sd
kind load docker-image sd-ch12-chat-server:latest sd-ch12-chat-web:latest --name sd
kubectl apply -k .
kubectl -n sd-ch12 rollout status statefulset/chat
kubectl -n sd-ch12 port-forward svc/web 3000:80
```

Có ingress-nginx thì mở http://chat.localtest.me thay cho port-forward.

## 16. Bài thực hành

1. Mở hai cửa sổ An và Bình, xem nhãn server của mỗi bên. Nếu cùng một server, đổi người ở một bên vài lần cho tới khi hai bên ở hai server khác nhau, rồi nhắn qua lại: tin vẫn tới, vì đi qua Redis.
2. Bấm **Ngắt mạng** ở cửa sổ Bình, trong lúc đó An gửi 3 tin. Xem nhật ký kết nối của Bình: nối lại, "lấy bù 3 tin".
3. `docker compose stop chat-2`: cửa sổ nào đang ở chat-2 hiện "đang tắt (mã 1012)" rồi chuyển sang chat-1. Bảng server phía trên thấy chat-2 biến mất sau vài giây.
4. Mở DevTools → Network → WS, gửi một tin, đọc các khung `send`, `ack`, `msg`. Thử tự gửi lại một khung `send` với cùng `cid` (console: lấy socket rồi `send`) và thấy `ack` có `duplicate: true`.
5. Chọn Chi ở một cửa sổ, An ở cửa sổ kia. Chi gõ trong "Nhóm dự án": An thấy "Chi đang gõ…". An mở nhóm: tin của Chi hiện "đã xem: An".
6. `redis-cli MONITOR` (trong container redis) trong lúc gửi một tin nhóm: đếm số lệnh `PUBLISH`, giải thích vì sao bằng số thành viên.
7. Chạy `loadgen load` với 300 client, rồi với 2 người gửi và 100 tin mỗi người. Độ trễ thay đổi thế nào? Nút cổ chai là PostgreSQL, Redis hay việc publish 300 lần?
8. Thêm `chat-3` vào `docker-compose.yml` (chép khối `chat-2`), chạy lại: client mới được chỉ tới chat-3 vì nó đang trống.
9. `docker compose kill chat-1` (không có SIGTERM). So với bước 3: client mất bao lâu để chuyển, và vì sao.

## 17. Phát triển không dùng Docker

```bash
# cần PostgreSQL và Redis đang chạy
cd server
SERVER_ID=chat-1 DATABASE_URL=postgresql://chat:chat@localhost:5432/chat REDIS_URL=redis://localhost:6379 cargo run --bin chat
cd ../web && npm install && npm run dev                   # Vite chuyển /api và /ws/* tới localhost:8080
```

Khi gọi thẳng server không qua nginx, đường `/ws/chat-1` không tồn tại; `loadgen check` cần nginx hoặc Vite dev server ở giữa.

## 18. Giới hạn cố ý của project

- Không mã hoá đầu cuối, không gửi file/ảnh, không sửa hay thu hồi tin.
- Chỉ một Redis: nó chết thì mất định tuyến giữa server (tin vẫn được lưu, người nhận lấy bù khi Redis quay lại và client nối lại). Thực tế dùng Redis Cluster hoặc một broker có lưu (Kafka, NATS JetStream).
- Không đẩy thông báo cho người offline (xem chương 10).
- Token là HMAC đơn giản không hết hạn; thực tế dùng token ngắn hạn kèm refresh.
- Mỗi tin nhóm là N lần publish; nhóm hàng nghìn người cần cách khác (mục 8).

## 19. Câu hỏi tự kiểm tra

1. Vì sao API HTTP chia đều cho mọi server được, còn WebSocket thì phải tới đúng server?
2. Nếu bỏ `cid` và để server tự sinh ID, chuyện gì xảy ra khi mạng rớt ngay sau lúc gửi?
3. Vì sao dùng `seq` theo từng cuộc trò chuyện chứ không dùng thời gian, và vì sao không cần một `seq` toàn hệ thống?
4. Redis pub/sub làm mất tin cho người đang mất mạng. Vì sao hệ thống vẫn không mất tin?
5. Discovery dựa trên nhịp tim 2 giây. Điều gì xảy ra nếu bỏ `assigned:<server>`? Thử nghĩ cách khác để sửa.
6. Một người ở 200 nhóm. So sánh kênh pub/sub theo người với kênh theo nhóm: số subscription, số publish mỗi tin.
7. Server bị kill -9. Presence của những người trên đó sai trong bao lâu, và cơ chế nào sửa nó?
8. Với 2 triệu kết nối đồng thời (mục 2), bạn cần những thay đổi gì ngoài thêm máy chat?
