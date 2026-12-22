// blockstore keeps file blocks addressed by their SHA-256.
//
// Content addressing gives three things for free:
//   - deduplication: the same block uploaded by anyone, in any file or
//     version, is stored once
//   - safe uploads: the server hashes what it receives and rejects a body
//     that does not match its name, so nobody can overwrite a block with
//     different bytes
//   - cache-forever reads: a block's content can never change
//
// Blocks are stored gzip-compressed. Clients get short-lived signed links
// from the API to read or write a specific block; the API itself uses the
// /internal endpoints with a shared secret (missing-check, list, delete).
package main

import (
	"bufio"
	"compress/gzip"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync/atomic"
	"time"
)

var hashRe = regexp.MustCompile(`^[a-f0-9]{64}$`)

type server struct {
	root     string
	secret   []byte
	maxBlock int64
	puts     atomic.Int64
	dedups   atomic.Int64
	gets     atomic.Int64
}

func env(k, d string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return d
}

func main() {
	maxKB, _ := strconv.ParseInt(env("MAX_BLOCK_KB", "1024"), 10, 64)
	s := &server{root: env("DATA_DIR", "/data"), secret: []byte(env("SIGNING_SECRET", "dev-secret-change-me")), maxBlock: maxKB << 10}
	if err := os.MkdirAll(s.root, 0o755); err != nil {
		log.Fatal(err)
	}
	addr := env("LISTEN", ":9100")
	log.Printf("blockstore on %s, data in %s", addr, s.root)
	srv := &http.Server{Addr: addr, Handler: s.routes(), ReadHeaderTimeout: 10 * time.Second}
	log.Fatal(srv.ListenAndServe())
}

func (s *server) routes() http.Handler {
	m := http.NewServeMux()
	m.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) { io.WriteString(w, "ok") })
	m.HandleFunc("PUT /blocks/{hash}", s.put)
	m.HandleFunc("GET /blocks/{hash}", s.get)
	m.HandleFunc("POST /internal/missing", s.internal(s.missing))
	m.HandleFunc("GET /internal/list", s.internal(s.list))
	m.HandleFunc("POST /internal/delete", s.internal(s.delete))
	m.HandleFunc("GET /internal/stats", s.internal(s.stats))
	return m
}

// ---- signing: HMAC-SHA256(secret, "METHOD\nhash\nexp"), same as the API ----

func (s *server) mac(method, hash string, exp int64) string {
	h := hmac.New(sha256.New, s.secret)
	fmt.Fprintf(h, "%s\n%s\n%d", method, hash, exp)
	return hex.EncodeToString(h.Sum(nil))
}

func (s *server) signed(r *http.Request, method, hash string) error {
	q := r.URL.Query()
	exp, err := strconv.ParseInt(q.Get("exp"), 10, 64)
	if err != nil {
		return fmt.Errorf("missing exp")
	}
	if time.Now().Unix() > exp {
		return fmt.Errorf("link expired")
	}
	if !hmac.Equal([]byte(s.mac(method, hash, exp)), []byte(q.Get("sig"))) {
		return fmt.Errorf("bad signature")
	}
	return nil
}

func (s *server) internal(h http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !hmac.Equal([]byte(r.Header.Get("x-internal-secret")), s.secret) {
			fail(w, 403, "internal endpoint")
			return
		}
		h(w, r)
	}
}

func jsonOut(w http.ResponseWriter, code int, v any) {
	w.Header().Set("content-type", "application/json")
	w.WriteHeader(code)
	json.NewEncoder(w).Encode(v)
}

func fail(w http.ResponseWriter, code int, msg string) {
	jsonOut(w, code, map[string]string{"error": msg})
}

// path spreads blocks over 65 536 folders by their first four hex digits, so
// no single directory grows huge.
func (s *server) path(hash string) string {
	return filepath.Join(s.root, hash[:2], hash[2:4], hash+".gz")
}

