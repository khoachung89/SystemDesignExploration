"use client";

import { useState } from "react";

type Result = { per_component_pct: number[]; total_pct: number; year: { human: string }; month: { human: string } };

export default function ChainCalculator() {
  const [text, setText] = useState("99.99, 99.9, 99.95");
  const [copies, setCopies] = useState(1);
  const [res, setRes] = useState<Result | null>(null);
  const [error, setError] = useState("");

  const calc = async () => {
    const components_pct = text.split(",").map((s) => Number(s.trim())).filter((n) => !Number.isNaN(n));
    const r = await fetch("/api/availability/chain", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ components_pct, redundant_copies: copies }),
    });
    if (r.ok) { setRes(await r.json()); setError(""); }
    else { setRes(null); setError("Mỗi thành phần cần giá trị trong khoảng (0, 100)."); }
  };

  return (
    <div className="card">
      <h2>Ghép nối tiếp &amp; dự phòng</h2>
      <p className="muted">
        Một request cần đi qua tất cả thành phần (nối tiếp) nên độ sẵn sàng nhân với nhau và giảm xuống.
        Chạy N bản sao của mỗi thành phần (song song) thì chỉ chết khi cả N cùng chết.
      </p>
      <div className="row">
        <label className="row">Các thành phần (%) <input value={text} onChange={(e) => setText(e.target.value)} style={{ width: 240 }} /></label>
        <label className="row">Bản sao mỗi thành phần <input type="number" min={1} max={5} value={copies}
          onChange={(e) => setCopies(Number(e.target.value))} style={{ width: 70 }} /></label>
        <button className="primary" onClick={calc}>Tính</button>
      </div>
      {error && <p className="error">{error}</p>}
      {res && (
        <p>
          Tổng: <strong>{res.total_pct.toFixed(5)}%</strong> → chết tối đa khoảng <strong>{res.year.human}/năm</strong> ({res.month.human}/tháng).
          <br /><span className="muted">Từng thành phần sau dự phòng: {res.per_component_pct.map((p) => p.toFixed(5) + "%").join(", ")}</span>
        </p>
      )}
    </div>
  );
}
