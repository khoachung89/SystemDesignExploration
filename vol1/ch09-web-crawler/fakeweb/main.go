// fakeweb is a small, made-up internet for the crawler to explore safely.
// One process answers for every host below (it reads the Host header), and the
// content is generated from the host name and path, so every run sees the same
// web. Each host shows a different problem a real crawler meets.
//
//	news.test    articles, old URLs that redirect, a few broken links
//	shop.test    robots.txt forbids /cart/ and /search, links with tracking params
//	blog.test    ordinary posts that link across hosts
//	mirror.test  the same posts as blog.test under other URLs (duplicate content)
//	slow.test    every page takes 400 ms; robots.txt asks for a 1 s crawl delay
//	trap.test    a calendar whose "next month" link never ends (crawler trap)
//
// It also measures how politely it is crawled: the shortest gap seen between
// two requests to the same host, served at /__stats on any host.
package main

import (
	"encoding/json"
	"fmt"
	"hash/fnv"
	"html"
	"log"
	"net/http"
	"os"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

var hosts = []string{"news.test", "shop.test", "blog.test", "mirror.test", "slow.test", "trap.test"}

const pagesPerHost = 60

var words = strings.Fields(`data cloud server cache queue index shard replica network latency
throughput storage request response client gateway service cluster node partition stream
batch event message schema table column query vector graph metric alert deploy release
build test review design market price order cart product review rating delivery coffee
river mountain city music garden window morning evening summer winter travel story`)

type hostStats struct {
	Requests int64         `json:"requests"`
	MinGapMs float64       `json:"min_gap_ms"` // shortest time between two requests to this host
	TooFast  int64         `json:"too_fast"`   // gaps shorter than the host's own crawl delay
	DelayMs  int64         `json:"expected_delay_ms"`
	Statuses map[int]int64 `json:"statuses"`
	last     time.Time
}

type server struct {
	mu    sync.Mutex
	stats map[string]*hostStats
}

func expectedDelay(host string) time.Duration {
	if host == "slow.test" {
		return time.Second
	}
	return 0
}

func (s *server) record(host string, status int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	st := s.stats[host]
	if st == nil {
		st = &hostStats{MinGapMs: -1, Statuses: map[int]int64{}, DelayMs: expectedDelay(host).Milliseconds()}
		s.stats[host] = st
	}
	now := time.Now()
	if !st.last.IsZero() {
		gap := now.Sub(st.last)
		g := float64(gap.Microseconds()) / 1000
		if st.MinGapMs < 0 || g < st.MinGapMs {
			st.MinGapMs = g
		}
		// 50 ms of slack for scheduling noise.
		if d := expectedDelay(host); d > 0 && gap < d-50*time.Millisecond {
			st.TooFast++
		}
	}
	st.last = now
	st.Requests++
	st.Statuses[status]++
}

func seed(parts ...string) uint64 {
	h := fnv.New64a()
	for _, p := range parts {
		h.Write([]byte(p))
		h.Write([]byte{0})
	}
	return h.Sum64()
}

// text makes a deterministic paragraph from a seed.
func text(sd uint64, n int) string {
	out := make([]string, n)
	for i := range out {
		sd = sd*6364136223846793005 + 1442695040888963407
		out[i] = words[(sd>>33)%uint64(len(words))]
	}
	return strings.Join(out, " ")
}

type page struct {
	status   int
	title    string
	body     string
	links    []string
	location string
	ctype    string
	delay    time.Duration
}

func pageNum(path, prefix string) (int, bool) {
	if !strings.HasPrefix(path, prefix) {
		return 0, false
	}
	n, err := strconv.Atoi(strings.TrimSuffix(strings.TrimPrefix(path, prefix), ".html"))
	return n, err == nil && n >= 0 && n < pagesPerHost
}

func build(host, path, rawQuery string) page {
	notFound := page{status: 404, title: "Không tìm thấy", body: "Trang này không có."}
	if path == "/robots.txt" {
		switch host {
		case "shop.test":
			return page{status: 200, ctype: "text/plain", body: "User-agent: *\nDisallow: /cart/\nDisallow: /search\n"}
		case "slow.test":
			return page{status: 200, ctype: "text/plain", body: "User-agent: *\nCrawl-delay: 1\n"}
		default:
			return page{status: 404, ctype: "text/plain", body: "no robots.txt\n"}
		}
	}

	switch host {
	case "news.test":
		if n, ok := pageNum(path, "/old/"); ok {
			return page{status: 301, location: fmt.Sprintf("/article/%d", n)}
		}
		if path == "/" {
			return listing(host, "Tin tức", "/article/", 0, 12, []string{"/old/3", "/old/7", "/article/9999", "/broken"})
		}
		if n, ok := pageNum(path, "/article/"); ok {
			if n%17 == 13 {
				return page{status: 500, title: "Lỗi", body: "Máy chủ đang bận."}
			}
			return article(host, "/article/", n, []string{fmt.Sprintf("http://blog.test/post/%d", n%pagesPerHost)})
		}
	case "shop.test":
		if path == "/" {
			p := listing(host, "Cửa hàng", "/product/", 0, 10, []string{"/cart/add?id=1", "/search?q=coffee", "/files/catalog.pdf"})
			return p
		}
		if n, ok := pageNum(path, "/product/"); ok {
			extra := []string{
				fmt.Sprintf("/product/%d?utm_source=newsletter&utm_campaign=x", (n+1)%pagesPerHost),
				fmt.Sprintf("/product/%d#reviews", (n+2)%pagesPerHost),
				fmt.Sprintf("HTTP://SHOP.TEST:80/product/%d", (n+3)%pagesPerHost),
				fmt.Sprintf("/cart/add?id=%d", n),
				fmt.Sprintf("/search?q=%s", text(seed(host, path), 1)),
			}
			return article(host, "/product/", n, extra)
		}
		if strings.HasPrefix(path, "/cart/") || path == "/search" {
			return page{status: 200, title: "Không nên crawl", body: "robots.txt đã cấm đường này."}
		}
		if path == "/files/catalog.pdf" {
			return page{status: 200, ctype: "application/pdf", body: "%PDF-1.4 fake catalog\n"}
		}
	case "blog.test", "mirror.test":
		if path == "/" {
			return listing(host, "Blog", "/post/", 0, 15, nil)
		}
		if n, ok := pageNum(path, "/post/"); ok {
			// mirror.test serves blog.test's text word for word.
			p := article("blog.test", "/post/", n, []string{"http://news.test/", "http://shop.test/"})
			if host == "mirror.test" {
				p.links = append(p.links, "http://blog.test/")
			}
			return p
		}
	case "slow.test":
		if path == "/" {
			p := listing(host, "Trang chậm", "/page/", 0, 6, nil)
			p.delay = 400 * time.Millisecond
			return p
		}
		if n, ok := pageNum(path, "/page/"); ok && n < 12 {
			p := article(host, "/page/", n, nil)
			// Keep slow.test small: links only point inside the first 12 pages.
			p.links = []string{fmt.Sprintf("/page/%d", (n+1)%12), fmt.Sprintf("/page/%d", (n+5)%12)}
			p.delay = 400 * time.Millisecond
			return p
		}
	case "trap.test":
		if path == "/" {
			return page{status: 200, title: "Lịch", body: "Xem lịch theo tháng.", links: []string{"/calendar/2026/1"}}
		}
		var y, m int
		if _, err := fmt.Sscanf(path, "/calendar/%d/%d", &y, &m); err == nil && m >= 1 && m <= 12 {
			ny, nm := y, m+1
			if nm > 12 {
				ny, nm = y+1, 1
			}
			// Every month is a "new" page, so a naive crawler never stops here.
			return page{status: 200, title: fmt.Sprintf("Tháng %d/%d", m, y),
				body:  "Không có sự kiện nào. " + text(seed(host, path), 20),
				links: []string{fmt.Sprintf("/calendar/%d/%d", ny, nm)}}
		}
	}
	return notFound
}

func listing(host, title, prefix string, from, count int, extra []string) page {
	var links []string
	for i := from; i < from+count; i++ {
		links = append(links, fmt.Sprintf("%s%d", prefix, i))
	}
	return page{status: 200, title: title, body: text(seed(host, "/"), 40), links: append(links, extra...)}
}

func article(host, prefix string, n int, extra []string) page {
	sd := seed(host, prefix, strconv.Itoa(n))
	links := []string{
		fmt.Sprintf("%s%d", prefix, (n*7+3)%pagesPerHost),
		fmt.Sprintf("%s%d", prefix, (n*13+5)%pagesPerHost),
		fmt.Sprintf("%s%d", prefix, (n+1)%pagesPerHost),
		"/",
	}
	return page{status: 200, title: fmt.Sprintf("%s %d", capitalize(text(sd, 2)), n), body: text(sd, 120), links: append(links, extra...)}
}

func capitalize(s string) string {
	if s == "" {
		return s
	}
	return strings.ToUpper(s[:1]) + s[1:]
}

func (s *server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	host := strings.ToLower(r.Host)
	if i := strings.IndexByte(host, ':'); i >= 0 {
		host = host[:i]
	}
	if r.URL.Path == "/__stats" {
		s.serveStats(w, r)
		return
	}
	if r.URL.Path == "/healthz" {
		fmt.Fprintln(w, "ok")
		return
	}
	p := build(host, r.URL.Path, r.URL.RawQuery)
	// Record on arrival: politeness is about when requests come in.
	s.record(host, p.status)
	if p.delay > 0 {
		time.Sleep(p.delay)
	}
	w.Header().Set("X-Fakeweb-Host", host)
	if p.location != "" {
		w.Header().Set("Location", p.location)
		w.WriteHeader(p.status)
		return
	}
	if p.ctype != "" {
		w.Header().Set("Content-Type", p.ctype)
		w.WriteHeader(p.status)
		fmt.Fprint(w, p.body)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.WriteHeader(p.status)
	fmt.Fprintf(w, "<!doctype html><html><head><title>%s</title></head><body><h1>%s</h1><p>%s</p><ul>\n",
		html.EscapeString(p.title), html.EscapeString(p.title), html.EscapeString(p.body))
	for _, l := range p.links {
		fmt.Fprintf(w, "<li><a href=\"%s\">%s</a></li>\n", html.EscapeString(l), html.EscapeString(l))
	}
	fmt.Fprint(w, "</ul></body></html>\n")
}

func (s *server) serveStats(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodDelete {
		s.mu.Lock()
		s.stats = map[string]*hostStats{}
		s.mu.Unlock()
		w.WriteHeader(http.StatusNoContent)
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	names := make([]string, 0, len(s.stats))
	for h := range s.stats {
		names = append(names, h)
	}
	sort.Strings(names)
	out := make([]map[string]any, 0, len(names))
	for _, h := range names {
		st := s.stats[h]
		out = append(out, map[string]any{"host": h, "requests": st.Requests, "min_gap_ms": st.MinGapMs,
			"too_fast": st.TooFast, "expected_delay_ms": st.DelayMs, "statuses": st.Statuses})
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]any{"hosts": out, "known_hosts": hosts})
}

func main() {
	addr := os.Getenv("LISTEN")
	if addr == "" {
		addr = ":8080"
	}
	s := &server{stats: map[string]*hostStats{}}
	log.Printf("fakeweb on %s serving %v", addr, hosts)
	log.Fatal(http.ListenAndServe(addr, s))
}
