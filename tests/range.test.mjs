import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { cmfBounds, deathsRange, METHOD_LINE } from "../lib/range.js";
import { impact } from "../lib/impact.js";

const J = (f) => JSON.parse(fs.readFileSync(new URL(`../data/${f}`, import.meta.url)));
const cmf = J("cmf.json"), baseline = J("baseline.json");

// cmfBounds: hand worked. cmf 0.693 se 0.144 -> 1.96 x 0.144 = 0.28224 -> [0.41076, 0.97524]
test("cmfBounds with a standard error: low-deaths case uses the upper CI end, high uses the lower", () => {
  const b = cmfBounds({ cmf: 0.693, cmf_se: 0.144 });
  assert.ok(Math.abs(b.cmfForLow - 0.97524) < 1e-9);
  assert.ok(Math.abs(b.cmfForHigh - 0.41076) < 1e-9);
  assert.equal(b.hasCI, true);
});
test("cmfBounds clamps to [0, 1]", () => {
  assert.equal(cmfBounds({ cmf: 0.9, cmf_se: 0.2 }).cmfForLow, 1);
  assert.equal(cmfBounds({ cmf: 0.2, cmf_se: 0.2 }).cmfForHigh, 0);
});
test("cmfBounds without SE: weak fix -> low case CMF 1 (no effect), high case = point", () => {
  assert.deepEqual(cmfBounds({ cmf: 0.6, weak: true }), { cmfForLow: 1, cmfForHigh: 0.6, hasCI: false });
});
test("cmfBounds without SE and not weak: both bounds are the point CMF", () => {
  assert.deepEqual(cmfBounds({ cmf: 0.84 }), { cmfForLow: 0.84, cmfForHigh: 0.84, hasCI: false });
});
test("cmfBounds ignores a zero, negative or text SE", () => {
  for (const se of [0, -0.1, "abc", null]) assert.equal(cmfBounds({ cmf: 0.7, cmf_se: se }).hasCI, false);
});
test("a published SE overrides the weak flag (interval used)", () => assert.equal(cmfBounds({ cmf: 0.5, weak: true, cmf_se: 0.1 }).hasCI, true));

test("deathsRange of nothing is all zeros", () => assert.deepEqual(deathsRange([]), { low: 0, high: 0, point: 0 }));
test("deathsRange ignores sites with no countermeasure and bad input", () => {
  assert.deepEqual(deathsRange([{ countermeasure: null }]), { low: 0, high: 0, point: 0 });
  assert.deepEqual(deathsRange(undefined), { low: 0, high: 0, point: 0 });
});
test("deathsRange single curve by hand: base 0.4583 x 0.05 km x share; low/high from the CI", () => {
  const cm = cmf.countermeasures.find((c) => c.id === "curve-markings");
  const share = cm.target_share ?? 1;
  const base = 0.4583 * 0.05 * share;
  const r = deathsRange([{ baseline_rate: 0.4583, length_m: 50, target_share: share, countermeasure: cm }]);
  assert.ok(Math.abs(r.point - base * (1 - 0.693)) < 1e-12);
  assert.ok(Math.abs(r.low - base * (1 - 0.97524)) < 1e-12);
  assert.ok(Math.abs(r.high - base * (1 - 0.41076)) < 1e-12);
});
test("low <= point <= high on every real countermeasure", () => {
  for (const c of cmf.countermeasures) {
    const r = deathsRange([{ baseline_rate: 0.4583, length_m: 1000, target_share: c.target_share ?? 1, countermeasure: c }]);
    assert.ok(r.low <= r.point + 1e-12 && r.point <= r.high + 1e-12, `${c.id}: ${JSON.stringify(r)}`);
  }
});
test("weak fixes without SE give a low bound of exactly zero deaths", () => {
  const c = cmf.countermeasures.find((x) => x.weak && !(x.cmf_se > 0));
  const r = deathsRange([{ baseline_rate: 1, length_m: 1000, target_share: 1, countermeasure: c }]);
  assert.equal(r.low, 0);
  assert.ok(r.point > 0);
});
test("the range point equals impact()'s total on a mixed stretch", () => {
  const seg = (i, ruleId) => ({ i, length_m: 50, band: "crit", ruleId, posted_kmh: 70, safe_kmh: 30, nh: true });
  const r = impact([seg(0, "curve"), seg(1, "curve"), seg(3, "village"), seg(5, "junction"), seg(7, "school")], cmf, baseline);
  const d = deathsRange(r.perSegment);
  assert.ok(Math.abs(d.point - r.totalDeathsAvoidedPerYear) < 1e-12);
  assert.ok(d.low <= d.point && d.point <= d.high);
});
test("range is additive over sites", () => {
  const cm = cmf.countermeasures[0];
  const one = { baseline_rate: 0.4583, length_m: 100, target_share: 1, countermeasure: cm };
  const a = deathsRange([one]), b = deathsRange([one, one]);
  assert.ok(Math.abs(b.low - 2 * a.low) < 1e-12 && Math.abs(b.high - 2 * a.high) < 1e-12);
});
test("METHOD_LINE states both ends and the 1.96 x SE rule", () => {
  assert.match(METHOD_LINE, /1\.96 x SE/);
  assert.match(METHOD_LINE, /low/);
  assert.match(METHOD_LINE, /high/);
});
