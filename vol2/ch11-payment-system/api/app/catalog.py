"""A tiny made-up shop: three sellers, a few products, prices in VND."""
PRODUCTS = {
    "tra-sen":   {"seller_id": "s-tra",  "name": "Trà sen hộp 100 g",        "price": 185000},
    "tra-oolong": {"seller_id": "s-tra", "name": "Ô long rang củi 200 g",    "price": 240000},
    "chen-men":  {"seller_id": "s-gom",  "name": "Bộ chén men lam 6 chiếc",  "price": 420000},
    "binh-hoa":  {"seller_id": "s-gom",  "name": "Bình hoa gốm mộc",         "price": 315000},
    "so-tay":    {"seller_id": "s-sach", "name": "Sổ tay giấy dó",           "price": 95000},
    "sach-anh":  {"seller_id": "s-sach", "name": "Sách ảnh phố cũ",          "price": 360000},
}


def items_for(cart: list[dict]) -> list[dict]:
    """Turn a cart into one payment order per seller. Prices come from the
    server, never from the browser."""
    per_seller: dict[str, int] = {}
    for line in cart:
        p = PRODUCTS.get(line["product_id"])
        qty = int(line.get("qty", 1))
        if p is None or not 1 <= qty <= 20:
            raise ValueError(f"sản phẩm hoặc số lượng không hợp lệ: {line}")
        per_seller[p["seller_id"]] = per_seller.get(p["seller_id"], 0) + p["price"] * qty
    if not per_seller:
        raise ValueError("giỏ hàng trống")
    return [{"seller_id": s, "amount": a} for s, a in sorted(per_seller.items())]
