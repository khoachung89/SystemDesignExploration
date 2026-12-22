package trie

import (
	"fmt"
	"math/rand"
	"testing"
)

func sample() []Entry {
	return []Entry{
		{"hà nội", 90}, {"hà giang", 40}, {"hạ long", 70}, {"hải phòng", 50},
		{"java", 80}, {"javascript", 95}, {"java spring", 30}, {"jav", 1},
	}
}

func TestLookupTopK(t *testing.T) {
	tr := Build(sample(), 3, 1)
	got, steps := tr.Lookup("ha", 10)
	want := []string{"hà nội", "hạ long", "hải phòng"}
	if len(got) != 3 || steps != 2 {
		t.Fatalf("got %v steps %d", got, steps)
	}
	for i, w := range want {
		if got[i].Text != w {
			t.Fatalf("pos %d: %q want %q", i, got[i].Text, w)
		}
	}
	if got, _ := tr.Lookup("Hà G", 5); len(got) != 1 || got[0].Text != "hà giang" {
		t.Fatalf("accent-insensitive: %v", got)
	}
	if got, _ := tr.Lookup("java ", 5); len(got) != 1 || got[0].Text != "java spring" {
		t.Fatalf("trailing space: %v", got)
	}
	if got, _ := tr.Lookup("zzz", 5); len(got) != 0 {
		t.Fatalf("missing prefix: %v", got)
	}
}

func TestMatchesScan(t *testing.T) {
	r := rand.New(rand.NewSource(7))
	letters := []rune("abcdhnoàạđ ")
	var es []Entry
	seen := map[string]bool{}
	for len(es) < 3000 {
		n := 2 + r.Intn(8)
		s := make([]rune, n)
		for i := range s {
			s[i] = letters[r.Intn(len(letters)-1)] // no spaces, keeps keys unique
		}
		if seen[string(s)] {
			continue
		}
		seen[string(s)] = true
		es = append(es, Entry{string(s), float64(r.Intn(100000))})
	}
	tr := Build(es, 10, 1)
	for _, p := range []string{"a", "ab", "đa", "da", "hn", "o"} {
		a, _ := tr.Lookup(p, 10)
		b := Scan(es, p, 10)
		if fmt.Sprint(a) != fmt.Sprint(b) {
			t.Fatalf("prefix %q: trie %v scan %v", p, a, b)
		}
	}
}

func benchEntries(n int) []Entry {
	r := rand.New(rand.NewSource(1))
	words := []string{"ha", "noi", "go", "lang", "kube", "pho", "bo", "data", "base", "redis", "java", "script", "lich", "tet"}
	es := make([]Entry, 0, n)
	for i := 0; len(es) < n; i++ {
		s := words[r.Intn(len(words))] + words[r.Intn(len(words))] + " " + words[r.Intn(len(words))] + fmt.Sprint(i)
		es = append(es, Entry{s, float64(r.Intn(1_000_000))})
	}
	return es
}

// go test -bench . ./internal/trie : the trie answer costs the same at 20k
// and 200k queries; the scan grows with the data.
func BenchmarkLookup20k(b *testing.B)  { benchLookup(b, 20_000) }
func BenchmarkLookup200k(b *testing.B) { benchLookup(b, 200_000) }
func BenchmarkScan20k(b *testing.B)    { benchScan(b, 20_000) }
func BenchmarkScan200k(b *testing.B)   { benchScan(b, 200_000) }

func benchLookup(b *testing.B, n int) {
	t := Build(benchEntries(n), 10, 1)
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		t.Lookup("kubeda", 10)
	}
}

func benchScan(b *testing.B, n int) {
	es := benchEntries(n)
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		Scan(es, "kubeda", 10)
	}
}
