package market

import (
	"fmt"
	"hash/fnv"
	"sort"
)

// Symbol describes one tradable code. All three are invented for this lab.
type Symbol struct {
	Code string `json:"code"`
	Name string `json:"name"`
	Base int64  `json:"base"` // reference price at the start of the day
	Tick int64  `json:"tick"`
}

var Symbols = []Symbol{
	{"MAY", "Công ty Mây Trắng (giả lập)", 25000, 50},
	{"GOM", "Gốm Bát Tràng Số (giả lập)", 48000, 100},
	{"GIO", "Năng lượng Gió Lộng (giả lập)", 12000, 10},
}

func SymbolByCode(c string) (Symbol, bool) {
	for _, s := range Symbols {
		if s.Code == c {
			return s, true
		}
	}
	return Symbol{}, false
}

type Account struct {
	ID       string           `json:"id"`
	Cash     int64            `json:"cash"`      // free to spend
	CashHeld int64            `json:"cash_held"` // reserved by open buy orders
	Pos      map[string]int64 `json:"pos"`       // free shares
	PosHeld  map[string]int64 `json:"pos_held"`  // reserved by open sell orders
}

// Cmd is what the sequencer writes to the journal. Seq and TS are stamped by
// the sequencer, never by the caller, so replay is exact.
type Cmd struct {
	Type     string           `json:"type"` // new, cancel, fund
	Account  string           `json:"account"`
	ClientID string           `json:"client_id,omitempty"`
	Symbol   string           `json:"symbol,omitempty"`
	Side     string           `json:"side,omitempty"`
	Price    int64            `json:"price,omitempty"`
	Qty      int64            `json:"qty,omitempty"`
	TIF      string           `json:"tif,omitempty"`
	OrderID  int64            `json:"order_id,omitempty"`
	Cash     int64            `json:"cash,omitempty"`
	Shares   map[string]int64 `json:"shares,omitempty"`
}

// Event is an output of the engine. Downstream readers (market data, the
// reporter) only ever see events, never commands.
type Event struct {
	ESeq      int64  `json:"eseq"`
	Seq       int64  `json:"seq"`
	TS        int64  `json:"ts"`
	Type      string `json:"type"` // accepted rejected duplicate trade filled canceled funded
	OrderID   int64  `json:"order_id,omitempty"`
	Account   string `json:"account,omitempty"`
	ClientID  string `json:"client_id,omitempty"`
	Symbol    string `json:"symbol,omitempty"`
	Side      string `json:"side,omitempty"`
	Price     int64  `json:"price,omitempty"`
	Qty       int64  `json:"qty,omitempty"`
	Left      int64  `json:"left,omitempty"`
	TIF       string `json:"tif,omitempty"`
	Reason    string `json:"reason,omitempty"`
	Buyer     string `json:"buyer,omitempty"`
	Seller    string `json:"seller,omitempty"`
	BuyOrder  int64  `json:"buy_order,omitempty"`
	SellOrder int64  `json:"sell_order,omitempty"`
	Aggressor string `json:"aggressor,omitempty"`
}

type SymStats struct {
	Last   int64 `json:"last"`
	Volume int64 `json:"volume"`
	Trades int64 `json:"trades"`
}

type State struct {
	Seq        int64
	ESeq       int64
	NextOrder  int64
	Books      map[string]*Book
	Accounts   map[string]*Account
	Open       map[int64]*Order
	Clients    map[string]int64 // account|client_id -> order id (or -1 for fund)
	Stats      map[string]*SymStats
	FundedCash int64
	FundedPos  map[string]int64
}

func NewState() *State {
	s := &State{Books: map[string]*Book{}, Accounts: map[string]*Account{}, Open: map[int64]*Order{},
		Clients: map[string]int64{}, Stats: map[string]*SymStats{}, FundedPos: map[string]int64{}}
	for _, sym := range Symbols {
		s.Books[sym.Code] = NewBook(sym.Code)
		s.Stats[sym.Code] = &SymStats{Last: sym.Base}
	}
	return s
}

