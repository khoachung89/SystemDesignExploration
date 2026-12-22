package main

import (
	"bytes"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/csv"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"html/template"
	"log"
	"math/big"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

type Config struct {
	APIKey        string
	WebhookSecret string
	PublicURL     string
	FeePerMille   int64 // fee taken from each payment, in thousandths
}

// Chaos holds the knobs a learner turns to see how the merchant copes.
type Chaos struct {
	CreateFailRate   float64 `json:"create_fail_rate"`   // share of session creates answered 503
	WebhookDropRate  float64 `json:"webhook_drop_rate"`  // share of webhooks never sent
	WebhookDupRate   float64 `json:"webhook_dup_rate"`   // share of webhooks sent twice
	WebhookDelayMs   int     `json:"webhook_delay_ms"`   // wait before the first try
	SettlementNoise  string  `json:"settlement_noise"`   // "", "missing", "amount", "extra"; used once
	WebhookFailFirst int     `json:"webhook_fail_first"` // pretend the first N tries of each webhook failed
}

type Session struct {
	ID          string    `json:"id"`
	MerchantRef string    `json:"merchant_ref"`
	Amount      int64     `json:"amount"`
	Currency    string    `json:"currency"`
	Status      string    `json:"status"` // open, processing, succeeded, failed
	Failure     string    `json:"failure_reason,omitempty"`
	Refunded    int64     `json:"refunded"`
	Fee         int64     `json:"fee"`
	ReturnURL   string    `json:"-"`
	WebhookURL  string    `json:"-"`
	Created     time.Time `json:"created"`
	PaidAt      time.Time `json:"paid_at,omitzero"`
	PayURL      string    `json:"pay_url"`
}

type Refund struct {
	ID          string    `json:"id"`
	SessionID   string    `json:"session_id"`
	MerchantRef string    `json:"merchant_ref"`
	Amount      int64     `json:"amount"`
	Created     time.Time `json:"created"`
}

type Event struct {
	ID          string `json:"event_id"`
	Type        string `json:"type"`
	SessionID   string `json:"session_id"`
	MerchantRef string `json:"merchant_ref"`
	Amount      int64  `json:"amount"`
	Status      string `json:"status"`
	Failure     string `json:"failure_reason,omitempty"`
	RefundID    string `json:"refund_id,omitempty"`
	RefundRef   string `json:"refund_ref,omitempty"` // the merchant's own id for this refund
	Created     int64  `json:"created"`
}

type Server struct {
	cfg      Config
	mu       sync.Mutex
	sessions map[string]*Session
	byRef    map[string]string
	refunds  map[string]*Refund // keyed by merchant_ref
	chaos    Chaos
	stats    map[string]int
	client   *http.Client
}

func NewServer(cfg Config) *Server {
	return &Server{cfg: cfg, sessions: map[string]*Session{}, byRef: map[string]string{},
		refunds: map[string]*Refund{}, stats: map[string]int{}, client: &http.Client{Timeout: 5 * time.Second}}
}

func newID(prefix string) string {
	b := make([]byte, 8)
	rand.Read(b)
	return prefix + "_" + hex.EncodeToString(b)
}

func chance(p float64) bool {
	if p <= 0 {
		return false
	}
	n, _ := rand.Int(rand.Reader, big.NewInt(1_000_000))
	return float64(n.Int64()) < p*1_000_000
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	json.NewEncoder(w).Encode(v)
}

func (s *Server) authed(h http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer "+s.cfg.APIKey {
			writeJSON(w, 401, map[string]string{"error": "sai khóa API"})
			return
		}
		h(w, r)
	}
}

func (s *Server) Routes() http.Handler {
	m := http.NewServeMux()
	m.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) { writeJSON(w, 200, map[string]bool{"ok": true}) })
	m.HandleFunc("POST /v1/sessions", s.authed(s.createSession))
	m.HandleFunc("GET /v1/sessions/{id}", s.authed(s.getSession))
	m.HandleFunc("POST /v1/refunds", s.authed(s.createRefund))
	m.HandleFunc("GET /v1/settlements/{date}", s.authed(s.settlement))
	m.HandleFunc("GET /pay/{id}", s.payPage)
	m.HandleFunc("POST /pay/{id}", s.pay)
	m.HandleFunc("POST /admin/reset", func(w http.ResponseWriter, r *http.Request) {
		s.mu.Lock()
		s.sessions, s.byRef, s.refunds, s.stats, s.chaos = map[string]*Session{}, map[string]string{}, map[string]*Refund{}, map[string]int{}, Chaos{}
		s.mu.Unlock()
		writeJSON(w, 200, map[string]bool{"reset": true})
	})
	m.HandleFunc("GET /admin/chaos", func(w http.ResponseWriter, r *http.Request) {
		s.mu.Lock()
		defer s.mu.Unlock()
		writeJSON(w, 200, map[string]any{"chaos": s.chaos, "stats": s.stats, "sessions": len(s.sessions)})
	})
	m.HandleFunc("POST /admin/chaos", func(w http.ResponseWriter, r *http.Request) {
		var c Chaos
		if err := json.NewDecoder(r.Body).Decode(&c); err != nil {
			writeJSON(w, 400, map[string]string{"error": err.Error()})
			return
		}
		s.mu.Lock()
		s.chaos = c
		s.mu.Unlock()
		writeJSON(w, 200, c)
	})
	return m
}

