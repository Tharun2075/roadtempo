// Build data/district-kozhikode.json: screen every NH/SH way in Kozhikode district with the unchanged stretch method.
// Run: OSM_CACHE=<dir> node tools/build-district.mjs
import fs from "node:fs";
import { parseOsm } from "../lib/osm.js";
import { analyse } from "../lib/analyse.js";
import { impact } from "../lib/impact.js";
import { deathsRange } from "../lib/range.js";
import { lineLength } from "../lib/geometry.js";
import { normRef, dropTwinCarriageways, boundaryRings, insideRings, clipWays, buildPaths, splitLine, aggregateDistrict } from "../lib/district.js";

const AREA = 3602018249; // OSM relation 2018249, Kozhikode district (admin_level 5)
const MAX_M = 18000;
const MAIN_HW = /^(trunk|primary|secondary)(_link)?$/;
const ROAD_HW = "motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link";
const MAIN_Q = `[out:json][timeout:300];
area(${AREA})->.d;
way(area.d)["highway"~"^(trunk|primary|secondary)(_link)?$"]["ref"~"(^|;) *(NH|SH)",i]->.main;
.main out body geom qt;
way(around.main:120)["highway"~"^(${ROAD_HW})$"]->.near;
.near out body geom qt;
(node(around.main:350)["place"~"^(city|town|village|hamlet|suburb|neighbourhood)$"];
 node(around.main:250)["amenity"~"^(school|hospital)$"];
 way(around.main:250)["amenity"~"^(school|hospital)$"];
 way(around.main:300)["landuse"="residential"];);
out tags geom qt;`;
const STATS_Q = `[out:json][timeout:300];
area(${AREA})->.d;
way(area.d)["highway"~"^(${ROAD_HW}|track|service)$"]->.all;
for.all (t["highway"]) { make stat highway=_.val, n=count(ways), km=sum(length())/1000; out; }
way.all["ref"~"(^|;) *(NH|SH)",i]["highway"~"^(trunk|primary|secondary)(_link)?$"];
make stat highway="screened", n=count(ways), km=sum(length())/1000; out;`;

const cacheDir = process.env.OSM_CACHE || "/tmp";
const UA = "RoadTempo/0.1 (github.com/Tharun2075/roadtempo)";
async function overpass(name, q) {
  const cache = `${cacheDir}/${name}.json`;
  if (fs.existsSync(cache)) return JSON.parse(fs.readFileSync(cache));
  for (let t = 0; t < 4; t++) {
    try {
      const r = await fetch("https://overpass-api.de/api/interpreter", { method: "POST", headers: { "User-Agent": UA, "Content-Type": "application/x-www-form-urlencoded" }, body: "data=" + encodeURIComponent(q) });
      if (!r.ok) throw new Error("HTTP " + r.status);
      const json = await r.json();
      fs.writeFileSync(cache, JSON.stringify(json));
      return json;
    } catch (e) { console.error(name, "retry", t + 1, e.message); await new Promise((res) => setTimeout(res, 15000 * 2 ** t)); }
  }
  throw new Error(`Overpass failed for ${name}`);
}

const load = (f) => JSON.parse(fs.readFileSync(new URL(`../data/${f}`, import.meta.url)));
const rules = load("irc-rules.json"), cmf = load("cmf.json"), baseline = load("baseline.json");

const raw = await overpass("kozhikode-main", MAIN_Q);
const stats = await overpass("kozhikode-stats", STATS_Q);
// main ways come back twice (as .main and inside .near): one copy of each element
const seen = new Set();
const elements = raw.elements.filter((e) => { const k = e.type + e.id; if (seen.has(k)) return false; seen.add(k); return true; });
const osm = parseOsm({ elements });
const mainAll = osm.roads.filter((r) => MAIN_HW.test(r.tags.highway) && normRef(r.tags.ref));

