// Package query evaluates a small expression language over the storage:
//
//	selector:     name{label="v", other=~"a|b", x!="y"}   (an instant vector)
//	range:        selector[5m]                             (only inside functions)
//	functions:    rate, increase, avg_over_time, max_over_time, min_over_time
//	              histogram_quantile(0.95, <instant vector with le label>)
//	aggregation:  sum|avg|max|min|count [by (a, b)] (<expr>)
//	arithmetic:   + - * / between vectors (matched on labels) or numbers
package query

import (
	"fmt"
	"strconv"
	"strings"
	"time"
	"unicode"

	"github.com/khoachung89/systemdesignexploration/vol2/ch05/tsdb/internal/labels"
)

type Node interface{ String() string }

type NumberLit struct{ V float64 }
type Selector struct {
	Name     string
	Matchers []*labels.Matcher
	Range    time.Duration // > 0 only for range selectors
	text     string
}
type Call struct {
	Fn   string
	Args []Node
}
type Aggregate struct {
	Op string
	By []string
	X  Node
}
type Binary struct {
	Op   byte
	L, R Node
}
type Paren struct{ X Node }

func (n *NumberLit) String() string { return strconv.FormatFloat(n.V, 'g', -1, 64) }
func (n *Selector) String() string  { return n.text }
func (n *Call) String() string {
	var a []string
	for _, x := range n.Args {
		a = append(a, x.String())
	}
	return n.Fn + "(" + strings.Join(a, ", ") + ")"
}
func (n *Aggregate) String() string {
	by := ""
	if len(n.By) > 0 {
		by = " by (" + strings.Join(n.By, ", ") + ")"
	}
	return n.Op + by + " (" + n.X.String() + ")"
}
func (n *Binary) String() string { return n.L.String() + " " + string(n.Op) + " " + n.R.String() }
func (n *Paren) String() string  { return "(" + n.X.String() + ")" }

var rangeFuncs = map[string]bool{"rate": true, "increase": true, "avg_over_time": true, "max_over_time": true, "min_over_time": true}
var aggOps = map[string]bool{"sum": true, "avg": true, "max": true, "min": true, "count": true}

type parser struct {
	s   string
	pos int
}

func Parse(s string) (Node, error) {
	p := &parser{s: s}
	n, err := p.expr()
	if err != nil {
		return nil, err
	}
	p.ws()
	if p.pos != len(p.s) {
		return nil, p.errf("unexpected %q", p.s[p.pos:])
	}
	return n, nil
}

func (p *parser) errf(f string, a ...any) error {
	return fmt.Errorf("at %d: %s", p.pos, fmt.Sprintf(f, a...))
}

func (p *parser) ws() {
	for p.pos < len(p.s) && unicode.IsSpace(rune(p.s[p.pos])) {
		p.pos++
	}
}

func (p *parser) peek() byte {
	p.ws()
	if p.pos < len(p.s) {
		return p.s[p.pos]
	}
	return 0
}

func (p *parser) eat(c byte) bool {
	if p.peek() == c {
		p.pos++
		return true
	}
	return false
}

func (p *parser) ident() string {
	p.ws()
	st := p.pos
	for p.pos < len(p.s) {
		c := rune(p.s[p.pos])
		if c == '_' || c == ':' || unicode.IsLetter(c) || (p.pos > st && unicode.IsDigit(c)) {
			p.pos++
			continue
		}
		break
	}
	return p.s[st:p.pos]
}

// expr := term (('+'|'-') term)*
func (p *parser) expr() (Node, error) {
	l, err := p.term()
	if err != nil {
		return nil, err
	}
	for {
		c := p.peek()
		if c != '+' && c != '-' {
			return l, nil
		}
		p.pos++
		r, err := p.term()
		if err != nil {
			return nil, err
		}
		l = &Binary{Op: c, L: l, R: r}
	}
}

// term := unary (('*'|'/') unary)*
func (p *parser) term() (Node, error) {
	l, err := p.unary()
	if err != nil {
		return nil, err
	}
	for {
		c := p.peek()
		if c != '*' && c != '/' {
			return l, nil
		}
		p.pos++
		r, err := p.unary()
		if err != nil {
			return nil, err
		}
		l = &Binary{Op: c, L: l, R: r}
	}
}

