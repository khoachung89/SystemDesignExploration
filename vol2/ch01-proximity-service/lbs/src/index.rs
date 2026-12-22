//! The in-memory search index of one LBS replica.
//!
//! - `places`: every place by id (only what search needs: position + a few
//!   display fields; full details stay in the place service).
//! - `cells[p]`: geohash cell → ids, for precisions COARSEST..=FINEST. Updated
//!   at once when a change event arrives.
//! - `quad`: a quadtree rebuilt from `places` every QT_REBUILD_S seconds, then
//!   swapped in. Between rebuilds it does not see new places; that delay is
//!   the price of a structure that is expensive to update in place.

use crate::geo;
use crate::quadtree::{BBox, Pt, Quad};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::time::Instant;

pub const FINEST: usize = 7;
pub const COARSEST: usize = 3;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Place {
    pub id: i64,
    pub name: String,
    pub category: String,
    pub lat: f64,
    pub lng: f64,
    pub rating: f32,
}

pub struct QuadSnapshot {
    pub tree: Quad,
    pub built_at: Instant,
    pub build_ms: u128,
    pub points: usize,
}

#[derive(Default)]
pub struct Index {
    pub places: HashMap<i64, Place>,
    cells: Vec<HashMap<String, HashSet<i64>>>, // indexed by precision
    pub quad: Option<Arc<QuadSnapshot>>,
    pub applied_events: u64,
}

#[derive(Serialize)]
pub struct Hit {
    pub id: i64,
    pub name: String,
    pub category: String,
    pub lat: f64,
    pub lng: f64,
    pub rating: f32,
    pub distance_m: f64,
}

#[derive(Serialize, Default)]
pub struct SearchInfo {
    pub algo: String,
    pub precision: Option<usize>,
    pub cells: Vec<String>,
    pub candidates: usize,
    pub quad_boxes_visited: usize,
    pub quad_age_s: Option<f64>,
    pub micros: u128,
}

impl Index {
    pub fn new() -> Self {
        Index { cells: (0..=FINEST).map(|_| HashMap::new()).collect(), ..Default::default() }
    }

    pub fn upsert(&mut self, p: Place) {
        self.remove(p.id);
        for prec in COARSEST..=FINEST {
            self.cells[prec].entry(geo::encode(p.lat, p.lng, prec)).or_default().insert(p.id);
        }
        self.places.insert(p.id, p);
    }

    pub fn remove(&mut self, id: i64) {
        if let Some(old) = self.places.remove(&id) {
            for prec in COARSEST..=FINEST {
                let h = geo::encode(old.lat, old.lng, prec);
                if let Some(set) = self.cells[prec].get_mut(&h) {
                    set.remove(&id);
                    if set.is_empty() {
                        self.cells[prec].remove(&h);
                    }
                }
            }
        }
    }

    pub fn points(&self) -> Vec<Pt> {
        self.places.values().map(|p| Pt { id: p.id, lat: p.lat, lng: p.lng }).collect()
    }

    fn hit(&self, id: i64, d: f64) -> Option<Hit> {
        self.places.get(&id).map(|p| Hit {
            id,
            name: p.name.clone(),
            category: p.category.clone(),
            lat: p.lat,
            lng: p.lng,
            rating: p.rating,
            distance_m: (d * 10.0).round() / 10.0,
        })
    }

    /// Geohash search: pick the precision whose cell is at least the radius,
    /// take the cell plus its 8 neighbours, then filter by real distance.
    pub fn by_geohash(&self, lat: f64, lng: f64, radius_m: f64, limit: usize, category: Option<&str>) -> (Vec<Hit>, SearchInfo) {
        let t = Instant::now();
        let prec = geo::precision_for(radius_m, lat, FINEST, COARSEST);
        let cells = geo::with_neighbours(&geo::encode(lat, lng, prec));
        let mut cand = 0;
        let mut found: Vec<(f64, i64)> = Vec::new();
        for c in &cells {
            if let Some(ids) = self.cells[prec].get(c) {
                for id in ids {
                    cand += 1;
                    let p = &self.places[id];
                    if category.is_some_and(|k| k != p.category) {
                        continue;
                    }
                    let d = geo::haversine_m(lat, lng, p.lat, p.lng);
                    if d <= radius_m {
                        found.push((d, *id));
                    }
                }
            }
        }
        found.sort_by(|a, b| a.0.total_cmp(&b.0));
        found.truncate(limit);
        let hits = found.iter().filter_map(|(d, id)| self.hit(*id, *d)).collect();
        let info = SearchInfo { algo: "geohash".into(), precision: Some(prec), cells, candidates: cand, micros: t.elapsed().as_micros(), ..Default::default() };
        (hits, info)
    }

