package storage

import "github.com/khoachung89/systemdesignexploration/vol1/ch06-key-value-store/server/internal/vclock"

// Version is one value of a key with the clock that produced it.
// A key can hold several versions at once ("siblings") when writes were concurrent.
type Version struct {
	Value   string       `json:"value"`
	Clock   vclock.Clock `json:"clock"`
	Deleted bool         `json:"deleted,omitempty"` // a tombstone: the key was deleted at this clock
	TS      int64        `json:"ts"`                // wall time, for display and tombstone clean-up only
}

// Reconcile merges two sets of versions: drop any version another one has seen,
// keep the rest. Order does not matter, so replicas can exchange versions freely.
func Reconcile(sets ...[]Version) []Version {
	var all []Version
	for _, s := range sets {
		all = append(all, s...)
	}
	var out []Version
	for i, v := range all {
		keep := true
		for j, w := range all {
			if i == j {
				continue
			}
			o := vclock.Compare(v.Clock, w.Clock)
			// dominated, or an exact duplicate that appears later in the list
			if o == vclock.Before || (o == vclock.Equal && j < i) {
				keep = false
				break
			}
		}
		if keep {
			out = append(out, v)
		}
	}
	return out
}

// Live drops tombstones; what a client sees.
func Live(vs []Version) []Version {
	var out []Version
	for _, v := range vs {
		if !v.Deleted {
			out = append(out, v)
		}
	}
	return out
}
