// Package labels holds the name=value pairs that identify a series.
package labels

import (
	"fmt"
	"regexp"
	"sort"
	"strings"
)

const MetricName = "__name__"

type Label struct{ Name, Value string }

// Labels is always kept sorted by name, so equal sets have equal keys.
type Labels []Label

func FromMap(m map[string]string) Labels {
	ls := make(Labels, 0, len(m))
	for k, v := range m {
		if v != "" {
			ls = append(ls, Label{k, v})
		}
	}
	sort.Slice(ls, func(i, j int) bool { return ls[i].Name < ls[j].Name })
	return ls
}

func (ls Labels) Map() map[string]string {
	m := make(map[string]string, len(ls))
	for _, l := range ls {
		m[l.Name] = l.Value
	}
	return m
}

func (ls Labels) Get(name string) string {
	for _, l := range ls {
		if l.Name == name {
			return l.Value
		}
	}
	return ""
}

// Key is a stable string form, used as a map key.
func (ls Labels) Key() string {
	var b strings.Builder
	for _, l := range ls {
		b.WriteString(l.Name)
		b.WriteByte(0xff)
		b.WriteString(l.Value)
		b.WriteByte(0xfe)
	}
	return b.String()
}

func (ls Labels) String() string {
	parts := make([]string, 0, len(ls))
	name := ""
	for _, l := range ls {
		if l.Name == MetricName {
			name = l.Value
			continue
		}
		parts = append(parts, fmt.Sprintf("%s=%q", l.Name, l.Value))
	}
	return name + "{" + strings.Join(parts, ", ") + "}"
}

// Without drops the named labels. Keep keeps only them.
func (ls Labels) Without(names ...string) Labels {
	out := Labels{}
	for _, l := range ls {
		drop := false
		for _, n := range names {
			if l.Name == n {
				drop = true
			}
		}
		if !drop {
			out = append(out, l)
		}
	}
	return out
}

func (ls Labels) Keep(names ...string) Labels {
	out := Labels{}
	for _, l := range ls {
		for _, n := range names {
			if l.Name == n {
				out = append(out, l)
			}
		}
	}
	return out
}

func (ls Labels) With(name, value string) Labels {
	m := ls.Map()
	m[name] = value
	return FromMap(m)
}

type MatchType int

const (
	Equal MatchType = iota
	NotEqual
	Regex
	NotRegex
)

func (t MatchType) String() string { return [...]string{"=", "!=", "=~", "!~"}[t] }

type Matcher struct {
	Name, Value string
	Type        MatchType
	re          *regexp.Regexp
}

func NewMatcher(t MatchType, name, value string) (*Matcher, error) {
	m := &Matcher{Name: name, Value: value, Type: t}
	if t == Regex || t == NotRegex {
		re, err := regexp.Compile("^(?:" + value + ")$")
		if err != nil {
			return nil, err
		}
		m.re = re
	}
	return m, nil
}

// Matches tests a label value; a missing label counts as "".
func (m *Matcher) Matches(v string) bool {
	switch m.Type {
	case Equal:
		return v == m.Value
	case NotEqual:
		return v != m.Value
	case Regex:
		return m.re.MatchString(v)
	default:
		return !m.re.MatchString(v)
	}
}
