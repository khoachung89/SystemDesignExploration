// Map tile service: draws 256×256 PNG tiles from the same routing tiles the
// router uses. GET /tiles/{z}/{x}/{y}.png is the base map (cache it for a
// day, the roads don't move). GET /traffic/{z}/{x}/{y}.png is a transparent
// overlay coloured by live speed (cache it for seconds).
package main

import (
	"bytes"
	"image"
	"image/color"
	"image/png"
	"log"
	"math"
	"net/http"
	"os"
	"strconv"
	"sync/atomic"
	"time"

	"github.com/khoachung89/systemdesignexploration/vol2/ch03/router/internal/graph"
	"github.com/khoachung89/systemdesignexploration/vol2/ch03/router/internal/resp"
)

const size = 256

// Web Mercator: the same tiling scheme every web map uses.
func project(lat, lng float64, z int) (x, y float64) {
	n := math.Exp2(float64(z)) * size
	x = (lng + 180) / 360 * n
	s := math.Sin(lat * math.Pi / 180)
	y = (0.5 - math.Log((1+s)/(1-s))/(4*math.Pi)) * n
	return
}

func unproject(x, y float64, z int) (lat, lng float64) {
	n := math.Exp2(float64(z)) * size
	lng = x/n*360 - 180
	lat = math.Atan(math.Sinh(math.Pi*(1-2*y/n))) * 180 / math.Pi
	return
}

var (
	land   = color.RGBA{0xf4, 0xef, 0xe2, 0xff}
	water  = color.RGBA{0x9c, 0xc9, 0xc4, 0xff}
	styles = map[string]struct {
		c color.RGBA
		w float64 // width in pixels at zoom 15
	}{
		"local":  {color.RGBA{0xff, 0xff, 0xff, 0xff}, 3},
		"avenue": {color.RGBA{0xf2, 0xc1, 0x6b, 0xff}, 5},
		"ring":   {color.RGBA{0xd9, 0x7a, 0x4a, 0xff}, 6.5},
		"bridge": {color.RGBA{0x8a, 0x7f, 0x73, 0xff}, 5.5},
	}
	casing = color.RGBA{0xd8, 0xcf, 0xbd, 0xff}
)

// stroke draws a thick line by stamping discs along it: slow next to a real
// rasteriser, but plenty for 256-pixel tiles and needs only the standard library.
func stroke(img *image.RGBA, x0, y0, x1, y1, w float64, c color.RGBA) {
	r := math.Max(w/2, 0.6)
	steps := int(math.Hypot(x1-x0, y1-y0)/0.7) + 1
	for i := 0; i <= steps; i++ {
		t := float64(i) / float64(steps)
		cx, cy := x0+(x1-x0)*t, y0+(y1-y0)*t
		for yy := int(cy - r - 1); yy <= int(cy+r+1); yy++ {
			for xx := int(cx - r - 1); xx <= int(cx+r+1); xx++ {
				if xx < 0 || yy < 0 || xx >= size || yy >= size {
					continue
				}
				d := math.Hypot(float64(xx)+0.5-cx, float64(yy)+0.5-cy)
				if d <= r {
					img.SetRGBA(xx, yy, c)
				} else if d <= r+1 { // soft edge
					a := r + 1 - d
					o := img.RGBAAt(xx, yy)
					img.SetRGBA(xx, yy, color.RGBA{blend(o.R, c.R, a), blend(o.G, c.G, a), blend(o.B, c.B, a), max8(o.A, uint8(a*float64(c.A)))})
				}
			}
		}
	}
}

func blend(a, b uint8, t float64) uint8 { return uint8(float64(a)*(1-t) + float64(b)*t) }
func max8(a, b uint8) uint8 {
	if a > b {
		return a
	}
	return b
}

type renderer struct {
	store *graph.Store
	live  *graph.Live
}

// tilesIn lists the routing tiles that overlap a map tile, with a margin so
// roads crossing the edge are drawn on both sides.
func (rd *renderer) tilesIn(z, x, y int) []string {
	lat1, lng0 := unproject(float64(x*size-8), float64(y*size-8), z)
	lat0, lng1 := unproject(float64((x+1)*size+8), float64((y+1)*size+8), z)
	d := rd.store.Manifest.TileDeg
	var out []string
	for la := math.Floor(lat0/d) * d; la <= lat1; la += d {
		for ln := math.Floor(lng0/d) * d; ln <= lng1; ln += d {
			out = append(out, rd.store.TileOf(la+d/2, ln+d/2))
		}
	}
	return out
}

type seg struct {
	x0, y0, x1, y1 float64
	class          string
	tile           string
	edge           graph.Edge
}

func (rd *renderer) segments(z, x, y int) []seg {
	var out []seg
	ox, oy := float64(x*size), float64(y*size)
	for _, tid := range rd.tilesIn(z, x, y) {
		t, err := rd.store.Get(tid)
		if err != nil {
			continue
		}
		for from, edges := range t.Out {
			a := t.Nodes[from]
			for _, e := range edges {
				if e.From > e.To && e.Class != "ring" { // two-way roads are stored twice: draw once
					if _, back := findBack(rd.store, e); back {
						continue
					}
				}
				bt, err := rd.store.Get(e.ToTile)
				if err != nil {
					continue
				}
				b := bt.Nodes[e.To]
				ax, ay := project(a.Lat, a.Lng, z)
				bx, by := project(b.Lat, b.Lng, z)
				out = append(out, seg{ax - ox, ay - oy, bx - ox, by - oy, e.Class, tid, e})
			}
		}
	}
	return out
}

