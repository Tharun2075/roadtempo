import test from "node:test";
import assert from "node:assert/strict";
import { analyse } from "../lib/analyse.js";
import fs from "node:fs";
import { buildQuery, bboxOf, osmApiToOverpass, parseOsm, routeThrough, dropSpurs, parseMaxspeed, tagSegments, fetchOverpass, MAX_API_AREA, fetchOsmApi } from "../lib/osm.js";

const way = (id, nodes, pts, tags) => ({ type: "way", id, nodes, geometry: pts.map(([a, b]) => ({ lat: a, lon: b })), tags });
const L = (i) => 12 + i * 0.001; // ~111 m per step north

for (const [v, kmh] of [["50", 50], ["30 mph", 48], ["60 mph", 97], ["40.5", 40.5], [" 80 ", 80], [null, null], [undefined, null], ["none", null], ["walk", null], ["", null]]) {
  test(`parseMaxspeed(${JSON.stringify(v)}) = ${kmh}`, () => assert.equal(parseMaxspeed(v), kmh));
}
// 30 mph x 1.609 = 48.27 -> 48 ; 60 x 1.609 = 96.54 -> 97

for (const [ids, want] of [[[], []], [[1], [1]], [[1, 2, 3, 2, 4], [1, 2, 4]], [[1, 2, 1], [1]], [[1, 2, 3, 4, 3, 2, 5], [1, 2, 5]], [[7, 7], [7]], [[1, 2, 3, 4, 2, 5, 3], [1, 2, 5, 3]]]) {
  test(`dropSpurs(${JSON.stringify(ids)})`, () => assert.deepEqual(dropSpurs(ids), want));
}

test("bboxOf pads a line by the given degrees", () => {
  const b = bboxOf([[12, 77], [12.01, 77.02]], 0.01);
  assert.deepEqual(b.map((x) => +x.toFixed(5)), [11.99, 76.99, 12.02, 77.03]);
});
test("bboxOf default pad is 0.004 degrees", () => {
  const b = bboxOf([[10, 70]]);
  assert.ok(Math.abs(b[0] - 9.996) < 1e-9 && Math.abs(b[3] - 70.004) < 1e-9);
});
test("buildQuery writes the box as south,west,north,east to 5 places and asks for geometry", () => {
  const q = buildQuery([12.1, 77.2, 12.3, 77.4]);
  assert.ok(q.includes("(12.10000,77.20000,12.30000,77.40000)"));
  assert.match(q, /\[out:json\]/);
  assert.match(q, /out body geom/);
  assert.match(q, /school\|hospital/);
});