func (s *State) account(id string) *Account {
	a := s.Accounts[id]
	if a == nil {
		a = &Account{ID: id, Pos: map[string]int64{}, PosHeld: map[string]int64{}}
		s.Accounts[id] = a
	}
	return a
}

type emitter struct {
	s   *State
	seq int64
	ts  int64
	out []Event
}

func (e *emitter) add(ev Event) {
	e.s.ESeq++
	ev.ESeq, ev.Seq, ev.TS = e.s.ESeq, e.seq, e.ts
	e.out = append(e.out, ev)
}

// Apply runs one sequenced command and returns the events it produced.
func (s *State) Apply(c Cmd, seq, ts int64) []Event {
	s.Seq = seq
	e := &emitter{s: s, seq: seq, ts: ts}
	switch c.Type {
	case "fund":
		s.fund(e, c)
	case "new":
		s.newOrder(e, c, ts)
	case "cancel":
		s.cancel(e, c)
	default:
		e.add(Event{Type: "rejected", Account: c.Account, Reason: "unknown_command"})
	}
	return e.out
}

func (s *State) fund(e *emitter, c Cmd) {
	if c.ClientID != "" {
		k := c.Account + "|" + c.ClientID
		if _, dup := s.Clients[k]; dup {
			e.add(Event{Type: "duplicate", Account: c.Account, ClientID: c.ClientID})
			return
		}
		s.Clients[k] = -1
	}
	a := s.account(c.Account)
	a.Cash += c.Cash
	s.FundedCash += c.Cash
	// iterate symbols in fixed order so the event list is deterministic
	for _, sym := range Symbols {
		if q := c.Shares[sym.Code]; q > 0 {
			a.Pos[sym.Code] += q
			s.FundedPos[sym.Code] += q
		}
	}
	e.add(Event{Type: "funded", Account: c.Account, ClientID: c.ClientID, Price: c.Cash})
}

func (s *State) reject(e *emitter, c Cmd, why string) {
	e.add(Event{Type: "rejected", Account: c.Account, ClientID: c.ClientID, Symbol: c.Symbol, Side: c.Side,
		Price: c.Price, Qty: c.Qty, Reason: why})
}

func (s *State) newOrder(e *emitter, c Cmd, ts int64) {
	sym, ok := SymbolByCode(c.Symbol)
	switch {
	case !ok:
		s.reject(e, c, "unknown_symbol")
		return
	case c.Side != "buy" && c.Side != "sell":
		s.reject(e, c, "bad_side")
		return
	case c.Qty <= 0 || c.Price <= 0:
		s.reject(e, c, "bad_qty_or_price")
		return
	case c.Price%sym.Tick != 0:
		s.reject(e, c, "off_tick")
		return
	}
	if c.TIF == "" {
		c.TIF = "gtc"
	}
	if c.ClientID != "" {
		if id, dup := s.Clients[c.Account+"|"+c.ClientID]; dup {
			e.add(Event{Type: "duplicate", OrderID: id, Account: c.Account, ClientID: c.ClientID})
			return
		}
	}
	a := s.account(c.Account)
	if c.Side == "buy" {
		need := c.Price * c.Qty
		if a.Cash < need {
			s.reject(e, c, "insufficient_cash")
			return
		}
		a.Cash -= need
		a.CashHeld += need
	} else {
		if a.Pos[c.Symbol] < c.Qty {
			s.reject(e, c, "insufficient_shares")
			return
		}
		a.Pos[c.Symbol] -= c.Qty
		a.PosHeld[c.Symbol] += c.Qty
	}
	s.NextOrder++
	o := &Order{ID: s.NextOrder, Account: c.Account, ClientID: c.ClientID, Symbol: c.Symbol, Side: c.Side,
		Price: c.Price, Qty: c.Qty, Left: c.Qty, TIF: c.TIF, TS: ts}
	if c.ClientID != "" {
		s.Clients[c.Account+"|"+c.ClientID] = o.ID
	}
	e.add(Event{Type: "accepted", OrderID: o.ID, Account: o.Account, ClientID: o.ClientID, Symbol: o.Symbol,
		Side: o.Side, Price: o.Price, Qty: o.Qty, Left: o.Left, TIF: o.TIF})
	s.match(e, o)
}

