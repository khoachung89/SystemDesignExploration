"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api, isoDay, vnd, type HotelHit } from "@/lib/api";

interface SearchOut { from: string; to: string; shards_asked: number; ms: number; hotels: HotelHit[]; error?: string }

export default function SearchPage() {
  const [cities, setCities] = useState<string[]>([]);
  const [city, setCity] = useState("");
  const [from, setFrom] = useState(isoDay(7));
  const [to, setTo] = useState(isoDay(9));
  const [guests, setGuests] = useState(2);
  const [out, setOut] = useState<SearchOut | null>(null);

  async function search() {
    const q = new URLSearchParams({ from, to, guests: String(guests) });
    if (city) q.set("city", city);
    setOut((await api<SearchOut>(`/api/search?${q}`)).body);
  }

  useEffect(() => {
    api<string[]>("/api/cities").then((r) => Array.isArray(r.body) && setCities(r.body));
    search();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <>
      <h1>Tìm phòng</h1>
      <p className="sub">Tìm kiếm hỏi cùng lúc mọi shard cơ sở dữ liệu rồi gộp kết quả lại.</p>
      <div className="panel row">
        <label>Thành phố
          <select value={city} onChange={(e) => setCity(e.target.value)}>
            <option value="">Tất cả</option>
            {cities.map((c) => <option key={c}>{c}</option>)}
          </select>
        </label>
        <label>Nhận phòng<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label>Trả phòng<input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <label>Số khách<input type="number" min={1} max={8} value={guests} onChange={(e) => setGuests(Number(e.target.value))} /></label>
        <button onClick={search}>Tìm</button>
      </div>
      {out?.error && <div className="msg err">{out.error}</div>}
      {out && !out.error && (
        <p className="muted">{out.hotels.length} khách sạn còn phòng · hỏi {out.shards_asked} shard · {out.ms} ms</p>
      )}
      <div className="grid">
        {out?.hotels?.map((h) => (
          <div className="panel hotel" key={h.id}>
            <h3>
              <Link href={`/hotel/${h.id}?from=${out.from}&to=${out.to}`}>{h.name}</Link>
              <span className="tag">shard {h.shard}</span>
            </h3>
            <div className="stars">{"★".repeat(h.stars)} <span className="muted">· {h.city}</span></div>
            <table>
              <tbody>
                {h.rooms.map((r) => (
                  <tr key={r.room_type_id}>
                    <td>{r.name} <span className="muted">({r.capacity} người)</span></td>
                    <td className="num">{r.left > 0 ? `còn ${r.left}` : <span className="tag bad">hết</span>}</td>
                    <td className="num">{vnd(r.price_vnd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      </div>
    </>
  );
}
