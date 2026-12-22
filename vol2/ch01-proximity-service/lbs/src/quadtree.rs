//! A point quadtree: a box that holds up to LEAF_MAX points; when it gets
//! more, it splits into four equal boxes. Dense areas end up with many small
//! boxes, empty areas with a few big ones.

use crate::geo::haversine_m;
use std::cmp::Ordering;
use std::collections::BinaryHeap;

pub const LEAF_MAX: usize = 100;
const MAX_DEPTH: usize = 24;

#[derive(Clone, Copy, Debug)]
pub struct Pt {
    pub id: i64,
    pub lat: f64,
    pub lng: f64,
}

#[derive(Clone, Copy, Debug, serde::Serialize)]
pub struct BBox {
    pub lat_lo: f64,
    pub lat_hi: f64,
    pub lng_lo: f64,
    pub lng_hi: f64,
}

impl BBox {
    fn contains(&self, lat: f64, lng: f64) -> bool {
        lat >= self.lat_lo && lat <= self.lat_hi && lng >= self.lng_lo && lng <= self.lng_hi
    }
    fn intersects(&self, o: &BBox) -> bool {
        !(o.lat_lo > self.lat_hi || o.lat_hi < self.lat_lo || o.lng_lo > self.lng_hi || o.lng_hi < self.lng_lo)
    }
    /// Lower bound of the distance from a point to anything in this box.
    fn min_dist_m(&self, lat: f64, lng: f64) -> f64 {
        let clat = lat.clamp(self.lat_lo, self.lat_hi);
        let clng = lng.clamp(self.lng_lo, self.lng_hi);
        haversine_m(lat, lng, clat, clng)
    }
}

enum Node {
    Leaf(Vec<Pt>),
    Inner(Box<[Quad; 4]>),
}

pub struct Quad {
    pub bbox: BBox,
    node: Node,
}

pub struct Stats {
    pub leaves: usize,
    pub inner: usize,
    pub max_depth: usize,
}

impl Quad {
    pub fn build(points: &[Pt]) -> Quad {
        let world = BBox { lat_lo: -90.0, lat_hi: 90.0, lng_lo: -180.0, lng_hi: 180.0 };
        Self::build_box(world, points.to_vec(), 0)
    }

    fn build_box(bbox: BBox, pts: Vec<Pt>, depth: usize) -> Quad {
        if pts.len() <= LEAF_MAX || depth >= MAX_DEPTH {
            return Quad { bbox, node: Node::Leaf(pts) };
        }
        let mlat = (bbox.lat_lo + bbox.lat_hi) / 2.0;
        let mlng = (bbox.lng_lo + bbox.lng_hi) / 2.0;
        let boxes = [
            BBox { lat_lo: mlat, lat_hi: bbox.lat_hi, lng_lo: bbox.lng_lo, lng_hi: mlng }, // NW
            BBox { lat_lo: mlat, lat_hi: bbox.lat_hi, lng_lo: mlng, lng_hi: bbox.lng_hi }, // NE
            BBox { lat_lo: bbox.lat_lo, lat_hi: mlat, lng_lo: bbox.lng_lo, lng_hi: mlng }, // SW
            BBox { lat_lo: bbox.lat_lo, lat_hi: mlat, lng_lo: mlng, lng_hi: bbox.lng_hi }, // SE
        ];
        let mut parts: [Vec<Pt>; 4] = Default::default();
        for p in pts {
            let i = (if p.lat >= mlat { 0 } else { 2 }) + (if p.lng >= mlng { 1 } else { 0 });
            parts[i].push(p);
        }
        let [a, b, c, d] = parts;
        let kids = Box::new([
            Self::build_box(boxes[0], a, depth + 1),
            Self::build_box(boxes[1], b, depth + 1),
            Self::build_box(boxes[2], c, depth + 1),
            Self::build_box(boxes[3], d, depth + 1),
        ]);
        Quad { bbox, node: Node::Inner(kids) }
    }

