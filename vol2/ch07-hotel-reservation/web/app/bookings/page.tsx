"use client";
import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { api, post, STATUS_VI, vnd, type Reservation } from "@/lib/api";

const TONE: Record<Reservation["status"], string> = { pending: "warn", paid: "good", cancelled: "", expired: "bad" };

export default function BookingsPage() {
  return (
    <Suspense>
      <Bookings />
    </Suspense>
  );
}

function Bookings() {
  const sp = useSearchParams();
  const [email, setEmail] = useState(sp.get("email") ?? "");
  const [list, setList] = useState<Reservation[]>([]);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  async function load() {
    const q = email ? `?email=${encodeURIComponent(email)}` : "";
    const r = await api<Reservation[]>(`/api/reservations${q}`);
    if (Array.isArray(r.body)) setList(r.body);
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(); const t = setInterval(load, 4000); return () => clearInterval(t); }, [email]);

  async function pay(id: string) {
    setNote({ ok: true, text: "Đang gửi sang bên thanh toán…" });
    const r = await post<{ result: string; reason?: string; refunded?: boolean }>(`/api/reservations/${id}/pay`);
    const t: Record<string, string> = {
      paid: "Đã thanh toán, phòng được xác nhận.",
      unknown: `Chưa biết kết quả (${r.body.reason}). Bấm thanh toán lại: hệ thống hỏi lại bằng cùng một khoá, không thu tiền hai lần.`,
      failed: `Thanh toán bị từ chối (${r.body.reason}). Lần thử sau sẽ dùng khoá mới.`,
      too_late: `Đặt phòng đã hết hạn trước khi tiền về${r.body.refunded ? ", đã hoàn tiền" : ""}.`,
      not_payable: "Đặt phòng này không còn thanh toán được.",
    };
    setNote({ ok: r.body.result === "paid", text: t[r.body.result] ?? JSON.stringify(r.body) });
    load();
  }

  async function cancel(id: string) {
    const r = await post<{ result: string; refunded?: boolean }>(`/api/reservations/${id}/cancel`);
    setNote({ ok: r.body.result === "cancelled", text: r.body.result === "cancelled" ? `Đã huỷ${r.body.refunded ? " và hoàn tiền" : ""}, phòng được trả lại.` : "Không huỷ được." });
    load();
  }

  return (
    <>
      <h1>Đặt phòng của tôi</h1>
      <p className="sub">Đặt phòng chưa thanh toán chỉ giữ phòng trong một thời gian, sau đó tự trả phòng lại.</p>
      <div className="panel row">
        <label>Email<input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="để trống: xem tất cả" /></label>
        <button className="ghost" onClick={load}>Tải lại</button>
      </div>
      {note && <div className={`msg ${note.ok ? "ok" : "info"}`}>{note.text}</div>}
      <div className="panel">
        <table>
          <thead>
            <tr><th>Khách</th><th>Khách sạn · phòng</th><th>Ngày</th><th className="num">Số tiền</th><th>Trạng thái</th><th></th></tr>
          </thead>
          <tbody>
            {list.map((r) => (
              <tr key={r.id}>
                <td>{r.guest_name}<div className="muted mono">{r.id.slice(0, 8)}… · shard {r.shard}</div></td>
                <td>#{r.hotel_id} · loại {r.room_type_id} · {r.rooms} phòng</td>
                <td>{r.check_in} → {r.check_out}</td>
                <td className="num">{vnd(r.amount_vnd)}</td>
                <td>
                  <span className={`tag ${TONE[r.status]}`}>{STATUS_VI[r.status]}</span>
                  {r.last_pay_result && r.status === "pending" && <div className="muted">{r.last_pay_result} · lần {r.pay_attempt}</div>}
                </td>
                <td>
                  {r.status === "pending" && <button onClick={() => pay(r.id)}>Thanh toán</button>}{" "}
                  {(r.status === "pending" || r.status === "paid") && <button className="ghost" onClick={() => cancel(r.id)}>Huỷ</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {list.length === 0 && <p className="muted">Chưa có đặt phòng nào.</p>}
      </div>
    </>
  );
}
