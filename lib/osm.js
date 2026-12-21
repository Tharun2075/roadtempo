// RoadTempo OpenStreetMap access: Overpass query, road graph routing, roadside context.
// Data (c) OpenStreetMap contributors, ODbL. Code MIT, see LICENSE.
import { haversine, pointSegDist } from "./geometry.js";

export const OVERPASS_ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
];
const ROAD_RE = "^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link)$";
const ROAD = new RegExp(ROAD_RE);

export function buildQuery([s, w, n, e]) {
  const bb = `${s.toFixed(5)},${w.toFixed(5)},${n.toFixed(5)},${e.toFixed(5)}`;
  return `[out:json][timeout:12];
way["highway"~"${ROAD_RE}"](${bb});
out body geom qt;
(node["place"~"^(village|hamlet|town|suburb|neighbourhood|isolated_dwelling)$"](${bb});
 node["amenity"~"^(school|hospital)$"](${bb});
 way["amenity"~"^(school|hospital)$"](${bb});
 way["landuse"="residential"](${bb}););
out tags geom qt;`;
}

/** bbox [s,w,n,e] of a line, padded by pad degrees (~0.004 deg = 450 m). */
export function bboxOf(line, pad = 0.004) {
  let s = 90, w = 180, n = -90, e = -180;
  for (const [la, lo] of line) { s = Math.min(s, la); n = Math.max(n, la); w = Math.min(w, lo); e = Math.max(e, lo); }
  return [s - pad, w - pad, n + pad, e + pad];
}

/**
 * POST the query to every endpoint at once and take the first valid JSON answer (mirrors fail often).
 * Throws when none answers with elements before timeoutMs.
 */
export async function fetchOverpass(bbox, { fetchFn = globalThis.fetch, timeoutMs = 15000, endpoints = OVERPASS_ENDPOINTS } = {}) {
  const ctl = typeof AbortController !== "undefined" ? new AbortController() : null;
  const body = "data=" + encodeURIComponent(buildQuery(bbox));
  const one = async (url) => {
    const res = await fetchFn(url, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body,
      signal: ctl ? ctl.signal : undefined,
    });
    if (!res.ok) throw new Error(`Overpass HTTP ${res.status}`);
    const text = await res.text();
    let json;
    try { json = JSON.parse(text); } catch { throw new Error("Overpass mirror answered with an error page"); }
    if (!json || !Array.isArray(json.elements)) throw new Error("Overpass answer had no elements");
    if (json.remark && /error|timed out/i.test(json.remark) && json.elements.length === 0) throw new Error("Overpass: " + json.remark);
    return json;
  };
  let timer;
  const timeout = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error(`no Overpass answer within ${Math.round(timeoutMs / 1000)} s`)), timeoutMs); });
  try {
    return await Promise.race([
      Promise.any(endpoints.map(one)).catch((agg) => { throw (agg.errors && agg.errors[0]) || agg; }),
      timeout,
    ]);
  } finally {
    clearTimeout(timer);
    if (ctl) ctl.abort();
  }
}

/**
 * Second source when every Overpass mirror fails: the main OpenStreetMap API map call for small boxes
 * (it returns everything in the box, so it is only used up to MAX_API_AREA square degrees).
 * The answer is converted to the same shape as an Overpass "out geom" answer.
 */
export const MAX_API_AREA = 0.004; // about 6 x 7 km in India
export async function fetchOsmApi([s, w, n, e], { fetchFn = globalThis.fetch, timeoutMs = 8000 } = {}) {
  if ((n - s) * (e - w) > MAX_API_AREA) throw new Error("area too large for the OpenStreetMap API fallback");
  const ctl = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = setTimeout(() => ctl && ctl.abort(), timeoutMs);
  try {
    const url = `https://api.openstreetmap.org/api/0.6/map.json?bbox=${w.toFixed(5)},${s.toFixed(5)},${e.toFixed(5)},${n.toFixed(5)}`;
    const res = await fetchFn(url, { signal: ctl ? ctl.signal : undefined, headers: { Accept: "application/json" } });
    if (!res.ok) throw new Error(`OpenStreetMap API HTTP ${res.status}`);
    return osmApiToOverpass(await res.json());
  } finally {
    clearTimeout(timer);
  }
}

