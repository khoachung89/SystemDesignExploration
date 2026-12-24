# Cách làm hoạt hình và sách

Mỗi design là **một file dữ liệu** `scenes/vN-chNN.js`. Từ đó `build.js` sinh ra hoạt hình `book/anim/vN-chNN.html` (một file tự đủ) và chương sách `book/vN-chNN.html`. Không sửa tay các file trong `book/`.

```powershell
node tools/book/build.js            # kiểm tra tất cả, sinh hoạt hình và sách
node tools/book/build.js v1-ch04    # chỉ kiểm tra và sinh hoạt hình của một chương
```

`scenes/v1-ch04.js` là chương mẫu. Đọc nó trước.

## Một scene gồm gì

| Khóa | Nội dung |
|---|---|
| `id, vol, ch, title, vi, folder` | `title` là tên quen dùng (Rate limiter), `vi` là tên tiếng Việt, `folder` là thư mục chương |
| `one` | Cả design trong một câu, tối đa 220 ký tự, có thể có `**đậm**` |
| `search` | 2 câu tiếng Anh mô tả trang |
| `comps` | Vai trò từng thành phần: `n` tên, `k` icon, `on` các id trên bảng, `role` làm gì, `miss` thiếu nó thì sao |
| `boards` | Các bảng vẽ. Mỗi bảng có `cols` (tối đa 6) và `items` |
| `steps` | Các bước, theo thứ tự phần 0 tới 4 |
| `book` | Phần chữ cô đọng của chương |

## Bảng và vật trên bảng

`at: [cột, hàng, rộng, cao]`, đếm từ 1; rộng và cao mặc định là 1. Hai vật không được chung ô. Màn hẹp thì mỗi cột tự thành một hàng, nên hãy xếp luồng chính **từ trái sang phải** và để tối đa 3 vật mỗi cột. Đủ thoáng: 5 cột × 3 hàng. Bảng rộng (table, time) nên chiếm từ 2 cột.

Vật không có `w` là một thành phần: `{ k: icon, n: tên ≤ 24, sub: phụ đề ≤ 34, v: trạng thái ≤ 34, load: 0..100, s: trạng thái màu, at, hide }`.

- icon `k`: client phone user lb api worker search lock clock chart db cache store file queue bell mail cdn ext pin money
- `s`: hot (quá tải), down (sập), good, warn, off (chưa dùng), hoặc bỏ trống

Vật có `w` là một bảng nhỏ (cần `title`, hoặc `label` để danh sách luồng gọi tên):

- `table`: `cols: [..], rows: [[..]], hl: { chỉ số hàng: màu }`
- `bars`: `rows: [[nhãn, 0..100, chữ bên phải, màu]]`
- `cells`: `rows: [{ l: nhãn, c: ["x", ["y", màu], ""] }]`; dùng cho hàng đợi, bộ nhớ, dãy bit, mảnh dữ liệu; `""` là ô trống
- `code`: `t` (xuống dòng bằng `\n`)
- `note`: `t, c`; một câu chốt, không cần title
- `time`: `from, to, ticks: [chữ rải đều], lanes: [tên từng dòng], spans: [{ a, b, t, c, lane }], marks: [{ at, t (1 hoặc 2 ký tự), c, lane }]`
- `ring`: `nodes: [{ t, a: độ 0..360, c }], keys: [{ t, a, c }], arcs: [{ a, b, c }]`
- `map`: tọa độ 0..100; `n` số ô mỗi cạnh, `hl: [[cột, hàng, màu]]` đếm từ 0, `pts: [{ x, y, t, c, r }]`, `lines: [{ p: [[x, y]], c, dash, w }]`, `circles: [{ x, y, r, c }]`, `rects: [[x, y, rộng, cao, màu, chữ]]`
- `tree`: `nodes: [{ id, p: id cha, t, c }]`
- `line`: `series: [{ pts: [số], c, t }], max, mark: { y, t }`

Màu: `go` (bình thường), `ok`, `bad`, `warn`, `alt` (dữ liệu), `ink`, `off`.

## Bước

`{ p: phần, b: bảng, h: tiêu đề ≤ 72, t: lời ≤ 260, set: { id: { thay đổi } }, flows: [...], reset, keep: [id] }`

