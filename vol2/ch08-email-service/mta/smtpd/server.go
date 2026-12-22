// Package smtpd is a small SMTP server: enough of RFC 5321 to receive mail
// from another server (EHLO, MAIL, RCPT, DATA, RSET, NOOP, QUIT). No TLS and
// no AUTH: it is for learning inside a private network, not for the Internet.
package smtpd

import (
	"bufio"
	"bytes"
	"errors"
	"fmt"
	"log"
	"net"
	"strings"
	"time"
)

// Reply is an SMTP status: a 3-digit code and a line of text. 2xx is OK, 4xx
// means "try again later", 5xx means "never".
type Reply struct {
	Code int
	Text string
}

func (r Reply) Error() string { return fmt.Sprintf("%d %s", r.Code, r.Text) }

// Envelope is what the sender told us outside the message itself.
type Envelope struct {
	Peer  string
	Helo  string
	From  string
	Rcpts []string
	Data  []byte
}

// Handler decides what to accept. Return nil to accept, or a Reply to refuse.
type Handler interface {
	Mail(e *Envelope, from string) *Reply
	Rcpt(e *Envelope, rcpt string) *Reply
	// Data is called once the whole message is in. The returned text goes back
	// in the 250 reply, usually a queue id.
	Data(e *Envelope) (string, *Reply)
}

type Server struct {
	Hostname  string
	MaxBytes  int
	MaxRcpts  int
	Handler   Handler
	sem       chan struct{}
	IdleLimit time.Duration
}

func (s *Server) Serve(l net.Listener, maxConns int) error {
	s.sem = make(chan struct{}, maxConns)
	if s.IdleLimit == 0 {
		s.IdleLimit = 2 * time.Minute
	}
	for {
		c, err := l.Accept()
		if err != nil {
			return err
		}
		select {
		case s.sem <- struct{}{}:
			go func() {
				defer func() { <-s.sem }()
				s.session(c)
			}()
		default:
			fmt.Fprintf(c, "421 %s too busy, try again later\r\n", s.Hostname)
			c.Close()
		}
	}
}

func addr(arg, prefix string) (string, bool) {
	if !strings.HasPrefix(strings.ToUpper(arg), prefix) {
		return "", false
	}
	rest := strings.TrimSpace(arg[len(prefix):])
	if i := strings.IndexByte(rest, ' '); i >= 0 { // drop ESMTP parameters like SIZE=
		rest = rest[:i]
	}
	if !strings.HasPrefix(rest, "<") || !strings.HasSuffix(rest, ">") {
		return "", false
	}
	return strings.ToLower(strings.Trim(rest, "<>")), true
}

func (s *Server) session(c net.Conn) {
	defer c.Close()
	r := bufio.NewReader(c)
	w := bufio.NewWriter(c)
	say := func(code int, format string, a ...any) {
		fmt.Fprintf(w, "%d %s\r\n", code, fmt.Sprintf(format, a...))
		w.Flush()
	}
	sayR := func(rep *Reply) { say(rep.Code, "%s", rep.Text) }
	peer, _, _ := net.SplitHostPort(c.RemoteAddr().String())
	e := &Envelope{Peer: peer}
	say(220, "%s ESMTP Ô Thư ready", s.Hostname)
	for {
		c.SetReadDeadline(time.Now().Add(s.IdleLimit))
		line, err := r.ReadString('\n')
		if err != nil {
			return
		}
		line = strings.TrimRight(line, "\r\n")
		verb, arg, _ := strings.Cut(line, " ")
		switch strings.ToUpper(verb) {
		case "EHLO", "HELO":
			e.Helo = arg
			*e = Envelope{Peer: peer, Helo: arg}
			if strings.ToUpper(verb) == "EHLO" {
				fmt.Fprintf(w, "250-%s hello %s\r\n250-SIZE %d\r\n250 8BITMIME\r\n", s.Hostname, peer, s.MaxBytes)
				w.Flush()
			} else {
				say(250, "%s hello %s", s.Hostname, peer)
			}
		case "MAIL":
			if e.Helo == "" {
				say(503, "say EHLO first")
				continue
			}
			from, ok := addr(arg, "FROM:")
			if !ok {
				say(501, "syntax: MAIL FROM:<address>")
				continue
			}
			if rep := s.Handler.Mail(e, from); rep != nil {
				sayR(rep)
				continue
			}
			e.From, e.Rcpts, e.Data = from, nil, nil
			say(250, "sender ok")
		case "RCPT":
			if e.From == "" && !strings.Contains(strings.ToUpper(arg), "<>") {
				say(503, "MAIL first")
				continue
			}
			rcpt, ok := addr(arg, "TO:")
			if !ok || rcpt == "" {
				say(501, "syntax: RCPT TO:<address>")
				continue
			}
			if len(e.Rcpts) >= s.MaxRcpts {
				say(452, "too many recipients")
				continue
			}
			if rep := s.Handler.Rcpt(e, rcpt); rep != nil {
				sayR(rep)
				continue
			}
			e.Rcpts = append(e.Rcpts, rcpt)
			say(250, "recipient ok")
		case "DATA":
			if len(e.Rcpts) == 0 {
				say(503, "no valid recipients")
				continue
			}
			say(354, "end with <CRLF>.<CRLF>")
			data, err := readData(r, s.MaxBytes)
			if errors.Is(err, errTooBig) {
				say(552, "message larger than %d bytes", s.MaxBytes)
				*e = Envelope{Peer: peer, Helo: e.Helo}
				continue
			}
			if err != nil {
				return
			}
			e.Data = data
			id, rep := s.Handler.Data(e)
			if rep != nil {
				sayR(rep)
			} else {
				say(250, "queued as %s", id)
			}
			*e = Envelope{Peer: peer, Helo: e.Helo}
		case "RSET":
			*e = Envelope{Peer: peer, Helo: e.Helo}
			say(250, "reset")
		case "NOOP":
			say(250, "ok")
		case "QUIT":
			say(221, "bye")
			return
		default:
			say(502, "command not implemented")
		}
	}
}

