"""Pure functions: read a raw message, build one, score it for spam.
Kept free of database code so they are easy to unit test."""
import html
import re
import secrets
import time
from dataclasses import dataclass, field
from email import policy
from email.message import EmailMessage
from email.parser import BytesParser
from email.utils import format_datetime, getaddresses, parseaddr, parsedate_to_datetime
from datetime import datetime, timezone

ADDR_RE = re.compile(r"^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$")


def valid_address(a: str) -> bool:
    return bool(ADDR_RE.match(a or ""))


@dataclass
class Attachment:
    filename: str
    content_type: str
    data: bytes


@dataclass
class Parsed:
    from_addr: str
    from_name: str
    to: list[str]
    cc: list[str]
    subject: str
    message_id: str
    in_reply_to: str
    references: list[str]
    date: datetime
    text: str
    attachments: list[Attachment] = field(default_factory=list)
    received_hops: int = 0
    link_count: int = 0


def _html_to_text(s: str) -> str:
    s = re.sub(r"(?is)<(script|style).*?</\1>", " ", s)
    s = re.sub(r"(?i)<br\s*/?>|</p>", "\n", s)
    return html.unescape(re.sub(r"<[^>]+>", " ", s))


def parse(raw: bytes) -> Parsed:
    m = BytesParser(policy=policy.default).parsebytes(raw)
    name, addr = parseaddr(str(m.get("From", "")))
    body = m.get_body(preferencelist=("plain", "html"))
    text = ""
    if body is not None:
        try:
            text = body.get_content()
        except (LookupError, ValueError):
            text = body.get_payload(decode=True).decode("utf-8", "replace")
        if body.get_content_type() == "text/html":
            text = _html_to_text(text)
    atts = []
    for part in m.iter_attachments():
        data = part.get_payload(decode=True) or b""
        atts.append(Attachment(part.get_filename() or "tep-dinh-kem", part.get_content_type(), data))
    try:
        date = parsedate_to_datetime(str(m["Date"])) if m["Date"] else datetime.now(timezone.utc)
        if date.tzinfo is None:
            date = date.replace(tzinfo=timezone.utc)
    except (TypeError, ValueError):
        date = datetime.now(timezone.utc)
    refs = str(m.get("References", "")).split()
    return Parsed(
        from_addr=addr.lower(),
        from_name=name,
        to=[a.lower() for _, a in getaddresses([str(v) for v in m.get_all("To", [])]) if a],
        cc=[a.lower() for _, a in getaddresses([str(v) for v in m.get_all("Cc", [])]) if a],
        subject=str(m.get("Subject", "")).strip(),
        message_id=str(m.get("Message-ID", "")).strip() or f"<none-{secrets.token_hex(8)}@local>",
        in_reply_to=str(m.get("In-Reply-To", "")).strip(),
        references=refs,
        date=date,
        text=text.strip(),
        attachments=atts,
        received_hops=len(m.get_all("Received", [])),
        link_count=len(re.findall(r"https?://", text)),
    )


def new_message_id(domain: str) -> str:
    return f"<{int(time.time() * 1000)}.{secrets.token_hex(6)}@{domain}>"


def build(
    *, from_addr: str, from_name: str, to: list[str], cc: list[str], subject: str, body: str,
    domain: str, in_reply_to: str = "", references: list[str] | None = None,
    attachments: list[Attachment] | None = None, header_to: str = "",
) -> tuple[bytes, str]:
    m = EmailMessage()
    m["From"] = f"{from_name} <{from_addr}>" if from_name else from_addr
    # header_to lets a list message show one address while the envelope
    # (the SMTP RCPT lines) carries the real recipients.
    m["To"] = header_to or ", ".join(to)
    if cc:
        m["Cc"] = ", ".join(cc)
    m["Subject"] = subject
    m["Date"] = format_datetime(datetime.now(timezone.utc))
    mid = new_message_id(domain)
    m["Message-ID"] = mid
    if in_reply_to:
        m["In-Reply-To"] = in_reply_to
        m["References"] = " ".join((references or []) + [in_reply_to])
    m.set_content(body)
    for a in attachments or []:
        maintype, _, subtype = a.content_type.partition("/")
        m.add_attachment(a.data, maintype=maintype or "application",
                         subtype=subtype or "octet-stream", filename=a.filename)
    return m.as_bytes(policy=policy.SMTP), mid


SPAM_WORDS = [
    "trúng thưởng", "miễn phí 100%", "nhận ngay", "chuyển khoản gấp", "click vào đây",
    "free money", "winner", "act now", "100% free", "lottery",
]


def spam_score(p: Parsed) -> tuple[float, list[str]]:
    """Each rule adds points; the total decides inbox or spam. Real filters
    learn the weights from millions of reports; these are hand-picked."""
    score, why = 0.0, []
    hay = f"{p.subject}\n{p.text}".lower()
    hits = [w for w in SPAM_WORDS if w in hay]
    if hits:
        score += 2.5 * len(hits)
        why.append(f"từ khóa: {', '.join(hits)}")
    letters = [c for c in p.subject if c.isalpha()]
    if len(letters) >= 8 and sum(c.isupper() for c in letters) / len(letters) > 0.7:
        score += 2
        why.append("tiêu đề viết hoa gần hết")
    if p.subject.count("!") >= 3:
        score += 1.5
        why.append("nhiều dấu chấm than")
    if p.link_count >= 5:
        score += 2
        why.append(f"{p.link_count} đường link")
    if not p.text:
        score += 1
        why.append("thân thư trống")
    return round(score, 1), why


def normalize_subject(s: str) -> str:
    return re.sub(r"^(\s*(re|fw|fwd|tl|trả lời)\s*:\s*)+", "", s, flags=re.I).strip().lower()


def snippet(text: str, n: int = 140) -> str:
    return re.sub(r"\s+", " ", text)[:n]
