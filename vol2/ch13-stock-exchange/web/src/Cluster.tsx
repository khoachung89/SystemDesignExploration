import { useEffect, useState } from "react";
import { api, post, dong } from "./api";

type Stats = {
  name: string; role: string; epoch: number; leader: string; seq: number; eseq: number; open_orders: number;
  follow_error: string; replay_ms: number; replayed: number; uptime_s: number;
  journal: { batches: number; entries: number; avg_batch: number; avg_sync_us: number; bytes: number; fsync: boolean; truncated_bytes_on_open: number };
  standby?: { connected: boolean; acked_seq: number; last_poll_ms: number; waits: number; timeouts: number };
};
type ClusterResp = { leader: string; auto_failover_ms: number; nodes: { url: string; up: boolean; stats?: Stats }[]; notes: { at: string; what: string }[] };

export function Cluster() {
  const [c, setC] = useState<ClusterResp | null>(null);
  const [msg, setMsg] = useState("");
  useEffect(() => {
    const load = () => api<ClusterResp>("/api/cluster").then(setC).catch(() => {});
    load();
    const t = setInterval(load, 700);
    return () => clearInterval(t);
  }, []);
  const act = async (path: string) => {
    setMsg("");
    try { setMsg(JSON.stringify(await post(path))); } catch (e) { setMsg(String((e as Error).message)); }
  };
  if (!c) return <p className="muted">Đang hỏi cổng…</p>;
  const primary = c.nodes.find((n) => n.url === c.leader)?.stats;
  return (
    <>
      <section className="card">
        <h3>Hai máy khớp lệnh: một máy chính, một máy dự phòng nóng</h3>
        <p className="muted">Máy chính đánh số thứ tự từng lệnh, ghi vào nhật ký trên đĩa rồi mới khớp. Máy dự phòng liên tục chép nhật ký đó và
          tự khớp lại y hệt, nên luôn có cùng sổ lệnh. Nếu máy chính im lặng quá {c.auto_failover_ms} ms, cổng nâng máy dự phòng lên.</p>
        <div className="nodes">
          {c.nodes.map((n) => {
            const s = n.stats;
            const lag = primary && s && s.role === "standby" ? primary.seq - s.seq : null;
            return (
              <div key={n.url} className={"node " + (!n.up ? "down" : s?.role)}>
                <h4>{s?.name ?? n.url} <span className="badge">{!n.up ? "không trả lời" : s?.role === "primary" ? "máy chính" : "máy dự phòng"}</span></h4>
                {s && (
                  <dl>
                    <dt>Nhiệm kỳ (epoch)</dt><dd>{s.epoch}</dd>
                    <dt>Lệnh đã ghi (seq)</dt><dd>{dong(s.seq)}</dd>
                    <dt>Sự kiện (eseq)</dt><dd>{dong(s.eseq)}</dd>
                    <dt>Lệnh đang chờ trong sổ</dt><dd>{dong(s.open_orders)}</dd>
                    <dt>Lần ghi đĩa / lệnh mỗi lần</dt><dd>{dong(s.journal.batches)} / {s.journal.avg_batch.toFixed(1)}</dd>
                    <dt>fsync trung bình</dt><dd>{s.journal.fsync ? `${(s.journal.avg_sync_us / 1000).toFixed(2)} ms` : "tắt"}</dd>
                    <dt>Lúc khởi động đã chạy lại</dt><dd>{dong(s.replayed)} lệnh trong {s.replay_ms.toFixed(1)} ms</dd>
                    {lag !== null && <><dt>Chậm hơn máy chính</dt><dd>{lag} lệnh</dd></>}
                    {s.standby && <><dt>Máy dự phòng đã nhận tới</dt><dd>{s.standby.connected ? `seq ${dong(s.standby.acked_seq)} · ${s.standby.timeouts} lần chờ quá hạn` : "không kết nối"}</dd></>}
                    {s.follow_error && <><dt>Lỗi chép</dt><dd className="bad">{s.follow_error}</dd></>}
                  </dl>
                )}
                {n.up && s && <button onClick={() => act(`/api/cluster/crash?node=${encodeURIComponent(s.name)}&down_ms=5000`)}>Cho máy này sập 5 giây</button>}
              </div>
            );
          })}
        </div>
        <div className="row">
          <button onClick={() => act("/api/cluster/switchover")}>Chuyển giao có kế hoạch (nâng máy dự phòng)</button>
          {msg && <code className="small">{msg}</code>}
        </div>
      </section>
      <section className="card">
        <h3>Nhật ký chuyển đổi</h3>
        {c.notes.length === 0 ? <p className="muted">Chưa có gì xảy ra.</p> : (
          <ul className="notes">{c.notes.slice().reverse().map((n, i) => <li key={i}><span className="muted">{new Date(n.at).toLocaleTimeString("vi-VN")}</span> {n.what}</li>)}</ul>
        )}
        <p className="muted small">Trong Docker Compose, máy bị sập tự chạy lại (restart). Nó tưởng mình vẫn là máy chính với epoch cũ;
          cổng thấy epoch nhỏ hơn nên bảo nó làm máy dự phòng, xóa nhật ký riêng và chép lại từ máy chính mới.</p>
      </section>
    </>
  );
}
