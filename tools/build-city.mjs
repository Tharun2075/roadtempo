// Build data/city-bengaluru.json + data/city-bengaluru-sites.csv: screen the Bengaluru main road network with the unchanged stretch method.
// Run: OSM_JSON=<osm.json> BOUNDARY=<relation-7902476-full.json> SCOPE=core|all [MIDS=<file>] node tools/build-city.mjs
//   OSM_JSON: Geofabrik southern-zone PBF -> osmium extract (Bengaluru bbox) -> tags-filter -> add-locations-to-ways OPL -> Overpass-shaped JSON
//   SCOPE core: Outer Ring Road + every NH/SH-referenced radial; all: every trunk/primary/secondary way.
import fs from "node:fs";
import path from "node:path";
import { parseOsm } from "../lib/osm.js";
import { analyse } from "../lib/analyse.js";
import { impact } from "../lib/impact.js";
import { rankCity } from "../lib/citymode.js";
import { deathsRange } from "../lib/range.js";
import { lineLength } from "../lib/geometry.js";
import { buildCsv } from "../lib/csv.js";
import { normRef, dropTwinCarriageways, boundaryRings, insideRings, clipWays, buildPaths, splitLine, aggregateDistrict } from "../lib/district.js";

const REL = 7902476; // OSM relation 7902476, Bengaluru (admin_level 7, wikidata Q1355)
const MAX_M = 18000;
const MAIN_HW = /^(trunk|primary|secondary)(_link)?$/;
const SCOPE = process.env.SCOPE === "all" ? "all" : "core";
// SPEED irc86 (default): untagged road -> IRC:86-2018 design speed of its class (data/speed-blr.json);
// municipal70: untagged road -> 70 km/h (run-1 rule); tagged: only roads with an OSM maxspeed tag are screened
// SPEED city: irc86 posted speeds plus city mode (RULE.md: village rule off, one site per school/hospital zone, risk-score rank).
const SPEED = ["municipal70", "tagged", "city"].includes(process.env.SPEED) ? process.env.SPEED : "irc86";
const CITY = SPEED === "city";
const speedRule = SPEED === "irc86" || CITY ? JSON.parse(fs.readFileSync(new URL("../data/speed-blr.json", import.meta.url), "utf8")) : null;
const ORR = /outer ring road/i;

const load = (f) => JSON.parse(fs.readFileSync(new URL(`../data/${f}`, import.meta.url)));
const rules = load("irc-rules.json"), cmf = load("cmf.json"), baseline = load("baseline.json");
const raw = JSON.parse(fs.readFileSync(process.env.OSM_JSON));
const osm = parseOsm(raw);
const rings = boundaryRings(JSON.parse(fs.readFileSync(process.env.BOUNDARY)), REL);
if (!rings.length) throw new Error("no boundary ring");

// group key: NH/SH ref when there is one, else the road name, else the OSM way id (unnamed bits stay separate)
const keyOf = (w) => normRef(w.tags.ref) || (ORR.test(w.tags.name || "") ? "Outer Ring Road" : null) || (w.tags.ref && w.tags.ref.trim()) || (w.tags.name && w.tags.name.trim()) || `way${w.id}`;
const inScope = (w) => SCOPE === "all" || normRef(w.tags.ref) || ORR.test(w.tags.name || "");
const mainAll = osm.roads.filter((r) => MAIN_HW.test(r.tags.highway) && inScope(r));
const kmOf = (ws) => ws.reduce((a, w) => a + lineLength(w.geom), 0) / 1000;
const links = mainAll.filter((r) => /_link$/.test(r.tags.highway));
const unclipped = mainAll.filter((r) => !links.includes(r));
const main = clipWays(unclipped, (p) => insideRings(p, rings));
const linkKm = kmOf(links), outsideKm = kmOf(unclipped) - kmOf(main);