test("parseOsm sorts elements into roads, places, schools, hospitals, residential", () => {
  const o = parseOsm({ elements: [
    way(1, [1, 2], [[L(0), 77], [L(1), 77]], { highway: "primary" }),
    { type: "node", id: 9, lat: 12.0, lon: 77.0, tags: { place: "village", name: "Kodi" } },
    { type: "node", id: 10, lat: 12.0, lon: 77.0, tags: { amenity: "school" } },
    way(11, [], [[12, 77], [12.001, 77], [12.001, 77.001], [12, 77.001]], { amenity: "hospital", name: "PHC" }),
    way(12, [], [[12, 77], [12.001, 77], [12.001, 77.001], [12, 77.001]], { landuse: "residential" }),
  ] });
  assert.equal(o.roads.length, 1);
  assert.deepEqual([o.places.length, o.schools.length, o.hospitals.length, o.residential.length], [1, 1, 1, 1]);
  assert.equal(o.places[0].name, "Kodi");
  assert.equal(o.schools[0].name, "school"); // unnamed falls back to the kind
  assert.equal(o.residential[0].name, "residential area");
});
test("parseOsm ignores footways and ways without geometry or nodes", () => {
  const o = parseOsm({ elements: [
    way(1, [1, 2], [[L(0), 77], [L(1), 77]], { highway: "footway" }),
    { type: "way", id: 2, tags: { highway: "primary" } },
    { type: "way", id: 3, nodes: [1, 2], tags: { highway: "primary" } },
  ] });
  assert.equal(o.roads.length, 0);
});
test("parseOsm on an empty answer is empty, not a crash", () => {
  for (const j of [{}, { elements: [] }]) { const o = parseOsm(j); assert.equal(o.roads.length, 0); assert.equal(o.junctions.length, 0); }
});
test("junction = a node with 3 or more distinct neighbours; a plain through-node is not", () => {
  const o = parseOsm({ elements: [
    way(1, [1, 2, 3], [[L(0), 77], [L(1), 77], [L(2), 77]], { highway: "primary" }),
    way(2, [2, 5], [[L(1), 77], [L(1), 77.001]], { highway: "residential" }),
  ] });
  assert.deepEqual(o.junctions.map((j) => j.id), [2]);
});
test("a two-way road makes edges both ways; oneway=yes only forward; oneway=-1 only backward", () => {
  const g = (tags) => parseOsm({ elements: [way(1, [1, 2], [[L(0), 77], [L(1), 77]], { highway: "primary", ...tags })] }).edges;
  assert.ok(g({}).has(1) && g({}).has(2));
  assert.ok(g({ oneway: "yes" }).has(1) && !g({ oneway: "yes" }).has(2));
  assert.ok(!g({ oneway: "-1" }).has(1) && g({ oneway: "-1" }).has(2));
  assert.ok(!g({ highway: "motorway" }).has(2)); // motorways are one-way by default
});
test("edge weight is the haversine length of the step", () => {
  const e = parseOsm({ elements: [way(1, [1, 2], [[L(0), 77], [L(1), 77]], { highway: "primary" })] }).edges.get(1)[0];
  assert.ok(Math.abs(e.w - 111.19) < 0.5);
});

// routing on a small grid: trunk (north) with a parallel slow residential detour
const trunk = way(1, [1, 2, 3, 4], [0, 1, 2, 3].map((i) => [L(i), 77]), { highway: "trunk", ref: "NH1" });
const side = way(2, [1, 5, 6, 4], [[L(0), 77], [L(0), 77.001], [L(3), 77.001], [L(3), 77]], { highway: "residential" });
const grid = parseOsm({ elements: [trunk, side] });
test("routeThrough follows the shortest weighted path: trunk beats the longer side street", () => {
  const r = routeThrough(grid, [[L(0), 77], [L(3), 77]]);
  assert.deepEqual(r.wayIds, [1]);
  assert.equal(r.coords.length, 4);
});
test("allowWay restricts the graph to matching ways (ref NH1 only)", () => {
  const r = routeThrough(grid, [[L(0), 77], [L(3), 77]], (w) => w.tags.ref === "NH1");
  assert.deepEqual(r.wayIds, [1]);
  assert.equal(routeThrough(grid, [[L(0), 77], [L(3), 77]], (w) => w.tags.ref === "NOPE"), null);
});
test("a waypoint farther than maxSnap from any road gives null", () => {
  assert.equal(routeThrough(grid, [[L(0), 77], [L(3), 77.05]]), null);
  assert.ok(routeThrough(grid, [[L(0), 77], [L(3), 77.0045]], null, { maxSnap: 1000 }));
});
test("snapped_m reports the worst snap distance, rounded", () => {
  const r = routeThrough(grid, [[L(0), 77], [L(3), 77.0002]]);
  assert.ok(r.snapped_m >= 20 && r.snapped_m <= 23, String(r.snapped_m)); // 0.0002 deg lon ~ 21.8 m
});
test("two waypoints that snap to the same node give null (a route needs 2+ points)", () => {
  assert.equal(routeThrough(grid, [[L(0), 77], [L(0), 77.00001]]), null);
});
test("a one-way road cannot be routed against its direction", () => {
  const ow = parseOsm({ elements: [way(1, [1, 2, 3], [0, 1, 2].map((i) => [L(i), 77]), { highway: "primary", oneway: "yes" })] });
  assert.ok(routeThrough(ow, [[L(0), 77], [L(2), 77]]));
  assert.equal(routeThrough(ow, [[L(2), 77], [L(0), 77]]), null);
});
test("a disconnected graph gives null", () => {
  const two = parseOsm({ elements: [
    way(1, [1, 2], [[L(0), 77], [L(1), 77]], { highway: "primary" }),
    way(2, [3, 4], [[L(5), 77], [L(6), 77]], { highway: "primary" }),
  ] });
  assert.equal(routeThrough(two, [[L(0), 77], [L(6), 77]]), null);
});

