"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Estimate, Scenario } from "@/lib/types";

type Preset = { key: string; title: string; scenario: Scenario };
type Saved = { id: number; name: string; created_at: string; data: Scenario };

// One row per input: [field, label, hint]
const GROUPS: { title: string; fields: [keyof Scenario, string, string][] }[] = [
  {
    title: "Người dùng & lưu lượng",
    fields: [
      ["daily_active_users", "Người dùng hoạt động/ngày (DAU)", ""],
      ["writes_per_user_per_day", "Lượt ghi / người / ngày", "đăng bài, gửi tin, upload…"],
      ["reads_per_user_per_day", "Lượt đọc / người / ngày", "xem feed, mở link…"],
      ["peak_factor", "Hệ số giờ cao điểm", "peak = trung bình × hệ số"],
    ],
  },
  {
    title: "Kích thước dữ liệu",
    fields: [
      ["record_bytes", "Bytes / bản ghi", "phần metadata, text"],
      ["media_fraction", "Tỉ lệ bản ghi có media", "0 → 1"],
      ["media_bytes", "Bytes / file media", ""],
      ["response_bytes", "Bytes / phản hồi đọc", "dùng cho băng thông ra"],
    ],
  },
  {
    title: "Lưu trữ, cache, máy chủ",
    fields: [
      ["retention_years", "Giữ dữ liệu (năm)", ""],
      ["replication_factor", "Số bản sao", "thường là 3"],
      ["cache_hot_fraction", "Tỉ lệ dữ liệu 'nóng' cần cache", "quy tắc 80/20 → 0.2"],
      ["server_qps_capacity", "QPS một máy chịu được", "đo thật, đừng đoán"],
      ["target_utilization", "Mức tải mục tiêu", "chừa khoảng trống, ví dụ 0.6"],
    ],
  },
];

function errClass(pct: number) {
  const a = Math.abs(pct);
  return a < 15 ? "err-ok" : a < 40 ? "err-mid" : "err-bad";
}

export default function EstimatorPage() {
  const [presets, setPresets] = useState<Preset[]>([]);
  const [active, setActive] = useState<string>("");
  const [scenario, setScenario] = useState<Scenario | null>(null);
  const [estimate, setEstimate] = useState<Estimate | null>(null);
  const [error, setError] = useState<string>("");
  const [saved, setSaved] = useState<Saved[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const loadSaved = useCallback(async () => {
    const r = await fetch("/api/scenarios");
    if (r.ok) setSaved(await r.json());
  }, []);

  useEffect(() => {
    (async () => {
      const r = await fetch("/api/presets");
      if (!r.ok) { setError("Không tải được danh sách mẫu"); return; }
      const byKey: Record<string, Scenario> = await r.json();
      const list: Preset[] = Object.entries(byKey).map(([key, sc]) => ({ key, title: sc.name, scenario: sc }));
      setPresets(list);
      if (list.length) { setActive(list[0].key); setScenario(list[0].scenario); }
    })();
    loadSaved();
  }, [loadSaved]);

  // Recalculate 250 ms after the last keystroke.
  useEffect(() => {
    if (!scenario) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      const r = await fetch("/api/estimate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(scenario),
      });
      if (r.ok) { setEstimate(await r.json()); setError(""); }
      else setError("Dữ liệu chưa hợp lệ: " + (await r.text()).slice(0, 200));
    }, 250);
  }, [scenario]);

  const update = (k: keyof Scenario, v: string) => {
    if (!scenario) return;
    setActive("");
    setScenario({ ...scenario, [k]: k === "name" ? v : Number(v) });
  };

  const save = async () => {
    if (!scenario) return;
    const r = await fetch("/api/scenarios", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(scenario),
    });
    if (r.ok) loadSaved();
  };

  const remove = async (id: number) => {
    await fetch(`/api/scenarios/${id}`, { method: "DELETE" });
    loadSaved();
  };

  if (!scenario) return <p className="muted">{error || "Đang tải…"}</p>;

  return (
    <>
      <h1>Bàn làm việc ước lượng</h1>
      <p className="lead">
        Chọn một hệ thống mẫu hoặc nhập số của bạn. Mỗi bước hiện công thức, phép tính và kết quả
        &ldquo;tính nhẩm&rdquo; (làm tròn 1 chữ số, 1 ngày ≈ 10<sup>5</sup> giây) để so với kết quả chính xác.
      </p>

      <div className="presets">
        {presets.map((p) => (
          <button key={p.key} className={active === p.key ? "active" : ""}
            onClick={() => { setActive(p.key); setScenario(p.scenario); }}>
            {p.title}
          </button>
        ))}
      </div>

      <div className="grid cols-2">
        <div>
          <div className="card">
            <label className="field">
              <span>Tên kịch bản</span>
              <input value={scenario.name} onChange={(e) => update("name", e.target.value)} />
            </label>
            {GROUPS.map((g) => (
              <fieldset key={g.title}>
                <legend>{g.title}</legend>
                {g.fields.map(([k, label, hint]) => (
                  <label className="field" key={k}>
                    <span>{label}{hint && <small>{hint}</small>}</span>
                    <input type="number" step="any" value={scenario[k] as number}
                      onChange={(e) => update(k, e.target.value)} />
                  </label>
                ))}
              </fieldset>
            ))}
            <div className="row">
              <button className="primary" onClick={save}>Lưu kịch bản</button>
            </div>
          </div>

          <div className="card">
            <h2>Kịch bản đã lưu (PostgreSQL)</h2>
            {saved.length === 0 && <p className="muted">Chưa có.</p>}
            <table><tbody>
              {saved.map((s) => (
                <tr key={s.id}>
                  <td>{s.name}</td>
                  <td className="row">
                    <button onClick={() => { setActive(""); setScenario(s.data); }}>Mở</button>
                    <button onClick={() => remove(s.id)}>Xoá</button>
                  </td>
                </tr>
              ))}
            </tbody></table>
          </div>
        </div>

        <div>
          {error && <p className="error">{error}</p>}
          {estimate && (
            <>
              <div className="card">
                <h2>Kết quả chính</h2>
                <div className="summary">
                  {Object.entries(estimate.summary).map(([k, v]) => (
                    <div className="stat" key={k}><div className="k">{k}</div><div className="v">{v}</div></div>
                  ))}
                </div>
              </div>

              {estimate.notes.length > 0 && (
                <div className="card">
                  <h2>Nhận xét</h2>
                  <ul className="notes">{estimate.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
                </div>
              )}

              <div className="card">
                <h2>Từng bước tính</h2>
                <table>
                  <thead><tr><th>Bước</th><th>Kết quả</th><th>Công thức &amp; phép tính</th><th>Tính nhẩm</th></tr></thead>
                  <tbody>
                    {estimate.steps.map((s) => (
                      <tr key={s.key}>
                        <td>{s.label}</td>
                        <td><strong>{s.display}</strong></td>
                        <td><code>{s.formula}</code><br /><span className="muted mono">{s.working}</span></td>
                        <td>
                          {s.napkin_display}{" "}
                          <span className={errClass(s.napkin_error_pct)}>
                            ({s.napkin_error_pct > 0 ? "+" : ""}{s.napkin_error_pct.toFixed(0)}%)
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      </div>
    </>
  );
}