export function osmApiToOverpass(json) {
  const nodes = new Map();
  for (const el of json.elements || []) if (el.type === "node") nodes.set(el.id, el);
  const out = [];
  for (const el of json.elements || []) {
    const t = el.tags || {};
    if (el.type === "node" && (t.place || t.amenity === "school" || t.amenity === "hospital")) out.push(el);
    if (el.type === "way" && (t.highway || t.landuse === "residential" || t.amenity === "school" || t.amenity === "hospital")) {
      const geometry = el.nodes.map((id) => nodes.get(id)).filter(Boolean).map((nd) => ({ lat: nd.lat, lon: nd.lon }));
      if (geometry.length !== el.nodes.length) continue; // way runs out of the box: skip partial geometry
      out.push({ type: "way", id: el.id, tags: t, nodes: el.nodes, geometry });
    }
  }
  return { elements: out, osm3s: { timestamp_osm_base: json.timestamp || null }, source: "OpenStreetMap API" };
}

/** Split an Overpass answer into roads, places, schools, residential areas and a node graph. */
export function parseOsm(json) {
  const roads = [], places = [], schools = [], hospitals = [], residential = [];
  for (const el of json.elements || []) {
    const t = el.tags || {};
    if (el.type === "way" && t.highway && ROAD.test(t.highway) && el.geometry && el.nodes) {
      roads.push({ id: el.id, tags: t, nodes: el.nodes, geom: el.geometry.map((g) => [g.lat, g.lon]) });
    } else if (t.place && el.type === "node") {
      places.push({ kind: t.place, name: t.name || t.place, pts: [[el.lat, el.lon]] });
    } else if (t.amenity === "school" || t.amenity === "hospital") {
      const pts = el.type === "node" ? [[el.lat, el.lon]] : (el.geometry || []).map((g) => [g.lat, g.lon]);
      if (pts.length) (t.amenity === "school" ? schools : hospitals).push({ name: t.name || t.amenity, pts });
    } else if (t.landuse === "residential" && el.geometry) {
      residential.push({ name: t.name || "residential area", pts: el.geometry.map((g) => [g.lat, g.lon]) });
    }
  }
  // node graph
  const coord = new Map();
  const nbrs = new Map(); // undirected neighbour sets, for junction degree
  const edges = new Map(); // directed edges for routing: id -> [{to, w, way}]
  const addEdge = (a, b, w, way) => { if (!edges.has(a)) edges.set(a, []); edges.get(a).push({ to: b, w, way }); };
  for (const r of roads) {
    const ow = r.tags.oneway === "yes" || r.tags.oneway === "1" || r.tags.highway === "motorway" || r.tags.junction === "roundabout" ? 1 : r.tags.oneway === "-1" ? -1 : 0;
    for (let i = 0; i < r.nodes.length; i++) {
      coord.set(r.nodes[i], r.geom[i]);
      if (i === 0) continue;
      const a = r.nodes[i - 1], b = r.nodes[i];
      if (!nbrs.has(a)) nbrs.set(a, new Set());
      if (!nbrs.has(b)) nbrs.set(b, new Set());
      nbrs.get(a).add(b); nbrs.get(b).add(a);
      const w = haversine(r.geom[i - 1], r.geom[i]);
      if (ow >= 0) addEdge(a, b, w, r);
      if (ow <= 0) addEdge(b, a, w, r);
    }
  }
  const junctions = [];
  for (const [id, set] of nbrs) if (set.size >= 3) junctions.push({ id, pt: coord.get(id) });
  return { roads, places, schools, hospitals, residential, coord, edges, junctions };
}

// Road class weights: snapping and routing prefer main roads over side streets.
const CLASS_W = { motorway: 1, trunk: 1, primary: 1, secondary: 1.3, tertiary: 1.8 };
const classW = (way) => CLASS_W[String(way?.tags?.highway || "").replace(/_link$/, "")] || 3;
function bestWayAt(osm, id) {
  let best = null;
  for (const e of osm.edges.get(id) || []) if (!best || classW(e.way) < classW(best)) best = e.way;
  return best;
}

/**
 * Snap a click to a road node. Score = distance x class weight (trunk/primary 1 ... residential 3),
 * x 0.7 when the road carries the same ref as the previous click's road, so a click near a
 * national highway snaps to the highway, not to a side street that happens to be a few metres closer.
 */
