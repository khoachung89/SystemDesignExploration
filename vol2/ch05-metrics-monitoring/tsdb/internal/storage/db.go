// Package storage is a small time-series database: an in-memory head with a
// write-ahead log, flushed every BlockDuration into immutable block files,
// with one-minute rollups kept much longer than raw samples.
package storage

import (
	"errors"
	"log"
	"math"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/khoachung89/systemdesignexploration/vol2/ch05/tsdb/internal/chunk"
	"github.com/khoachung89/systemdesignexploration/vol2/ch05/tsdb/internal/labels"
)

type Options struct {
	BlockDuration   time.Duration // width of one raw block (head windows match it)
	RawRetention    time.Duration // raw blocks older than this are deleted
	RollupRetention time.Duration // 1m blocks older than this are deleted
	RollupStep      time.Duration
	MergeSpan       time.Duration // rollup blocks are merged into blocks this wide
	ChunkSamples    int           // cut a new chunk after this many samples
	FlushGrace      time.Duration // wait this long after a window ends before flushing it
}

type Sample struct {
	T int64
	V float64
}

type Series struct {
	Labels  labels.Labels
	Type    string
	Samples []Sample
}

type headChunk struct {
	window int64
	c      *chunk.Chunk
}

type memSeries struct {
	lset   labels.Labels
	mtype  string
	sealed []headChunk
	app    *chunk.Appender
	window int64
	lastT  int64
}

type Stats struct {
	HeadSeries       int         `json:"head_series"`
	HeadSamples      int         `json:"head_samples"`
	HeadBytes        int         `json:"head_bytes"`
	KnownSeries      int         `json:"known_series"`
	Ingested         int64       `json:"ingested"`
	OutOfOrder       int64       `json:"out_of_order"`
	TooOld           int64       `json:"too_old"`
	WALBytes         int64       `json:"wal_bytes"`
	WALReplayed      int         `json:"wal_replayed_records"`
	BytesPerSample   float64     `json:"bytes_per_sample"`
	Blocks           []BlockMeta `json:"blocks"`
	MinValidT        int64       `json:"min_valid_t"`
	LastFlush        string      `json:"last_flush"`
	LastFlushSamples int         `json:"last_flush_samples"`
}

type DB struct {
	opts Options
	dir  string

	mu        sync.RWMutex
	head      map[string]*memSeries
	known     map[string]labels.Labels // every series in head or any block
	types     map[string]string        // metric name -> counter|gauge|histogram|...
	postings  map[string]map[string]map[string]struct{}
	blocks    []*block
	minValidT int64 // samples before this are already in a block

	wal         *wal
	ingested    int64
	outOfOrder  int64
	tooOld      int64
	replayed    int
	lastFlush   time.Time
	lastFlushed int
}

func Open(dir string, opts Options) (*DB, error) {
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, err
	}
	db := &DB{
		opts: opts, dir: dir,
		head:     map[string]*memSeries{},
		known:    map[string]labels.Labels{},
		types:    map[string]string{},
		postings: map[string]map[string]map[string]struct{}{},
	}
	ents, _ := os.ReadDir(dir)
	for _, e := range ents {
		if strings.HasSuffix(e.Name(), ".tmp") {
			os.Remove(filepath.Join(dir, e.Name())) // half-written block from a crash
			continue
		}
		if !strings.HasSuffix(e.Name(), ".blk") {
			continue
		}
		b, err := readBlock(filepath.Join(dir, e.Name()))
		if err != nil {
			log.Printf("skip block: %v", err)
			continue
		}
		db.addBlock(b)
	}
	w, err := openWAL(filepath.Join(dir, "wal"))
	if err != nil {
		return nil, err
	}
	db.wal = w
	n, err := w.replay(func(batch []walSample) { db.appendLocked(batch) })
	if err != nil {
		return nil, err
	}
	db.replayed = n
	db.ingested = 0
	return db, nil
}

func (db *DB) addBlock(b *block) {
	db.blocks = append(db.blocks, b)
	sort.Slice(db.blocks, func(i, j int) bool { return db.blocks[i].meta.MinT < db.blocks[j].meta.MinT })
	for _, s := range b.series {
		db.index(s.Labels.Without(RollupLabel), s.Type)
	}
	if b.meta.Resolution == "raw" && b.meta.MaxT > db.minValidT {
		db.minValidT = b.meta.MaxT
	}
}

