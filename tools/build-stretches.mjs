// Build data/stretches.json from live OSM (Overpass). Run: node tools/build-stretches.mjs [id ...]
import fs from "node:fs";
import { fetchOverpass, parseOsm, routeThrough } from "../lib/osm.js";
import { analyse, slimSegment } from "../lib/analyse.js";
import { lineLength, haversine } from "../lib/geometry.js";

const DEFS = [
  { id: "nh766-thamarassery-ghat", name: "NH 766 Thamarassery ghat (Engapuzha to Lakkidi)", road_ref: "NH766", state: "Kerala", bbox: [11.465, 75.94, 11.53, 76.035], ref: /NH766/, wp: [[11.4845, 75.9605], [11.5155, 76.0215]], posted_kmh: 60, terrain: "hilly" },
  { id: "nh48-khambatki-ghat", name: "NH 48 Khambatki ghat (Satara side)", road_ref: "NH48", state: "Maharashtra", bbox: [18.04, 73.88, 18.13, 74.03], ref: /(^|;)\s*NH\s?48\s*(;|$)/, highway: /^(trunk|primary)(_link)?$/, strict: true, wp: "extremes-lat", posted_kmh: 80, terrain: "hilly" },
  { id: "nh181-coonoor-ghat", name: "NH 181 Coonoor ghat (Kallar to Coonoor)", road_ref: "NH181", state: "Tamil Nadu", bbox: [11.30, 76.78, 11.37, 76.94], ref: /NH181|NH67/, wp: [[11.322, 76.912], [11.352, 76.797]], posted_kmh: 60, terrain: "hilly" },
  { id: "nh716g-pulivendula-villages", name: "NH 716G village stretch near Pulivendula", road_ref: "NH716G", state: "Andhra Pradesh", bbox: [14.33, 78.10, 14.50, 78.35], ref: /NH716G/, wp: "extremes-lon", posted_kmh: 80, terrain: "plain" },
  { id: "nh66-kashedi-ghat", name: "NH 66 Kashedi ghat (Konkan)", road_ref: "NH66", state: "Maharashtra", bbox: [17.84, 73.36, 17.99, 73.50], ref: /NH66/, wp: "extremes-lat", posted_kmh: 60, component: true, terrain: "hilly" },
];
const MAX_M = 18000;
const rules = JSON.parse(fs.readFileSync(new URL("../data/irc-rules.json", import.meta.url)));
const outPath = new URL("../data/stretches.json", import.meta.url);
const prev = fs.existsSync(outPath) ? JSON.parse(fs.readFileSync(outPath)) : { stretches: [] };
const want = process.argv.slice(2);
const cacheDir = process.env.OSM_CACHE || "/tmp";
const fetchFn = (u, o) => fetch(u, { ...o, headers: { ...o.headers, "User-Agent": "RoadTempo/0.1 (github.com/Tharun2075/roadtempo)" } });

