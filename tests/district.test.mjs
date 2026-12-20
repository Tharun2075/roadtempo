import test from "node:test";
import assert from "node:assert/strict";
import { normRef, splitLine, buildPaths, boundaryRings, insideRings, clipWays, countCurves, aggregateDistrict, dropTwinCarriageways } from "../lib/district.js";
import { buildCsv, SITE_COLUMNS } from "../lib/csv.js";

test("normRef: NH wins over SH, spaces and case ignored", () => {
  assert.equal(normRef("SH 68;NH 766"), "NH766");
  assert.equal(normRef("sh 38b"), "SH38B");
  assert.equal(normRef("MDR 12"), null);
  assert.equal(normRef(undefined), null);
});

test("splitLine: pieces of at most maxM, sharing their cut point", () => {
  const line = Array.from({ length: 41 }, (_, i) => [11, 75 + i * 0.001]); // about 4.4 km
  const parts = splitLine(line, 1000);
  assert.ok(parts.length >= 4);
  for (let i = 1; i < parts.length; i++) assert.deepEqual(parts[i][0], parts[i - 1][parts[i - 1].length - 1]);
  assert.equal(parts.flat().length - (parts.length - 1), line.length);
});

const way = (P, nodes, tags = {}) => ({ nodes, geom: nodes.map((n) => P[n]), tags });
const noRepeat = (line) => new Set(line.map(String)).size === line.length;

test("buildPaths branch: straight on joins one path, the side road is its own path, every edge once", () => {
  const P = { 1: [11, 75], 2: [11, 75.01], 3: [11, 75.02], 4: [11.01, 75.01] };
  const { paths, joins } = buildPaths([way(P, [1, 2]), way(P, [2, 3]), way(P, [2, 4])]);
  assert.equal(paths.length, 2);
  assert.equal(joins, 1);
  assert.ok(paths.some((l) => JSON.stringify(l) === JSON.stringify([P[1], P[2], P[3]]) || JSON.stringify(l) === JSON.stringify([P[3], P[2], P[1]])));
  assert.equal(paths.reduce((a, l) => a + l.length - 1, 0), 3);
});

test("buildPaths branch: a 90 deg fork is not joined, so no tight radius is made at the junction", () => {
  const P = { 1: [11, 75], 2: [11, 75.01], 3: [11.01, 75.01], 4: [10.99, 75.01] };
  const { paths, joins } = buildPaths([way(P, [1, 2]), way(P, [2, 3]), way(P, [2, 4])]);
  assert.equal(joins, 1); // 3-2-4 is straight on (north-south); 1-2 meets it at 90 deg and stays apart
  assert.equal(paths.length, 2);
});

test("buildPaths backtrack: a heading reversal over 150 deg within 30 m cuts the path, unless OSM tags a hairpin", () => {
  const P = { 1: [11, 75], 2: [11, 75.001], 3: [11.00005, 75.0008], 4: [11.0001, 75.0] };
  const cut = buildPaths([way(P, [1, 2, 3, 4])]);
  assert.equal(cut.cuts, 1);
  assert.deepEqual(cut.paths, [[P[1], P[2]], [P[3], P[4]]]); // the reversing edge is dropped
  const kept = buildPaths([way(P, [1, 2, 3, 4], { name: "Hairpin 4" })]);
  assert.equal(kept.cuts, 0);
  assert.equal(kept.paths.length, 1);
});

test("buildPaths: no node used twice (closed loop, lollipop), roundabouts split the road", () => {
  const P = { 1: [11, 75], 2: [11, 75.01], 3: [11.01, 75.01], 4: [11.01, 75], 5: [10.99, 74.99] };
  const loop = buildPaths([way(P, [1, 2, 3, 4, 1])]).paths;
  assert.equal(loop.length, 1);
  assert.ok(noRepeat(loop[0]));
  const lolly = buildPaths([way(P, [5, 1]), way(P, [1, 2, 3, 1])]).paths;
  assert.ok(lolly.every(noRepeat));
  const Q = { 1: [11, 75], 2: [11, 75.01], 3: [11.0003, 75.0103], 4: [11, 75.0106], 5: [11, 75.02] };
  const ra = buildPaths([way(Q, [1, 2]), way(Q, [2, 3, 4, 2], { junction: "roundabout" }), way(Q, [4, 5])]).paths;
  assert.equal(ra.length, 2);
  assert.ok(ra.every((l) => !l.some((p) => p === Q[3])));
});

test("boundary clip: rings from outer ways in any order and direction, ways cut to inside runs", () => {
  const nodes = [[1, 10, 70], [2, 10, 80], [3, 20, 80], [4, 20, 70]].map(([id, lat, lon]) => ({ type: "node", id, lat, lon }));
  const json = { elements: [...nodes, { type: "way", id: 11, nodes: [1, 2, 3] }, { type: "way", id: 12, nodes: [1, 4, 3] },
    { type: "relation", id: 7, members: [{ type: "way", ref: 11, role: "outer" }, { type: "way", ref: 12, role: "outer" }, { type: "node", ref: 1, role: "admin_centre" }] }] };
  const rings = boundaryRings(json, 7);
  assert.equal(rings.length, 1);
  assert.equal(rings[0].length, 5);
  assert.ok(insideRings([15, 75], rings));
  assert.ok(!insideRings([15, 85], rings));
  const P = { 1: [15, 72], 2: [15, 78], 3: [15, 85], 4: [15, 79], 5: [15, 76] };
  const runs = clipWays([way(P, [1, 2, 3, 4, 5], { ref: "SH 1" })], (p) => insideRings(p, rings));
  assert.deepEqual(runs.map((r) => r.nodes), [[1, 2], [4, 5]]);
  assert.equal(runs[0].tags.ref, "SH 1");
});

