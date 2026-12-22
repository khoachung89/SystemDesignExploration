"""Daily reconciliation: compare the provider's settlement file with our books."""
import csv
import io
from datetime import date

from . import config, ledger, psp
from .db import pool


def run(day: str) -> dict:
    date.fromisoformat(day)
    text = psp.settlement(day)
    theirs = {(r["type"], r["merchant_ref"]): r for r in csv.DictReader(io.StringIO(text))}
    issues, matched, net = [], 0, 0
    with pool.connection() as c:
        pays = c.execute("""SELECT c.id, c.amount, c.psp_session, t.ref IS NOT NULL AS posted
                            FROM checkouts c LEFT JOIN ledger_txns t ON t.ref = 'pay:' || c.id
                            WHERE c.paid_at >= %s::date AND c.paid_at < %s::date + 1""", (day, day)).fetchall()
        refs = c.execute("""SELECT r.id, r.amount, c.psp_session, r.checkout_id, t.ref IS NOT NULL AS posted
                            FROM refunds r JOIN checkouts c ON c.id = r.checkout_id
                            LEFT JOIN ledger_txns t ON t.ref = 'refund:' || r.id
                            WHERE r.status='succeeded' AND r.created_at >= %s::date AND r.created_at < %s::date + 1""",
                         (day, day)).fetchall()
        ours = {("payment", str(p["id"])): (p, p["amount"], ledger.fee_of(p["amount"], config.PSP_FEE_PER_MILLE)) for p in pays}
        ours |= {("refund", str(r["id"])): (r, -r["amount"], 0) for r in refs}

        def issue(kind, key, note, o=None, t=None, row=None):
            issues.append({"kind": kind, "session_id": (row or {}).get("psp_session") or (row or {}).get("session_id"),
                           "checkout_id": (row or {}).get("checkout_id") or ((row or {}).get("id") if key[0] == "payment" else None),
                           "ours": o, "theirs": t, "note": note})

        for key, line in theirs.items():
            amt, fee = int(line["amount"]), int(line["fee"])
            if key not in ours:
                known = c.execute("SELECT id FROM checkouts WHERE id::text=%s OR psp_session=%s",
                                  (line["merchant_ref"], line["session_id"])).fetchone() if key[0] == "payment" else None
                if known:
                    issue("missing_in_ledger", key, "Cổng thanh toán đã thu, sổ ta chưa ghi nhận", None, amt,
                          {"session_id": line["session_id"], "checkout_id": known["id"]})
                else:
                    issue("unknown_at_psp", key, "Cổng thanh toán có giao dịch không khớp đơn nào của ta", None, amt,
                          {"session_id": line["session_id"]})
                continue
            row, o_amt, o_fee = ours[key]
            if not row["posted"]:
                issue("missing_in_ledger", key, "Đơn đã thành công nhưng chưa có bút toán", o_amt, amt, row)
            elif amt != o_amt:
                issue("amount_mismatch", key, "Số tiền hai bên khác nhau", o_amt, amt, row)
            elif fee != o_fee:
                issue("fee_mismatch", key, "Phí cổng thanh toán khác hợp đồng", o_fee, fee, row)
            else:
                matched += 1
                net += int(line["net"])
        for key, (row, o_amt, _) in ours.items():
            if key not in theirs:
                issue("missing_at_psp", key, "Ta ghi nhận nhưng file của cổng thanh toán không có", o_amt, None, row)

        payout = None
        if not issues and ledger.post_payout(c.cursor(), day, net):
            payout = net
        run_id = c.execute("""INSERT INTO recon_runs (day, psp_lines, matched, issues, payout)
                              VALUES (%s,%s,%s,%s,%s) RETURNING id""",
                           (day, len(theirs), matched, len(issues), payout)).fetchone()["id"]
        for i in issues:
            c.execute("""INSERT INTO recon_items (run_id, kind, session_id, checkout_id, ours, theirs, note)
                         VALUES (%s,%s,%s,%s,%s,%s,%s)""",
                      (run_id, i["kind"], i["session_id"], i["checkout_id"], i["ours"], i["theirs"], i["note"]))
    return {"run_id": run_id, "day": day, "psp_lines": len(theirs), "ours": len(ours), "matched": matched,
            "issues": issues, "payout": payout}
