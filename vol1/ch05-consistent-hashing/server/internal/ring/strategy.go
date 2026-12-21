package ring

// Strategy answers "which nodes hold this key?".
// Owners returns up to n distinct nodes, the first one being the primary.
type Strategy interface {
	Name() string
	Owners(key string, n int) []string
	Nodes() []string
}

// Modulo is the naive approach: hash(key) % N.
// Even spread, but changing N moves almost every key.
type Modulo struct{ nodes []string }

func NewModulo(nodes []string) *Modulo {
	return &Modulo{nodes: append([]string(nil), nodes...)}
}

func (m *Modulo) Name() string    { return "modulo" }
func (m *Modulo) Nodes() []string { return append([]string(nil), m.nodes...) }

func (m *Modulo) Owners(key string, n int) []string {
	if len(m.nodes) == 0 {
		return nil
	}
	n = min(n, len(m.nodes))
	start := int(Hash(key) % uint64(len(m.nodes)))
	out := make([]string, 0, n)
	for i := range n {
		out = append(out, m.nodes[(start+i)%len(m.nodes)])
	}
	return out
}

// Rendezvous (highest random weight): every node scores the key, highest score wins.
// No ring to maintain and minimal movement, but each lookup costs O(N).
type Rendezvous struct{ nodes []string }

func NewRendezvous(nodes []string) *Rendezvous {
	return &Rendezvous{nodes: append([]string(nil), nodes...)}
}

func (r *Rendezvous) Name() string    { return "rendezvous" }
func (r *Rendezvous) Nodes() []string { return append([]string(nil), r.nodes...) }

func (r *Rendezvous) Owners(key string, n int) []string {
	n = min(n, len(r.nodes))
	type scored struct {
		node  string
		score uint64
	}
	best := make([]scored, 0, n)
	for _, node := range r.nodes {
		s := scored{node, Hash(node + "|" + key)}
		// keep the top n by insertion; n is tiny (replica count)
		i := len(best)
		for i > 0 && best[i-1].score < s.score {
			i--
		}
		if i < n {
			best = append(best, scored{})
			copy(best[i+1:], best[i:])
			best[i] = s
			if len(best) > n {
				best = best[:n]
			}
		}
	}
	out := make([]string, len(best))
	for i, b := range best {
		out[i] = b.node
	}
	return out
}