// district boundary: outer ways of relation 2018249 from the OSM API (Overpass area queries can leak ways that cross the edge)
async function boundary() {
  const cache = `${cacheDir}/kozhikode-boundary-full.json`;
  if (!fs.existsSync(cache)) {
    const r = await fetch("https://api.openstreetmap.org/api/0.6/relation/2018249/full.json", { headers: { "User-Agent": UA } });
    if (!r.ok) throw new Error("boundary HTTP " + r.status);
    fs.writeFileSync(cache, await r.text());
  }
  return boundaryRings(JSON.parse(fs.readFileSync(cache)), 2018249);
}
const rings = await boundary();
if (!rings.length) throw new Error("no boundary ring");
const kmOf = (ws) => ws.reduce((a, w) => a + lineLength(w.geom), 0) / 1000;
// ramps (_link) are not the road itself: leave them out; clip the rest to the district polygon
const links = mainAll.filter((r) => /_link$/.test(r.tags.highway));
const unclipped = mainAll.filter((r) => !links.includes(r));
const main = clipWays(unclipped, (p) => insideRings(p, rings));
const linkKm = kmOf(links), outsideKm = kmOf(unclipped) - kmOf(main);
let backtrackCuts = 0, branchJoins = 0;

// group by ref, drop twin carriageways, chain, cut to 18 km
const byRef = new Map();
for (const w of main) { const k = normRef(w.tags.ref); if (!byRef.has(k)) byRef.set(k, []); byRef.get(k).push(w); }
const pad = 0.01;
const inBox = (pts, b) => pts.some((p) => p[0] >= b[0] && p[0] <= b[2] && p[1] >= b[1] && p[1] <= b[3]);
const pieces = [];
let droppedTwinKm = 0, shortKm = 0;
for (const [ref, ways] of [...byRef.entries()].sort()) {
  const kept = dropTwinCarriageways(ways);
  droppedTwinKm += ways.filter((w) => !kept.includes(w)).reduce((a, w) => a + lineLength(w.geom), 0) / 1000;
  let k = 0;
  const built = buildPaths(kept);
  backtrackCuts += built.cuts; branchJoins += built.joins;
  for (const line of built.paths) for (const part of splitLine(line, MAX_M)) {
    const lats = part.map((p) => p[0]), lons = part.map((p) => p[1]);
    const b = [Math.min(...lats) - pad, Math.min(...lons) - pad, Math.max(...lats) + pad, Math.max(...lons) + pad];
    // context near this piece only (same tagSegments radii, much faster than the whole district)
    const sub = { ...osm, roads: osm.roads.filter((r) => inBox(r.geom, b)), places: osm.places.filter((x) => inBox(x.pts, b)),
      schools: osm.schools.filter((x) => inBox(x.pts, b)), hospitals: osm.hospitals.filter((x) => inBox(x.pts, b)),
      residential: osm.residential.filter((x) => inBox(x.pts, b)), junctions: osm.junctions.filter((j) => inBox([j.pt], b)) };
    const res = analyse(part, sub, rules);
    if (!res.ok) { shortKm += lineLength(part) / 1000; continue; }
    const im = impact(res.segments, cmf, baseline);
    pieces.push({ id: `${ref}-${++k}`, ref, kind: ref.slice(0, 2), length_m: res.length_m, terrain: res.terrain, segments: res.segments, impact: im, range: deathsRange(im.perSegment) });
  }
}
const { totals, sites } = aggregateDistrict(pieces);

// roads in the district that this screen does not cover (Overpass length(), whole way length even where a way crosses the boundary)
const other = {};
let screenedWaysKm = 0;
for (const e of stats.elements) {
  if (e.tags.highway === "screened") screenedWaysKm = +e.tags.km;
  else other[e.tags.highway] = +(+e.tags.km).toFixed(1);
}
const allKm = Object.values(other).reduce((a, b) => a + b, 0);