func (db *DB) index(ls labels.Labels, mtype string) {
	k := ls.Key()
	if _, ok := db.known[k]; ok {
		return
	}
	db.known[k] = ls
	if name := ls.Get(labels.MetricName); name != "" && mtype != "" {
		db.types[name] = mtype
	}
	for _, l := range ls {
		vs := db.postings[l.Name]
		if vs == nil {
			vs = map[string]map[string]struct{}{}
			db.postings[l.Name] = vs
		}
		set := vs[l.Value]
		if set == nil {
			set = map[string]struct{}{}
			vs[l.Value] = set
		}
		set[k] = struct{}{}
	}
}

func (db *DB) unindex(k string) {
	ls := db.known[k]
	delete(db.known, k)
	for _, l := range ls {
		if set := db.postings[l.Name][l.Value]; set != nil {
			delete(set, k)
			if len(set) == 0 {
				delete(db.postings[l.Name], l.Value)
			}
		}
	}
}

func (db *DB) windowOf(t int64) int64 {
	d := db.opts.BlockDuration.Milliseconds()
	return t - ((t%d)+d)%d
}

// Append stores one batch: first in the WAL, then in memory.
func (db *DB) Append(series []Series) (accepted int, err error) {
	var batch []walSample
	for _, s := range series {
		ls := s.Labels
		if ls.Get(labels.MetricName) == "" {
			return 0, errors.New("series without __name__")
		}
		for _, x := range s.Samples {
			if math.IsNaN(x.V) {
				continue
			}
			batch = append(batch, walSample{lset: ls, mtype: s.Type, t: x.T, v: x.V})
		}
	}
	db.mu.Lock()
	defer db.mu.Unlock()
	// Filter before logging so the WAL holds only what the head accepts.
	ok := batch[:0]
	for _, x := range batch {
		if x.t < db.minValidT {
			db.tooOld++
			continue
		}
		if s := db.head[x.lset.Key()]; s != nil && x.t <= s.lastT {
			db.outOfOrder++
			continue
		}
		ok = append(ok, x)
	}
	if err := db.wal.log(ok); err != nil {
		return 0, err
	}
	db.appendLocked(ok)
	db.ingested += int64(len(ok))
	return len(ok), nil
}

func (db *DB) appendLocked(batch []walSample) {
	for _, x := range batch {
		if x.t < db.minValidT {
			continue
		}
		k := x.lset.Key()
		s := db.head[k]
		if s == nil {
			s = &memSeries{lset: x.lset, mtype: x.mtype, lastT: math.MinInt64}
			db.head[k] = s
			db.index(x.lset, x.mtype)
		}
		if x.t <= s.lastT {
			continue
		}
		w := db.windowOf(x.t)
		if s.app != nil && (w != s.window || s.app.Chunk().Count >= db.opts.ChunkSamples) {
			s.sealed = append(s.sealed, headChunk{window: s.window, c: s.app.Seal()})
			s.app = nil
		}
		if s.app == nil {
			s.app = chunk.NewAppender()
			s.window = w
		}
		s.app.Append(x.t, x.v)
		s.lastT = x.t
	}
}

// Sync flushes the WAL to disk. Called about once a second.
func (db *DB) Sync() error { return db.wal.sync() }

// Maintain flushes finished windows to blocks, makes rollups, applies
// retention and merges small rollup blocks. Called every few seconds.
func (db *DB) Maintain(now time.Time) {
	nowMs := now.UnixMilli()
	for {
		db.mu.RLock()
		oldest := int64(math.MaxInt64)
		for _, s := range db.head {
			for _, hc := range s.sealed {
				if hc.window < oldest {
					oldest = hc.window
				}
			}
			if s.app != nil && s.window < oldest {
				oldest = s.window
			}
		}
		db.mu.RUnlock()
		end := oldest + db.opts.BlockDuration.Milliseconds()
		if oldest == math.MaxInt64 || end > nowMs-db.opts.FlushGrace.Milliseconds() {
			break
		}
		if err := db.flushWindow(oldest); err != nil {
			log.Printf("flush %d: %v", oldest, err)
			return
		}
	}
	db.applyRetention(nowMs)
	db.mergeRollups(nowMs)
}

