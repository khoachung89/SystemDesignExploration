"use client";

import { useState } from "react";
import { fmtNs, type BenchResult } from "@/lib/types";

type Run = { host: string; duration_seconds: number; results: BenchResult[] };

// Log scale from 10 ns to 100 ms, so a dict lookup and a full table scan fit on one line.
const MIN = 1, MAX = 8; // log10(ns)
const pos = (ns: number) => Math.max(0, Math.min(100, ((Math.log10(Math.max(ns, 10)) - MIN) / (MAX - MIN)) * 100));
const TICKS = ["10 ns", "100 ns", "1 µs", "10 µs", "100 µs", "1 ms", "10 ms", "100 ms"];

export default function BenchmarkPage() {
  const [run, setRun] = useState<Run | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [scale, setScale] = useState(0.3);

  const go = async () => {
    setBusy(true); setError("");
    try {
      const r = await fetch(`/api/benchmark?scale=${scale}`, { method: "POST" });
      if (r.status === 409) setError("Đang có một lượt đo khác chạy, thử lại sau vài giây.");
      else if (!r.ok) setError("Lỗi khi đo: " + (await r.text()).slice(0, 200));
      else setRun(await r.json());
    } finally { setBusy(false); }
  };

  const groups = run ? Array.from(new Set(run.results.map((r) => r.group))) : [];

  return (
    <>
      <h1>Đo độ trễ thực tế</h1>
      <p className="lead">
        Thay vì học thuộc một bảng số, hãy đo trên chính máy của bạn. Thanh đậm là p50 (trung vị), thanh nhạt là p99.
        Trục là thang log: mỗi vạch gấp 10 lần vạch trước.
      </p>

      <div className="card row">
        <label className="row">Cường độ đo
          <input type="number" min={0.05} max={1} step={0.05} value={scale}
            onChange={(e) => setScale(Number(e.target.value))} style={{ width: 90 }} />
        </label>
        <button className="primary" onClick={go} disabled={busy}>{busy ? "Đang đo…" : "Chạy đo"}</button>
        {run && <span className="muted">Máy: {run.host} · mất {run.duration_seconds} giây</span>}
        {error && <span className="error">{error}</span>}
      </div>

      {run && (
        <div className="card">
          <div className="axis"><span /><div className="ticks">{TICKS.map((t) => <span key={t}>{t}</span>)}</div><span /></div>
          {groups.map((g) => (
            <div key={g} style={{ marginTop: 14 }}>
              <h2>{g}</h2>
              {run.results.filter((r) => r.group === g).map((r) => (
                <div className="bar-row" key={r.key}>
                  <div>{r.label}<br /><small className="muted">Thường gặp: {r.expected}</small></div>
                  {r.error ? (
                    <div className="error">{r.error}</div>
                  ) : (
                    <div className="bar-track" title={`p50 ${fmtNs(r.p50_ns!)} · p99 ${fmtNs(r.p99_ns!)}`}>
                      <div className="bar p99" style={{ width: `${pos(r.p99_ns!)}%` }} />
                      <div className="bar p50" style={{ width: `${pos(r.p50_ns!)}%` }} />
                    </div>
                  )}
                  <div className="mono">{r.error ? "" : `${fmtNs(r.p50_ns!)} / ${fmtNs(r.p99_ns!)}`}</div>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
    </>
  );
}