function nearestNode(osm, p, filter, prevRef = null) {
  let best = null, bs = Infinity, bd = Infinity;
  for (const [id, c] of osm.coord) {
    if (!osm.edges.has(id)) continue;
    if (filter && !filter(id)) continue;
    const d = haversine(p, c);
    if (d > 3 * Math.min(bd, 500) + 30) continue;
    const w = bestWayAt(osm, id);
    let sc = (d + 5) * classW(w);
    if (prevRef && w?.tags?.ref && w.tags.ref === prevRef) sc *= 0.7;
    if (sc < bs) { bs = sc; bd = Math.min(bd, d); best = { id, dist: d, ref: w?.tags?.ref || null }; }
  }
  return best || { id: null, dist: Infinity, ref: null };
}

/** Remove out-and-back spurs: whenever a node is visited again, cut the loop back to its first visit. */
export function dropSpurs(ids) {
  const out = []; const at = new Map();
  for (const id of ids) {
    if (at.has(id)) {
      const j = at.get(id);
      for (const r of out.splice(j + 1)) at.delete(r);
      continue;
    }
    at.set(id, out.length); out.push(id);
  }
  return out;
}

function dijkstra(osm, src, dst, allowWay) {
  const dist = new Map([[src, 0]]);
  const prev = new Map();
  const heap = [[0, src]];
  const push = (x) => { heap.push(x); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
  const pop = () => { const top = heap[0]; const last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
  while (heap.length) {
    const [d, u] = pop();
    if (u === dst) break;
    if (d > (dist.get(u) ?? Infinity)) continue;
    for (const e of osm.edges.get(u) || []) {
      if (allowWay && !allowWay(e.way)) continue;
      const nd = d + e.w * classW(e.way);
      if (nd < (dist.get(e.to) ?? Infinity)) { dist.set(e.to, nd); prev.set(e.to, { from: u, way: e.way }); push([nd, e.to]); }
    }
  }
  if (!dist.has(dst)) return null;
  const path = [dst]; const ways = [];
  let c = dst;
  while (c !== src) { const p = prev.get(c); ways.push(p.way); c = p.from; path.push(c); }
  path.reverse(); ways.reverse();
  return { path, ways };
}

/**
 * Follow OSM roads through the given waypoints. Returns {coords, wayIds, snapped_m} or null.
 * allowWay(way) can restrict routing (e.g. to ways whose ref is NH766).
 */
export function routeThrough(osm, waypoints, allowWay, { maxSnap = 500 } = {}) {
  const filter = allowWay ? (id) => (osm.edges.get(id) || []).some((e) => allowWay(e.way)) : null;
  const snaps = [];
  for (const p of waypoints) snaps.push(nearestNode(osm, p, filter, snaps.length ? snaps[snaps.length - 1].ref : null));
  if (snaps.some((s) => s.id == null || s.dist > maxSnap)) return null;
  let ids = []; const wayIds = new Set(); let worstSnap = 0;
  for (let k = 1; k < snaps.length; k++) {
    if (snaps[k].id === snaps[k - 1].id) continue;
    const r = dijkstra(osm, snaps[k - 1].id, snaps[k].id, allowWay);
    if (!r) return null;
    r.path.forEach((id, j) => { if (ids.length && j === 0) return; ids.push(id); });
    r.ways.forEach((w) => wayIds.add(w.id));
  }
  ids = dropSpurs(ids);
  const coords = ids.map((id) => osm.coord.get(id));
  for (const s of snaps) worstSnap = Math.max(worstSnap, s.dist);
  if (coords.length < 2) return null;
  return { coords, wayIds: [...wayIds], snapped_m: Math.round(worstSnap) };
}

/** Simple grid index so context lookups stay fast on 20 km stretches. */
function grid(items, cell = 0.005) {
  const g = new Map();
  const key = (la, lo) => `${Math.floor(la / cell)}:${Math.floor(lo / cell)}`;
  items.forEach((it, idx) => {
    const seen = new Set();
    for (const p of it.pts) { const k = key(p[0], p[1]); if (!seen.has(k)) { seen.add(k); if (!g.has(k)) g.set(k, []); g.get(k).push(idx); } }
  });
  return {
    near(p, radiusM) {
      const r = Math.ceil(radiusM / 111000 / cell) + 1; const out = new Set();
      const cy = Math.floor(p[0] / cell), cx = Math.floor(p[1] / cell);
      for (let y = cy - r; y <= cy + r; y++) for (let x = cx - r; x <= cx + r; x++) for (const i of g.get(`${y}:${x}`) || []) out.add(i);
      return [...out].map((i) => items[i]);
    },
  };
}

function pointInPoly(p, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [yi, xi] = poly[i], [yj, xj] = poly[j];
    if ((yi > p[0]) !== (yj > p[0]) && p[1] < ((xj - xi) * (p[0] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function parseMaxspeed(v) {
  if (v == null) return null;
  const m = String(v).match(/(\d+(\.\d+)?)\s*(mph)?/);
  if (!m) return null;
  const n = parseFloat(m[1]);
  return m[3] ? Math.round(n * 1.609) : n;
}

/**
 * Tag each segment with roadside context from OSM:
 *  village: place=village/hamlet/town/... within villageR m of the segment midpoint, or midpoint inside landuse=residential
 *  school: amenity=school within schoolR m; junction: a road node with 3+ neighbours within junctionR m of the segment
 *  posted_kmh: maxspeed of the nearest OSM road within 30 m (else the default), nh: nearest road ref starts with NH or is trunk
 */
export function tagSegments(segments, osm, { villageR = 300, schoolR = 200, hospitalR = 200, junctionR = 20, defaultPosted = 70, defaultPostedDivided = 100, defaultNote = "",
  speedRule = null, taggedOnly = false } = {}) {
  const places = grid(osm ? osm.places : []);
  const schools = grid(osm ? osm.schools : []);
  const hospitals = grid(osm ? osm.hospitals || [] : []);
  const res = grid(osm ? osm.residential : []);
  const juncs = grid(osm ? osm.junctions.map((j) => ({ ...j, pts: [j.pt] })) : []);
  const roads = grid(osm ? osm.roads.map((r) => ({ ...r, pts: r.geom })) : []);
  const near = (idx, p, R) => idx.near(p, R).find((it) => it.pts.some((q) => haversine(p, q) <= R));
  for (const s of segments) {
    const v = near(places, s.mid, villageR);
    const r = !v && res.near(s.mid, 2000).find((it) => it.pts.length > 3 && pointInPoly(s.mid, it.pts));
    s.village = !!(v || r);
    s.village_name = v ? v.name : r ? r.name : null;
    const sc = near(schools, s.mid, schoolR);
    s.school = !!sc; s.school_name = sc ? sc.name : null; s.school_zone = sc ? sc.pts[0].join(",") : null;
    const ho = near(hospitals, s.mid, hospitalR);
    s.hospital = !!ho; s.hospital_name = ho ? ho.name : null; s.hospital_zone = ho ? ho.pts[0].join(",") : null;
    s.junction_ids = juncs.near(s.mid, junctionR + 60).filter((j) => pointSegDist(j.pt, s.from, s.to) <= junctionR).map((j) => j.id);
    s.junction = s.junction_ids.length > 0;
    // nearest road for posted speed and class
    let best = null, bd = 30;
    for (const rd of roads.near(s.mid, 60)) {
      for (let i = 1; i < rd.geom.length; i++) {
        const d = pointSegDist(s.mid, rd.geom[i - 1], rd.geom[i]);
        if (d < bd) { bd = d; best = rd; }
      }
    }
    const ms = best ? parseMaxspeed(best.tags.maxspeed) : null;
    const divided = best && best.tags.oneway === "yes" && /^(trunk|motorway|primary)$/.test(best.tags.highway);
    s.highway = best ? String(best.tags.highway || "").replace(/_link$/, "") : null;
    // speedRule (data/speed-blr.json): untagged road -> design speed of its class; taggedOnly: untagged roads are not screened
    const cls = speedRule && speedRule.by_highway && speedRule.by_highway[s.highway];
    const dflt = taggedOnly ? NaN : speedRule ? (cls ? cls.kmh : speedRule.fallback_kmh) : divided ? defaultPostedDivided : defaultPosted;
    s.posted_kmh = ms || dflt;
    s.posted_source = ms ? `OSM maxspeed tag on way ${best.id}`
      : taggedOnly ? "no maxspeed in OSM: not screened (tagged-only)"
      : speedRule ? `no maxspeed in OSM: ${cls ? cls.irc_class : "fallback"} design speed ${dflt} km/h (${speedRule.id})`
      : `no maxspeed in OSM: legal limit for cars ${dflt} km/h assumed${defaultNote ? " (" + defaultNote + ")" : ""}`;
    s.way_id = best ? best.id : null;
    s.road_ref = best ? best.tags.ref || best.tags.name || best.tags.highway : null;
    s.nh = best ? /^NH/i.test(best.tags.ref || "") || best.tags.highway === "trunk" || best.tags.highway === "motorway" : false;
    s.sh = !s.nh && !!best && /^SH/i.test(best.tags.ref || "");
  }
  return segments;
}