for (const d of DEFS) {
  if (want.length && !want.includes(d.id)) continue;
  const cache = `${cacheDir}/osm-${d.id}.json`;
  let json;
  if (fs.existsSync(cache)) json = JSON.parse(fs.readFileSync(cache));
  else {
    for (let t = 0; t < 4 && !json; t++) {
      try { json = await fetchOverpass(d.bbox, { fetchFn, timeoutMs: 90000 }); }
      catch (e) { console.error(d.id, "retry", e.message); await new Promise((r) => setTimeout(r, 15000)); }
    }
    if (!json) continue;
    fs.writeFileSync(cache, JSON.stringify(json));
  }
  const osm = parseOsm(json);
  // strict stretches route only on ways with the NH ref and a trunk/primary class, with no fallback to other roads
  const allow = (w) => d.ref.test(w.tags.ref || "") && (!d.highway || d.highway.test(w.tags.highway || ""));
  let wps = d.wp;
  if (typeof wps === "string") {
    // largest connected component of the ref-matching ways, so both ends lie on one piece of road
    const refRoads = osm.roads.filter(allow);
    const parent = new Map(); const find = (x) => { while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x))); x = parent.get(x); } return x; };
    for (const r of refRoads) for (const n of r.nodes) if (!parent.has(n)) parent.set(n, n);
    for (const r of refRoads) for (let i = 1; i < r.nodes.length; i++) parent.set(find(r.nodes[i]), find(r.nodes[0]));
    const size = new Map(); for (const r of refRoads) { const c = find(r.nodes[0]); size.set(c, (size.get(c) || 0) + r.nodes.length); }
    const bigC = [...size.entries()].sort((a, b) => b[1] - a[1])[0][0];
    const pts = refRoads.filter((r) => !d.component || find(r.nodes[0]) === bigC).flatMap((r) => r.geom);
    const k = wps === "extremes-lat" ? 0 : 1;
    pts.sort((a, b) => a[k] - b[k]);
    wps = [pts[0], pts[pts.length - 1]];
  }
  let variants = [wps, [...wps].reverse()].map((w) => routeThrough(osm, w, allow, { maxSnap: 3000 })).filter(Boolean);
  if (!variants.length && !d.strict) variants = [wps, [...wps].reverse()].map((w) => routeThrough(osm, w, null, { maxSnap: 3000 })).filter(Boolean);
  if (!variants.length) { console.error(d.id, "NO ROUTE"); continue; }
  // the longer of the two directions follows the ghat where one direction uses a tunnel or bypass
  variants.sort((a, b) => lineLength(b.coords) - lineLength(a.coords));
  let { coords, wayIds } = variants[0];
  if (variants[0].coords[0] !== undefined && d.wp !== wps && haversine(coords[0], wps[0]) > haversine(coords[0], wps[1])) {/* direction note only */}
  // trim to MAX_M
  let acc = 0, cut = coords.length;
  for (let i = 1; i < coords.length; i++) { acc += haversine(coords[i - 1], coords[i]); if (acc > MAX_M) { cut = i; break; } }
  coords = coords.slice(0, cut);
  const res = analyse(coords, osm, rules, { terrain: d.terrain });
  const segs = res.segments;
  const stats = { km: (res.length_m / 1000).toFixed(1), segs: segs.length, hairpins: segs.filter((s) => s.hairpin).length, minR: Math.min(...segs.map((s) => s.radius_m || 1e9)), red: segs.filter((s) => s.band === "crit").length, amber: segs.filter((s) => s.band === "warn").length, village: segs.filter((s) => s.village).length, school: segs.filter((s) => s.school).length, junction: segs.filter((s) => s.junction).length, posted_osm: segs.filter((s) => s.posted_source.startsWith("OSM")).length };
  stats.nh_share = +(segs.filter((s) => s.nh).length / segs.length).toFixed(2);
  console.log(d.id, JSON.stringify(stats), "ways", wayIds.length);
  const entry = {
    id: d.id, name: d.name, road_ref: d.road_ref, state: d.state, terrain: res.terrain,
    source: `OpenStreetMap ways ${wayIds.join(",")} via Overpass API, fetched ${new Date().toISOString().slice(0, 10)}`,
    osm_way_ids: wayIds, fetched_utc: new Date().toISOString(), osm_base: json.osm3s && json.osm3s.timestamp_osm_base,
    posted_kmh: 70, posted_note: "where OSM has no maxspeed tag the legal limit for cars is assumed (70 km/h other roads, 100 km/h 4-lane divided; MoRTH S.O. 1522(E), 2018)",
    length_m: res.length_m, coords: coords.map((p) => [+p[0].toFixed(6), +p[1].toFixed(6)]), segments: segs.map(slimSegment),
  };
  const i = prev.stretches.findIndex((s) => s.id === d.id);
  if (i >= 0) prev.stretches[i] = entry; else prev.stretches.push(entry);
}
prev.stretches.sort((a, b) => DEFS.findIndex((d) => d.id === a.id) - DEFS.findIndex((d) => d.id === b.id));
prev.note = "Bundled fallback stretches. Geometry and tags (c) OpenStreetMap contributors, ODbL 1.0. Segments precomputed with lib/analyse.js; the app recomputes them on load with the current data tables.";
fs.writeFileSync(outPath, JSON.stringify(prev));
console.log("wrote", prev.stretches.length, "stretches");