// believe-check: NH 766 sites inside the ghat stretch box vs the bundled stretch, same impact() on its stored segments
const GHAT = [11.465, 75.94, 11.53, 76.035];
const inGhat = (q) => q[0] >= GHAT[0] && q[0] <= GHAT[2] && q[1] >= GHAT[1] && q[1] <= GHAT[3];
const ghatSites = sites.filter((s) => s.ref === "NH766" && inGhat(pieces.find((p) => p.id === s.piece).segments[s.segments[0]].mid));
const st = load("stretches.json").stretches.find((x) => x.id === "nh766-thamarassery-ghat");
const stIm = impact(st.segments, cmf, baseline);
const sum = (a, f) => a.reduce((x, y) => x + f(y), 0);
const check = {
  district_nh766_in_ghat_box: { sites: ghatSites.length, site_km: +(sum(ghatSites, (s) => s.length_m) / 1000).toFixed(2), deaths: +sum(ghatSites, (s) => s.deaths_avoided).toFixed(4), cost_inr: Math.round(sum(ghatSites, (s) => s.cost_inr)),
    nh766_km_in_box: +(sum(pieces.filter((p) => p.ref === "NH766"), (p) => sum(p.segments.filter((g) => inGhat(g.mid)), (g) => g.length_m)) / 1000).toFixed(2) },
  stretch_nh766_ghat: { km: +(st.length_m / 1000).toFixed(2), sites: stIm.perSegment.length, site_km: +(sum(stIm.perSegment, (s) => s.length_m) / 1000).toFixed(2), deaths: +stIm.totalDeathsAvoidedPerYear.toFixed(4), cost_inr: Math.round(stIm.totalCostINR), terrain: st.terrain },
};
console.error(JSON.stringify(check));

// diagnostics for the chaining (DIAG=<file>): per-ref red share, radius histogram, long sites, slowest curves
if (process.env.DIAG) {
  const refs = {};
  for (const p of pieces) {
    const r = (refs[p.ref] ||= { km: 0, segs: 0, red: 0 });
    r.km += p.length_m / 1000; r.segs += p.segments.length; r.red += p.segments.filter((g) => g.band === "crit").length;
  }
  for (const r of Object.values(refs)) { r.km = +r.km.toFixed(1); r.red_share = +(r.red / r.segs).toFixed(3); }
  const bins = [30, 60, 100, 200, 400, Infinity], hist = { "<30": 0, "30-60": 0, "60-100": 0, "100-200": 0, "200-400": 0, ">=400": 0, straight: 0 };
  const names = Object.keys(hist);
  for (const p of pieces) for (const g of p.segments) {
    if (g.radius_m == null || !isFinite(g.radius_m)) hist.straight++; else hist[names[bins.findIndex((b) => g.radius_m < b)]]++;
  }
  const at = (s) => { const pc = pieces.find((p) => p.id === s.piece); return pc.segments[s.segments[Math.floor(s.segments.length / 2)]].mid.map((x) => +x.toFixed(5)); };
  const long = [...sites].sort((a, b) => b.length_m - a.length_m);
  const curves = sites.filter((s) => s.type === "curve").sort((a, b) => a.safe_kmh - b.safe_kmh);
  const hairpinPieces = pieces.filter((p) => p.terrain === "hilly").map((p) => p.id);
  const allSegs = pieces.flatMap((p) => p.segments);
  const redBy = {};
  for (const g of allSegs) if (g.band === "crit") redBy[g.ruleId] = (redBy[g.ruleId] || 0) + 1;
  const ghatSegs = pieces.filter((p) => p.ref === "NH766").flatMap((p) => p.segments.filter((g) => inGhat(g.mid)));
  fs.writeFileSync(process.env.DIAG, JSON.stringify({
    totals: { km: +totals.km.toFixed(1), pieces: pieces.length, segments: totals.segments, red: totals.red, amber: totals.amber, green: totals.green,
      red_share: +(totals.red / totals.segments).toFixed(3), sites: totals.sites, deaths: +totals.deaths_avoided_per_year.toFixed(3), curves: totals.curves },
    per_ref: refs, red_by_rule: redBy, radius_hist: hist,
    ghat_red_share: { district_nh766: +(ghatSegs.filter((g) => g.band === "crit").length / ghatSegs.length).toFixed(3), stretch: +(st.segments.filter((g) => g.band === "crit").length / st.segments.length).toFixed(3) }, hairpin_segments: allSegs.filter((g) => g.hairpin).length, hilly_pieces: hairpinPieces,
    sites_over_1km: sites.filter((s) => s.length_m > 1000).length, sites_over_2km: sites.filter((s) => s.length_m > 2000).length,
    longest10: long.slice(0, 10).map((s) => ({ ref: s.ref, piece: s.piece, type: s.type, length_m: s.length_m, safe_kmh: s.safe_kmh, at: at(s) })),
    slowest_curves10: curves.slice(0, 10).map((s) => {
      const pc = pieces.find((p) => p.id === s.piece), g = s.segments.map((i) => pc.segments[i]).sort((a, b) => a.safe_kmh - b.safe_kmh)[0];
      return { ref: s.ref, piece: s.piece, length_m: s.length_m, safe_kmh: s.safe_kmh, at: at(s), min_at: g.mid.map((x) => +x.toFixed(5)), min_radius_m: g.radius_m, reason: g.reason };
    }),
    check,
  }, null, 1));
}

