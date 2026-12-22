"""Sending to other mail providers, with retries and bounces."""
import smtplib
import time
from datetime import timedelta

from . import blobs, config, mail, store
from .db import pool

DAEMON = f"mailer-daemon@{config.DOMAIN}"


def backoff(attempts: int) -> float:
    """5 s, 10 s, 20 s, ... capped. Spreading retries out lets a busy or
    greylisting server recover instead of being hit again at once."""
    return min(config.BACKOFF_BASE_S * 2 ** max(attempts - 1, 0), config.BACKOFF_MAX_S)


def try_send(mail_from: str, rcpt: str, raw: bytes) -> tuple[int, str]:
    domain = rcpt.rsplit("@", 1)[-1]
    mx = config.MX.get(domain)
    if not mx:
        return 550, f"không tìm thấy máy chủ nhận thư (MX) cho {domain}"
    host, _, port = mx.partition(":")
    try:
        with smtplib.SMTP(host, int(port or 25), local_hostname=f"mx.{config.DOMAIN}", timeout=10) as s:
            s.sendmail(mail_from, [rcpt], raw)
        return 250, "accepted"
    except smtplib.SMTPRecipientsRefused as e:
        code, msg = e.recipients.get(rcpt, (550, b"refused"))
        return code, msg.decode(errors="replace") if isinstance(msg, bytes) else str(msg)
    except smtplib.SMTPResponseException as e:
        msg = e.smtp_error
        return e.smtp_code, msg.decode(errors="replace") if isinstance(msg, bytes) else str(msg)
    except (OSError, smtplib.SMTPException) as e:
        # Could not even talk to the server: treat as temporary.
        return 451, f"không kết nối được {mx}: {e.__class__.__name__}"


def bounce(r, user_id: int, sent_message_id: int, rcpt: str, code: int, text: str, key: str) -> None:
    """Tell the sender, in their own inbox, that a recipient will not get it."""
    with pool.connection() as c:
        orig = c.execute(
            "SELECT subject, message_id_hdr, u.address FROM messages m JOIN users u ON u.id = m.user_id "
            "WHERE m.user_id = %s AND m.id = %s", (user_id, sent_message_id)).fetchone()
    subject, mid, sender = orig if orig else ("", "", "")
    body = (f"Thư của bạn không gửi được tới {rcpt}.\n\n"
            f"Máy chủ bên kia trả lời: {code} {text}\n\n"
            "Mã 5xx nghĩa là lỗi vĩnh viễn (ví dụ địa chỉ không tồn tại), "
            "hệ thống sẽ không thử lại.")
    raw, _ = mail.build(from_addr=DAEMON, from_name="Hệ thống thư", to=[sender], cc=[],
                        subject=f"Không gửi được: {subject}", body=body, domain=config.DOMAIN,
                        in_reply_to=mid)
    k = blobs.put(raw)
    res = store.deliver(user_id, "inbox", k, len(raw), mail.parse(raw), dedup_key=key)
    if res:
        store.notify(r, user_id, "new", folder="inbox", thread_id=res[1])


def recover_stuck() -> int:
    """A worker that died mid-send leaves rows in 'sending'. Put them back."""
    with pool.connection() as c:
        return c.execute(
            "UPDATE outbound SET status = 'deferred', next_at = now() "
            "WHERE status = 'sending' AND updated_at < now() - interval '2 minutes'").rowcount


def run_once(r, batch: int = 20) -> int:
    with pool.connection() as c:
        rows = c.execute(
            """UPDATE outbound SET status = 'sending', attempts = attempts + 1, updated_at = now()
               WHERE id IN (SELECT id FROM outbound
                            WHERE status IN ('queued', 'deferred') AND next_at <= now()
                            ORDER BY next_at LIMIT %s FOR UPDATE SKIP LOCKED)
               RETURNING id, user_id, sent_message_id, mail_from, rcpt, raw_blob, attempts""",
            (batch,)).fetchall()
    for oid, uid, smid, mail_from, rcpt, key, attempts in rows:
        t0 = time.monotonic()
        code, text = try_send(mail_from, rcpt, blobs.get(key))
        if 200 <= code < 300:
            status, nxt = "sent", None
        elif 400 <= code < 500 and attempts < config.MAX_ATTEMPTS:
            status, nxt = "deferred", timedelta(seconds=backoff(attempts))
        else:
            status, nxt = "bounced", None
        with pool.connection() as c:
            c.execute(
                "UPDATE outbound SET status = %s, last_code = %s, last_text = %s, updated_at = now(), "
                "next_at = CASE WHEN %s::interval IS NULL THEN next_at ELSE now() + %s::interval END "
                "WHERE id = %s", (status, code, text[:500], nxt, nxt, oid))
        if status == "bounced":
            reason = text if 500 <= code else f"{text} (đã thử {attempts} lần)"
            bounce(r, uid, smid, rcpt, code, reason, key=f"bounce:{oid}")
        store.notify(r, uid, "outbound", id=oid, rcpt=rcpt, status=status, code=code,
                     ms=round((time.monotonic() - t0) * 1000))
    return len(rows)
