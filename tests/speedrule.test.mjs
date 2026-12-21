import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { parseOsm, tagSegments } from "../lib/osm.js";
import { band } from "../lib/safespeed.js";

const rule = JSON.parse(fs.readFileSync(new URL("../data/speed-blr.json", import.meta.url), "utf8"));
const way = (id, tags) => ({ type: "way", id, nodes: [1, 2], geometry: [{ lat: 12, lon: 77 }, { lat: 12.005, lon: 77 }], tags });
const seg = { mid: [12.002, 77], from: [12.002, 77], to: [12.002, 77] };
const one = (tags, opt) => tagSegments([{ ...seg }], parseOsm({ elements: [way(9, tags)] }), opt)[0];

test("speed rule file: IRC:86-2018 plain-terrain design speeds, sourced", () => {
  assert.equal(rule.id, "irc86-2018-plain");
  assert.match(rule.url, /irc\.gov\.in\.086\.2018\.pdf$/);
  assert.deepEqual(["motorway", "trunk", "primary", "secondary", "tertiary", "residential"].map((h) => rule.by_highway[h].kmh), [80, 60, 60, 60, 40, 30]);
  assert.equal(rule.fallback_kmh, 60);
});
for (const [hw, kmh] of [["trunk", 60], ["primary", 60], ["secondary", 60], ["tertiary", 40], ["primary_link", 60], ["motorway", 80]]) {
  test(`speed rule: untagged ${hw} takes ${kmh} km/h and says so`, () => {
    const s = one({ highway: hw }, { speedRule: rule });
    assert.equal(s.posted_kmh, kmh); assert.match(s.posted_source, /design speed .*irc86-2018-plain/);
  });
}
test("speed rule: unknown class takes the fallback", () => assert.equal(one({ highway: "service" }, { speedRule: rule }).posted_kmh, 60));
test("speed rule: an OSM maxspeed tag always wins over the class speed", () => {
  const s = one({ highway: "primary", maxspeed: "40" }, { speedRule: rule });
  assert.equal(s.posted_kmh, 40); assert.match(s.posted_source, /maxspeed tag on way 9/);
});
test("tagged-only: an untagged road has no posted speed and is never banded red", () => {
  const s = one({ highway: "primary" }, { speedRule: rule, taggedOnly: true });
  assert.ok(Number.isNaN(s.posted_kmh)); assert.match(s.posted_source, /not screened/);
  assert.equal(band(s.posted_kmh, 30), "ok");
});
test("tagged-only keeps the tag", () => assert.equal(one({ highway: "primary", maxspeed: "50" }, { taggedOnly: true }).posted_kmh, 50));
test("no rule: old 70 km/h default unchanged", () => assert.equal(one({ highway: "primary" }).posted_kmh, 70));
