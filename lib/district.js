// RoadTempo district screen: chain the NH/SH ways of a district per road ref, cut them into pieces,
// and add up the per-piece results of the unchanged stretch method (analyse -> impact).
// MIT licence, see LICENSE.
import { haversine, lineLength } from "./geometry.js";

/** "NH 766;SH 68" -> "NH766". The first NH token wins over any SH token; null when neither. */
export function normRef(ref) {
  const toks = String(ref || "").split(/[;,]/).map((t) => t.replace(/\s+/g, "").toUpperCase());
  return toks.find((t) => /^NH\d+[A-Z]*$/.test(t)) || toks.find((t) => /^SH\d+[A-Z]*$/.test(t)) || null;
}

const isOneway = (w) => w.tags && (w.tags.oneway === "yes" || w.tags.oneway === "1" || w.tags.oneway === "-1");

/**
 * Drop the second carriageway of a divided road: a oneway way whose points lie mostly (>= 60%)
 * within `tol` metres of an already kept way of the same ref. Longest ways are kept first.
 */
export function dropTwinCarriageways(ways, tol = 40) {
  const kept = [];
  const cell = 0.001; // about 110 m
  const idx = new Map();
  const key = (p) => `${Math.floor(p[0] / cell)},${Math.floor(p[1] / cell)}`;
  const close = (p) => {
    const [a, b] = [Math.floor(p[0] / cell), Math.floor(p[1] / cell)];
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const q of idx.get(`${a + i},${b + j}`) || []) if (haversine(p, q) <= tol) return true;
    return false;
  };
  const sorted = [...ways].sort((a, b) => lineLength(b.geom) - lineLength(a.geom));
  for (const w of sorted) {
    if (isOneway(w) && w.geom.length) {
      const near = w.geom.filter(close).length;
      if (near / w.geom.length >= 0.6) continue;
    }
    kept.push(w);
    for (const p of w.geom) { const k = key(p); if (!idx.has(k)) idx.set(k, []); idx.get(k).push(p); }
  }
  return kept;
}

/**
 * Chain ways (same ref) into lines along their shared nodes, with no routing.
 * Walks every node-to-node edge once; at a branch node it goes on along the straightest unused edge.
 */
export function chainWays(ways) {
  const coord = new Map(), adj = new Map();
  const ek = (a, b) => (a < b ? `${a}_${b}` : `${b}_${a}`);
  for (const w of ways) for (let i = 0; i < w.nodes.length; i++) {
    coord.set(w.nodes[i], w.geom[i]);
    if (!adj.has(w.nodes[i])) adj.set(w.nodes[i], new Set());
    if (i) { adj.get(w.nodes[i]).add(w.nodes[i - 1]); adj.get(w.nodes[i - 1]).add(w.nodes[i]); }
  }
  const used = new Set();
  const free = (n) => [...adj.get(n)].filter((m) => !used.has(ek(n, m)));
  const heading = (a, b) => Math.atan2(b[1] - a[1], b[0] - a[0]);
  const walk = (start) => {
    const ids = [start];
    let prev = null, cur = start;
    for (;;) {
      let opts = free(cur);
      if (!opts.length) break;
      if (opts.length > 1 && prev != null) {
        const h0 = heading(coord.get(prev), coord.get(cur));
        const dev = (m) => { let d = Math.abs(heading(coord.get(cur), coord.get(m)) - h0); return d > Math.PI ? 2 * Math.PI - d : d; };
        opts = opts.sort((x, y) => dev(x) - dev(y));
      }
      const nxt = opts[0];
      used.add(ek(cur, nxt));
      ids.push(nxt); prev = cur; cur = nxt;
    }
    return ids.map((n) => coord.get(n));
  };
  const lines = [];
  // ends first (degree 1), then branch nodes, then whatever is left (loops)
  const order = [...adj.keys()].sort((a, b) => (adj.get(a).size === 1 ? 0 : adj.get(a).size >= 3 ? 1 : 2) - (adj.get(b).size === 1 ? 0 : adj.get(b).size >= 3 ? 1 : 2));
  for (const n of order) while (free(n).length) { const l = walk(n); if (l.length > 1) lines.push(l); }
  return lines;
}

/** Cut a line into pieces of at most maxM metres (the same 18 km cap as tools/build-stretches.mjs). */
export function splitLine(line, maxM = 18000) {
  const out = [];
  let cur = [line[0]], acc = 0;
  for (let i = 1; i < line.length; i++) {
    const d = haversine(line[i - 1], line[i]);
    if (acc + d > maxM && cur.length > 1) { out.push(cur); cur = [line[i - 1]]; acc = 0; }
    cur.push(line[i]); acc += d;
  }
  if (cur.length > 1) out.push(cur);
  return out;
}

/** Curves screened: runs of consecutive segments that have a fitted radius (straights have radius_m null). */
export function countCurves(segments) {
  let n = 0, inCurve = false;
  for (const s of segments || []) {
    const c = s.radius_m != null && isFinite(s.radius_m);
    if (c && !inCurve) n++;
    inCurve = c;
  }
  return n;
}

/**
 * Add up pieces. Each piece: { ref, kind: "NH"|"SH", length_m, segments, impact: impact() result, range: deathsRange() result }.
 * Returns the district totals and the site list with each site's piece, ranked by deaths avoided.
 */
export function aggregateDistrict(pieces) {
  const t = { km_nh: 0, km_sh: 0, km: 0, pieces: pieces.length, refs: new Set(), segments: 0, curves: 0, red: 0, amber: 0, green: 0,
    sites: 0, deaths_avoided_per_year: 0, deaths_low: 0, deaths_high: 0, cost_inr: 0 };
  const sites = [];
  for (const p of pieces) {
    const km = p.length_m / 1000;
    if (p.kind === "NH") t.km_nh += km; else t.km_sh += km;
    t.km += km;
    t.refs.add(p.ref);
    const segs = p.segments || [];
    t.segments += segs.length;
    t.curves += countCurves(segs);
    for (const s of segs) { if (s.band === "crit") t.red++; else if (s.band === "warn") t.amber++; else t.green++; }
    const im = p.impact || { perSegment: [], totalDeathsAvoidedPerYear: 0, totalCostINR: 0 };
    t.deaths_avoided_per_year += im.totalDeathsAvoidedPerYear;
    t.cost_inr += im.totalCostINR;
    if (p.range) { t.deaths_low += p.range.low; t.deaths_high += p.range.high; }
    for (const s of im.perSegment) {
      t.sites++;
      sites.push({ ...s, ref: p.ref, piece: p.id });
    }
  }
  t.refs = [...t.refs].sort();
  // deaths avoided per year for each INR 1 lakh (1,00,000) spent
  t.deaths_per_lakh = t.cost_inr > 0 ? t.deaths_avoided_per_year / (t.cost_inr / 1e5) : 0;
  sites.sort((a, b) => b.deaths_avoided - a.deaths_avoided || a.cost_inr - b.cost_inr);
  return { totals: t, sites };
}