const r5 = (p) => [+p[0].toFixed(5), +p[1].toFixed(5)];
const B = { crit: "r", warn: "a" };
const out = {
  district: "Kozhikode", state: "Kerala", osm_relation: 2018249,
  source: "OpenStreetMap via Overpass API; (c) OpenStreetMap contributors, ODbL 1.0",
  osm_base: raw.osm3s && raw.osm3s.timestamp_osm_base, built_utc: new Date().toISOString(),
  method: "Every trunk/primary/secondary way with an NH or SH ref, clipped to the district boundary (OSM relation 2018249), ramps (_link) and roundabouts left out, twin carriageways dropped, then built per ref into ordered paths (no node used twice, split at branch points unless the road goes straight on within 45 deg, cut where the heading reverses by more than 150 deg within 30 m unless OSM tags a hairpin; no routing), cut into pieces of at most 18 km, then the unchanged stretch method (lib/analyse.js, lib/impact.js, lib/range.js).",
  totals: { ...totals, km_nh: +totals.km_nh.toFixed(1), km_sh: +totals.km_sh.toFixed(1), km: +totals.km.toFixed(1) },
  dropped: { twin_carriageway_km: +droppedTwinKm.toFixed(1), too_short_km: +shortKm.toFixed(2), link_km: +linkKm.toFixed(1), outside_boundary_km: +outsideKm.toFixed(1), backtrack_cuts: backtrackCuts, branch_joins: branchJoins },
  roads: { by_class_km: other, all_km: +allKm.toFixed(1), screened_ways_km: +screenedWaysKm.toFixed(1), not_screened_km: +(allKm - screenedWaysKm).toFixed(1) },
  believe_check: check,
  baseline: { nh: baseline.nh_deaths_per_km_year, sh: baseline.sh_deaths_per_km_year },
  // map: per piece the segment start points (+ last end) and one band letter per segment (r red, a amber, g green)
  pieces: pieces.map((p) => ({ id: p.id, ref: p.ref, km: +(p.length_m / 1000).toFixed(2), terrain: p.terrain,
    pts: [...p.segments.map((s) => r5(s.from)), r5(p.segments[p.segments.length - 1].to)], bands: p.segments.map((s) => B[s.band] || "g").join("") })),
  sites: sites.slice(0, 50).map((s, i) => {
    const pc = pieces.find((p) => p.id === s.piece);
    const mid = pc.segments[s.segments[Math.floor(s.segments.length / 2)]].mid;
    return { site: i + 1, ref: s.ref, piece: s.piece, type: s.type, segments: s.segments, length_m: s.length_m, posted_kmh: s.posted_kmh, safe_kmh: s.safe_kmh,
      countermeasure: s.countermeasure && { id: s.countermeasure.id, name: s.countermeasure.name, cmf: s.countermeasure.cmf }, baseline_rate: s.baseline_rate,
      deaths_avoided: +s.deaths_avoided.toFixed(5), cost_inr: Math.round(s.cost_inr), at: r5(mid) };
  }),
};
const outPath = new URL("../data/district-kozhikode.json", import.meta.url);
fs.writeFileSync(outPath, JSON.stringify(out));
console.log(JSON.stringify({ totals: out.totals, dropped: out.dropped, roads: out.roads, bytes: fs.statSync(outPath).size }));