    /// Quadtree search: k nearest within the radius. With a category filter we
    /// ask for more and filter (a real system would keep a tree per category).
    pub fn by_quadtree(&self, lat: f64, lng: f64, radius_m: f64, limit: usize, category: Option<&str>) -> (Vec<Hit>, SearchInfo) {
        let t = Instant::now();
        let mut info = SearchInfo { algo: "quadtree".into(), ..Default::default() };
        let Some(q) = &self.quad else { return (vec![], info) };
        let k = if category.is_some() { limit * 20 } else { limit };
        let (best, visited) = q.tree.nearest(lat, lng, k, radius_m);
        info.candidates = best.len();
        info.quad_boxes_visited = visited;
        info.quad_age_s = Some(q.built_at.elapsed().as_secs_f64());
        let hits: Vec<Hit> = best
            .iter()
            .filter(|(_, id)| category.is_none_or(|c| self.places.get(id).is_some_and(|p| p.category == c)))
            .take(limit)
            .filter_map(|(d, id)| self.hit(*id, *d))
            .collect();
        info.micros = t.elapsed().as_micros();
        (hits, info)
    }

    /// Point counts per geohash cell inside an area (for the density map).
    pub fn density(&self, area: &BBox, prec: usize, limit: usize) -> Vec<(String, usize, (f64, f64, f64, f64))> {
        let prec = prec.clamp(COARSEST, FINEST);
        let mut out = Vec::new();
        for (h, ids) in &self.cells[prec] {
            if out.len() >= limit {
                break;
            }
            if let Some(b) = geo::bounds(h) {
                if b.0 <= area.lat_hi && b.1 >= area.lat_lo && b.2 <= area.lng_hi && b.3 >= area.lng_lo {
                    out.push((h.clone(), ids.len(), b));
                }
            }
        }
        out
    }

    pub fn cell_count(&self, prec: usize) -> usize {
        self.cells.get(prec).map(|m| m.len()).unwrap_or(0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample() -> Index {
        let mut ix = Index::new();
        let mut id = 0;
        for i in 0..60 {
            for j in 0..60 {
                id += 1;
                ix.upsert(Place {
                    id,
                    name: format!("p{id}"),
                    category: if id % 3 == 0 { "cafe".into() } else { "an-uong".into() },
                    lat: 21.0 + i as f64 * 0.002,
                    lng: 105.8 + j as f64 * 0.002,
                    rating: 4.0,
                });
            }
        }
        let pts = ix.points();
        ix.quad = Some(Arc::new(QuadSnapshot { tree: Quad::build(&pts), built_at: Instant::now(), build_ms: 0, points: pts.len() }));
        ix
    }

    #[test]
    fn geohash_and_quadtree_agree_with_brute_force() {
        let ix = sample();
        for &(lat, lng, r) in &[(21.05, 105.85, 500.0), (21.06, 105.86, 2000.0), (21.0, 105.8, 300.0)] {
            let mut brute: Vec<i64> = ix
                .places
                .values()
                .filter(|p| geo::haversine_m(lat, lng, p.lat, p.lng) <= r)
                .map(|p| p.id)
                .collect();
            brute.sort();
            let (g, _) = ix.by_geohash(lat, lng, r, 10_000, None);
            let (q, _) = ix.by_quadtree(lat, lng, r, 10_000, None);
            let mut g: Vec<i64> = g.iter().map(|h| h.id).collect();
            let mut q: Vec<i64> = q.iter().map(|h| h.id).collect();
            g.sort();
            q.sort();
            assert_eq!(g, brute, "geohash r={r}");
            assert_eq!(q, brute, "quadtree r={r}");
        }
    }

    #[test]
    fn move_and_delete_update_cells() {
        let mut ix = sample();
        let mut p = ix.places[&1].clone();
        p.lat = 10.77;
        p.lng = 106.70;
        ix.upsert(p);
        let (near_hcmc, _) = ix.by_geohash(10.77, 106.70, 100.0, 10, None);
        assert_eq!(near_hcmc.len(), 1);
        ix.remove(1);
        let (gone, _) = ix.by_geohash(10.77, 106.70, 100.0, 10, None);
        assert!(gone.is_empty());
        assert_eq!(ix.places.len(), 3599);
    }

    #[test]
    fn category_filter() {
        let ix = sample();
        let (hits, _) = ix.by_geohash(21.05, 105.85, 1000.0, 50, Some("cafe"));
        assert!(!hits.is_empty() && hits.iter().all(|h| h.category == "cafe"));
        let (hits, _) = ix.by_quadtree(21.05, 105.85, 1000.0, 5, Some("cafe"));
        assert_eq!(hits.len(), 5);
    }
}