test("dropTwinCarriageways: the parallel oneway twin is dropped, a far oneway is kept", () => {
  const line = (lat, n) => Array.from({ length: n }, (_, i) => [lat, 75 + i * 0.001]);
  const a = { geom: line(11, 20), tags: { oneway: "yes" } };
  const twin = { geom: line(11.0002, 19), tags: { oneway: "yes" } }; // about 22 m away
  const far = { geom: line(11.01, 10), tags: { oneway: "yes" } };
  const kept = dropTwinCarriageways([twin, a, far]);
  assert.ok(kept.includes(a) && kept.includes(far) && !kept.includes(twin));
});

test("countCurves: runs of segments with a radius", () => {
  const s = (r) => ({ radius_m: r });
  assert.equal(countCurves([s(null), s(80), s(90), s(null), s(200), s(null)]), 2);
  assert.equal(countCurves([]), 0);
});

test("aggregateDistrict: totals add up, sites ranked, deaths per lakh", () => {
  const seg = (band, r = null) => ({ band, radius_m: r });
  const site = (site, d, c) => ({ site, deaths_avoided: d, cost_inr: c, segments: [0], length_m: 50 });
  const pieces = [
    { id: "NH766-1", ref: "NH766", kind: "NH", length_m: 2000, segments: [seg("crit", 60), seg("warn", 70), seg("ok")],
      impact: { perSegment: [site(1, 0.1, 100000), site(2, 0.3, 50000)], totalDeathsAvoidedPerYear: 0.4, totalCostINR: 150000 }, range: { low: 0.1, high: 0.5 } },
    { id: "SH68-1", ref: "SH68", kind: "SH", length_m: 3000, segments: [seg("crit"), seg("ok", 300)],
      impact: { perSegment: [site(1, 0.3, 20000)], totalDeathsAvoidedPerYear: 0.3, totalCostINR: 20000 }, range: { low: 0, high: 0.4 } },
  ];
  const { totals: t, sites } = aggregateDistrict(pieces);
  assert.equal(t.km_nh, 2); assert.equal(t.km_sh, 3); assert.equal(t.km, 5);
  assert.deepEqual(t.refs, ["NH766", "SH68"]);
  assert.equal(t.segments, 5); assert.equal(t.curves, 2);
  assert.deepEqual([t.red, t.amber, t.green], [2, 1, 2]);
  assert.equal(t.sites, 3);
  assert.ok(Math.abs(t.deaths_avoided_per_year - 0.7) < 1e-12);
  assert.ok(Math.abs(t.deaths_low - 0.1) < 1e-12 && Math.abs(t.deaths_high - 0.9) < 1e-12);
  assert.equal(t.cost_inr, 170000);
  assert.ok(Math.abs(t.deaths_per_lakh - 0.7 / 1.7) < 1e-12);
  // equal deaths: the cheaper site first; each site keeps its road and piece
  assert.deepEqual(sites.map((s) => [s.ref, s.cost_inr]), [["SH68", 20000], ["NH766", 50000], ["NH766", 100000]]);
  assert.equal(sites[0].piece, "SH68-1");
  assert.equal(aggregateDistrict([]).totals.deaths_per_lakh, 0);
});

test("buildCsv: extra district columns are appended, default output unchanged", () => {
  const p = [{ site: 1, type: "curve", segments: [0, 1], length_m: 100, posted_kmh: 60, safe_kmh: 40, countermeasure: { name: "Chevrons", cmf: 0.75 }, deaths_avoided: 0.01, cost_inr: 1000, ref: "NH766", at: [11.5, 76] }];
  const plain = buildCsv(p).split("\r\n");
  assert.equal(plain[0], SITE_COLUMNS.join(",").replace("Length (m)", "Length (m)"));
  const ext = buildCsv(p, { columns: ["Road", "Lat", "Lon"], row: (s) => [s.ref, ...s.at] }).split("\r\n");
  assert.equal(ext[0], plain[0] + ",Road,Lat,Lon");
  assert.equal(ext[1], plain[1] + ",NH766,11.5,76");
});

test("district data file: totals match its pieces and top sites", async () => {
  const fs = await import("node:fs");
  const d = JSON.parse(fs.readFileSync(new URL("../data/district-kozhikode.json", import.meta.url)));
  const bands = d.pieces.map((p) => p.bands).join("");
  assert.equal(bands.length, d.totals.segments);
  assert.equal([...bands].filter((c) => c === "r").length, d.totals.red);
  assert.equal([...bands].filter((c) => c === "a").length, d.totals.amber);
  for (const p of d.pieces) assert.equal(p.pts.length, p.bands.length + 1);
  assert.ok(Math.abs(d.pieces.reduce((a, p) => a + p.km, 0) - d.totals.km) < 0.5);
  assert.equal(d.sites.length, 50);
  for (let i = 1; i < d.sites.length; i++) assert.ok(d.sites[i - 1].deaths_avoided >= d.sites[i].deaths_avoided);
  assert.equal(d.baseline.nh, 0.4583); assert.equal(d.baseline.sh, 0.2027);
});
