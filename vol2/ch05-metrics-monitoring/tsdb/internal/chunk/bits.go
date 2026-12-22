// Package chunk stores (time, value) samples compactly.
//
// Timestamps are encoded as "delta of delta": scrapes come at a steady
// interval, so the difference between two consecutive deltas is usually 0
// and costs a single bit. Values are XOR-ed with the previous value: a gauge
// that barely moves or a counter that grows slowly shares most of its bits
// with the previous sample, so only the few bits in the middle are stored.
package chunk

// bitWriter appends bits to a byte slice, most significant bit first.
type bitWriter struct {
	b     []byte
	count uint8 // free bits left in the last byte
}

func (w *bitWriter) writeBit(bit bool) {
	if w.count == 0 {
		w.b = append(w.b, 0)
		w.count = 8
	}
	w.count--
	if bit {
		w.b[len(w.b)-1] |= 1 << w.count
	}
}

// writeBits writes the low n bits of v.
func (w *bitWriter) writeBits(v uint64, n int) {
	for n > 0 {
		n--
		w.writeBit(v>>uint(n)&1 == 1)
	}
}

type bitReader struct {
	b   []byte
	pos int // bit position
}

func (r *bitReader) readBit() (bool, bool) {
	if r.pos >= len(r.b)*8 {
		return false, false
	}
	bit := r.b[r.pos/8]>>(7-uint(r.pos%8))&1 == 1
	r.pos++
	return bit, true
}

func (r *bitReader) readBits(n int) (uint64, bool) {
	var v uint64
	for i := 0; i < n; i++ {
		bit, ok := r.readBit()
		if !ok {
			return 0, false
		}
		v <<= 1
		if bit {
			v |= 1
		}
	}
	return v, true
}
