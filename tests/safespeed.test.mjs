import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { safeSpeed, curveSpeed, band, ruleById } from "../lib/safespeed.js";

const rules = JSON.parse(fs.readFileSync(new URL("../data/irc-rules.json", import.meta.url)));
const rv = (id) => ruleById(rules, id);

// V = sqrt(127 R (e+f)) rounded down to 5; e+f = 0.22 plain, 0.25 hilly
// R=50: 127*50*.22=1397 -> 37.4 -> 35 | R=100: 2794 -> 52.9 -> 50 | R=200: 5588 -> 74.8 -> 70 | R=500: 13970 -> 118.2 -> 115
// hilly R=100: 3175 -> 56.3 -> 55 | R=30: 127*30*.22=838.2 -> 28.9 -> 25
const CURVE = [[30, 0.07, 0.15, 25], [50, 0.07, 0.15, 35], [95, 0.07, 0.15, 50], [100, 0.07, 0.15, 50], [200, 0.07, 0.15, 70], [500, 0.07, 0.15, 115], [100, 0.1, 0.15, 55], [14, 0.07, 0.15, 15]];
for (const [R, e, f, want] of CURVE) {
  test(`curveSpeed R=${R} e=${e} f=${f} -> ${want}`, () => assert.equal(curveSpeed(R, e, f), want));
}
test("curveSpeed: zero, negative, NaN and missing radius give Infinity (no limit)", () => {
  for (const r of [0, -5, NaN, undefined, Infinity]) assert.equal(curveSpeed(r, 0.07, 0.15), Infinity);
});
test("curveSpeed is a multiple of 5 and never above the unrounded formula", () => {
  for (let R = 15; R < 900; R += 17) {
    const v = curveSpeed(R, 0.07, 0.15);
    assert.equal(v % 5, 0);
    assert.ok(v <= Math.sqrt(127 * R * 0.22) && v > Math.sqrt(127 * R * 0.22) - 5);
  }
});
test("curveSpeed is monotonic (never falls) as the radius grows", () => {
  let prev = 0;
  for (let R = 10; R <= 1500; R += 7) { const v = curveSpeed(R, 0.07, 0.15); assert.ok(v >= prev); prev = v; }
});
test("curveSpeed: more superelevation (hilly) never lowers the speed", () => {
  for (let R = 20; R < 600; R += 13) assert.ok(curveSpeed(R, 0.1, 0.15) >= curveSpeed(R, 0.07, 0.15));
});

test("rules file carries the IRC values the app quotes", () => {
  assert.deepEqual([rv("curve").params.e, rv("curve").params.f, rv("curve").params.e_hilly], [0.07, 0.15, 0.1]);
  assert.equal(rv("hairpin").safe_kmh, 20);
  assert.equal(rv("village").safe_kmh, 25);
  assert.equal(rv("school").safe_kmh, 25);
  assert.equal(rv("hospital").safe_kmh, 30);
  assert.equal(rv("junction").safe_kmh, 50);
  assert.equal(rv("design-nh").safe_kmh, 100);
});
test("ruleById: finds in {rules} and in a bare array, null when missing or input bad", () => {
  assert.equal(ruleById(rules, "hairpin").id, "hairpin");
  assert.equal(ruleById(rules.rules, "hairpin").id, "hairpin");
  assert.equal(ruleById(rules, "nope"), null);
  assert.equal(ruleById(null, "x"), null);
  assert.equal(ruleById({}, "x"), null);
});

