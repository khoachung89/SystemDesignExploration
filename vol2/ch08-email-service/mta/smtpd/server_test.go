package smtpd

import (
	"net"
	"strings"
	"sync"
	"testing"
	"time"
)

type memHandler struct {
	mu  sync.Mutex
	got []*Envelope
}

func (h *memHandler) Mail(e *Envelope, from string) *Reply { return nil }
func (h *memHandler) Rcpt(e *Envelope, rcpt string) *Reply {
	if !strings.HasSuffix(rcpt, "@here.test") {
		return &Reply{554, "relay denied"}
	}
	if strings.HasPrefix(rcpt, "nobody@") {
		return &Reply{550, "no such user"}
	}
	return nil
}
func (h *memHandler) Data(e *Envelope) (string, *Reply) {
	h.mu.Lock()
	defer h.mu.Unlock()
	cp := *e
	h.got = append(h.got, &cp)
	return "Q1", nil
}

func TestRoundTrip(t *testing.T) {
	l, _ := net.Listen("tcp", "127.0.0.1:0")
	h := &memHandler{}
	s := &Server{Hostname: "here.test", MaxBytes: 1 << 20, MaxRcpts: 10, Handler: h}
	go s.Serve(l, 4)
	msg := []byte("Subject: hi\r\n\r\n.starts with a dot\r\nbody\r\n")
	rep, err := Send(l.Addr().String(), "client.test", "a@else.test", []string{"b@here.test", "nobody@here.test", "c@other.test"}, msg, 3*time.Second)
	if err != nil || rep.Code != 250 {
		t.Fatalf("send: %v %v", rep, err)
	}
	if len(h.got) != 1 {
		t.Fatalf("got %d messages", len(h.got))
	}
	e := h.got[0]
	if len(e.Rcpts) != 1 || e.Rcpts[0] != "b@here.test" {
		t.Fatalf("rcpts %v", e.Rcpts)
	}
	if !strings.Contains(string(e.Data), "\r\n.starts with a dot\r\n") {
		t.Fatalf("dot-stuffing broken: %q", e.Data)
	}
}

func TestTooBig(t *testing.T) {
	l, _ := net.Listen("tcp", "127.0.0.1:0")
	s := &Server{Hostname: "here.test", MaxBytes: 100, MaxRcpts: 10, Handler: &memHandler{}}
	go s.Serve(l, 4)
	rep, _ := Send(l.Addr().String(), "c", "a@x.test", []string{"b@here.test"}, []byte(strings.Repeat("x", 500)), 3*time.Second)
	if rep.Code != 552 {
		t.Fatalf("want 552, got %v", rep)
	}
}
