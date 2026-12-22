"""Search-friendly text: lower case, Vietnamese marks removed, so "hoa sua" finds "Hoa Sữa"."""
import unicodedata


def plain(s: str) -> str:
    s = s.replace("đ", "d").replace("Đ", "D")
    s = unicodedata.normalize("NFD", s)
    return "".join(ch for ch in s if unicodedata.category(ch) != "Mn").lower()