func findBack(s *graph.Store, e graph.Edge) (graph.Edge, bool) {
	t, err := s.Get(e.ToTile)
	if err != nil {
		return graph.Edge{}, false
	}
	for _, b := range t.Out[e.To] {
		if b.To == e.From {
			return b, true
		}
	}
	return graph.Edge{}, false
}

func (rd *renderer) base(z, x, y int) *image.RGBA {
	img := image.NewRGBA(image.Rect(0, 0, size, size))
	for i := 0; i < len(img.Pix); i += 4 {
		img.Pix[i], img.Pix[i+1], img.Pix[i+2], img.Pix[i+3] = land.R, land.G, land.B, land.A
	}
	scale := math.Exp2(float64(z - 15))
	ox, oy := float64(x*size), float64(y*size)
	river := rd.store.Manifest.River
	for i := 1; i < len(river); i++ {
		ax, ay := project(river[i-1][0], river[i-1][1], z)
		bx, by := project(river[i][0], river[i][1], z)
		stroke(img, ax-ox, ay-oy, bx-ox, by-oy, math.Max(2, 26*scale), water)
	}
	segs := rd.segments(z, x, y)
	order := []string{"local", "avenue", "bridge", "ring"}
	for _, cls := range order { // casings first, then fills, so junctions look clean
		st := styles[cls]
		for _, s := range segs {
			if s.class == cls && (cls != "local" || z >= 13) {
				stroke(img, s.x0, s.y0, s.x1, s.y1, math.Max(1, st.w*scale)+1.5, casing)
			}
		}
	}
	for _, cls := range order {
		st := styles[cls]
		for _, s := range segs {
			if s.class == cls && (cls != "local" || z >= 13) {
				stroke(img, s.x0, s.y0, s.x1, s.y1, math.Max(1, st.w*scale), st.c)
			}
		}
	}
	return img
}

func (rd *renderer) traffic(z, x, y int) *image.RGBA {
	img := image.NewRGBA(image.Rect(0, 0, size, size))
	scale := math.Exp2(float64(z - 15))
	for _, s := range rd.segments(z, x, y) {
		kmh, ok := rd.live.Tile(s.tile)[s.edge.ID]
		if !ok {
			continue
		}
		ratio := kmh / s.edge.Limit
		c := color.RGBA{0x2e, 0xa0, 0x6b, 0xff} // moving freely
		if ratio < 0.4 {
			c = color.RGBA{0xc6, 0x2f, 0x3c, 0xff}
		} else if ratio < 0.7 {
			c = color.RGBA{0xe8, 0x9b, 0x22, 0xff}
		}
		stroke(img, s.x0, s.y0, s.x1, s.y1, math.Max(1.5, 4*scale), c)
	}
	return img
}

func parseZXY(r *http.Request) (int, int, int, bool) {
	z, e1 := strconv.Atoi(r.PathValue("z"))
	x, e2 := strconv.Atoi(r.PathValue("x"))
	yname := r.PathValue("y")
	if len(yname) < 5 || yname[len(yname)-4:] != ".png" {
		return 0, 0, 0, false
	}
	y, e3 := strconv.Atoi(yname[:len(yname)-4])
	if e1 != nil || e2 != nil || e3 != nil || z < 10 || z > 18 || x < 0 || y < 0 || x >= 1<<z || y >= 1<<z {
		return 0, 0, 0, false
	}
	return z, x, y, true
}

func main() {
	cap, _ := strconv.Atoi(os.Getenv("TILE_CACHE"))
	if cap == 0 {
		cap = 80
	}
	store := graph.NewStore(getenv("TILES_URL", "http://localhost:8090/routing"), cap)
	if err := store.LoadManifest(); err != nil {
		log.Fatal(err)
	}
	rd := &renderer{store, graph.NewLive(resp.New(getenv("REDIS_URL", "redis://localhost:6379/0")), 5*time.Second, 5*time.Minute)}
	var rendered atomic.Int64
	var renderNs atomic.Int64
	serve := func(draw func(z, x, y int) *image.RGBA, cache string) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			z, x, y, ok := parseZXY(r)
			if !ok {
				http.Error(w, "bad tile address", 400)
				return
			}
			t0 := time.Now()
			var buf bytes.Buffer
			_ = (&png.Encoder{CompressionLevel: png.BestSpeed}).Encode(&buf, draw(z, x, y))
			rendered.Add(1)
			renderNs.Add(int64(time.Since(t0)))
			w.Header().Set("Content-Type", "image/png")
			w.Header().Set("Cache-Control", cache)
			w.Header().Set("X-Render-Ms", strconv.FormatFloat(float64(time.Since(t0).Microseconds())/1000, 'f', 1, 64))
			w.Write(buf.Bytes())
		}
	}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) { w.Write([]byte("ok")) })
	mux.HandleFunc("GET /tiles/{z}/{x}/{y}", serve(rd.base, "public, max-age=86400"))
	mux.HandleFunc("GET /traffic/{z}/{x}/{y}", serve(rd.traffic, "public, max-age=15"))
	mux.HandleFunc("GET /stats", func(w http.ResponseWriter, _ *http.Request) {
		n := rendered.Load()
		avg := 0.0
		if n > 0 {
			avg = float64(renderNs.Load()) / float64(n) / 1e6
		}
		w.Header().Set("Content-Type", "application/json")
		w.Write([]byte(`{"rendered":` + strconv.FormatInt(n, 10) + `,"avg_render_ms":` + strconv.FormatFloat(avg, 'f', 2, 64) + `}`))
	})
	addr := getenv("LISTEN", ":8081")
	log.Printf("tile service on %s", addr)
	log.Fatal(http.ListenAndServe(addr, mux))
}

func getenv(k, d string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return d
}
