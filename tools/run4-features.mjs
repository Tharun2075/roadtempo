// Run 4 features per RUN4-RULE.md: windows + exposure (sampled edge betweenness) + junctions + speed gap. Reads no black spots.
// Run: OSM_JSON=<osm.json> SEGS=<segs.json> OUT=<features.json> node tools/run4-features.mjs
import fs from "node:fs";
import { parseOsm } from "../lib/osm.js";
import { rng, hav } from "../lib/backtest.js";
import { makeWindows, pointLineDist } from "../lib/windows.js";

const SEED = 20261221, K_SRC = 400, SNAP_M = 50, JUNC_M = 30;
const osmJson = JSON.parse(fs.readFileSync(process.env.OSM_JSON));
const pieces = JSON.parse(fs.readFileSync(process.env.SEGS));
const wins = makeWindows(pieces);
let la0 = 90, la1 = -90, lo0 = 180, lo1 = -180;
for (const w of wins) for (const [a, b] of w.line) { la0 = Math.min(la0, a); la1 = Math.max(la1, a); lo0 = Math.min(lo0, b); lo1 = Math.max(lo1, b); }
const inBox = (g) => g.lat >= la0 - 0.01 && g.lat <= la1 + 0.01 && g.lon >= lo0 - 0.01 && g.lon <= lo1 + 0.01;

// drivable trunk..tertiary graph (+ links), undirected, length-weighted
const HW = /^(trunk|primary|secondary|tertiary)(_link)?$/;
const nid = new Map(), pt = [], adj = [], edges = []; // edges: [u, v, w, a, b]
const node = (id, g) => { if (!nid.has(id)) { nid.set(id, pt.length); pt.push([g.lat, g.lon]); adj.push([]); } return nid.get(id); };
for (const el of osmJson.elements) {
  if (el.type !== "way" || !HW.test(el.tags?.highway || "") || !el.geometry) continue;
  for (let i = 1; i < el.nodes.length; i++) {
    const g0 = el.geometry[i - 1], g1 = el.geometry[i];
    if (!inBox(g0) || !inBox(g1)) continue;
    const u = node(el.nodes[i - 1], g0), v = node(el.nodes[i], g1);
    if (u === v) continue;
    const w = hav([g0.lat, g0.lon], [g1.lat, g1.lon]), e = edges.length;
    edges.push([u, v, w]); adj[u].push([v, w, e]); adj[v].push([u, w, e]);
  }
}
const N = pt.length, bc = new Float64Array(edges.length);
console.error(`graph nodes=${N} edges=${edges.length}`);

// Brandes edge betweenness from K_SRC sampled sources (binary-heap Dijkstra)
const rand = rng(SEED), srcs = new Set();
while (srcs.size < Math.min(K_SRC, N)) srcs.add(Math.floor(rand() * N));
const dist = new Float64Array(N), sigma = new Float64Array(N), delta = new Float64Array(N);
for (const s of srcs) {
  dist.fill(Infinity); sigma.fill(0); delta.fill(0);
  const pred = new Map(), order = [];
  dist[s] = 0; sigma[s] = 1;
  const heap = [[0, s]];
  const push = (x) => { heap.push(x); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
  const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
  const done = new Uint8Array(N);
  while (heap.length) {
    const [d, u] = pop();
    if (done[u]) continue; done[u] = 1; order.push(u);
    for (const [v, w, e] of adj[u]) {
      const nd = d + w;
      if (nd < dist[v] - 1e-9) { dist[v] = nd; sigma[v] = sigma[u]; pred.set(v, [[u, e]]); push([nd, v]); }
      else if (Math.abs(nd - dist[v]) <= 1e-9 && !done[v]) { sigma[v] += sigma[u]; pred.get(v).push([u, e]); }
    }
  }
  for (let i = order.length - 1; i > 0; i--) {
    const v = order[i];
    for (const [u, e] of pred.get(v) || []) { const c = (sigma[u] / sigma[v]) * (1 + delta[v]); bc[e] += c; delta[u] += c; }
  }
}

// grid index of edges (cell ~0.001 deg) for nearest-edge snapping
const C = 0.001, key = (a, b) => `${Math.floor(a / C)},${Math.floor(b / C)}`, grid = new Map();
edges.forEach(([u, v], e) => {
  const [a0, b0] = pt[u], [a1, b1] = pt[v];
  for (let i = Math.floor(Math.min(a0, a1) / C); i <= Math.floor(Math.max(a0, a1) / C); i++)
    for (let j = Math.floor(Math.min(b0, b1) / C); j <= Math.floor(Math.max(b0, b1) / C); j++) { const k = `${i},${j}`; if (!grid.has(k)) grid.set(k, []); grid.get(k).push(e); }
});
const near = (p, list) => { const i = Math.floor(p[0] / C), j = Math.floor(p[1] / C), out = []; for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const x of list.get(`${i + a},${j + b}`) || []) out.push(x); return out; };
const expoAt = (p) => { let best = SNAP_M, val = 0; for (const e of new Set(near(p, grid))) { const d = pointLineDist(p, [pt[edges[e][0]], pt[edges[e][1]]]); if (d <= best) { best = d; val = bc[e]; } } return val; };

// junctions: degree >= 3 nodes of the full road graph (parseOsm)
const { junctions } = parseOsm(osmJson);
const jgrid = new Map();
for (const j of junctions) { if (!j.pt) continue; const k = key(j.pt[0], j.pt[1]); if (!jgrid.has(k)) jgrid.set(k, []); jgrid.get(k).push(j.pt); }
const juncNear = (line) => { const seen = new Set(); let n = 0; for (const p of line) { const i = Math.floor(p[0] / C), jj = Math.floor(p[1] / C); for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const q of jgrid.get(`${i + a},${jj + b}`) || []) { const k = q.join(); if (seen.has(k)) continue; if (pointLineDist(q, line) <= JUNC_M) { seen.add(k); n++; } } } return n; };

const out = wins.map((w) => ({ ...w, E: w.line.reduce((a, p) => a + expoAt(p), 0) / w.line.length, J: juncNear(w.line) }));
fs.writeFileSync(process.env.OUT, JSON.stringify({ rule: "RUN4-RULE.md", seed: SEED, k_sources: K_SRC, graph: { nodes: N, edges: edges.length }, junctions: junctions.length, windows: out }));
const q = (f) => { const v = out.map(f).sort((a, b) => a - b); return [0.5, 0.9, 1].map((x) => +v[Math.min(v.length - 1, Math.floor(x * v.length))].toFixed(1)); };
console.error(`windows=${out.length} E p50/p90/max=${q((w) => w.E)} J=${q((w) => w.J)} gap=${q((w) => w.gap)} zeroE=${out.filter((w) => !w.E).length}`);
