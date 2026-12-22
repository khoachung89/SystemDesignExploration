package chunk

import (
	"math"
	"math/bits"
)

// Chunk is an immutable-once-sealed run of samples for one series.
type Chunk struct {
	MinT, MaxT int64
	Count      int
	Data       []byte
}

// Appender adds samples to a chunk. Timestamps must increase.
type Appender struct {
	w        bitWriter
	c        *Chunk
	t, delta int64
	v        uint64
	lead     uint8
	trail    uint8
	hasWin   bool
}

func NewAppender() *Appender { return &Appender{c: &Chunk{}} }

// Chunk returns the chunk being built. Data is shared until Seal.
func (a *Appender) Chunk() *Chunk { a.c.Data = a.w.b; return a.c }

// Seal returns a copy that later appends will not touch.
func (a *Appender) Seal() *Chunk {
	c := *a.c
	c.Data = append([]byte(nil), a.w.b...)
	return &c
}

func (a *Appender) Append(t int64, v float64) {
	vb := math.Float64bits(v)
	c := a.c
	switch c.Count {
	case 0:
		a.w.writeBits(uint64(t), 64)
		a.w.writeBits(vb, 64)
		c.MinT = t
	case 1:
		a.delta = t - a.t
		a.w.writeBits(zigzag(a.delta), 64)
		a.writeValue(vb)
	default:
		d := t - a.t
		dod := d - a.delta
		a.delta = d
		switch {
		case dod == 0:
			a.w.writeBit(false)
		case dod >= -63 && dod <= 64:
			a.w.writeBits(0b10, 2)
			a.w.writeBits(uint64(dod+63), 7)
		case dod >= -255 && dod <= 256:
			a.w.writeBits(0b110, 3)
			a.w.writeBits(uint64(dod+255), 9)
		case dod >= -2047 && dod <= 2048:
			a.w.writeBits(0b1110, 4)
			a.w.writeBits(uint64(dod+2047), 12)
		default:
			a.w.writeBits(0b1111, 4)
			a.w.writeBits(zigzag(dod), 64)
		}
		a.writeValue(vb)
	}
	a.t, a.v = t, vb
	c.MaxT = t
	c.Count++
}

// writeValue stores v XOR previous:
//
//	0                         same value as before
//	10 <bits>                 changed bits fit inside the previous window
//	11 <5 lead> <6 len> <bits> new window
func (a *Appender) writeValue(vb uint64) {
	x := vb ^ a.v
	if x == 0 {
		a.w.writeBit(false)
		return
	}
	a.w.writeBit(true)
	lead := uint8(bits.LeadingZeros64(x))
	trail := uint8(bits.TrailingZeros64(x))
	if lead > 31 {
		lead = 31
	}
	if a.hasWin && lead >= a.lead && trail >= a.trail {
		a.w.writeBit(false)
		a.w.writeBits(x>>a.trail, 64-int(a.lead)-int(a.trail))
		return
	}
	a.w.writeBit(true)
	a.lead, a.trail, a.hasWin = lead, trail, true
	sig := 64 - int(lead) - int(trail)
	a.w.writeBits(uint64(lead), 5)
	a.w.writeBits(uint64(sig-1), 6) // 1..64 stored as 0..63
	a.w.writeBits(x>>trail, sig)
}

func zigzag(v int64) uint64   { return uint64((v << 1) ^ (v >> 63)) }
func unzigzag(u uint64) int64 { return int64(u>>1) ^ -int64(u&1) }

// Iterate calls fn for every sample in order. It stops early if fn returns false.
func (c *Chunk) Iterate(fn func(t int64, v float64) bool) {
	r := bitReader{b: c.Data}
	var t, delta int64
	var v uint64
	var lead, trail uint8
	for i := 0; i < c.Count; i++ {
		switch i {
		case 0:
			tt, _ := r.readBits(64)
			vv, _ := r.readBits(64)
			t, v = int64(tt), vv
		default:
			if i == 1 {
				d, _ := r.readBits(64)
				delta = unzigzag(d)
			} else {
				var dod int64
				if b, _ := r.readBit(); b {
					b2, _ := r.readBit()
					if !b2 {
						x, _ := r.readBits(7)
						dod = int64(x) - 63
					} else if b3, _ := r.readBit(); !b3 {
						x, _ := r.readBits(9)
						dod = int64(x) - 255
					} else if b4, _ := r.readBit(); !b4 {
						x, _ := r.readBits(12)
						dod = int64(x) - 2047
					} else {
						x, _ := r.readBits(64)
						dod = unzigzag(x)
					}
				}
				delta += dod
			}
			t += delta
			if changed, _ := r.readBit(); changed {
				if newWin, _ := r.readBit(); newWin {
					l, _ := r.readBits(5)
					s, _ := r.readBits(6)
					lead = uint8(l)
					sig := int(s) + 1
					trail = uint8(64 - int(lead) - sig)
					x, _ := r.readBits(sig)
					v ^= x << trail
				} else {
					x, _ := r.readBits(64 - int(lead) - int(trail))
					v ^= x << trail
				}
			}
		}
		if !fn(t, math.Float64frombits(v)) {
			return
		}
	}
}

// BytesPerSample is the compressed size divided by the sample count.
func (c *Chunk) BytesPerSample() float64 {
	if c.Count == 0 {
		return 0
	}
	return float64(len(c.Data)) / float64(c.Count)
}