const byKey = new Map();
for (const w of main) { const k = keyOf(w); if (!byKey.has(k)) byKey.set(k, []); byKey.get(k).push(w); }
const pad = 0.01;
const inBox = (pts, b) => pts.some((p) => p[0] >= b[0] && p[0] <= b[2] && p[1] >= b[1] && p[1] <= b[3]);
const pieces = [];
let droppedTwinKm = 0, shortKm = 0, backtrackCuts = 0, branchJoins = 0;
for (const [ref, ways] of [...byKey.entries()].sort()) {
  const kept = dropTwinCarriageways(ways);
  droppedTwinKm += kmOf(ways.filter((w) => !kept.includes(w)));
  let k = 0;
  const built = buildPaths(kept);
  backtrackCuts += built.cuts; branchJoins += built.joins;
  for (const line of built.paths) for (const part of splitLine(line, MAX_M)) {
    const lats = part.map((p) => p[0]), lons = part.map((p) => p[1]);
    const b = [Math.min(...lats) - pad, Math.min(...lons) - pad, Math.max(...lats) + pad, Math.max(...lons) + pad];
    const sub = { ...osm, roads: osm.roads.filter((r) => inBox(r.geom, b)), places: osm.places.filter((x) => inBox(x.pts, b)),
      schools: osm.schools.filter((x) => inBox(x.pts, b)), hospitals: osm.hospitals.filter((x) => inBox(x.pts, b)),
      residential: osm.residential.filter((x) => inBox(x.pts, b)), junctions: osm.junctions.filter((j) => inBox([j.pt], b)) };
    const res = analyse(part, sub, rules, { municipal: true, speedRule, taggedOnly: SPEED === "tagged", city: CITY });
    if (!res.ok) { shortKm += lineLength(part) / 1000; continue; }
    const im = impact(res.segments, cmf, baseline);
    pieces.push({ id: `${ref}-${++k}`, ref, kind: /^NH/.test(ref) ? "NH" : /^SH/.test(ref) ? "SH" : "other", length_m: res.length_m, terrain: res.terrain, segments: res.segments, impact: im, range: deathsRange(im.perSegment) });
  }
}
const agg = aggregateDistrict(pieces);
const { totals } = agg;
const segsOfPiece = new Map(pieces.map((p) => [p.id, p.segments]));
const sites = CITY ? rankCity(agg.sites, (s) => segsOfPiece.get(s.piece)) : agg.sites;
if (CITY) totals.sites = sites.length;
const sum = (a, f) => a.reduce((x, y) => x + f(y), 0);
const kmKind = (k) => +(sum(pieces.filter((p) => p.kind === k), (p) => p.length_m) / 1000).toFixed(1);
const allSegs = pieces.flatMap((p) => p.segments);
const segBy = (f) => { const o = {}; for (const g of allSegs) { const k = f(g); o[k] = (o[k] || 0) + 1; } return o; };
const r5 = (p) => [+p[0].toFixed(5), +p[1].toFixed(5)];
const midSeg = (s) => { const pc = pieces.find((p) => p.id === s.piece); return pc.segments[s.segments[Math.floor(s.segments.length / 2)]]; };
sites.forEach((s, i) => { const m = midSeg(s); s.site = i + 1; s.at = r5(m.mid); s.highway = m.highway; });
const tagged = allSegs.filter((g) => /maxspeed tag/.test(g.posted_source || ""));