func (s *server) put(w http.ResponseWriter, r *http.Request) {
	hash := r.PathValue("hash")
	if !hashRe.MatchString(hash) {
		fail(w, 400, "block name must be a lowercase sha256")
		return
	}
	if err := s.signed(r, "PUT", hash); err != nil {
		fail(w, 403, err.Error())
		return
	}
	p := s.path(hash)
	if _, err := os.Stat(p); err == nil {
		// Already stored: drain the body and say so. This is dedup at write time.
		io.Copy(io.Discard, io.LimitReader(r.Body, s.maxBlock+1))
		s.dedups.Add(1)
		jsonOut(w, 200, map[string]any{"hash": hash, "stored": false, "existed": true})
		return
	}
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		fail(w, 500, err.Error())
		return
	}
	tmp, err := os.CreateTemp(filepath.Dir(p), ".tmp-*")
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	defer os.Remove(tmp.Name())
	bw := bufio.NewWriter(tmp)
	gz, _ := gzip.NewWriterLevel(bw, gzip.BestSpeed)
	h := sha256.New()
	n, err := io.Copy(io.MultiWriter(gz, h), io.LimitReader(r.Body, s.maxBlock+1))
	if err == nil {
		err = gz.Close()
	}
	if err == nil {
		err = bw.Flush()
	}
	if cerr := tmp.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	if n > s.maxBlock {
		fail(w, 413, fmt.Sprintf("block larger than %d bytes", s.maxBlock))
		return
	}
	if got := hex.EncodeToString(h.Sum(nil)); got != hash {
		fail(w, 400, "body does not match its hash")
		return
	}
	if err := os.Rename(tmp.Name(), p); err != nil {
		fail(w, 500, err.Error())
		return
	}
	st, _ := os.Stat(p)
	s.puts.Add(1)
	jsonOut(w, 201, map[string]any{"hash": hash, "stored": true, "size": n, "compressed": st.Size()})
}

func (s *server) get(w http.ResponseWriter, r *http.Request) {
	hash := r.PathValue("hash")
	if !hashRe.MatchString(hash) {
		fail(w, 400, "bad hash")
		return
	}
	if err := s.signed(r, "GET", hash); err != nil {
		fail(w, 403, err.Error())
		return
	}
	f, err := os.Open(s.path(hash))
	if err != nil {
		fail(w, 404, "no such block")
		return
	}
	defer f.Close()
	s.gets.Add(1)
	w.Header().Set("cache-control", "private, max-age=31536000, immutable")
	w.Header().Set("etag", `"`+hash+`"`)
	// Send the stored gzip bytes as they are when the client accepts gzip;
	// otherwise decompress here.
	if strings.Contains(r.Header.Get("accept-encoding"), "gzip") {
		w.Header().Set("content-encoding", "gzip")
		w.Header().Set("content-type", "application/octet-stream")
		io.Copy(w, f)
		return
	}
	gz, err := gzip.NewReader(f)
	if err != nil {
		fail(w, 500, "corrupt block")
		return
	}
	w.Header().Set("content-type", "application/octet-stream")
	io.Copy(w, gz)
}

func (s *server) missing(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Hashes []string `json:"hashes"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 8<<20)).Decode(&body); err != nil {
		fail(w, 400, "bad json")
		return
	}
	missing := []string{}
	for _, h := range body.Hashes {
		if !hashRe.MatchString(h) {
			fail(w, 400, "bad hash "+h)
			return
		}
		if _, err := os.Stat(s.path(h)); err != nil {
			missing = append(missing, h)
		}
	}
	jsonOut(w, 200, map[string]any{"missing": missing})
}

// list walks the store and returns blocks with their age, for the garbage
// collector. A real store would keep an index; walking is fine at this size.
func (s *server) list(w http.ResponseWriter, r *http.Request) {
	type item struct {
		Hash  string `json:"hash"`
		AgeS  int64  `json:"age_s"`
		Bytes int64  `json:"stored_bytes"`
	}
	out := []item{}
	now := time.Now()
	filepath.WalkDir(s.root, func(p string, d os.DirEntry, err error) error {
		if err != nil || d.IsDir() || !strings.HasSuffix(p, ".gz") {
			return nil
		}
		info, err := d.Info()
		if err != nil {
			return nil
		}
		out = append(out, item{Hash: strings.TrimSuffix(d.Name(), ".gz"), AgeS: int64(now.Sub(info.ModTime()).Seconds()), Bytes: info.Size()})
		return nil
	})
	jsonOut(w, 200, map[string]any{"blocks": out})
}

func (s *server) delete(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Hashes []string `json:"hashes"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 8<<20)).Decode(&body); err != nil {
		fail(w, 400, "bad json")
		return
	}
	n := 0
	for _, h := range body.Hashes {
		if hashRe.MatchString(h) && os.Remove(s.path(h)) == nil {
			n++
		}
	}
	jsonOut(w, 200, map[string]any{"deleted": n})
}

func (s *server) stats(w http.ResponseWriter, r *http.Request) {
	var count, stored int64
	filepath.WalkDir(s.root, func(p string, d os.DirEntry, err error) error {
		if err == nil && !d.IsDir() && strings.HasSuffix(p, ".gz") {
			if info, err := d.Info(); err == nil {
				count++
				stored += info.Size()
			}
		}
		return nil
	})
	jsonOut(w, 200, map[string]any{"blocks": count, "stored_bytes": stored,
		"puts": s.puts.Load(), "dedup_puts": s.dedups.Load(), "gets": s.gets.Load()})
}
