// xa pretends to be another mail provider on the Internet, "xa.test". It
// receives the mail we send there (and can be told to refuse it), and it can
// send mail to us, so both directions of SMTP can be tried.
package main

import (
	"encoding/json"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"

	"github.com/khoachung89/SystemDesignExploration/vol2/ch08/mta/smtpd"
)

func env(k, d string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return d
}

type received struct {
	At    time.Time `json:"at"`
	From  string    `json:"from"`
	Rcpts []string  `json:"rcpts"`
	Size  int       `json:"size"`
	Head  string    `json:"head"`
}

type state struct {
	mu      sync.Mutex
	mode    string // accept | tempfail | permfail
	box     []received
	refused int
}

func (s *state) Mail(e *smtpd.Envelope, from string) *smtpd.Reply { return nil }

func (s *state) Rcpt(e *smtpd.Envelope, rcpt string) *smtpd.Reply {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !strings.HasSuffix(rcpt, "@xa.test") {
		return &smtpd.Reply{Code: 554, Text: "relay access denied"}
	}
	switch s.mode {
	case "tempfail":
		s.refused++
		return &smtpd.Reply{Code: 451, Text: "greylisted, please retry later"}
	case "permfail":
		s.refused++
		return &smtpd.Reply{Code: 550, Text: "mailbox " + rcpt + " does not exist"}
	}
	if strings.HasPrefix(rcpt, "khongco") { // "does not exist" in Vietnamese
		return &smtpd.Reply{Code: 550, Text: "mailbox " + rcpt + " does not exist"}
	}
	return nil
}

func (s *state) Data(e *smtpd.Envelope) (string, *smtpd.Reply) {
	head := string(e.Data)
	if i := strings.Index(head, "\r\n\r\n"); i >= 0 {
		head = head[:i]
	}
	if len(head) > 800 {
		head = head[:800]
	}
	s.mu.Lock()
	s.box = append([]received{{time.Now().UTC(), e.From, e.Rcpts, len(e.Data), head}}, s.box...)
	if len(s.box) > 100 {
		s.box = s.box[:100]
	}
	s.mu.Unlock()
	return fmt.Sprintf("XA%d", time.Now().UnixNano()%1e9), nil
}

type sendReq struct {
	From      string `json:"from"`
	To        string `json:"to"`
	Subject   string `json:"subject"`
	Body      string `json:"body"`
	InReplyTo string `json:"in_reply_to"`
}

func main() {
	st := &state{mode: "accept"}
	srv := &smtpd.Server{Hostname: "mx.xa.test", MaxBytes: 20 << 20, MaxRcpts: 100, Handler: st}
	l, err := net.Listen("tcp", env("SMTP_LISTEN", ":2526"))
	if err != nil {
		log.Fatal(err)
	}
	go srv.Serve(l, 100)
	target := env("OTHU_SMTP", "127.0.0.1:2525")

	writeJSON := func(w http.ResponseWriter, code int, v any) {
		w.Header().Set("content-type", "application/json")
		w.WriteHeader(code)
		json.NewEncoder(w).Encode(v)
	}
	http.HandleFunc("/healthz", func(w http.ResponseWriter, r *http.Request) { w.Write([]byte("ok")) })
	http.HandleFunc("/messages", func(w http.ResponseWriter, r *http.Request) {
		st.mu.Lock()
		defer st.mu.Unlock()
		writeJSON(w, 200, map[string]any{"mode": st.mode, "refused": st.refused, "messages": st.box})
	})
	http.HandleFunc("/mode", func(w http.ResponseWriter, r *http.Request) {
		var m struct {
			Mode string `json:"mode"`
		}
		if r.Method == http.MethodPost {
			if json.NewDecoder(r.Body).Decode(&m) != nil || (m.Mode != "accept" && m.Mode != "tempfail" && m.Mode != "permfail") {
				writeJSON(w, 400, map[string]string{"error": "mode must be accept, tempfail or permfail"})
				return
			}
			st.mu.Lock()
			st.mode = m.Mode
			st.mu.Unlock()
		}
		st.mu.Lock()
		defer st.mu.Unlock()
		writeJSON(w, 200, map[string]string{"mode": st.mode})
	})
	// Act as an outside sender and deliver a message to Ô Thư over SMTP.
	http.HandleFunc("/send", func(w http.ResponseWriter, r *http.Request) {
		var q sendReq
		if r.Method != http.MethodPost || json.NewDecoder(r.Body).Decode(&q) != nil || q.From == "" || q.To == "" {
			writeJSON(w, 400, map[string]string{"error": "POST {from, to, subject, body}"})
			return
		}
		msgID := fmt.Sprintf("<%d.%s>", time.Now().UnixNano(), strings.ReplaceAll(q.From, "@", ".at."))
		var b strings.Builder
		fmt.Fprintf(&b, "From: %s\r\nTo: %s\r\nSubject: %s\r\nDate: %s\r\nMessage-ID: %s\r\n", q.From, q.To, q.Subject, time.Now().UTC().Format(time.RFC1123Z), msgID)
		if q.InReplyTo != "" {
			fmt.Fprintf(&b, "In-Reply-To: %s\r\nReferences: %s\r\n", q.InReplyTo, q.InReplyTo)
		}
		fmt.Fprintf(&b, "MIME-Version: 1.0\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: 8bit\r\n\r\n%s\r\n", q.Body)
		rep, _ := smtpd.Send(target, "mx.xa.test", q.From, []string{q.To}, []byte(b.String()), 10*time.Second)
		writeJSON(w, 200, map[string]any{"code": rep.Code, "text": rep.Text, "message_id": msgID})
	})
	listen := env("HTTP_LISTEN", ":8095")
	log.Printf("xa.test: smtp %s, http %s, delivers to %s", l.Addr(), listen, target)
	log.Fatal(http.ListenAndServe(listen, nil))
}