// tagSegments
const S = (mid, from = mid, to = mid) => ({ mid, from, to });
test("tagSegments: village flag from a place node within 300 m, not at 600 m", () => {
  const o = parseOsm({ elements: [{ type: "node", id: 1, lat: 12, lon: 77, tags: { place: "hamlet", name: "Y" } }] });
  const [a, b] = tagSegments([S([12.002, 77]), S([12.006, 77])], o);
  assert.equal(a.village, true); assert.equal(a.village_name, "Y");
  assert.equal(b.village, false);
});
test("tagSegments: school within 200 m only", () => {
  const o = parseOsm({ elements: [{ type: "node", id: 1, lat: 12, lon: 77, tags: { amenity: "school", name: "GHS" } }] });
  const [a, b] = tagSegments([S([12.001, 77]), S([12.003, 77])], o);
  assert.equal(a.school_name, "GHS"); assert.equal(b.school, false);
});
test("tagSegments: hospital flagged separately from school", () => {
  const o = parseOsm({ elements: [{ type: "node", id: 1, lat: 12, lon: 77, tags: { amenity: "hospital" } }] });
  const [a] = tagSegments([S([12.001, 77])], o);
  assert.equal(a.hospital, true); assert.equal(a.school, false);
});
test("tagSegments: posted speed from the nearest road's maxspeed; default 70 when untagged", () => {
  const o = parseOsm({ elements: [way(1, [1, 2], [[L(0), 77], [L(5), 77]], { highway: "primary", maxspeed: "50", ref: "NH9" })] });
  const [a, b] = tagSegments([S([L(2), 77]), S([L(2), 77.01])], o);
  assert.equal(a.posted_kmh, 50); assert.match(a.posted_source, /way 1/);
  assert.equal(b.posted_kmh, 70); assert.match(b.posted_source, /legal limit.*70/);
});
test("tagSegments: untagged one-way trunk counts as divided, default 100", () => {
  const o = parseOsm({ elements: [way(1, [1, 2], [[L(0), 77], [L(5), 77]], { highway: "trunk", oneway: "yes" })] });
  assert.equal(tagSegments([S([L(2), 77])], o)[0].posted_kmh, 100);
});
test("analyse municipal: untagged divided trunk gets the 70 km/h municipal limit, not 100", () => {
  const rules = JSON.parse(fs.readFileSync(new URL("../data/irc-rules.json", import.meta.url)));
  const o = parseOsm({ elements: [way(1, [1, 2], [[L(0), 77], [L(5), 77]], { highway: "trunk", oneway: "yes" })] });
  const line = [[L(1), 77], [L(2.5), 77], [L(4), 77]];
  assert.equal(analyse(line, o, rules).segments[0].posted_kmh, 100);
  assert.equal(analyse(line, o, rules, { municipal: true }).segments[0].posted_kmh, 70);
  const tagged = parseOsm({ elements: [way(1, [1, 2], [[L(0), 77], [L(5), 77]], { highway: "trunk", oneway: "yes", maxspeed: "60" })] });
  assert.equal(analyse(line, tagged, rules, { municipal: true }).segments[0].posted_kmh, 60);
});
test("tagSegments: NH by ref or trunk class; SH by ref; other roads neither", () => {
  const mk = (tags) => tagSegments([S([L(2), 77])], parseOsm({ elements: [way(1, [1, 2], [[L(0), 77], [L(5), 77]], { highway: "primary", ...tags })] }))[0];
  assert.deepEqual([mk({ ref: "NH 766" }).nh, mk({ highway: "trunk" }).nh, mk({ ref: "SH 12" }).nh, mk({ ref: "SH 12" }).sh, mk({}).nh, mk({}).sh], [true, true, false, true, false, false]);
});
test("tagSegments: junction when a 3-way node is within 20 m of the segment", () => {
  const o = parseOsm({ elements: [
    way(1, [1, 2, 3], [0, 1, 2].map((i) => [L(i), 77]), { highway: "primary" }),
    way(2, [2, 5], [[L(1), 77], [L(1), 77.001]], { highway: "residential" }),
  ] });
  const [a, b] = tagSegments([{ mid: [L(1), 77], from: [L(1) - 0.0002, 77], to: [L(1) + 0.0002, 77] }, { mid: [L(0.2), 77], from: [L(0.1), 77], to: [L(0.3), 77] }], o);
  assert.equal(a.junction, true); assert.equal(b.junction, false);
});
test("tagSegments with no OSM data tags nothing and does not crash", () => {
  const [s] = tagSegments([S([12, 77])], { places: [], schools: [], hospitals: [], residential: [], junctions: [], roads: [] });
  assert.deepEqual([s.village, s.school, s.hospital, s.junction, s.nh, s.sh, s.posted_kmh], [false, false, false, false, false, false, 70]);
});

