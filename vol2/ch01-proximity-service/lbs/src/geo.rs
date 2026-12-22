//! Geohash and distance helpers, written from scratch for this project.
//!
//! A geohash interleaves longitude and latitude bits (lng first) and writes
//! every 5 bits as one base-32 character. Each extra character splits the
//! cell into 32 smaller ones, so a shared prefix means "inside the same box".

const BASE32: &[u8; 32] = b"0123456789bcdefghjkmnpqrstuvwxyz";
pub const EARTH_M: f64 = 6_371_008.8;

pub fn encode(lat: f64, lng: f64, precision: usize) -> String {
    let (mut lat_lo, mut lat_hi) = (-90.0f64, 90.0f64);
    let (mut lng_lo, mut lng_hi) = (-180.0f64, 180.0f64);
    let mut out = String::with_capacity(precision);
    let (mut bit, mut ch, mut even) = (0u8, 0usize, true);
    while out.len() < precision {
        if even {
            let mid = (lng_lo + lng_hi) / 2.0;
            if lng >= mid {
                ch = (ch << 1) | 1;
                lng_lo = mid;
            } else {
                ch <<= 1;
                lng_hi = mid;
            }
        } else {
            let mid = (lat_lo + lat_hi) / 2.0;
            if lat >= mid {
                ch = (ch << 1) | 1;
                lat_lo = mid;
            } else {
                ch <<= 1;
                lat_hi = mid;
            }
        }
        even = !even;
        bit += 1;
        if bit == 5 {
            out.push(BASE32[ch] as char);
            bit = 0;
            ch = 0;
        }
    }
    out
}

/// Bounding box of a geohash: (lat_lo, lat_hi, lng_lo, lng_hi).
pub fn bounds(hash: &str) -> Option<(f64, f64, f64, f64)> {
    let (mut lat_lo, mut lat_hi) = (-90.0f64, 90.0f64);
    let (mut lng_lo, mut lng_hi) = (-180.0f64, 180.0f64);
    let mut even = true;
    for c in hash.bytes() {
        let v = BASE32.iter().position(|&b| b == c)?;
        for shift in (0..5).rev() {
            let one = (v >> shift) & 1 == 1;
            if even {
                let mid = (lng_lo + lng_hi) / 2.0;
                if one { lng_lo = mid } else { lng_hi = mid }
            } else {
                let mid = (lat_lo + lat_hi) / 2.0;
                if one { lat_lo = mid } else { lat_hi = mid }
            }
            even = !even;
        }
    }
    Some((lat_lo, lat_hi, lng_lo, lng_hi))
}

/// The cell and its 8 neighbours. Neighbours are found by stepping one cell
/// size from the centre and encoding again, which also handles crossing into
/// a cell with a completely different prefix.
pub fn with_neighbours(hash: &str) -> Vec<String> {
    let Some((a, b, c, d)) = bounds(hash) else { return vec![] };
    let (lat, lng) = ((a + b) / 2.0, (c + d) / 2.0);
    let (dlat, dlng) = (b - a, d - c);
    let mut out = Vec::with_capacity(9);
    for i in -1..=1 {
        for j in -1..=1 {
            let la = lat + i as f64 * dlat;
            if !(-90.0..=90.0).contains(&la) {
                continue;
            }
            let mut ln = lng + j as f64 * dlng;
            if ln > 180.0 { ln -= 360.0 }
            if ln < -180.0 { ln += 360.0 }
            let h = encode(la, ln, hash.len());
            if !out.contains(&h) {
                out.push(h);
            }
        }
    }
    out
}

/// Cell size in metres (width, height) for a precision at a latitude.
pub fn cell_size_m(precision: usize, lat: f64) -> (f64, f64) {
    let bits = precision * 5;
    let lng_bits = bits.div_ceil(2);
    let lat_bits = bits / 2;
    let w_deg = 360.0 / (1u64 << lng_bits) as f64;
    let h_deg = 180.0 / (1u64 << lat_bits) as f64;
    let m_per_deg = EARTH_M * std::f64::consts::PI / 180.0;
    (w_deg * m_per_deg * lat.to_radians().cos(), h_deg * m_per_deg)
}

/// The finest precision whose cells are at least `radius_m` in both
/// directions; then the cell plus its neighbours always covers the circle.
pub fn precision_for(radius_m: f64, lat: f64, finest: usize, coarsest: usize) -> usize {
    for p in (coarsest..=finest).rev() {
        let (w, h) = cell_size_m(p, lat);
        if w.min(h) >= radius_m {
            return p;
        }
    }
    coarsest
}

pub fn haversine_m(lat1: f64, lng1: f64, lat2: f64, lng2: f64) -> f64 {
    let (p1, p2) = (lat1.to_radians(), lat2.to_radians());
    let dp = p2 - p1;
    let dl = (lng2 - lng1).to_radians();
    let a = (dp / 2.0).sin().powi(2) + p1.cos() * p2.cos() * (dl / 2.0).sin().powi(2);
    2.0 * EARTH_M * a.sqrt().asin()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encode_round_trips_inside_bounds() {
        let h = encode(21.0285, 105.8542, 7); // central Hanoi
        assert_eq!(h.len(), 7);
        let (a, b, c, d) = bounds(&h).unwrap();
        assert!(a <= 21.0285 && 21.0285 <= b && c <= 105.8542 && 105.8542 <= d);
        assert!(encode(21.0285, 105.8542, 5).starts_with(&h[..5]) || h.starts_with(&encode(21.0285, 105.8542, 5)));
    }

    #[test]
    fn known_cells() {
        // Corners of the world land in the first and last characters.
        assert_eq!(encode(-89.9, -179.9, 1), "0");
        assert_eq!(encode(89.9, 179.9, 1), "z");
        assert_eq!(encode(0.1, 0.1, 1), "s");
    }

    #[test]
    fn neighbours_cross_prefix_boundaries() {
        // A cell on the equator/prime-meridian corner has neighbours in all
        // four top-level cells.
        let n = with_neighbours(&encode(0.0001, 0.0001, 4));
        assert_eq!(n.len(), 9);
        let firsts: std::collections::HashSet<char> = n.iter().map(|s| s.chars().next().unwrap()).collect();
        assert!(firsts.len() >= 4, "{n:?}");
    }

    #[test]
    fn precision_covers_radius() {
        for &r in &[200.0, 1000.0, 5000.0, 20000.0] {
            let p = precision_for(r, 21.0, 7, 3);
            let (w, h) = cell_size_m(p, 21.0);
            assert!(w >= r && h >= r, "r={r} p={p} w={w} h={h}");
        }
    }

    #[test]
    fn haversine_hanoi_to_hcmc() {
        let d = haversine_m(21.0285, 105.8542, 10.7769, 106.7009);
        assert!((d - 1_140_000.0).abs() < 15_000.0, "{d}");
    }
}
