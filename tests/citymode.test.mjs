import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { parseOsm } from "../lib/osm.js";
import { analyse } from "../lib/analyse.js";
import { speedTerm, curveCmf, siteRisk, rankCity, zoneKey } from "../lib/citymode.js";

const rules = JSON.parse(fs.readFileSync(new URL("../data/irc-rules.json", import.meta.url), "utf8"));
const speedRule = JSON.parse(fs.readFileSync(new URL("../data/speed-blr.json", import.meta.url), "utf8"));

test("speed term: IRC:99 cl. 1.7, 1 - 0.97^gap, zero for no gap", () => {
  assert.equal(speedTerm(0), 0);
  assert.equal(speedTerm(-5), 0);
  assert.ok(Math.abs(speedTerm(1) - 0.03) < 1e-12);
  assert.ok(Math.abs(speedTerm(20) - (1 - 0.97 ** 20)) < 1e-12);
  assert.ok(speedTerm(30) > speedTerm(10));
});

test("curve CMF: HSM eq. 10-13 with S = 0, floors, straight = 1", () => {
  assert.equal(curveCmf(100, null), 1);
  const L = 100 / 1609.344, R = 100 * 3.28084;
  assert.ok(Math.abs(curveCmf(100, 100) - (1.55 * L + 80.2 / R) / (1.55 * L)) < 1e-9);
  assert.ok(curveCmf(100, 50) > curveCmf(100, 300)); // sharper curve, more risk
  assert.equal(curveCmf(10, 100), curveCmf(45, 100)); // L floor 0.031 mi
  assert.equal(curveCmf(100, 10), curveCmf(100, 30)); // R floor 100 ft
});

const seg = (i, o) => ({ i, posted_kmh: 60, safe_kmh: 60, length_m: 50, radius_m: null, junction_ids: [], ...o });

test("site risk: junction site counts each distinct junction node once", () => {
  const segs = [seg(0, { safe_kmh: 50, junction_ids: [7] }), seg(1, { safe_kmh: 50, junction_ids: [7, 8] }), seg(2, { safe_kmh: 50, junction_ids: [9] })];
  const r = siteRisk({ type: "junction", segments: [0, 1, 2] }, segs);
  assert.ok(Math.abs(r - 3 * speedTerm(10)) < 1e-12);
  const r1 = siteRisk({ type: "junction", segments: [0] }, segs);
  assert.ok(Math.abs(r1 - speedTerm(10)) < 1e-12);
});

test("site risk: class drop of 20+ km/h into the site adds a point; curve multiplies", () => {
  const segs = [seg(0, { posted_kmh: 60 }), seg(1, { posted_kmh: 30, safe_kmh: 25 }), seg(2, { posted_kmh: 30, safe_kmh: 25 })];
  const flat = siteRisk({ type: "school", segments: [1, 2] }, segs);
  assert.ok(Math.abs(flat - (speedTerm(5) + speedTerm(30))) < 1e-12);
  const curved = [segs[0], { ...segs[1], radius_m: 80 }, segs[2]];
  const r = siteRisk({ type: "school", segments: [1, 2] }, curved);
  assert.ok(Math.abs(r - curveCmf(100, 80) * flat) < 1e-12);
  assert.equal(siteRisk({ type: "curve", segments: [0] }, [seg(0)]), 0); // no gap, no risk
});

test("rankCity: one site per school zone, sums deaths and cost, ranks by risk", () => {
  const segs = [seg(0, { school_zone: "12,77", safe_kmh: 25 }), seg(1), seg(2, { school_zone: "12,77", safe_kmh: 25 }), seg(3, { safe_kmh: 20, radius_m: 40 }), seg(4, { hospital_zone: "13,77", safe_kmh: 30 })];
  assert.equal(zoneKey({ segments: [0] }, segs), "S:12,77");
  assert.equal(zoneKey({ segments: [4] }, segs), "H:13,77");
  const sites = [
    { type: "school", segments: [0], piece: "a", length_m: 50, deaths_avoided: 0.2, cost_inr: 10 },
    { type: "school", segments: [2], piece: "a", length_m: 50, deaths_avoided: 0.3, cost_inr: 20 },
    { type: "curve", segments: [3], piece: "a", length_m: 50, deaths_avoided: 0.01, cost_inr: 5 },
    { type: "school", segments: [4], piece: "a", length_m: 50, deaths_avoided: 0.9, cost_inr: 5 },
  ];
  const out = rankCity(sites, () => segs);
  assert.equal(out.length, 3);
  const z = out.find((s) => s.zone === "S:12,77");
  assert.equal(z.zone_parts, 2); assert.equal(z.deaths_avoided, 0.5); assert.equal(z.cost_inr, 30); assert.equal(z.length_m, 100);
  assert.equal(out[0].type, "curve"); // sharp curve with a 40 km/h gap outranks the zones despite fewer deaths
  for (let k = 1; k < out.length; k++) assert.ok(out[k - 1].risk >= out[k].risk);
});

test("analyse city mode: village rule off, the same road outside city mode is red by village", () => {
  const o = parseOsm({ elements: [
    { type: "node", id: 100, lat: 12.0005, lon: 77.0005, tags: { place: "village", name: "V" } },
    { type: "way", id: 9, nodes: [1, 2], geometry: [{ lat: 12, lon: 77 }, { lat: 12.005, lon: 77 }], tags: { highway: "primary" } },
  ] });
  const line = [[12, 77], [12.0025, 77], [12.005, 77]];
  const base = analyse(line, o, rules, { municipal: true, speedRule });
  const city = analyse(line, o, rules, { municipal: true, speedRule, city: true });
  assert.ok(base.segments.some((s) => s.ruleId === "village"));
  assert.ok(city.segments.every((s) => s.ruleId !== "village" && s.village === false));
  assert.ok(city.segments.filter((s) => s.band === "crit").length < base.segments.filter((s) => s.band === "crit").length);
});
