import test from "node:test";
import assert from "node:assert/strict";
import { parseOsm, routeThrough, dropSpurs } from "../lib/osm.js";

// trunk NH running north along lon 77.000; a residential spur leaves node 3 eastwards.
const lat = (i) => 12 + i * 0.001; // ~111 m per step
const way = (id, nodes, pts, tags) => ({ type: "way", id, nodes, geometry: pts.map(([a, b]) => ({ lat: a, lon: b })), tags });
const trunkPts = [0, 1, 2, 3, 4, 5, 6].map((i) => [lat(i), 77.0]);
const osmJson = { elements: [
  way(1, [1, 2, 3, 4, 5, 6, 7], trunkPts, { highway: "trunk", ref: "NH766" }),
  way(2, [4, 41, 42], [[lat(3), 77.0], [lat(3), 77.0006], [lat(3), 77.0012]], { highway: "residential" }),
] };
const osm = parseOsm(osmJson);

test("snapping prefers the highway over a slightly closer side street", () => {
  // click 25 m from the spur node 41 and ~60 m from the trunk
  const click = [lat(3) + 0.0002, 77.00055];
  const r = routeThrough(osm, [[lat(0), 77.0], click, [lat(6), 77.0]]);
  assert.ok(r);
  for (const c of r.coords) assert.equal(c[1], 77.0, "route left the trunk: " + JSON.stringify(c));
  assert.deepEqual(r.wayIds, [1]);
});

test("out-and-back spurs are dropped", () => {
  assert.deepEqual(dropSpurs([1, 2, 3, 4, 41, 42, 41, 4, 5, 6]), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(dropSpurs([1, 2, 3]), [1, 2, 3]);
  // a click right on the spur end still yields a route with no repeated node
  const r = routeThrough(osm, [[lat(0), 77.0], [lat(3), 77.0012], [lat(6), 77.0]]);
  assert.ok(r);
  const keys = r.coords.map((c) => c.join(","));
  assert.equal(new Set(keys).size, keys.length);
  for (const c of r.coords) assert.equal(c[1], 77.0);
});