var errTooBig = errors.New("too big")

// readData reads lines until a line with a single dot, removing the extra dot
// that senders put in front of lines starting with "." (dot-stuffing).
func readData(r *bufio.Reader, max int) ([]byte, error) {
	var buf bytes.Buffer
	tooBig := false
	for {
		line, err := r.ReadBytes('\n')
		if err != nil {
			return nil, err
		}
		trim := bytes.TrimRight(line, "\r\n")
		if bytes.Equal(trim, []byte(".")) {
			break
		}
		if bytes.HasPrefix(trim, []byte("..")) {
			trim = trim[1:]
		}
		if tooBig {
			continue // keep reading so the connection stays in sync
		}
		buf.Write(trim)
		buf.WriteString("\r\n")
		if buf.Len() > max {
			tooBig = true
			buf.Reset()
		}
	}
	if tooBig {
		return nil, errTooBig
	}
	return buf.Bytes(), nil
}

// Send delivers one message to an SMTP server and returns the server's final
// reply. Errors that look like a broken connection come back as 4xx, because
// the right reaction is to try again later.
func Send(hostport, helo, from string, rcpts []string, data []byte, timeout time.Duration) (Reply, error) {
	c, err := net.DialTimeout("tcp", hostport, timeout)
	if err != nil {
		return Reply{451, "cannot connect: " + err.Error()}, err
	}
	defer c.Close()
	c.SetDeadline(time.Now().Add(timeout))
	r := bufio.NewReader(c)
	read := func() Reply {
		var rep Reply
		for {
			line, err := r.ReadString('\n')
			if err != nil || len(line) < 4 {
				return Reply{451, "connection lost"}
			}
			fmt.Sscanf(line[:3], "%d", &rep.Code)
			rep.Text = strings.TrimSpace(line[4:])
			if line[3] != '-' {
				return rep
			}
		}
	}
	cmd := func(format string, a ...any) Reply {
		fmt.Fprintf(c, format+"\r\n", a...)
		return read()
	}
	if rep := read(); rep.Code != 220 {
		return rep, nil
	}
	if rep := cmd("EHLO %s", helo); rep.Code != 250 {
		return rep, nil
	}
	if rep := cmd("MAIL FROM:<%s>", from); rep.Code != 250 {
		return rep, nil
	}
	ok := 0
	var last Reply
	for _, rc := range rcpts {
		last = cmd("RCPT TO:<%s>", rc)
		if last.Code == 250 {
			ok++
		}
	}
	if ok == 0 {
		return last, nil
	}
	if rep := cmd("DATA"); rep.Code != 354 {
		return rep, nil
	}
	var b bytes.Buffer
	for _, line := range bytes.Split(bytes.TrimRight(data, "\r\n"), []byte("\n")) {
		line = bytes.TrimRight(line, "\r")
		if bytes.HasPrefix(line, []byte(".")) {
			b.WriteByte('.')
		}
		b.Write(line)
		b.WriteString("\r\n")
	}
	b.WriteString(".\r\n")
	c.Write(b.Bytes())
	rep := read()
	cmd("QUIT")
	log.Printf("sent to %s: %d %s", hostport, rep.Code, rep.Text)
	return rep, nil
}