    /// k nearest points within max_m, nearest first. Best-first search: always
    /// open the box whose closest possible point is nearest, and stop once the
    /// next box cannot beat the k-th result.
    pub fn nearest(&self, lat: f64, lng: f64, k: usize, max_m: f64) -> (Vec<(f64, i64)>, usize) {
        struct Item<'a>(f64, &'a Quad);
        impl PartialEq for Item<'_> {
            fn eq(&self, o: &Self) -> bool { self.0 == o.0 }
        }
        impl Eq for Item<'_> {}
        impl PartialOrd for Item<'_> {
            fn partial_cmp(&self, o: &Self) -> Option<Ordering> { Some(self.cmp(o)) }
        }
        impl Ord for Item<'_> {
            fn cmp(&self, o: &Self) -> Ordering { o.0.partial_cmp(&self.0).unwrap_or(Ordering::Equal) }
        }
        let mut heap = BinaryHeap::new();
        heap.push(Item(self.bbox.min_dist_m(lat, lng), self));
        let mut best: Vec<(f64, i64)> = Vec::new(); // sorted, at most k
        let mut visited = 0;
        while let Some(Item(d, q)) = heap.pop() {
            if d > max_m || (best.len() == k && d > best[k - 1].0) {
                break;
            }
            visited += 1;
            match &q.node {
                Node::Leaf(pts) => {
                    for p in pts {
                        let dist = haversine_m(lat, lng, p.lat, p.lng);
                        if dist <= max_m && (best.len() < k || dist < best[k - 1].0) {
                            let pos = best.partition_point(|x| x.0 <= dist);
                            best.insert(pos, (dist, p.id));
                            best.truncate(k);
                        }
                    }
                }
                Node::Inner(kids) => {
                    for c in kids.iter() {
                        heap.push(Item(c.bbox.min_dist_m(lat, lng), c));
                    }
                }
            }
        }
        (best, visited)
    }

    /// Leaf boxes that overlap an area, with their point counts (for the map).
    pub fn leaves_in(&self, area: &BBox, out: &mut Vec<(BBox, usize)>, limit: usize) {
        if out.len() >= limit || !self.bbox.intersects(area) {
            return;
        }
        match &self.node {
            Node::Leaf(p) => out.push((self.bbox, p.len())),
            Node::Inner(k) => k.iter().for_each(|c| c.leaves_in(area, out, limit)),
        }
    }

    pub fn stats(&self) -> Stats {
        fn walk(q: &Quad, d: usize, s: &mut Stats) {
            s.max_depth = s.max_depth.max(d);
            match &q.node {
                Node::Leaf(_) => s.leaves += 1,
                Node::Inner(k) => {
                    s.inner += 1;
                    k.iter().for_each(|c| walk(c, d + 1, s));
                }
            }
        }
        let mut s = Stats { leaves: 0, inner: 0, max_depth: 0 };
        walk(self, 0, &mut s);
        s
    }

    #[allow(dead_code)]
    pub fn contains(&self, lat: f64, lng: f64) -> bool {
        self.bbox.contains(lat, lng)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn grid() -> Vec<Pt> {
        let mut v = Vec::new();
        let mut id = 0;
        for i in 0..100 {
            for j in 0..100 {
                id += 1;
                v.push(Pt { id, lat: 21.0 + i as f64 * 0.001, lng: 105.8 + j as f64 * 0.001 });
            }
        }
        v
    }

    #[test]
    fn splits_dense_areas_and_finds_nearest() {
        let pts = grid();
        let q = Quad::build(&pts);
        let s = q.stats();
        assert!(s.leaves >= 100, "leaves {}", s.leaves);
        let (best, visited) = q.nearest(21.05, 105.85, 5, 10_000.0);
        assert_eq!(best.len(), 5);
        // Brute force agrees.
        let mut all: Vec<(f64, i64)> = pts.iter().map(|p| (haversine_m(21.05, 105.85, p.lat, p.lng), p.id)).collect();
        all.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap());
        assert!((best[4].0 - all[4].0).abs() < 1e-6);
        assert!(visited < s.leaves + s.inner, "should not visit the whole tree");
    }

    #[test]
    fn respects_max_distance() {
        let q = Quad::build(&grid());
        let (best, _) = q.nearest(10.0, 106.0, 5, 5_000.0);
        assert!(best.is_empty());
    }
}