const B = { crit: "r", warn: "a" };
const out = {
  city: "Bengaluru", state: "Karnataka", osm_relation: REL, scope: SCOPE, speed: SPEED,
  speed_rule: speedRule && { id: speedRule.id, source: speedRule.source, url: speedRule.url, by_highway: speedRule.by_highway, fallback_kmh: speedRule.fallback_kmh },
  source: "OpenStreetMap, Geofabrik southern-zone extract; (c) OpenStreetMap contributors, ODbL 1.0",
  osm_source: raw.source, built_utc: new Date().toISOString(),
  method: `${SCOPE === "core" ? "Outer Ring Road plus every trunk/primary/secondary way with an NH or SH ref" : "Every trunk/primary/secondary way"}, clipped to the Bengaluru boundary (OSM relation ${REL}), ramps (_link) left out, grouped by NH/SH ref, else road name, twin carriageways dropped, built into ordered paths, cut into pieces of at most 18 km, then the unchanged stretch method (lib/analyse.js with ${SPEED === "irc86" || CITY ? `untagged roads at the IRC:86-2018 design speed of their class${CITY ? "; city mode per RULE.md: village rule off, one site per school/hospital zone, sites ranked by the cited risk score" : ""}` : SPEED === "tagged" ? "only OSM-maxspeed-tagged roads screened" : "untagged roads at 70 km/h"}, lib/impact.js, lib/range.js).`,
  totals: { ...totals, tagged_segments: tagged.length, tagged_red: tagged.filter((g) => g.band === "crit").length, km_nh: kmKind("NH"), km_sh: kmKind("SH"), km_other: kmKind("other"), km: +totals.km.toFixed(1) },
  dropped: { twin_carriageway_km: +droppedTwinKm.toFixed(1), too_short_km: +shortKm.toFixed(2), link_km: +linkKm.toFixed(1), outside_boundary_km: +outsideKm.toFixed(1), backtrack_cuts: backtrackCuts, branch_joins: branchJoins },
  segments_by: { posted_source: segBy((g) => String(g.posted_source || "?").replace(/ on way \d+/, "")), posted_kmh: segBy((g) => g.posted_kmh), red_rule: segBy((g) => (g.band === "crit" ? g.ruleId : "not-red")),
    baseline: segBy((g) => (g.nh ? "nh" : g.sh ? "sh" : "rural")) },
  baseline: { nh: baseline.nh_deaths_per_km_year, sh: baseline.sh_deaths_per_km_year, rural: baseline.rural_deaths_per_km_year },
  pieces: pieces.map((p) => ({ id: p.id, ref: p.ref, km: +(p.length_m / 1000).toFixed(2),
    pts: [...p.segments.map((s) => r5(s.from)), r5(p.segments[p.segments.length - 1].to)], bands: p.segments.map((s) => B[s.band] || "g").join("") })),
  sites: sites.slice(0, 200).map((s) => ({ site: s.site, ref: s.ref, piece: s.piece, type: s.type, segments: s.segments, length_m: s.length_m, posted_kmh: s.posted_kmh, safe_kmh: s.safe_kmh,
    countermeasure: s.countermeasure && { id: s.countermeasure.id, name: s.countermeasure.name, cmf: s.countermeasure.cmf }, baseline_rate: s.baseline_rate,
    deaths_avoided: +s.deaths_avoided.toFixed(5), cost_inr: Math.round(s.cost_inr), at: s.at, highway: s.highway, ...(CITY ? { risk: +s.risk.toFixed(5), zone_parts: s.zone_parts || 1 } : {}) })),
};
const base = (SCOPE === "all" ? "city-bengaluru" : "city-bengaluru-core") + (SPEED === "irc86" ? "" : `-${SPEED}`);
// OUT_DIR: write a sensitivity run somewhere other than data/
const outDir = process.env.OUT_DIR ? new URL(`file://${path.resolve(process.env.OUT_DIR)}/`) : new URL("../data/", import.meta.url);
const outPath = new URL(`${base}.json`, outDir);
fs.writeFileSync(outPath, JSON.stringify(out));
fs.writeFileSync(new URL(`${base}-sites.csv`, outDir), buildCsv(sites, { columns: ["Road", "Lat", "Lon"], row: (s) => [s.ref, s.at[0], s.at[1]] }));
// every screened segment midpoint (random-site baseline for the backtest)
if (process.env.MIDS) fs.writeFileSync(process.env.MIDS, JSON.stringify(allSegs.map((g) => [...r5(g.mid), g.highway || "?"])));
console.log(JSON.stringify({ scope: SCOPE, totals: out.totals, dropped: out.dropped, segments_by: out.segments_by, bytes: fs.statSync(outPath).size }));
// SEGS: per-piece segment dump for run 4 windows ([lat, lon, highway, posted_kmh, safe_kmh] per 50 m segment, in path order)
if (process.env.SEGS) fs.writeFileSync(process.env.SEGS, JSON.stringify(pieces.map((p) => ({ id: p.id, ref: p.ref, segs: p.segments.map((g) => [...r5(g.mid), g.highway || "?", g.posted_kmh, g.safe_kmh]) }))));
