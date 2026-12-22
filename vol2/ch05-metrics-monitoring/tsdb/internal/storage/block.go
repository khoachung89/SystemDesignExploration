package storage

import (
	"encoding/gob"
	"fmt"
	"os"
	"path/filepath"
	"sort"

	"github.com/khoachung89/systemdesignexploration/vol2/ch05/tsdb/internal/chunk"
	"github.com/khoachung89/systemdesignexploration/vol2/ch05/tsdb/internal/labels"
)

// A block is an immutable file holding every series for one time window.
// "raw" blocks keep each scraped sample; "1m" blocks keep one point per
// minute per series, as several series tagged __rollup__=avg|max|min|last.

const RollupLabel = "__rollup__"

type BlockMeta struct {
	MinT       int64  `json:"min_t"`
	MaxT       int64  `json:"max_t"` // exclusive
	Resolution string `json:"resolution"`
	Series     int    `json:"series"`
	Samples    int    `json:"samples"`
	Bytes      int64  `json:"bytes"`
	File       string `json:"file"`
}

type blockSeries struct {
	Labels labels.Labels
	Type   string
	Chunks []chunk.Chunk
}

type blockFile struct {
	Meta   BlockMeta
	Series []blockSeries
}

type block struct {
	meta   BlockMeta
	path   string
	series map[string]*blockSeries
}

func writeBlock(dir string, meta BlockMeta, series []blockSeries) (*block, error) {
	sort.Slice(series, func(i, j int) bool { return series[i].Labels.Key() < series[j].Labels.Key() })
	meta.Series = len(series)
	meta.Samples = 0
	for _, s := range series {
		for _, c := range s.Chunks {
			meta.Samples += c.Count
		}
	}
	name := fmt.Sprintf("%s-%013d-%013d.blk", meta.Resolution, meta.MinT, meta.MaxT)
	final := filepath.Join(dir, name)
	tmp := final + ".tmp"
	f, err := os.Create(tmp)
	if err != nil {
		return nil, err
	}
	meta.File = name
	if err := gob.NewEncoder(f).Encode(blockFile{Meta: meta, Series: series}); err != nil {
		f.Close()
		os.Remove(tmp)
		return nil, err
	}
	f.Sync()
	f.Close()
	// Rename is atomic: a reader sees either no block or the whole block.
	if err := os.Rename(tmp, final); err != nil {
		return nil, err
	}
	fi, _ := os.Stat(final)
	meta.Bytes = fi.Size()
	return newBlock(final, meta, series), nil
}

func newBlock(path string, meta BlockMeta, series []blockSeries) *block {
	b := &block{meta: meta, path: path, series: make(map[string]*blockSeries, len(series))}
	for i := range series {
		b.series[series[i].Labels.Key()] = &series[i]
	}
	return b
}

func readBlock(path string) (*block, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	var bf blockFile
	if err := gob.NewDecoder(f).Decode(&bf); err != nil {
		return nil, fmt.Errorf("%s: %w", path, err)
	}
	fi, _ := f.Stat()
	bf.Meta.Bytes = fi.Size()
	return newBlock(path, bf.Meta, bf.Series), nil
}

// rollup turns raw samples into one point per step per series.
func rollup(raw []blockSeries, step int64) []blockSeries {
	var out []blockSeries
	for _, s := range raw {
		type agg struct {
			min, max, sum, last float64
			n                   int
		}
		var order []int64
		buckets := map[int64]*agg{}
		for _, c := range s.Chunks {
			c.Iterate(func(t int64, v float64) bool {
				b := t - t%step
				a := buckets[b]
				if a == nil {
					a = &agg{min: v, max: v}
					buckets[b] = a
					order = append(order, b)
				}
				if v < a.min {
					a.min = v
				}
				if v > a.max {
					a.max = v
				}
				a.sum += v
				a.last = v
				a.n++
				return true
			})
		}
		if len(order) == 0 {
			continue
		}
		sort.Slice(order, func(i, j int) bool { return order[i] < order[j] })
		for _, kind := range []string{"avg", "min", "max", "last"} {
			app := chunk.NewAppender()
			for _, b := range order {
				a := buckets[b]
				v := a.last
				switch kind {
				case "avg":
					v = a.sum / float64(a.n)
				case "min":
					v = a.min
				case "max":
					v = a.max
				}
				app.Append(b+step-1, v) // stamp the point at the end of its minute
			}
			out = append(out, blockSeries{Labels: s.Labels.With(RollupLabel, kind), Type: s.Type, Chunks: []chunk.Chunk{*app.Seal()}})
		}
	}
	return out
}

// mergeBlocks joins neighbouring blocks of the same resolution into one.
func mergeBlocks(dir string, bs []*block) (*block, error) {
	sort.Slice(bs, func(i, j int) bool { return bs[i].meta.MinT < bs[j].meta.MinT })
	all := map[string]*blockSeries{}
	var keys []string
	for _, b := range bs {
		for k, s := range b.series {
			m := all[k]
			if m == nil {
				m = &blockSeries{Labels: s.Labels, Type: s.Type}
				all[k] = m
				keys = append(keys, k)
			}
			m.Chunks = append(m.Chunks, s.Chunks...)
		}
	}
	series := make([]blockSeries, 0, len(keys))
	for _, k := range keys {
		series = append(series, *all[k])
	}
	meta := BlockMeta{MinT: bs[0].meta.MinT, MaxT: bs[len(bs)-1].meta.MaxT, Resolution: bs[0].meta.Resolution}
	return writeBlock(dir, meta, series)
}
