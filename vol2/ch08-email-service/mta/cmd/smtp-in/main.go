// smtp-in receives mail from other servers for our own domain only. It keeps
// the raw message in the blob store and puts a pointer on a Redis stream; the
// worker does the parsing, spam scoring and delivery into mailboxes.
package main

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"log"
	"net"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/khoachung89/SystemDesignExploration/vol2/ch08/mta/resp"
	"github.com/khoachung89/SystemDesignExploration/vol2/ch08/mta/smtpd"
)

func env(k, d string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return d
}

type handler struct {
	domain  string
	blobDir string
	redis   *resp.Redis
}

func (h *handler) Mail(e *smtpd.Envelope, from string) *smtpd.Reply {
	// Mail that claims to come from our own domain must be sent through our
	// own outgoing path, never through the front door.
	if strings.HasSuffix(from, "@"+h.domain) {
		return &smtpd.Reply{Code: 550, Text: "use the submission service for " + h.domain}
	}
	return nil
}

func (h *handler) Rcpt(e *smtpd.Envelope, rcpt string) *smtpd.Reply {
	if !strings.HasSuffix(rcpt, "@"+h.domain) {
		// Refusing to pass mail on to other domains is what stops this server
		// from becoming an open relay for spammers.
		return &smtpd.Reply{Code: 554, Text: "relay access denied"}
	}
	// Check the user exists now, during the conversation. Accepting first and
	// bouncing later would send bounces to forged sender addresses.
	n, err := h.redis.Do("SISMEMBER", "users", rcpt)
	if err != nil {
		return &smtpd.Reply{Code: 451, Text: "temporary lookup failure"}
	}
	if n != int64(1) {
		return &smtpd.Reply{Code: 550, Text: "no such user " + rcpt}
	}
	return nil
}

func queueID() string {
	b := make([]byte, 6)
	rand.Read(b)
	return strings.ToUpper(hex.EncodeToString(b))
}

// putBlob stores bytes under their SHA-256. Writing to a temp file and then
// renaming means a reader never sees half a file.
func putBlob(dir string, data []byte) (string, error) {
	sum := sha256.Sum256(data)
	key := hex.EncodeToString(sum[:])
	path := filepath.Join(dir, key[:2], key)
	if _, err := os.Stat(path); err == nil {
		return key, nil
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return "", err
	}
	tmp := path + ".tmp-" + queueID()
	if err := os.WriteFile(tmp, data, 0o644); err != nil {
		return "", err
	}
	return key, os.Rename(tmp, path)
}

func (h *handler) Data(e *smtpd.Envelope) (string, *smtpd.Reply) {
	id := queueID()
	// Every server that handles a message adds a Received line on top. Reading
	// them bottom-up tells the path the message took.
	received := fmt.Sprintf("Received: from %s (%s) by %s with ESMTP id %s; %s\r\n",
		e.Helo, e.Peer, h.domain, id, time.Now().UTC().Format(time.RFC1123Z))
	raw := append([]byte(received), e.Data...)
	key, err := putBlob(h.blobDir, raw)
	if err != nil {
		log.Printf("blob write failed: %v", err)
		return "", &smtpd.Reply{Code: 451, Text: "storage unavailable, try later"}
	}
	rcpts, _ := json.Marshal(e.Rcpts)
	if _, err := h.redis.Do("XADD", "mail:in", "MAXLEN", "~", "100000", "*",
		"blob", key, "from", e.From, "rcpts", string(rcpts), "peer", e.Peer, "helo", e.Helo,
		"size", strconv.Itoa(len(raw)), "queue_id", id); err != nil {
		log.Printf("queue failed: %v", err)
		return "", &smtpd.Reply{Code: 451, Text: "queue unavailable, try later"}
	}
	log.Printf("%s from=%s rcpts=%v size=%d", id, e.From, e.Rcpts, len(raw))
	return id, nil
}

func main() {
	h := &handler{
		domain:  env("DOMAIN", "othu.test"),
		blobDir: env("BLOB_DIR", "/blobs"),
		redis:   resp.NewRedis(env("REDIS_ADDR", "127.0.0.1:6379")),
	}
	maxBytes, _ := strconv.Atoi(env("MAX_BYTES", "10485760"))
	s := &smtpd.Server{Hostname: "mx." + h.domain, MaxBytes: maxBytes, MaxRcpts: 50, Handler: h}
	listen := env("LISTEN", ":2525")
	l, err := net.Listen("tcp", listen)
	if err != nil {
		log.Fatal(err)
	}
	log.Printf("smtp-in for %s on %s", h.domain, listen)
	log.Fatal(s.Serve(l, 200))
}
