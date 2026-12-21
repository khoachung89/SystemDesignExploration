// Server component: fetched on the Next.js server at request time, straight from the API.
import ChainCalculator from "./chain";

export const dynamic = "force-dynamic";

type Downtime = { seconds: number; human: string };
type Nine = { nines: number; availability_pct: number; day: Downtime; week: Downtime; month: Downtime; year: Downtime };
type Power = { exponent: number; exact: number; approx_decimal: string; binary_unit: string; decimal_unit: string; error_vs_decimal_pct: number };

async function get<T>(path: string): Promise<T | null> {
  try {
    const r = await fetch(`${process.env.API_URL ?? "http://localhost:8000"}${path}`, { cache: "no-store" });
    return r.ok ? ((await r.json()) as T) : null;
  } catch { return null; }
}

const TIME_HINTS: [string, string][] = [
  ["1 ngày", "86.400 giây ≈ 10⁵ giây (tính nhẩm, lệch ~16%)"],
  ["1 tháng", "≈ 2,6 triệu giây ≈ 2,5 × 10⁶"],
  ["1 năm", "≈ 31,5 triệu giây ≈ 3 × 10⁷"],
  ["1 triệu req/ngày", "≈ 12 req/s trung bình"],
  ["1 tỷ req/ngày", "≈ 12.000 req/s trung bình"],
];

export default async function CheatsheetPage() {
  const [nines, powers] = await Promise.all([get<Nine[]>("/api/availability"), get<Power[]>("/api/powers-of-two")]);

  return (
    <>
      <h1>Bảng tra nhanh</h1>
      <p className="lead">Những con số nên thuộc khi ước lượng. Tất cả được tính bằng code trong API, không gõ tay.</p>

      <div className="grid cols-2">
        <div className="card">
          <h2>Quy đổi thời gian</h2>
          <table><tbody>{TIME_HINTS.map(([k, v]) => <tr key={k}><td>{k}</td><td>{v}</td></tr>)}</tbody></table>
        </div>

        <div className="card">
          <h2>Lũy thừa của 2</h2>
          {!powers ? <p className="error">Không gọi được API.</p> : (
            <table>
              <thead><tr><th>2^n</th><th>Giá trị</th><th>Xấp xỉ</th><th>Đơn vị</th><th>Lệch so với 10ⁿ</th></tr></thead>
              <tbody>{powers.map((p) => (
                <tr key={p.exponent}>
                  <td>2^{p.exponent}</td><td className="mono">{p.exact.toLocaleString("vi-VN")}</td>
                  <td>{p.approx_decimal}</td><td>{p.binary_unit} vs {p.decimal_unit}</td><td>{p.error_vs_decimal_pct}%</td>
                </tr>
              ))}</tbody>
            </table>
          )}
        </div>
      </div>

      <div className="card">
        <h2>Độ sẵn sàng (số &ldquo;9&rdquo;) và thời gian chết cho phép</h2>
        {!nines ? <p className="error">Không gọi được API.</p> : (
          <table>
            <thead><tr><th>Số 9</th><th>Sẵn sàng</th><th>/ngày</th><th>/tuần</th><th>/tháng</th><th>/năm</th></tr></thead>
            <tbody>{nines.map((n) => (
              <tr key={n.nines}>
                <td>{n.nines}</td><td>{n.availability_pct}%</td>
                <td>{n.day.human}</td><td>{n.week.human}</td><td>{n.month.human}</td><td>{n.year.human}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </div>

      <ChainCalculator />
    </>
  );
}
