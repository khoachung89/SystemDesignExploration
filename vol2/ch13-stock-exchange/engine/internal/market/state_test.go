package market

import (
	"math/rand/v2"
	"testing"
)

func fund(s *State, seq *int64, acct string) {
	*seq++
	s.Apply(Cmd{Type: "fund", Account: acct, ClientID: "seed", Cash: 1_000_000_000,
		Shares: map[string]int64{"MAY": 1000, "GOM": 1000, "GIO": 1000}}, *seq, *seq)
}

func run(s *State, seq *int64, c Cmd) []Event {
	*seq++
	return s.Apply(c, *seq, *seq)
}

func types(evs []Event) string {
	out := ""
	for _, e := range evs {
		out += e.Type + " "
	}
	return out
}

func TestPriceTimePriority(t *testing.T) {
	s, seq := NewState(), int64(0)
	for _, a := range []string{"a", "b", "c", "d"} {
		fund(s, &seq, a)
	}
	run(s, &seq, Cmd{Type: "new", Account: "a", Symbol: "MAY", Side: "sell", Price: 25100, Qty: 10})
	run(s, &seq, Cmd{Type: "new", Account: "b", Symbol: "MAY", Side: "sell", Price: 25000, Qty: 10})
	run(s, &seq, Cmd{Type: "new", Account: "c", Symbol: "MAY", Side: "sell", Price: 25000, Qty: 10})
	evs := run(s, &seq, Cmd{Type: "new", Account: "d", Symbol: "MAY", Side: "buy", Price: 25100, Qty: 25})
	var trades []Event
	for _, e := range evs {
		if e.Type == "trade" {
			trades = append(trades, e)
		}
	}
	if len(trades) != 3 || trades[0].Seller != "b" || trades[1].Seller != "c" || trades[2].Seller != "a" {
		t.Fatalf("wrong order: %+v", trades)
	}
	if trades[0].Price != 25000 || trades[2].Price != 25100 || trades[2].Qty != 5 {
		t.Fatalf("wrong prices: %+v", trades)
	}
	// d reserved 25100*25 but paid 25000*20 + 25100*5: the 2000 difference comes back
	if d := s.Accounts["d"]; d.Cash != 1_000_000_000-25000*20-25100*5 || d.CashHeld != 0 || d.Pos["MAY"] != 1025 {
		t.Fatalf("buyer settled wrong: %+v", d)
	}
	for _, c := range s.Check() {
		if !c.OK {
			t.Fatalf("%s: %s", c.Name, c.Detail)
		}
	}
}

func TestIOCAndCancelAndSelfTrade(t *testing.T) {
	s, seq := NewState(), int64(0)
	fund(s, &seq, "a")
	fund(s, &seq, "b")
	run(s, &seq, Cmd{Type: "new", Account: "a", Symbol: "GIO", Side: "sell", Price: 12000, Qty: 5})
	evs := run(s, &seq, Cmd{Type: "new", Account: "b", Symbol: "GIO", Side: "buy", Price: 12000, Qty: 8, TIF: "ioc"})
	if types(evs) != "accepted trade filled canceled " {
		t.Fatalf("ioc: %s", types(evs))
	}
	if _, ask := s.Books["GIO"].Best(); ask != 0 {
		t.Fatal("ioc remainder should not rest")
	}
	run(s, &seq, Cmd{Type: "new", Account: "a", Symbol: "GIO", Side: "sell", Price: 12100, Qty: 5})
	evs = run(s, &seq, Cmd{Type: "new", Account: "a", Symbol: "GIO", Side: "buy", Price: 12100, Qty: 5})
	if types(evs) != "accepted canceled " || evs[1].Reason != "self_trade" {
		t.Fatalf("self trade: %s", types(evs))
	}
	evs = run(s, &seq, Cmd{Type: "cancel", Account: "b", OrderID: 3})
	if evs[0].Type != "rejected" {
		t.Fatal("b must not cancel a's order")
	}
	evs = run(s, &seq, Cmd{Type: "cancel", Account: "a", OrderID: 3})
	if evs[0].Type != "canceled" || s.Accounts["a"].PosHeld["GIO"] != 0 {
		t.Fatalf("cancel: %+v", evs)
	}
	evs = run(s, &seq, Cmd{Type: "new", Account: "a", Symbol: "GIO", Side: "buy", Price: 12005, Qty: 1})
	if evs[0].Reason != "off_tick" {
		t.Fatal("tick check")
	}
	evs = run(s, &seq, Cmd{Type: "new", Account: "a", Symbol: "GIO", Side: "sell", Price: 12000, Qty: 99999})
	if evs[0].Reason != "insufficient_shares" {
		t.Fatal("share check")
	}
}

func TestDuplicateClientID(t *testing.T) {
	s, seq := NewState(), int64(0)
	fund(s, &seq, "a")
	if evs := run(s, &seq, Cmd{Type: "fund", Account: "a", ClientID: "seed", Cash: 5}); evs[0].Type != "duplicate" {
		t.Fatal("fund twice")
	}
	run(s, &seq, Cmd{Type: "new", Account: "a", ClientID: "x1", Symbol: "MAY", Side: "buy", Price: 24000, Qty: 1})
	evs := run(s, &seq, Cmd{Type: "new", Account: "a", ClientID: "x1", Symbol: "MAY", Side: "buy", Price: 24000, Qty: 1})
	if evs[0].Type != "duplicate" || evs[0].OrderID != 1 || len(s.Open) != 1 {
		t.Fatalf("dup: %+v", evs)
	}
}

// TestReplayIsDeterministic feeds the same random commands into two states
// and checks they end identical, which is what the standby relies on.
func TestReplayIsDeterministic(t *testing.T) {
	r := rand.New(rand.NewPCG(1, 2))
	var cmds []Cmd
	accts := []string{"a", "b", "c", "d", "e"}
	for _, a := range accts {
		cmds = append(cmds, Cmd{Type: "fund", Account: a, Cash: 1_000_000_000, Shares: map[string]int64{"MAY": 5000, "GOM": 5000, "GIO": 5000}})
	}
	for i := 0; i < 20000; i++ {
		sym := Symbols[r.IntN(3)]
		side := "buy"
		if r.IntN(2) == 0 {
			side = "sell"
		}
		c := Cmd{Type: "new", Account: accts[r.IntN(5)], Symbol: sym.Code, Side: side,
			Price: sym.Base + int64(r.IntN(21)-10)*sym.Tick, Qty: int64(1 + r.IntN(50))}
		if r.IntN(5) == 0 {
			c.TIF = "ioc"
		}
		if r.IntN(6) == 0 {
			c = Cmd{Type: "cancel", Account: accts[r.IntN(5)], OrderID: int64(1 + r.IntN(i+1))}
		}
		cmds = append(cmds, c)
	}
	a, b := NewState(), NewState()
	var tradesA int
	for i, c := range cmds {
		for _, e := range a.Apply(c, int64(i+1), int64(i)) {
			if e.Type == "trade" {
				tradesA++
			}
		}
		b.Apply(c, int64(i+1), int64(i))
	}
	if a.Digest() != b.Digest() || a.ESeq != b.ESeq {
		t.Fatal("replay diverged")
	}
	if tradesA < 1000 {
		t.Fatalf("too few trades to be a useful test: %d", tradesA)
	}
	for _, c := range a.Check() {
		if !c.OK {
			t.Fatalf("%s: %s", c.Name, c.Detail)
		}
	}
}
