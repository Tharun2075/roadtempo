// Run 4 (RUN4-RULE.md): fixed 500 m windows along run-2 pieces, line distances, class-matched baseline B2, Wilson interval.
const R = 6371000, D = Math.PI / 180;
const HW_RANK = { motorway: 6, trunk: 5, primary: 4, secondary: 3, tertiary: 2 };
const hwRank = (h) => HW_RANK[String(h).replace(/_link$/, "")] || 1;

/** Cut each piece's 50 m segments into windows of `size` segments; a tail < size/2 joins the previous window. */
export function makeWindows(pieces, size = 10) {
  const out = [];
  for (const p of pieces) {
    const n = p.segs.length, starts = [];
    for (let i = 0; i < n; i += size) starts.push(i);
    if (starts.length > 1 && n - starts[starts.length - 1] < size / 2) starts.pop();
    starts.forEach((s, k) => {
      const segs = p.segs.slice(s, k + 1 < starts.length ? starts[k + 1] : n);
      const cnt = {};
      for (const g of segs) { const c = String(g[2]).replace(/_link$/, ""); cnt[c] = (cnt[c] || 0) + 1; }
      const cls = Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a] || hwRank(b) - hwRank(a))[0];
      out.push({ id: out.length, piece: p.id, ref: p.ref, cls: String(cls).replace(/_link$/, ""), line: segs.map((g) => [g[0], g[1]]),
        gap: segs.reduce((a, g) => a + Math.max(0, (g[3] || 0) - (g[4] || 0)), 0) / segs.length });
    });
  }
  return out;
}

/** Distance in metres from point p to polyline `line` ([[lat, lon], ...]), local equirectangular projection. */
export function pointLineDist(p, line) {
  const kx = Math.cos(p[0] * D) * R * D, ky = R * D;
  const xy = (q) => [(q[1] - p[1]) * kx, (q[0] - p[0]) * ky];
  if (line.length === 1) return Math.hypot(...xy(line[0]));
  let best = Infinity;
  for (let i = 1; i < line.length; i++) {
    const [ax, ay] = xy(line[i - 1]), [bx, by] = xy(line[i]);
    const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
    const t = L ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L)) : 0;
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return best;
}

/** Share of spots within r metres of any line. */
export function lineHitRate(spots, lines, r) {
  let hit = 0;
  for (const s of spots) if (lines.some((l) => pointLineDist(s, l) <= r)) hit++;
  return spots.length ? hit / spots.length : 0;
}

/** Draw indices matched to the class counts of `top` (B2); a class with too few windows gives all it has. */
export function sampleClassMatched(byClass, top, rand) {
  const need = {};
  for (const w of top) need[w.cls] = (need[w.cls] || 0) + 1;
  const out = [];
  for (const [c, k] of Object.entries(need)) {
    const pool = (byClass[c] || []).slice();
    for (let i = 0; i < Math.min(k, pool.length); i++) { const j = i + Math.floor(rand() * (pool.length - i)); [pool[i], pool[j]] = [pool[j], pool[i]]; out.push(pool[i]); }
  }
  return out;
}

/** p = (1 + #draws >= ours) / (1 + draws). */
export const pValuePlus1 = (draws, ours) => (1 + draws.filter((d) => d >= ours - 1e-12).length) / (1 + draws.length);

/** Wilson 95% interval for k of n. */
export function wilson(k, n, z = 1.96) {
  if (!n) return [0, 0];
  const p = k / n, d = 1 + z * z / n, c = (p + z * z / (2 * n)) / d, h = (z / d) * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n));
  return [Math.max(0, c - h), Math.min(1, c + h)];
}

/** Percentile rank in [0, 1] of each value (ties share the mean rank). */
export function pctRank(vals) {
  const idx = vals.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0]);
  const out = new Array(vals.length);
  for (let i = 0; i < idx.length;) { let j = i; while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++; const r = (i + j) / 2 / Math.max(1, vals.length - 1); for (let k = i; k <= j; k++) out[idx[k][1]] = r; i = j + 1; }
  return out;
}

/** Top-n window ids by score descending, ties by window order. */
export const topBy = (wins, score, n) => wins.map((w, i) => [score[i], i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]).slice(0, n).map((x) => wins[x[1]]);