func (db *DB) flushWindow(w int64) error {
	end := w + db.opts.BlockDuration.Milliseconds()
	// Rotate the WAL first: everything logged from here on is newer.
	if err := db.wal.rotate(); err != nil {
		return err
	}
	db.mu.Lock()
	var raw []blockSeries
	for k, s := range db.head {
		var cs []chunk.Chunk
		rest := s.sealed[:0]
		for _, hc := range s.sealed {
			if hc.window == w {
				cs = append(cs, *hc.c)
			} else {
				rest = append(rest, hc)
			}
		}
		s.sealed = rest
		if s.app != nil && s.window == w {
			cs = append(cs, *s.app.Seal())
			s.app = nil
		}
		if len(cs) > 0 {
			raw = append(raw, blockSeries{Labels: s.lset, Type: s.mtype, Chunks: cs})
		}
		if s.app == nil && len(s.sealed) == 0 {
			delete(db.head, k) // series went quiet; it lives on in blocks
		}
	}
	db.minValidT = end
	db.mu.Unlock()

	rb, err := writeBlock(db.dir, BlockMeta{MinT: w, MaxT: end, Resolution: "raw"}, raw)
	if err != nil {
		return err
	}
	ru, err := writeBlock(db.dir, BlockMeta{MinT: w, MaxT: end, Resolution: "1m"}, rollup(raw, db.opts.RollupStep.Milliseconds()))
	if err != nil {
		return err
	}
	db.mu.Lock()
	db.addBlock(rb)
	db.addBlock(ru)
	db.lastFlush = time.Now()
	db.lastFlushed = rb.meta.Samples
	db.mu.Unlock()
	removed := db.wal.truncate(end)
	log.Printf("flushed window %s: %d series, %d samples, %d bytes; rollup %d samples; removed %d WAL segments",
		time.UnixMilli(w).UTC().Format("15:04:05"), rb.meta.Series, rb.meta.Samples, rb.meta.Bytes, ru.meta.Samples, removed)
	return nil
}

func (db *DB) applyRetention(nowMs int64) {
	db.mu.Lock()
	defer db.mu.Unlock()
	keep := db.blocks[:0]
	dropped := false
	for _, b := range db.blocks {
		limit := db.opts.RawRetention
		if b.meta.Resolution != "raw" {
			limit = db.opts.RollupRetention
		}
		if b.meta.MaxT < nowMs-limit.Milliseconds() {
			os.Remove(b.path)
			log.Printf("retention: deleted %s", b.meta.File)
			dropped = true
			continue
		}
		keep = append(keep, b)
	}
	db.blocks = keep
	if dropped {
		db.rebuildKnown()
	}
}

// rebuildKnown drops index entries for series that no longer exist anywhere.
func (db *DB) rebuildKnown() {
	live := map[string]bool{}
	for k := range db.head {
		live[k] = true
	}
	for _, b := range db.blocks {
		for _, s := range b.series {
			live[s.Labels.Without(RollupLabel).Key()] = true
		}
	}
	for k := range db.known {
		if !live[k] {
			db.unindex(k)
		}
	}
}

// mergeRollups compacts rollup blocks that no longer overlap raw data into
// blocks MergeSpan wide, so a week of data is not thousands of small files.
func (db *DB) mergeRollups(nowMs int64) {
	span := db.opts.MergeSpan.Milliseconds()
	db.mu.RLock()
	groups := map[int64][]*block{}
	for _, b := range db.blocks {
		if b.meta.Resolution != "1m" {
			continue
		}
		g := b.meta.MinT - b.meta.MinT%span
		if g+span > db.minValidT { // the span is not complete yet
			continue
		}
		groups[g] = append(groups[g], b)
	}
	db.mu.RUnlock()
	for _, bs := range groups {
		if len(bs) < 2 {
			continue
		}
		nb, err := mergeBlocks(db.dir, bs)
		if err != nil {
			log.Printf("merge: %v", err)
			continue
		}
		db.mu.Lock()
		gone := map[*block]bool{}
		for _, b := range bs {
			gone[b] = true
			os.Remove(b.path)
		}
		keep := db.blocks[:0]
		for _, b := range db.blocks {
			if !gone[b] {
				keep = append(keep, b)
			}
		}
		db.blocks = keep
		db.addBlock(nb)
		db.mu.Unlock()
		log.Printf("merged %d rollup blocks into %s (%d bytes)", len(bs), nb.meta.File, nb.meta.Bytes)
	}
}

