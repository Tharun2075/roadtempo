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
 * Outer rings of a boundary relation from an OSM API "relation/<id>/full.json" answer:
 * the outer member ways joined end to end. Returns an array of rings, each a closed list of [lat, lon].
 */
export function boundaryRings(json, relId) {
  const nodes = new Map(), ways = new Map();
  for (const e of json.elements || []) {
    if (e.type === "node") nodes.set(e.id, [e.lat, e.lon]);
    else if (e.type === "way") ways.set(e.id, e.nodes);
  }
  const rel = (json.elements || []).find((e) => e.type === "relation" && e.id === relId);
  if (!rel) return [];
  const open = rel.members.filter((m) => m.type === "way" && m.role === "outer" && ways.has(m.ref)).map((m) => [...ways.get(m.ref)]);
  const rings = [];
  while (open.length) {
    let ring = open.shift();
    for (let grown = true; grown && ring[0] !== ring[ring.length - 1];) {
      grown = false;
      for (let i = 0; i < open.length; i++) {
        const w = open[i], end = ring[ring.length - 1];
        if (w[0] === end) ring = ring.concat(w.slice(1));
        else if (w[w.length - 1] === end) ring = ring.concat([...w].reverse().slice(1));
        else if (w[w.length - 1] === ring[0]) ring = w.concat(ring.slice(1));
        else if (w[0] === ring[0]) ring = [...w].reverse().concat(ring.slice(1));
        else continue;
        open.splice(i, 1); grown = true; break;
      }
    }
    if (ring.length >= 4 && ring[0] === ring[ring.length - 1]) rings.push(ring.map((n) => nodes.get(n)).filter(Boolean));
  }
  return rings;
}