func crosses(o *Order, resting *Order) bool {
	if o.Side == "buy" {
		return resting.Price <= o.Price
	}
	return resting.Price >= o.Price
}

// match walks the opposite side best price first, oldest order first.
func (s *State) match(e *emitter, o *Order) {
	b := s.Books[o.Symbol]
	st := s.Stats[o.Symbol]
	for o.Left > 0 {
		r := b.BestOpposite(o.Side)
		if r == nil || !crosses(o, r) {
			break
		}
		if r.Account == o.Account {
			// self-trade prevention: never let one account trade with itself;
			// the incoming order's remainder is cancelled.
			s.release(o, o.Left)
			e.add(Event{Type: "canceled", OrderID: o.ID, Account: o.Account, Symbol: o.Symbol, Side: o.Side,
				Price: o.Price, Left: o.Left, Reason: "self_trade"})
			o.Left = 0
			return
		}
		q := min(o.Left, r.Left)
		p := r.Price // the resting order sets the price
		buy, sell := o, r
		if o.Side == "sell" {
			buy, sell = r, o
		}
		s.settle(buy, sell, p, q)
		b.reduce(r, q)
		o.Left -= q
		st.Last, st.Volume, st.Trades = p, st.Volume+q, st.Trades+1
		e.add(Event{Type: "trade", Symbol: o.Symbol, Price: p, Qty: q, Buyer: buy.Account, Seller: sell.Account,
			BuyOrder: buy.ID, SellOrder: sell.ID, Aggressor: o.Side})
		if r.Left == 0 {
			b.removeFilled(r)
			delete(s.Open, r.ID)
			e.add(Event{Type: "filled", OrderID: r.ID, Account: r.Account, Symbol: r.Symbol, Side: r.Side, Price: r.Price, Qty: r.Qty})
		}
	}
	switch {
	case o.Left == 0:
		e.add(Event{Type: "filled", OrderID: o.ID, Account: o.Account, Symbol: o.Symbol, Side: o.Side, Price: o.Price, Qty: o.Qty})
	case o.TIF == "ioc":
		s.release(o, o.Left)
		e.add(Event{Type: "canceled", OrderID: o.ID, Account: o.Account, Symbol: o.Symbol, Side: o.Side,
			Price: o.Price, Left: o.Left, Reason: "ioc_remainder"})
		o.Left = 0
	default:
		b.Add(o)
		s.Open[o.ID] = o
	}
}

// removeFilled drops a resting order whose size already reached zero.
func (b *Book) removeFilled(o *Order) {
	el := b.where[o.ID]
	m, prices, _ := b.side(o.Side)
	lv := m[o.Price]
	lv.orders.Remove(el)
	delete(b.where, o.ID)
	if lv.orders.Len() == 0 {
		delete(m, o.Price)
		removePrice(prices, o.Price)
	}
}

// settle moves cash and shares for one fill. The buyer reserved at its own
// limit price, so any improvement (paying less than the limit) goes back.
func (s *State) settle(buy, sell *Order, p, q int64) {
	ba, sa := s.Accounts[buy.Account], s.Accounts[sell.Account]
	ba.CashHeld -= buy.Price * q
	ba.Cash += (buy.Price - p) * q
	ba.Pos[buy.Symbol] += q
	sa.PosHeld[sell.Symbol] -= q
	sa.Cash += p * q
}

// release frees what an order still reserves for left units.
func (s *State) release(o *Order, left int64) {
	a := s.Accounts[o.Account]
	if o.Side == "buy" {
		a.CashHeld -= o.Price * left
		a.Cash += o.Price * left
	} else {
		a.PosHeld[o.Symbol] -= left
		a.Pos[o.Symbol] += left
	}
}

func (s *State) cancel(e *emitter, c Cmd) {
	o := s.Open[c.OrderID]
	if o == nil || o.Account != c.Account {
		e.add(Event{Type: "rejected", OrderID: c.OrderID, Account: c.Account, Reason: "no_such_open_order"})
		return
	}
	s.Books[o.Symbol].Remove(o)
	delete(s.Open, o.ID)
	s.release(o, o.Left)
	e.add(Event{Type: "canceled", OrderID: o.ID, Account: o.Account, Symbol: o.Symbol, Side: o.Side,
		Price: o.Price, Left: o.Left, Reason: "user"})
}

