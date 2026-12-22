package resp

// A tiny Redis client: just enough RESP to pipeline XADD and run PING/XLEN.
// Real services use a library; this keeps the image free of dependencies and
// shows that the protocol is plain text over TCP.

import (
	"bufio"
	"errors"
	"fmt"
	"net"
	"strconv"
	"sync"
	"time"
)

type Redis struct {
	addr string
	mu   sync.Mutex
	conn net.Conn
	r    *bufio.Reader
	w    *bufio.Writer
}

func NewRedis(addr string) *Redis { return &Redis{addr: addr} }

func (c *Redis) dial() error {
	if c.conn != nil {
		return nil
	}
	conn, err := net.DialTimeout("tcp", c.addr, 2*time.Second)
	if err != nil {
		return err
	}
	c.conn, c.r, c.w = conn, bufio.NewReader(conn), bufio.NewWriter(conn)
	return nil
}

func (c *Redis) drop() {
	if c.conn != nil {
		c.conn.Close()
	}
	c.conn = nil
}

func writeCmd(w *bufio.Writer, args ...string) {
	fmt.Fprintf(w, "*%d\r\n", len(args))
	for _, a := range args {
		fmt.Fprintf(w, "$%d\r\n%s\r\n", len(a), a)
	}
}

// reply reads one reply. Arrays are returned as []any, errors as error values.
func readReply(r *bufio.Reader) (any, error) {
	line, err := r.ReadString('\n')
	if err != nil {
		return nil, err
	}
	if len(line) < 3 {
		return nil, errors.New("short reply")
	}
	body := line[1 : len(line)-2]
	switch line[0] {
	case '+':
		return body, nil
	case '-':
		return errors.New(body), nil
	case ':':
		return strconv.ParseInt(body, 10, 64)
	case '$':
		n, _ := strconv.Atoi(body)
		if n < 0 {
			return nil, nil
		}
		buf := make([]byte, n+2)
		if _, err := ioReadFull(r, buf); err != nil {
			return nil, err
		}
		return string(buf[:n]), nil
	case '*':
		n, _ := strconv.Atoi(body)
		out := make([]any, 0, max(n, 0))
		for i := 0; i < n; i++ {
			v, err := readReply(r)
			if err != nil {
				return nil, err
			}
			out = append(out, v)
		}
		return out, nil
	}
	return nil, fmt.Errorf("unknown reply %q", line)
}

func ioReadFull(r *bufio.Reader, buf []byte) (int, error) {
	n := 0
	for n < len(buf) {
		m, err := r.Read(buf[n:])
		n += m
		if err != nil {
			return n, err
		}
	}
	return n, nil
}

// Pipeline sends all commands, then reads all replies. One round trip per batch.
func (c *Redis) Pipeline(cmds [][]string) ([]any, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if err := c.dial(); err != nil {
		return nil, err
	}
	c.conn.SetDeadline(time.Now().Add(5 * time.Second))
	for _, cmd := range cmds {
		writeCmd(c.w, cmd...)
	}
	if err := c.w.Flush(); err != nil {
		c.drop()
		return nil, err
	}
	out := make([]any, len(cmds))
	for i := range cmds {
		v, err := readReply(c.r)
		if err != nil {
			c.drop()
			return nil, err
		}
		if e, ok := v.(error); ok {
			return nil, e
		}
		out[i] = v
	}
	return out, nil
}

func (c *Redis) Do(args ...string) (any, error) {
	v, err := c.Pipeline([][]string{args})
	if err != nil {
		return nil, err
	}
	return v[0], nil
}
