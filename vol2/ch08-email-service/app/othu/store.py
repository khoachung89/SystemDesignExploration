"""Putting a message into one person's mailbox."""
import json

from . import blobs, config, mail
from .db import pool


def add_blob_ref(cur, key: str, size: int, n: int = 1) -> None:
    cur.execute(
        "INSERT INTO blobs (key, size, refs) VALUES (%s, %s, %s) "
        "ON CONFLICT (key) DO UPDATE SET refs = blobs.refs + EXCLUDED.refs",
        (key, size, n),
    )


def find_thread(cur, user_id: int, p: mail.Parsed) -> int:
    """A reply carries the Message-ID of what it answers. Look those up in
    this user's index; if none is known, it starts a new conversation."""
    refs = [r for r in [p.in_reply_to, *p.references] if r]
    if refs:
        row = cur.execute(
            "SELECT thread_id FROM thread_index WHERE user_id = %s AND message_id_hdr = ANY(%s) LIMIT 1",
            (user_id, refs),
        ).fetchone()
        if row:
            return row[0]
    return cur.execute("SELECT nextval('thread_ids')").fetchone()[0]


def deliver(user_id: int, folder: str, raw_key: str, raw_size: int, p: mail.Parsed,
            dedup_key: str, spam: tuple[float, list[str]] = (0, []), read: bool = False):
    """Insert one copy. Returns (message_id, thread_id), or None if this copy
    was already delivered (the worker can safely see the same event twice)."""
    with pool.connection() as c, c.transaction(), c.cursor() as cur:
        thread_id = find_thread(cur, user_id, p)
        row = cur.execute(
            """INSERT INTO messages (user_id, thread_id, folder, from_addr, from_name, to_addrs,
                 cc_addrs, subject, snippet, body, message_id_hdr, sent_at, is_read, spam_score,
                 spam_why, raw_blob, attach_count, dedup_key, fts)
               VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,
                 setweight(to_tsvector('simple', unaccent(%s)), 'A') ||
                 setweight(to_tsvector('simple', unaccent(%s)), 'B') ||
                 setweight(to_tsvector('simple', unaccent(%s)), 'C'))
               ON CONFLICT (user_id, dedup_key) DO NOTHING
               RETURNING id""",
            (user_id, thread_id, folder, p.from_addr, p.from_name, p.to, p.cc, p.subject,
             mail.snippet(p.text), p.text[:100_000], p.message_id, p.date, read, spam[0],
             "; ".join(spam[1]), raw_key, len(p.attachments), dedup_key,
             p.subject, f"{p.from_name} {p.from_addr}", p.text[:100_000]),
        ).fetchone()
        if row is None:
            return None
        msg_id = row[0]
        cur.execute(
            "INSERT INTO thread_index (user_id, message_id_hdr, thread_id) VALUES (%s,%s,%s) "
            "ON CONFLICT DO NOTHING", (user_id, p.message_id, thread_id))
        add_blob_ref(cur, raw_key, raw_size)
        for i, a in enumerate(p.attachments):
            key = blobs.put(a.data)
            add_blob_ref(cur, key, len(a.data))
            cur.execute(
                "INSERT INTO attachments (user_id, message_id, idx, filename, content_type, size, blob) "
                "VALUES (%s,%s,%s,%s,%s,%s,%s)",
                (user_id, msg_id, i, a.filename, a.content_type, len(a.data), key))
    return msg_id, thread_id


def notify(r, user_id: int, kind: str, **data) -> None:
    r.publish(f"evt:{user_id}", json.dumps({"type": kind, **data}, ensure_ascii=False))


def local_part_users(addresses: list[str]) -> dict[str, int]:
    local = [a for a in addresses if a.endswith("@" + config.DOMAIN)]
    if not local:
        return {}
    with pool.connection() as c:
        return dict(c.execute("SELECT address, id FROM users WHERE address = ANY(%s)", (local,)).fetchall())