// OpenOrders lists an account's resting orders, oldest first.
func (s *State) OpenOrders(acct string) []Order {
	out := []Order{}
	for _, o := range s.Open {
		if o.Account == acct {
			out = append(out, *o)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ID < out[j].ID })
	return out
}

type Check struct {
	Name   string `json:"name"`
	OK     bool   `json:"ok"`
	Detail string `json:"detail"`
}

// Check verifies the bookkeeping rules that must hold after every command.
func (s *State) Check() []Check {
	var cash, held int64
	pos, posHeld := map[string]int64{}, map[string]int64{}
	for _, a := range s.Accounts {
		cash += a.Cash
		held += a.CashHeld
		for k, v := range a.Pos {
			pos[k] += v
		}
		for k, v := range a.PosHeld {
			posHeld[k] += v
		}
	}
	var wantHeld int64
	wantPosHeld := map[string]int64{}
	for _, o := range s.Open {
		if o.Side == "buy" {
			wantHeld += o.Price * o.Left
		} else {
			wantPosHeld[o.Symbol] += o.Left
		}
	}
	out := []Check{{"Tiền không sinh ra cũng không mất đi", cash+held == s.FundedCash,
		fmt.Sprintf("tự do %d + đang giữ %d = %d, đã nạp %d", cash, held, cash+held, s.FundedCash)},
		{"Tiền đang giữ khớp đúng lệnh mua còn mở", held == wantHeld, fmt.Sprintf("giữ %d, cần %d", held, wantHeld)}}
	okPos, okHeld, crossed := true, true, ""
	for _, sym := range Symbols {
		c := sym.Code
		if pos[c]+posHeld[c] != s.FundedPos[c] {
			okPos = false
		}
		if posHeld[c] != wantPosHeld[c] {
			okHeld = false
		}
		if bid, ask := s.Books[c].Best(); bid > 0 && ask > 0 && bid >= ask {
			crossed += fmt.Sprintf("%s %d>=%d ", c, bid, ask)
		}
	}
	out = append(out,
		Check{"Cổ phiếu không sinh ra cũng không mất đi", okPos, fmt.Sprintf("%v / đã nạp %v", pos, s.FundedPos)},
		Check{"Cổ phiếu đang giữ khớp đúng lệnh bán còn mở", okHeld, fmt.Sprintf("giữ %v", posHeld)},
		Check{"Sổ lệnh không bị chéo (giá mua cao nhất < giá bán thấp nhất)", crossed == "", crossed})
	neg := ""
	for _, a := range s.Accounts {
		if a.Cash < 0 || a.CashHeld < 0 {
			neg += a.ID + " "
		}
		for _, v := range a.Pos {
			if v < 0 {
				neg += a.ID + " "
			}
		}
	}
	return append(out, Check{"Không tài khoản nào âm", neg == "", neg})
}

// Digest is a fingerprint of the whole state. Two nodes that replayed the
// same journal must produce the same digest.
func (s *State) Digest() string {
	h := fnv.New64a()
	ids := make([]string, 0, len(s.Accounts))
	for id := range s.Accounts {
		ids = append(ids, id)
	}
	sort.Strings(ids)
	for _, id := range ids {
		a := s.Accounts[id]
		fmt.Fprintf(h, "%s:%d:%d", id, a.Cash, a.CashHeld)
		for _, sym := range Symbols {
			fmt.Fprintf(h, ":%d:%d", a.Pos[sym.Code], a.PosHeld[sym.Code])
		}
	}
	oids := make([]int64, 0, len(s.Open))
	for id := range s.Open {
		oids = append(oids, id)
	}
	sort.Slice(oids, func(i, j int) bool { return oids[i] < oids[j] })
	for _, id := range oids {
		o := s.Open[id]
		fmt.Fprintf(h, "|%d:%d", id, o.Left)
	}
	fmt.Fprintf(h, "#%d#%d#%d", s.Seq, s.ESeq, s.NextOrder)
	return fmt.Sprintf("%016x", h.Sum64())
}
