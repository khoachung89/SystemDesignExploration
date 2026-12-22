"""Double-entry postings. Every function takes an open transaction and
writes one balanced ledger transaction, keyed by a reference that makes a
second posting of the same thing a no-op."""
import uuid

from . import config


def fee_of(amount: int, per_mille: int) -> int:
    return amount * per_mille // 1000


def post(cur, ref: str, kind: str, memo: str, lines: list[tuple[str, int, int]]) -> bool:
    """lines: (account, debit, credit). Returns False if ref was already posted."""
    tid = uuid.uuid4()
    cur.execute("INSERT INTO ledger_txns (id, ref, kind, memo) VALUES (%s,%s,%s,%s) ON CONFLICT (ref) DO NOTHING",
                (tid, ref, kind, memo))
    if cur.rowcount == 0:
        return False
    for account, debit, credit in lines:
        if debit == 0 and credit == 0:
            continue
        cur.execute("INSERT INTO ledger_entries (txn_id, account_id, debit, credit) VALUES (%s,%s,%s,%s)",
                    (tid, account, debit, credit))
        if account.startswith("seller:"):
            cur.execute("UPDATE wallets SET balance = balance + %s - %s, updated_at = now() WHERE seller_id = %s",
                        (credit, debit, account.removeprefix("seller:")))
    return True


def seller_split(orders: list[dict], ratio_num: int = 1, ratio_den: int = 1) -> tuple[list[tuple[str, int, int]], int]:
    """Each seller's net and the platform's commission, for the whole sale or
    a share of it (ratio_num/ratio_den). Rounding goes to the last seller so
    the parts always add up to exactly the share."""
    lines, commission = [], 0
    total = sum(o["amount"] for o in orders)
    share_total = total * ratio_num // ratio_den
    used = 0
    for i, o in enumerate(orders):
        part = share_total - used if i == len(orders) - 1 else o["amount"] * ratio_num // ratio_den
        used += part
        c = fee_of(part, config.COMMISSION_PER_MILLE)
        commission += c
        lines.append((f"seller:{o['seller_id']}", part - c))
    return [(a, 0, net) for a, net in lines], commission


def post_payment(cur, checkout: dict, orders: list[dict]) -> bool:
    amount = checkout["amount"]
    psp_fee = fee_of(amount, config.PSP_FEE_PER_MILLE)
    sellers, commission = seller_split(orders)
    return post(cur, f"pay:{checkout['id']}", "payment", f"Thanh toán {amount:,} từ {checkout['buyer']}".replace(",", "."), [
        ("psp_clearing", amount - psp_fee, 0),
        ("psp_fees", psp_fee, 0),
        *sellers,
        ("commission", 0, commission),
    ])


def post_refund(cur, refund: dict, checkout: dict, orders: list[dict]) -> bool:
    """A refund takes the money back from the sellers and the platform in the
    same proportions. The provider keeps its fee, so clearing goes down by the
    full refund."""
    sellers, commission = seller_split(orders, refund["amount"], checkout["amount"])
    return post(cur, f"refund:{refund['id']}", "refund", f"Hoàn {refund['amount']:,} cho {checkout['buyer']}".replace(",", "."), [
        *[(a, c, 0) for a, _, c in sellers],
        ("commission", commission, 0),
        ("psp_clearing", 0, refund["amount"]),
    ])


def post_payout(cur, day: str, net: int) -> bool:
    if net == 0:
        return False
    if net > 0:
        lines = [("bank", net, 0), ("psp_clearing", 0, net)]
    else:
        lines = [("psp_clearing", -net, 0), ("bank", 0, -net)]
    return post(cur, f"payout:{day}", "payout", f"Cổng thanh toán chuyển tiền ngày {day}", lines)