// OSM API fallback conversion
test("osmApiToOverpass rebuilds way geometry and drops ways with a node outside the box", () => {
  const out = osmApiToOverpass({ elements: [
    { type: "node", id: 1, lat: 1, lon: 2 }, { type: "node", id: 2, lat: 1.1, lon: 2.1 },
    { type: "way", id: 10, nodes: [1, 2], tags: { highway: "primary" } },
    { type: "way", id: 11, nodes: [1, 99], tags: { highway: "primary" } },
    { type: "way", id: 12, nodes: [1, 2], tags: { barrier: "fence" } },
  ] });
  assert.equal(out.elements.length, 1);
  assert.deepEqual(out.elements[0].geometry, [{ lat: 1, lon: 2 }, { lat: 1.1, lon: 2.1 }]);
  assert.equal(out.source, "OpenStreetMap API");
});
test("osmApiToOverpass keeps place and school nodes", () => {
  const out = osmApiToOverpass({ elements: [{ type: "node", id: 1, lat: 1, lon: 1, tags: { place: "village" } }, { type: "node", id: 2, lat: 1, lon: 1, tags: { shop: "x" } }] });
  assert.equal(out.elements.length, 1);
});
test("fetchOsmApi refuses a box over MAX_API_AREA before any request", async () => {
  let called = false;
  await assert.rejects(fetchOsmApi([0, 0, 1, 1], { fetchFn: async () => { called = true; } }), /too large/);
  assert.equal(called, false);
  assert.equal(MAX_API_AREA, 0.004);
});
test("fetchOsmApi turns an HTTP error into a thrown error", async () => {
  await assert.rejects(fetchOsmApi([12, 77, 12.01, 77.01], { fetchFn: async () => ({ ok: false, status: 509 }) }), /HTTP 509/);
});
test("fetchOverpass takes the one mirror that answers, ignoring failing ones", async () => {
  const fetchFn = async (url) => url.includes("good") ? { ok: true, text: async () => JSON.stringify({ elements: [{ type: "node", id: 1 }] }) } : { ok: false, status: 504 };
  const j = await fetchOverpass([1, 1, 2, 2], { fetchFn, endpoints: ["https://bad1/x", "https://good/x", "https://bad2/x"] });
  assert.equal(j.elements.length, 1);
});
test("fetchOverpass rejects an HTML error page and an answer without elements", async () => {
  await assert.rejects(fetchOverpass([1, 1, 2, 2], { fetchFn: async () => ({ ok: true, text: async () => "<html>busy</html>" }), endpoints: ["https://a/x"] }), /error page/);
  await assert.rejects(fetchOverpass([1, 1, 2, 2], { fetchFn: async () => ({ ok: true, text: async () => "{}" }), endpoints: ["https://a/x"] }), /no elements/);
});
test("fetchOverpass rejects an empty answer carrying a timeout remark", async () => {
  const r = { ok: true, text: async () => JSON.stringify({ elements: [], remark: "runtime error: timed out" }) };
  await assert.rejects(fetchOverpass([1, 1, 2, 2], { fetchFn: async () => r, endpoints: ["https://a/x"] }), /timed out/);
});
