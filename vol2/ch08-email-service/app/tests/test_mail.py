from othu import mail, outbound


def test_build_then_parse_keeps_fields_and_attachment():
    raw, mid = mail.build(
        from_addr="lan@othu.test", from_name="Nguyễn Thị Lan", to=["minh@othu.test"], cc=["an@othu.test"],
        subject="Kế hoạch tuần", body="Họp lúc 9 giờ.", domain="othu.test",
        attachments=[mail.Attachment("lịch.pdf", "application/pdf", b"%PDF-1.4 demo")])
    p = mail.parse(raw)
    assert p.from_addr == "lan@othu.test" and p.from_name == "Nguyễn Thị Lan"
    assert p.to == ["minh@othu.test"] and p.cc == ["an@othu.test"]
    assert p.subject == "Kế hoạch tuần" and p.message_id == mid
    assert p.text == "Họp lúc 9 giờ."
    assert len(p.attachments) == 1 and p.attachments[0].data == b"%PDF-1.4 demo"
    assert p.attachments[0].filename == "lịch.pdf"


def test_reply_carries_threading_headers():
    raw, _ = mail.build(from_addr="a@othu.test", from_name="", to=["b@othu.test"], cc=[], subject="Re: x",
                        body="ok", domain="othu.test", in_reply_to="<1@othu.test>")
    p = mail.parse(raw)
    assert p.in_reply_to == "<1@othu.test>" and "<1@othu.test>" in p.references


def test_header_to_differs_from_envelope():
    raw, _ = mail.build(from_addr="a@othu.test", from_name="", to=[], cc=[], subject="s", body="b",
                        domain="othu.test", header_to="toan-cong-ty@othu.test")
    assert mail.parse(raw).to == ["toan-cong-ty@othu.test"]


def test_html_only_body_becomes_text():
    raw = (b"From: x@xa.test\r\nTo: lan@othu.test\r\nSubject: h\r\nContent-Type: text/html; charset=utf-8\r\n\r\n"
           b"<p>Xin <b>ch\xc3\xa0o</b></p><script>alert(1)</script>")
    p = mail.parse(raw)
    assert "Xin" in p.text and "chào" in p.text and "alert" not in p.text


def test_spam_score_rules():
    clean = mail.parse(mail.build(from_addr="a@xa.test", from_name="", to=["lan@othu.test"], cc=[],
                                  subject="Lịch họp", body="Gặp nhau thứ hai.", domain="xa.test")[0])
    spammy = mail.parse(mail.build(from_addr="a@xa.test", from_name="", to=["lan@othu.test"], cc=[],
                                   subject="BẠN ĐÃ TRÚNG THƯỞNG!!!", body="winner " + " ".join(
                                       f"http://x.example/{i}" for i in range(6)), domain="xa.test")[0])
    assert mail.spam_score(clean)[0] == 0
    score, why = mail.spam_score(spammy)
    assert score >= 5 and len(why) >= 3


def test_normalize_subject_and_address():
    assert mail.normalize_subject("Re: RE: Fwd: Báo cáo") == "báo cáo"
    assert mail.valid_address("nv001@othu.test") and not mail.valid_address("khong co @")


def test_backoff_doubles_and_caps():
    assert [outbound.backoff(n) for n in (1, 2, 3)] == [5, 10, 20]
    assert outbound.backoff(20) == 300
