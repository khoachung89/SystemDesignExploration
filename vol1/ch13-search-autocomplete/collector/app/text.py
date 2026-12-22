"""Text rules shared by the collector and the builder.

display form: how a query is shown and counted ("Hà  Nội " -> "hà nội")
folded key:   how it is indexed (marks removed: "ha noi"); must match Go's fold.Key
"""
import re
import unicodedata

_SPACE = re.compile(r"\s+")
_PLAIN = {}
for base, marked in {
    "a": "àáảãạăằắẳẵặâầấẩẫậ",
    "e": "èéẻẽẹêềếểễệ",
    "i": "ìíỉĩị",
    "o": "òóỏõọôồốổỗộơờớởỡợ",
    "u": "ùúủũụưừứửữự",
    "y": "ỳýỷỹỵ",
    "d": "đ",
}.items():
    for ch in marked:
        _PLAIN[ch] = base

MAX_LEN = 80


def display(q: str) -> str:
    # NFC so "à" typed as a + combining mark counts as the same query
    return _SPACE.sub(" ", unicodedata.normalize("NFC", q)).strip().lower()


def fold(q: str) -> str:
    return "".join(_PLAIN.get(ch, ch) for ch in display(q))


def first_char(q: str) -> str:
    k = fold(q)
    return k[0] if k else ""


def valid(q: str) -> bool:
    d = display(q)
    return 0 < len(d) <= MAX_LEN and any(ch.isalnum() for ch in d)
