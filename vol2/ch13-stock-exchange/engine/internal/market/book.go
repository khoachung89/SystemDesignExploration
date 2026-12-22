// Package market is the deterministic heart of the exchange: order books,
// accounts and price-time matching. Nothing here reads the clock, the network
// or a random source, so replaying the same commands always gives the same
// state. That property is what lets a standby rebuild the primary exactly.
package market

import (
	"container/list"
	"sort"
)

// Order is a resting or incoming limit order. Prices are whole đồng.
type Order struct {
	ID       int64  `json:"id"`
	Account  string `json:"account"`
	ClientID string `json:"client_id,omitempty"`
	Symbol   string `json:"symbol"`
	Side     string `json:"side"` // "buy" or "sell"
	Price    int64  `json:"price"`
	Qty      int64  `json:"qty"`
	Left     int64  `json:"left"`
	TIF      string `json:"tif"` // "gtc" or "ioc"
	TS       int64  `json:"ts"`
}

type level struct {
	price  int64
	orders *list.List // FIFO of *Order: time priority inside one price
	total  int64
}

// Book holds one symbol. Bids are kept highest first, asks lowest first.
type Book struct {
	Symbol    string
	bids      map[int64]*level
	asks      map[int64]*level
	bidPrices []int64 // descending
	askPrices []int64 // ascending
	where     map[int64]*list.Element
}

func NewBook(sym string) *Book {
	return &Book{Symbol: sym, bids: map[int64]*level{}, asks: map[int64]*level{}, where: map[int64]*list.Element{}}
}

func (b *Book) side(s string) (map[int64]*level, *[]int64, bool) {
	if s == "buy" {
		return b.bids, &b.bidPrices, true
	}
	return b.asks, &b.askPrices, false
}

func insertPrice(prices *[]int64, p int64, desc bool) {
	ps := *prices
	i := sort.Search(len(ps), func(i int) bool {
		if desc {
			return ps[i] <= p
		}
		return ps[i] >= p
	})
	ps = append(ps, 0)
	copy(ps[i+1:], ps[i:])
	ps[i] = p
	*prices = ps
}

func removePrice(prices *[]int64, p int64) {
	ps := *prices
	for i, v := range ps {
		if v == p {
			*prices = append(ps[:i], ps[i+1:]...)
			return
		}
	}
}

// Add rests an order at the back of its price level.
func (b *Book) Add(o *Order) {
	m, prices, desc := b.side(o.Side)
	lv := m[o.Price]
	if lv == nil {
		lv = &level{price: o.Price, orders: list.New()}
		m[o.Price] = lv
		insertPrice(prices, o.Price, desc)
	}
	b.where[o.ID] = lv.orders.PushBack(o)
	lv.total += o.Left
}

// Remove takes an order out of the book (fill or cancel).
func (b *Book) Remove(o *Order) {
	el, ok := b.where[o.ID]
	if !ok {
		return
	}
	m, prices, _ := b.side(o.Side)
	lv := m[o.Price]
	lv.orders.Remove(el)
	lv.total -= o.Left
	delete(b.where, o.ID)
	if lv.orders.Len() == 0 {
		delete(m, o.Price)
		removePrice(prices, o.Price)
	}
}

// reduce lowers a resting order's size after a partial fill.
func (b *Book) reduce(o *Order, q int64) {
	m, _, _ := b.side(o.Side)
	m[o.Price].total -= q
	o.Left -= q
}

// BestOpposite returns the front order on the other side of the book, the one
// an incoming order on side s would trade with first.
func (b *Book) BestOpposite(s string) *Order {
	m, prices, _ := b.side(opposite(s))
	if len(*prices) == 0 {
		return nil
	}
	return m[(*prices)[0]].orders.Front().Value.(*Order)
}

func (b *Book) Best() (bid, ask int64) {
	if len(b.bidPrices) > 0 {
		bid = b.bidPrices[0]
	}
	if len(b.askPrices) > 0 {
		ask = b.askPrices[0]
	}
	return
}

// Level is one row of market depth.
type Level struct {
	Price  int64 `json:"price"`
	Qty    int64 `json:"qty"`
	Orders int   `json:"orders"`
}

func (b *Book) Depth(n int) (bids, asks []Level) {
	bids, asks = []Level{}, []Level{}
	for i, p := range b.bidPrices {
		if i >= n {
			break
		}
		lv := b.bids[p]
		bids = append(bids, Level{p, lv.total, lv.orders.Len()})
	}
	for i, p := range b.askPrices {
		if i >= n {
			break
		}
		lv := b.asks[p]
		asks = append(asks, Level{p, lv.total, lv.orders.Len()})
	}
	return
}

func opposite(s string) string {
	if s == "buy" {
		return "sell"
	}
	return "buy"
}