func (p *parser) unary() (Node, error) {
	c := p.peek()
	if c == '(' {
		p.pos++
		x, err := p.expr()
		if err != nil {
			return nil, err
		}
		if !p.eat(')') {
			return nil, p.errf("missing )")
		}
		return &Paren{X: x}, nil
	}
	if c == '-' || c == '.' || (c >= '0' && c <= '9') {
		st := p.pos
		if c == '-' {
			p.pos++
		}
		for p.pos < len(p.s) && strings.ContainsRune("0123456789.eE+", rune(p.s[p.pos])) {
			if (p.s[p.pos] == '+') && !(p.pos > st && (p.s[p.pos-1] == 'e' || p.s[p.pos-1] == 'E')) {
				break
			}
			p.pos++
		}
		v, err := strconv.ParseFloat(p.s[st:p.pos], 64)
		if err != nil {
			return nil, p.errf("bad number %q", p.s[st:p.pos])
		}
		return &NumberLit{V: v}, nil
	}
	st := p.pos
	name := p.ident()
	if name == "" && c != '{' {
		return nil, p.errf("expected an expression")
	}
	if aggOps[name] {
		return p.aggregate(name)
	}
	if p.peek() == '(' {
		return p.call(name)
	}
	p.pos = st
	return p.selector()
}

func (p *parser) aggregate(op string) (Node, error) {
	var by []string
	if save := p.pos; p.ident() == "by" {
		if !p.eat('(') {
			return nil, p.errf("expected ( after by")
		}
		for !p.eat(')') {
			l := p.ident()
			if l == "" {
				return nil, p.errf("expected label name")
			}
			by = append(by, l)
			p.eat(',')
		}
	} else {
		p.pos = save
	}
	if !p.eat('(') {
		return nil, p.errf("expected ( after %s", op)
	}
	x, err := p.expr()
	if err != nil {
		return nil, err
	}
	if !p.eat(')') {
		return nil, p.errf("missing )")
	}
	return &Aggregate{Op: op, By: by, X: x}, nil
}

func (p *parser) call(fn string) (Node, error) {
	if !rangeFuncs[fn] && fn != "histogram_quantile" {
		return nil, p.errf("unknown function %s", fn)
	}
	p.eat('(')
	var args []Node
	for !p.eat(')') {
		a, err := p.expr()
		if err != nil {
			return nil, err
		}
		args = append(args, a)
		if !p.eat(',') && p.peek() != ')' {
			return nil, p.errf("expected , or )")
		}
	}
	if rangeFuncs[fn] {
		s, ok := args0(args).(*Selector)
		if len(args) != 1 || !ok || s.Range == 0 {
			return nil, fmt.Errorf("%s needs one range selector like x[1m]", fn)
		}
	}
	if fn == "histogram_quantile" {
		if _, ok := args0(args).(*NumberLit); len(args) != 2 || !ok {
			return nil, fmt.Errorf("histogram_quantile(q, vector)")
		}
	}
	return &Call{Fn: fn, Args: args}, nil
}

func args0(a []Node) Node {
	if len(a) == 0 {
		return nil
	}
	return a[0]
}

func (p *parser) selector() (Node, error) {
	st := p.pos
	s := &Selector{Name: p.ident()}
	if s.Name != "" {
		m, _ := labels.NewMatcher(labels.Equal, labels.MetricName, s.Name)
		s.Matchers = append(s.Matchers, m)
	}
	if p.eat('{') {
		for !p.eat('}') {
			name := p.ident()
			if name == "" {
				return nil, p.errf("expected label name")
			}
			p.ws()
			var mt labels.MatchType
			switch {
			case strings.HasPrefix(p.s[p.pos:], "=~"):
				mt, p.pos = labels.Regex, p.pos+2
			case strings.HasPrefix(p.s[p.pos:], "!~"):
				mt, p.pos = labels.NotRegex, p.pos+2
			case strings.HasPrefix(p.s[p.pos:], "!="):
				mt, p.pos = labels.NotEqual, p.pos+2
			case strings.HasPrefix(p.s[p.pos:], "="):
				mt, p.pos = labels.Equal, p.pos+1
			default:
				return nil, p.errf("expected =, !=, =~ or !~")
			}
			if !p.eat('"') {
				return nil, p.errf("expected quoted value")
			}
			end := strings.IndexByte(p.s[p.pos:], '"')
			if end < 0 {
				return nil, p.errf("unterminated string")
			}
			val := p.s[p.pos : p.pos+end]
			p.pos += end + 1
			m, err := labels.NewMatcher(mt, name, val)
			if err != nil {
				return nil, err
			}
			s.Matchers = append(s.Matchers, m)
			p.eat(',')
		}
	}
	if len(s.Matchers) == 0 {
		return nil, p.errf("empty selector")
	}
	s.text = strings.TrimSpace(p.s[st:p.pos])
	if p.eat('[') {
		end := strings.IndexByte(p.s[p.pos:], ']')
		if end < 0 {
			return nil, p.errf("missing ]")
		}
		d, err := time.ParseDuration(strings.TrimSpace(p.s[p.pos : p.pos+end]))
		if err != nil || d <= 0 {
			return nil, p.errf("bad range %q", p.s[p.pos:p.pos+end])
		}
		s.Range = d
		p.pos += end + 1
		s.text = strings.TrimSpace(p.s[st:p.pos])
	}
	return s, nil
}