/** Point in polygon (even-odd over all rings), point and rings as [lat, lon]. */
export function insideRings(p, rings) {
  let inside = false;
  for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [yi, xi] = r[i], [yj, xj] = r[j];
    if ((yi > p[0]) !== (yj > p[0]) && p[1] < ((xj - xi) * (p[0] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Clip ways to an area: each way becomes its runs of consecutive nodes for which inside(point) holds (2+ nodes). */
export function clipWays(ways, inside) {
  const out = [];
  for (const w of ways) {
    let run = null;
    for (let i = 0; i < w.nodes.length; i++) {
      if (inside(w.geom[i])) {
        if (!run) { run = { ...w, nodes: [], geom: [] }; out.push(run); }
        run.nodes.push(w.nodes[i]); run.geom.push(w.geom[i]);
      } else run = null;
    }
  }
  return out.filter((w) => w.nodes.length >= 2);
}

const isRoundabout = (w) => w.tags && /^(roundabout|circular)$/.test(w.tags.junction || "");
const isHairpinTagged = (w) => w.tags && (/hairpin/i.test(`${w.tags.name || ""} ${w.tags.description || ""}`) || /curve/.test(w.tags.hazard || ""));
const bearingOf = (a, b) => { // degrees, local flat earth (short edges)
  const dx = (b[1] - a[1]) * Math.cos(((a[0] + b[0]) / 2) * Math.PI / 180), dy = b[0] - a[0];
  return (Math.atan2(dx, dy) * 180) / Math.PI;
};
const angleDiff = (x, y) => { const d = Math.abs(x - y) % 360; return d > 180 ? 360 - d : d; };

/**
 * Ordered linear paths from the ways of one road ref (no routing), so the stretch method sees real road shape:
 * - roundabout ways are left out (their nodes end paths), links should be left out by the caller;
 * - the way graph is cut into strands between end and branch nodes (degree != 2);
 * - at a branch node two strands are joined only when the road goes straight on (turn <= maxTurn deg,
 *   headings over the first ~headM metres), straightest pair first, and never when the join would reuse a node;
 * - a path whose heading reverses by more than revDeg within revM metres is cut there (a backtrack or zig-zag
 *   between parallel ways), unless an OSM tag on that way marks a hairpin.
 * Returns { paths: [[lat, lon], ...][], cuts: number of backtrack cuts, joins: number of branch joins }.
 */
export function buildPaths(ways, { maxTurn = 45, headM = 30, revDeg = 150, revM = 30 } = {}) {
  const coord = new Map(), adj = new Map(), edgeWay = new Map();
  const ek = (a, b) => (a < b ? `${a}_${b}` : `${b}_${a}`);
  const roundaboutNodes = new Set();
  for (const w of ways) if (isRoundabout(w)) for (const n of w.nodes) roundaboutNodes.add(n);
  for (const w of ways) {
    if (isRoundabout(w)) continue;
    for (let i = 0; i < w.nodes.length; i++) {
      const n = w.nodes[i];
      coord.set(n, w.geom[i]);
      if (!adj.has(n)) adj.set(n, new Set());
      if (i && n !== w.nodes[i - 1]) { adj.get(n).add(w.nodes[i - 1]); adj.get(w.nodes[i - 1]).add(n); edgeWay.set(ek(n, w.nodes[i - 1]), w); }
    }
  }
  const stop = (n) => adj.get(n).size !== 2 || roundaboutNodes.has(n);
  // strands: maximal runs through degree-2 nodes
  const used = new Set(), strands = [];
  const walk = (start, next) => {
    const ids = [start];
    let prev = start, cur = next;
    used.add(ek(start, next));
    for (;;) {
      ids.push(cur);
      if (stop(cur) || cur === start) break;
      const nxt = [...adj.get(cur)].find((m) => m !== prev && !used.has(ek(cur, m)));
      if (nxt == null) break;
      used.add(ek(cur, nxt)); prev = cur; cur = nxt;
    }
    if (ids[0] === ids[ids.length - 1]) ids.pop(); // a closed loop: never reuse a node
    return ids;
  };
  for (const n of adj.keys()) if (stop(n)) for (const m of adj.get(n)) if (!used.has(ek(n, m))) strands.push(walk(n, m));
  for (const n of adj.keys()) for (const m of adj.get(n)) if (!used.has(ek(n, m))) strands.push(walk(n, m)); // pure loops
  // heading leaving node ids[0] into the strand, over about headM metres
  const lead = (ids) => {
    const p0 = coord.get(ids[0]);
    let k = 1;
    while (k < ids.length - 1 && haversine(p0, coord.get(ids[k])) < headM) k++;
    return bearingOf(p0, coord.get(ids[k]));
  };
  // ends at branch nodes: [strand index, 0 = start | 1 = end]
  const ends = new Map();
  strands.forEach((s, i) => {
    if (s.length < 2) return;
    for (const [side, n] of [[0, s[0]], [1, s[s.length - 1]]]) if (adj.get(n).size >= 3 && !roundaboutNodes.has(n)) {
      if (!ends.has(n)) ends.set(n, []);
      ends.get(n).push([i, side]);
    }
  });
  const pairs = [];
  for (const [n, list] of ends) for (let a = 0; a < list.length; a++) for (let b = a + 1; b < list.length; b++) {
    const [i, si] = list[a], [j, sj] = list[b];
    if (i === j) continue;
    const hi = lead(si === 0 ? strands[i] : [...strands[i]].reverse()), hj = lead(sj === 0 ? strands[j] : [...strands[j]].reverse());
    const turn = 180 - angleDiff(hi, hj); // 0 = straight on
    if (turn <= maxTurn) pairs.push({ n, i, si, j, sj, turn });
  }
  pairs.sort((x, y) => x.turn - y.turn);
  const partner = new Map(); // "i:side" -> [j, side]
  const group = strands.map((_, i) => i);
  const root = (i) => (group[i] === i ? i : (group[i] = root(group[i])));
  let joins = 0;
  for (const p of pairs) {
    const a = `${p.i}:${p.si}`, b = `${p.j}:${p.sj}`;
    if (partner.has(a) || partner.has(b) || root(p.i) === root(p.j)) continue; // one partner per end, no cycles
    partner.set(a, [p.j, p.sj]); partner.set(b, [p.i, p.si]);
    group[root(p.i)] = root(p.j); joins++;
  }
  // walk joined chains from a free end
  const done = new Set(), joined = [];
  for (let i = 0; i < strands.length; i++) {
    if (done.has(i) || strands[i].length < 2) continue;
    // find the chain's free end
    let s = i, side = 0;
    for (let guard = 0; partner.has(`${s}:${side}`) && guard < strands.length; guard++) { const [t, ts] = partner.get(`${s}:${side}`); s = t; side = 1 - ts; }
    let ids = [], cur = s, entry = side;
    for (;;) {
      done.add(cur);
      const seq = entry === 0 ? strands[cur] : [...strands[cur]].reverse();
      ids = ids.length ? ids.concat(seq.slice(1)) : [...seq];
      const out = `${cur}:${1 - entry}`;
      if (!partner.has(out)) break;
      const [t, ts] = partner.get(out);
      if (done.has(t)) break;
      cur = t; entry = ts;
    }
    joined.push(ids);
  }
  // no node twice in a path (a self-touching chain is cut at the repeat), then cut backtracks
  const paths = [];
  let cuts = 0;
  const emit = (ids) => { if (ids.length >= 2) paths.push(ids); };
  for (const ids of joined) {
    let cur = [], seen = new Set();
    for (const n of ids) {
      if (seen.has(n)) { emit(cur); cur = [cur[cur.length - 1]]; seen = new Set(cur); }
      cur.push(n); seen.add(n);
    }
    emit(cur);
  }
  const out = [];
  for (const ids of paths) {
    const pts = ids.map((n) => coord.get(n));
    const dist = [0];
    for (let k = 1; k < pts.length; k++) dist.push(dist[k - 1] + haversine(pts[k - 1], pts[k]));
    let start = 0;
    for (let k = 0; k + 1 < pts.length; k++) {
      if (k < start) continue;
      const h0 = bearingOf(pts[k], pts[k + 1]);
      for (let m = k + 1; m + 1 < pts.length && dist[m] - dist[k + 1] <= revM; m++) {
        if (angleDiff(h0, bearingOf(pts[m], pts[m + 1])) <= revDeg) continue;
        const w = edgeWay.get(ek(ids[m], ids[m + 1]));
        if (w && isHairpinTagged(w)) continue;
        out.push(pts.slice(start, m + 1)); // keep up to the turn-back node, drop the reversing edge
        start = m + 1; cuts++;
        break;
      }
    }
    out.push(pts.slice(start));
  }
  return { paths: out.filter((l) => l.length >= 2), cuts, joins };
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