- Phần: 0 Bài toán, 1 Cách nghĩ thông thường, 2 Thiết kế, 3 Khi có sự cố, 4 Cần nhớ. Tổng 12 tới 26 bước.
- Trạng thái **cộng dồn** chừng nào các bước liền nhau còn ở cùng một bảng; đổi bảng thì về trạng thái ban đầu của bảng đó. `reset: true` để quay về ban đầu.
- `set` của bước áp dụng ngay; `set` của một tin nhắn áp dụng **khi tin tới nơi**. Dùng cách thứ hai cho mọi thay đổi do dữ liệu gây ra: bộ đếm tăng, hàng mới xuất hiện, máy đổi màu.
- Thay đổi ghi đè cả khóa: đổi một hàng của bảng thì đưa lại cả `rows`.
- Tin nhắn: `{ f: từ, to: tới, m: chữ trên gói ≤ 26, note: giải thích ≤ 110, c: màu, w: true chạy cùng lúc với tin trước, n: số gói, x: true rớt giữa đường, set }`. Tối đa 7 tin mỗi bước, đẹp nhất là 2 tới 5. `f` bằng `to` là tự xử lý bên trong.
- Khi có tin nhắn, vật không liên quan tự mờ đi; `keep` để giữ rõ.

## Tiêu chuẩn nội dung

1. **Đúng với chương.** Số liệu, tên khóa, thứ tự các bước lấy từ README và code của chương. Không bịa số. Ví dụ tự đặt để minh họa thì phải là ví dụ nhỏ, tự kiểm được bằng tay.
2. **Phần 1 phải cho thấy cách nghĩ thông thường gãy ra sao**, chạy được bằng tin nhắn và trạng thái, không chỉ nói. Bắt đầu bằng cách mà một người mới sẽ làm và thấy hợp lý, rồi để nó gặp tải lớn, hai việc xảy ra cùng lúc, hoặc một máy chết.
3. **Phần 2 dẫn từng bước**: mỗi bước thêm một ý. Dùng đúng hình cho đúng ý: vòng băm là `ring`, chia ô là `map`, trie là `tree`, cửa sổ thời gian là `time`. Đừng chỉ có hộp và mũi tên.
4. **Phần 3** ít nhất hai tình huống hỏng, cho thấy dữ liệu còn đúng nhờ đâu.
5. Mỗi bước nói một điều. Câu ngắn, chữ thường ngày, chủ ngữ rõ. Không viết hoa kiểu tiêu đề tiếng Anh, không dùng gạch ngang dài, không biểu tượng cảm xúc, không khẩu hiệu. Thuật ngữ tiếng Anh giữ nguyên khi người làm nghề vẫn gọi thế, và giải thích ở lần đầu.
6. Chính tả: khóa, hóa, tọa (dấu đặt ở chữ o). Số thập phân dùng dấu phẩy, hàng nghìn dùng dấu chấm.

## Phần `book`

Đọc trong 5 phút là nắm được chương. Mỗi mục là câu ngắn, không chép lại lời của hoạt hình.

| Khóa | Số mục | Dạng |
|---|---|---|
| `nums` | 3..5 | `[con số, ý nghĩa]` những con số đáng nhớ |
| `ask` | 3..6 | yêu cầu chính của bài toán |
| `naive` | 3..6 | `[cách nghĩ thông thường, gãy ở đâu, thiết kế chữa bằng gì]` |
| `flow` | 1..4 | `[tên luồng, [các bước]]` |
| `why` | 3..7 | `[quyết định, được gì, trả giá gì]` |
| `fail` | 3..7 | `[hỏng gì, hệ thống phản ứng thế nào]` |
| `fixed` | tùy chọn | `[trước đây sai gì, đã sửa gì, đã thử tới đâu, bài học]`; hiện trong chương và ở "Nhật ký sửa code" của mục lục |
| `terms` | 2..8 | `[thuật ngữ, nghĩa]` |
| `remember` | 4..7 | điều phải nhớ khi gấp sách |
| `qa` | 3..6 | `[câu hỏi phỏng vấn, trả lời gọn]`, gồm vài câu lấy từ mục "Câu hỏi tự kiểm tra" của chương |