// Select returns matching series with samples in [mint, maxt]. Where raw data
// no longer exists, it fills in from 1m rollups: "last" for counters (so rates
// still work) and "avg" for everything else.
func (db *DB) Select(ms []*labels.Matcher, mint, maxt int64) []Series {
	db.mu.RLock()
	defer db.mu.RUnlock()
	keys := db.matchKeys(ms)
	rawStart := db.minValidT
	for _, b := range db.blocks {
		if b.meta.Resolution == "raw" && b.meta.MinT < rawStart {
			rawStart = b.meta.MinT
		}
	}
	hasRaw := false
	for _, b := range db.blocks {
		if b.meta.Resolution == "raw" {
			hasRaw = true
		}
	}
	if !hasRaw {
		rawStart = db.minValidT
	}
	out := make([]Series, 0, len(keys))
	for _, k := range keys {
		ls := db.known[k]
		mtype := db.types[ls.Get(labels.MetricName)]
		var smp []Sample
		add := func(c *chunk.Chunk, lo, hi int64) {
			if c.MaxT < lo || c.MinT > hi {
				return
			}
			c.Iterate(func(t int64, v float64) bool {
				if t >= lo && t <= hi {
					smp = append(smp, Sample{t, v})
				}
				return t <= hi
			})
		}
		if mint < rawStart {
			kind := "avg"
			if mtype == "counter" {
				kind = "last"
			}
			rk := ls.With(RollupLabel, kind).Key()
			for _, b := range db.blocks {
				if b.meta.Resolution != "1m" || b.meta.MaxT <= mint || b.meta.MinT > maxt {
					continue
				}
				if s := b.series[rk]; s != nil {
					for i := range s.Chunks {
						add(&s.Chunks[i], mint, min(maxt, rawStart-1))
					}
				}
			}
		}
		for _, b := range db.blocks {
			if b.meta.Resolution != "raw" || b.meta.MaxT <= mint || b.meta.MinT > maxt {
				continue
			}
			if s := b.series[k]; s != nil {
				for i := range s.Chunks {
					add(&s.Chunks[i], max(mint, rawStart), maxt)
				}
			}
		}
		if s := db.head[k]; s != nil {
			for _, hc := range s.sealed {
				add(hc.c, mint, maxt)
			}
			if s.app != nil {
				add(s.app.Chunk(), mint, maxt)
			}
		}
		if len(smp) == 0 {
			continue
		}
		sort.SliceStable(smp, func(i, j int) bool { return smp[i].T < smp[j].T })
		out = append(out, Series{Labels: ls, Type: mtype, Samples: smp})
	}
	return out
}

func (db *DB) matchKeys(ms []*labels.Matcher) []string {
	// Start from the smallest posting list among the equality matchers.
	var cand map[string]struct{}
	for _, m := range ms {
		if m.Type != labels.Equal || m.Value == "" {
			continue
		}
		set := db.postings[m.Name][m.Value]
		if cand == nil || len(set) < len(cand) {
			cand = set
		}
	}
	var keys []string
	consider := func(k string) {
		ls := db.known[k]
		for _, m := range ms {
			if !m.Matches(ls.Get(m.Name)) {
				return
			}
		}
		keys = append(keys, k)
	}
	if cand != nil {
		for k := range cand {
			consider(k)
		}
	} else {
		for k := range db.known {
			consider(k)
		}
	}
	sort.Strings(keys)
	return keys
}

// LabelValues lists the values seen for one label name.
func (db *DB) LabelValues(name string) []string {
	db.mu.RLock()
	defer db.mu.RUnlock()
	var out []string
	for v := range db.postings[name] {
		out = append(out, v)
	}
	sort.Strings(out)
	return out
}

func (db *DB) MetricType(name string) string {
	db.mu.RLock()
	defer db.mu.RUnlock()
	return db.types[name]
}

func (db *DB) Stats() Stats {
	db.mu.RLock()
	st := Stats{HeadSeries: len(db.head), KnownSeries: len(db.known), Ingested: db.ingested,
		OutOfOrder: db.outOfOrder, TooOld: db.tooOld, WALReplayed: db.replayed, MinValidT: db.minValidT,
		LastFlushSamples: db.lastFlushed}
	if !db.lastFlush.IsZero() {
		st.LastFlush = db.lastFlush.UTC().Format(time.RFC3339)
	}
	for _, s := range db.head {
		for _, hc := range s.sealed {
			st.HeadSamples += hc.c.Count
			st.HeadBytes += len(hc.c.Data)
		}
		if s.app != nil {
			c := s.app.Chunk()
			st.HeadSamples += c.Count
			st.HeadBytes += len(c.Data)
		}
	}
	rawBytes, rawSamples := 0, 0
	for _, b := range db.blocks {
		st.Blocks = append(st.Blocks, b.meta)
		if b.meta.Resolution == "raw" {
			for _, s := range b.series {
				for _, c := range s.Chunks {
					rawBytes += len(c.Data)
					rawSamples += c.Count
				}
			}
		}
	}
	db.mu.RUnlock()
	if n := rawSamples + st.HeadSamples; n > 0 {
		st.BytesPerSample = float64(rawBytes+st.HeadBytes) / float64(n)
	}
	st.WALBytes = db.wal.size()
	return st
}

func (db *DB) Close() { db.wal.close() }
