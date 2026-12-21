// Black-spot backtest: how many official black spots lie within r metres of our top-N sites, against seeded random draws.
// Baseline A draws N screened segment midpoints uniformly; baseline B draws them from the same road classes as our top N
// (same count per class), so a win cannot come from simply picking the busiest road class.
// p = share of draws whose hit rate is >= ours (one-sided).

/** mulberry32: small seeded PRNG so every run gives the same draws. */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** k distinct items from arr (partial Fisher-Yates on index list). */
export function sample(arr, k, rand) {
  const idx = arr.map((_, i) => i), out = [];
  const n = Math.min(k, arr.length);
  for (let i = 0; i < n; i++) {
    const j = i + Math.floor(rand() * (idx.length - i));
    [idx[i], idx[j]] = [idx[j], idx[i]];
    out.push(arr[idx[i]]);
  }
  return out;
}

/** Great-circle distance in metres between [lat, lon] points. */
export function hav(a, b) {
  const R = Math.PI / 180, dl = (b[0] - a[0]) * R, dn = (b[1] - a[1]) * R;
  const h = Math.sin(dl / 2) ** 2 + Math.cos(a[0] * R) * Math.cos(b[0] * R) * Math.sin(dn / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(h));
}

/** Share of spots with at least one point within r metres. */
export function hitRate(spots, pts, r) {
  if (!spots.length) return null;
  let hit = 0;
  for (const s of spots) if (pts.some((p) => hav(s, p) <= r)) hit++;
  return hit / spots.length;
}

/** Same class mix as `top`: for each highway class, draw as many mids of that class as top has. */
export function sampleSameClass(mids, top, rand) {
  const want = {}, byCls = {};
  for (const t of top) want[t[2]] = (want[t[2]] || 0) + 1;
  for (const m of mids) (byCls[m[2]] ||= []).push(m);
  return Object.entries(want).flatMap(([c, k]) => sample(byCls[c] || [], k, rand));
}

/** One-sided p: share of draws >= ours. */
export const pValue = (ours, draws) => draws.filter((x) => x >= ours - 1e-12).length / draws.length;

/**
 * Run the backtest. sites: ranked [{at:[lat,lon], highway}], mids: [[lat, lon, highway]], spots: [[lat, lon]].
 * Returns one row per N x radius with ours, both baselines (mean, 5-95% range) and both p-values.
 */
export function backtest({ sites, mids, spots, Ns = [50, 100, 200], radii = [100, 250], draws = 1000, seed = 20261221 }) {
  const rows = [];
  for (const N of Ns) {
    const top = sites.slice(0, N).map((s) => [s.at[0], s.at[1], s.highway]);
    const rand = rng(seed + N);
    const A = [], B = [];
    for (let i = 0; i < draws; i++) { A.push(sample(mids, top.length, rand)); B.push(sampleSameClass(mids, top, rand)); }
    for (const r of radii) {
      const ours = hitRate(spots, top, r);
      const a = A.map((d) => hitRate(spots, d, r)), b = B.map((d) => hitRate(spots, d, r));
      const stat = (x) => { const s = [...x].sort((p, q) => p - q); return { mean: x.reduce((p, q) => p + q, 0) / x.length, p05: s[Math.floor(0.05 * (s.length - 1))], p95: s[Math.ceil(0.95 * (s.length - 1))] }; };
      rows.push({ N, top_n_used: top.length, radius_m: r, spots: spots.length, ours, hits: Math.round(ours * spots.length),
        random_all: { ...stat(a), p: pValue(ours, a) }, random_same_class: { ...stat(b), p: pValue(ours, b) } });
    }
  }
  return rows;
}