type createReq struct {
	MerchantRef string `json:"merchant_ref"`
	Amount      int64  `json:"amount"`
	Currency    string `json:"currency"`
	ReturnURL   string `json:"return_url"`
	WebhookURL  string `json:"webhook_url"`
}

func (s *Server) createSession(w http.ResponseWriter, r *http.Request) {
	var q createReq
	if err := json.NewDecoder(r.Body).Decode(&q); err != nil || q.MerchantRef == "" || q.Amount <= 0 {
		writeJSON(w, 400, map[string]string{"error": "cần merchant_ref và amount > 0"})
		return
	}
	if q.Currency == "" {
		q.Currency = "VND"
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if chance(s.chaos.CreateFailRate) {
		s.stats["create_503"]++
		writeJSON(w, 503, map[string]string{"error": "cổng thanh toán đang quá tải, thử lại sau"})
		return
	}
	// Same merchant reference, same session: a retry never charges twice.
	if id, ok := s.byRef[q.MerchantRef]; ok {
		ss := s.sessions[id]
		if ss.Amount != q.Amount || ss.Currency != q.Currency {
			writeJSON(w, 409, map[string]string{"error": "merchant_ref đã dùng với số tiền khác"})
			return
		}
		s.stats["create_replayed"]++
		writeJSON(w, 200, ss)
		return
	}
	ss := &Session{ID: newID("ss"), MerchantRef: q.MerchantRef, Amount: q.Amount, Currency: q.Currency,
		Status: "open", ReturnURL: q.ReturnURL, WebhookURL: q.WebhookURL, Created: time.Now().UTC()}
	ss.PayURL = strings.TrimRight(s.cfg.PublicURL, "/") + "/pay/" + ss.ID
	s.sessions[ss.ID] = ss
	s.byRef[q.MerchantRef] = ss.ID
	s.stats["created"]++
	writeJSON(w, 201, ss)
}

func (s *Server) getSession(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	defer s.mu.Unlock()
	ss, ok := s.sessions[r.PathValue("id")]
	if !ok {
		writeJSON(w, 404, map[string]string{"error": "không có phiên này"})
		return
	}
	writeJSON(w, 200, ss)
}

var page = template.Must(template.New("p").Parse(`<!doctype html><html lang="vi"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Cổng thanh toán giả</title>
<style>body{font-family:system-ui,sans-serif;background:#eef2f0;margin:0;display:grid;place-items:center;min-height:100vh;color:#1f2d2a}
.card{background:#fff;border-radius:14px;padding:28px 30px;box-shadow:0 6px 24px #0002;width:min(420px,92vw)}
h1{font-size:18px;margin:0 0 4px}.amt{font-size:30px;font-weight:700;margin:12px 0}.muted{color:#6b7a76;font-size:13px}
button{display:block;width:100%;margin:8px 0;padding:11px;border-radius:9px;border:1px solid #c7d2ce;background:#f7faf9;font:inherit;cursor:pointer;text-align:left}
button.ok{background:#1f7a5c;color:#fff;border-color:#1f7a5c}.warn{background:#fff7e0;border:1px solid #f0d58a;padding:8px 10px;border-radius:8px;font-size:13px}</style></head>
<body><div class="card"><h1>Cổng thanh toán giả · chỉ để học</h1>
<div class="muted">Phiên {{.ID}} · mã đơn {{.MerchantRef}}</div>
<div class="amt">{{.AmountText}} {{.Currency}}</div>
{{if eq .Status "open"}}
<p class="warn">Không có thẻ thật nào ở đây. Chọn kết quả bạn muốn mô phỏng:</p>
<form method="post">
<button class="ok" name="outcome" value="success">Thanh toán thành công</button>
<button name="outcome" value="declined">Ngân hàng từ chối</button>
<button name="outcome" value="insufficient">Không đủ số dư</button>
<button name="outcome" value="slow">Xử lý chậm (20 giây mới có kết quả)</button>
</form>
{{else}}<p>Phiên này đã ở trạng thái <b>{{.Status}}</b>.</p>{{end}}
</div></body></html>`))

func groupThousands(n int64) string {
	s := strconv.FormatInt(n, 10)
	var b strings.Builder
	for i, c := range s {
		if i > 0 && (len(s)-i)%3 == 0 {
			b.WriteByte('.')
		}
		b.WriteRune(c)
	}
	return b.String()
}

func (s *Server) payPage(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	ss, ok := s.sessions[r.PathValue("id")]
	var view map[string]any
	if ok {
		view = map[string]any{"ID": ss.ID, "MerchantRef": ss.MerchantRef, "AmountText": groupThousands(ss.Amount),
			"Currency": ss.Currency, "Status": ss.Status}
	}
	s.mu.Unlock()
	if !ok {
		http.Error(w, "không có phiên này", 404)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	page.Execute(w, view)
}

// Pay settles the buyer's choice. The browser goes back to the merchant at
// once; the merchant learns the real result from the webhook (or by asking).
func (s *Server) pay(w http.ResponseWriter, r *http.Request) {
	r.ParseForm()
	outcome := r.Form.Get("outcome")
	if outcome == "" {
		outcome = r.URL.Query().Get("outcome")
	}
	ss, err := s.settle(r.PathValue("id"), outcome)
	if err != nil {
		http.Error(w, err.Error(), 409)
		return
	}
	if r.URL.Query().Get("redirect") == "0" || ss.ReturnURL == "" {
		writeJSON(w, 200, ss)
		return
	}
	http.Redirect(w, r, ss.ReturnURL, http.StatusSeeOther)
}

func (s *Server) settle(id, outcome string) (Session, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	ss, ok := s.sessions[id]
	if !ok {
		return Session{}, fmt.Errorf("không có phiên này")
	}
	if ss.Status != "open" {
		return *ss, fmt.Errorf("phiên đã %s", ss.Status)
	}
	switch outcome {
	case "success":
		s.succeed(ss)
	case "declined", "insufficient":
		ss.Status, ss.Failure = "failed", map[string]string{"declined": "ngân hàng từ chối", "insufficient": "không đủ số dư"}[outcome]
		s.emit(ss, "payment.failed", "")
	case "slow":
		ss.Status = "processing"
		go func() {
			time.Sleep(20 * time.Second)
			s.mu.Lock()
			defer s.mu.Unlock()
			if ss.Status == "processing" {
				s.succeed(ss)
			}
		}()
	default:
		return *ss, fmt.Errorf("kết quả không hợp lệ")
	}
	return *ss, nil
}

func (s *Server) succeed(ss *Session) {
	ss.Status, ss.PaidAt = "succeeded", time.Now().UTC()
	ss.Fee = ss.Amount * s.cfg.FeePerMille / 1000
	s.emit(ss, "payment.succeeded", "")
}

type refundReq struct {
	SessionID   string `json:"session_id"`
	MerchantRef string `json:"merchant_ref"`
	Amount      int64  `json:"amount"`
}

func (s *Server) createRefund(w http.ResponseWriter, r *http.Request) {
	var q refundReq
	if err := json.NewDecoder(r.Body).Decode(&q); err != nil || q.MerchantRef == "" || q.Amount <= 0 {
		writeJSON(w, 400, map[string]string{"error": "cần session_id, merchant_ref, amount"})
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if rf, ok := s.refunds[q.MerchantRef]; ok {
		writeJSON(w, 200, rf)
		return
	}
	ss, ok := s.sessions[q.SessionID]
	if !ok || ss.Status != "succeeded" {
		writeJSON(w, 409, map[string]string{"error": "chỉ hoàn tiền phiên đã thành công"})
		return
	}
	if ss.Refunded+q.Amount > ss.Amount {
		writeJSON(w, 409, map[string]string{"error": "hoàn quá số đã trả"})
		return
	}
	ss.Refunded += q.Amount
	rf := &Refund{ID: newID("rf"), SessionID: ss.ID, MerchantRef: q.MerchantRef, Amount: q.Amount, Created: time.Now().UTC()}
	s.refunds[q.MerchantRef] = rf
	s.emit(ss, "refund.succeeded", rf.ID)
	writeJSON(w, 201, rf)
}

// emit queues a signed webhook. Called with s.mu held.
func (s *Server) emit(ss *Session, typ, refundID string) {
	ev := Event{ID: newID("ev"), Type: typ, SessionID: ss.ID, MerchantRef: ss.MerchantRef, Amount: ss.Amount,
		Status: ss.Status, Failure: ss.Failure, RefundID: refundID, Created: time.Now().Unix()}
	if refundID != "" {
		for _, rf := range s.refunds {
			if rf.ID == refundID {
				ev.Amount, ev.RefundRef = rf.Amount, rf.MerchantRef
			}
		}
	}
	if ss.WebhookURL == "" {
		return
	}
	if chance(s.chaos.WebhookDropRate) {
		s.stats["webhook_dropped"]++
		return
	}
	copies := 1
	if chance(s.chaos.WebhookDupRate) {
		copies = 2
		s.stats["webhook_duplicated"]++
	}
	delay := time.Duration(s.chaos.WebhookDelayMs) * time.Millisecond
	failFirst := s.chaos.WebhookFailFirst
	for i := 0; i < copies; i++ {
		go s.deliver(ss.WebhookURL, ev, delay+time.Duration(i)*300*time.Millisecond, failFirst)
	}
}

// Sign builds the signature header: t=<unix>,v1=<hex HMAC-SHA256 of "t.body">.
func Sign(secret string, t int64, body []byte) string {
	m := hmac.New(sha256.New, []byte(secret))
	fmt.Fprintf(m, "%d.", t)
	m.Write(body)
	return fmt.Sprintf("t=%d,v1=%s", t, hex.EncodeToString(m.Sum(nil)))
}

// deliver retries with exponential backoff until the merchant answers 2xx,
// up to 7 tries (about two minutes in all).
func (s *Server) deliver(url string, ev Event, delay time.Duration, failFirst int) {
	time.Sleep(delay)
	body, _ := json.Marshal(ev)
	wait := time.Second
	for try := 1; try <= 7; try++ {
		ok := false
		if try > failFirst {
			req, _ := http.NewRequest("POST", url, bytes.NewReader(body))
			req.Header.Set("Content-Type", "application/json")
			req.Header.Set("Psp-Signature", Sign(s.cfg.WebhookSecret, time.Now().Unix(), body))
			if resp, err := s.client.Do(req); err == nil {
				resp.Body.Close()
				ok = resp.StatusCode/100 == 2
			}
		}
		s.mu.Lock()
		if ok {
			s.stats["webhook_delivered"]++
		} else {
			s.stats["webhook_retry"]++
		}
		s.mu.Unlock()
		if ok {
			return
		}
		time.Sleep(wait)
		wait *= 2
	}
	s.mu.Lock()
	s.stats["webhook_gave_up"]++
	s.mu.Unlock()
	log.Printf("webhook %s gave up after 7 tries", ev.ID)
}

// settlement lists what the provider will pay out for one UTC day: every
// payment and refund, with its fee and net. A learner can add one mistake
// to the next file to see reconciliation catch it.
func (s *Server) settlement(w http.ResponseWriter, r *http.Request) {
	day, err := time.Parse("2006-01-02", r.PathValue("date"))
	if err != nil {
		writeJSON(w, 400, map[string]string{"error": "ngày dạng YYYY-MM-DD"})
		return
	}
	s.mu.Lock()
	type line struct {
		at                 time.Time
		kind, session, ref string
		amount, fee, net   int64
	}
	var lines []line
	in := func(t time.Time) bool { return !t.Before(day) && t.Before(day.Add(24*time.Hour)) }
	for _, ss := range s.sessions {
		if ss.Status == "succeeded" && in(ss.PaidAt) {
			lines = append(lines, line{ss.PaidAt, "payment", ss.ID, ss.MerchantRef, ss.Amount, ss.Fee, ss.Amount - ss.Fee})
		}
	}
	for _, rf := range s.refunds {
		if in(rf.Created) {
			lines = append(lines, line{rf.Created, "refund", rf.SessionID, rf.MerchantRef, -rf.Amount, 0, -rf.Amount})
		}
	}
	sort.Slice(lines, func(i, j int) bool { return lines[i].at.Before(lines[j].at) })
	noise := s.chaos.SettlementNoise
	s.chaos.SettlementNoise = ""
	s.mu.Unlock()

	switch noise {
	case "missing":
		if len(lines) > 0 {
			lines = lines[1:]
		}
	case "amount":
		for i := range lines {
			if lines[i].kind == "payment" {
				lines[i].amount += 1000
				lines[i].net += 1000
				break
			}
		}
	case "extra":
		lines = append(lines, line{day, "payment", newID("ss"), "khong-ro-don", 77000, 1155, 75845})
	}
	w.Header().Set("Content-Type", "text/csv; charset=utf-8")
	cw := csv.NewWriter(w)
	cw.Write([]string{"type", "session_id", "merchant_ref", "amount", "fee", "net"})
	for _, l := range lines {
		cw.Write([]string{l.kind, l.session, l.ref, strconv.FormatInt(l.amount, 10), strconv.FormatInt(l.fee, 10), strconv.FormatInt(l.net, 10)})
	}
	cw.Flush()
}