// table: segment, opts, posted, expected [kmh, ruleId]
const SEG = [
  ["hairpin", { hairpin: true, posted_kmh: 70 }, {}, 20, "hairpin"],
  ["village", { village: true, posted_kmh: 70 }, {}, 25, "village"],
  ["school", { school: true, posted_kmh: 70 }, {}, 25, "school"],
  ["hospital", { hospital: true, posted_kmh: 70 }, {}, 30, "hospital"],
  ["junction", { junction: true, posted_kmh: 70 }, {}, 50, "junction"],
  ["village and junction: the lower (village) wins", { village: true, junction: true, posted_kmh: 70 }, {}, 25, "village"],
  ["hospital and junction: hospital 30 wins over 50", { hospital: true, junction: true, posted_kmh: 70 }, {}, 30, "hospital"],
  ["hairpin on a tight curve: hairpin 20 wins over curve 35", { hairpin: true, radius_m: 50, posted_kmh: 70 }, {}, 20, "hairpin"],
  ["curve R=50 plain", { radius_m: 50, posted_kmh: 70 }, {}, 35, "curve"],
  ["curve R=100 plain", { radius_m: 100, posted_kmh: 80 }, {}, 50, "curve"],
  ["curve R=100 hilly", { radius_m: 100, posted_kmh: 80 }, { terrain: "hilly" }, 55, "curve"],
  ["curve R=50 beats village when lower? 35 vs 25: village", { radius_m: 50, village: true, posted_kmh: 70 }, {}, 25, "village"],
  ["straight, no trigger: posted stays", { posted_kmh: 60 }, {}, 60, "none"],
  ["posted 120 with no trigger: capped at design speed 100", { posted_kmh: 120 }, {}, 100, "design-nh"],
  ["radius beyond 1000 m is not a curve", { radius_m: 1500, posted_kmh: 80 }, {}, 80, "none"],
  ["gentle curve R=500 (115) above posted 70: posted applies", { radius_m: 500, posted_kmh: 70 }, {}, 70, "none"],
  ["village rule above posted 20: posted 20 applies", { village: true, posted_kmh: 20 }, {}, 20, "none"],
];
for (const [name, seg, opts, kmh, id] of SEG) {
  test(`safeSpeed: ${name} -> ${kmh} (${id})`, () => {
    const r = safeSpeed(seg, rules, opts);
    assert.equal(r.kmh, kmh);
    assert.equal(r.ruleId, id);
    assert.ok(r.reason.length > 10);
  });
}
test("safeSpeed: the shown speed is never above the posted limit (all triggers x radii x posted)", () => {
  for (const posted of [20, 30, 45, 60, 85, 100, 120]) for (const R of [null, 20, 60, 150, 400, 900]) for (const trig of [{}, { village: true }, { school: true }, { junction: true }, { hairpin: true }]) {
    const r = safeSpeed({ ...trig, radius_m: R, posted_kmh: posted }, rules, { terrain: "hilly" });
    assert.ok(r.kmh <= posted, JSON.stringify([posted, R, trig, r.kmh]));
  }
});
test("safeSpeed is monotonic in radius when posted is high", () => {
  let prev = 0;
  for (let R = 15; R <= 1200; R += 11) {
    const k = safeSpeed({ radius_m: R, posted_kmh: 200 }, rules).kmh;
    assert.ok(k >= prev, `R=${R}`);
    prev = k;
  }
});
test("safeSpeed: hilly terrain never gives a lower speed than plain", () => {
  for (let R = 20; R < 700; R += 9) {
    const s = { radius_m: R, posted_kmh: 120 };
    assert.ok(safeSpeed(s, rules, { terrain: "hilly" }).kmh >= safeSpeed(s, rules).kmh);
  }
});
test("safeSpeed: the hilly note appears in the reason only for hilly terrain", () => {
  assert.match(safeSpeed({ radius_m: 100, posted_kmh: 90 }, rules, { terrain: "hilly" }).reason, /hilly/);
  assert.doesNotMatch(safeSpeed({ radius_m: 100, posted_kmh: 90 }, rules).reason, /hilly/);
});
test("safeSpeed: the reason shows the worked formula with the real numbers", () => {
  const r = safeSpeed({ radius_m: 95, posted_kmh: 80 }, rules);
  assert.match(r.reason, /127 x 95 x \(0\.07 \+ 0\.15\)\) = 51\.5/);
  assert.match(r.reason, /50 km\/h/);
});
test("safeSpeed: names of the village and school are carried into the reason", () => {
  assert.match(safeSpeed({ village: true, village_name: "Lakkidi", posted_kmh: 70 }, rules).reason, /Lakkidi/);
  assert.match(safeSpeed({ school: true, school_name: "GHS Adivaram", posted_kmh: 70 }, rules).reason, /GHS Adivaram/);
});
test("safeSpeed: candidates are sorted lowest first", () => {
  const r = safeSpeed({ village: true, junction: true, hospital: true, posted_kmh: 90 }, rules);
  const k = r.candidates.map((c) => c.kmh);
  assert.deepEqual(k, [...k].sort((a, b) => a - b));
  assert.equal(r.candidates.length, 3);
});
test("safeSpeed: missing posted speed falls back to the rule value, empty rules to posted", () => {
  assert.equal(safeSpeed({ village: true }, rules).kmh, 25);
  assert.equal(safeSpeed({ village: true, posted_kmh: 70 }, { rules: [] }).kmh, 70);
});

const BAND = [[70, 70, "ok"], [70, 80, "ok"], [71, 70, "warn"], [90, 70, "warn"], [91, 70, "crit"], [120, 20, "crit"]];
for (const [p, s, want] of BAND) test(`band(posted ${p}, safe ${s}) = ${want}`, () => assert.equal(band(p, s), want));
test("band: missing or non-finite speeds are ok", () => {
  assert.equal(band(NaN, 50), "ok");
  assert.equal(band(70, undefined), "ok");
  assert.equal(band(Infinity, 50), "ok");
});
