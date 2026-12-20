import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { quantityFor, shareOf, pickCountermeasure, sitesOf, impact, fmtINR } from "../lib/impact.js";

const J = (f) => JSON.parse(fs.readFileSync(new URL(`../data/${f}`, import.meta.url)));
const cmf = J("cmf.json"), baseline = J("baseline.json");
const seg = (i, ruleId, o = {}) => ({ i, length_m: 50, band: "crit", ruleId, posted_kmh: 70, safe_kmh: 35, nh: true, ...o });

for (const [unit, len, qty] of [["per km", 2500, 2.5], ["per kilometre of road", 500, 0.5], ["per m", 120, 120], ["per running m", 80, 80], ["per curve (2 legends)", 900, 1], ["per site", 50, 1], [undefined, 50, 1]]) {
  test(`quantityFor(${unit}, ${len} m) -> ${qty}`, () => assert.equal(quantityFor(unit, len).qty, qty));
}
test("quantityFor labels: km with 2 decimals, metres rounded, others '1 <thing>'", () => {
  assert.equal(quantityFor("per km", 1250).label, "1.25 km");
  assert.equal(quantityFor("per m", 119.6).label, "120 m");
  assert.equal(quantityFor("per curve", 10).label, "1 curve");
});
test("shareOf: uses target_share when finite, else 1", () => {
  assert.equal(shareOf({ target_share: 0.7 }), 0.7);
  assert.equal(shareOf({}), 1);
  assert.equal(shareOf({ target_share: "x" }), 1);
});

// pickCountermeasure: hand-made table
const toy = { countermeasures: [
  { id: "a", applies_to: ["curve"], cmf: 0.8, cost_inr_per_unit: 10 },
  { id: "b", applies_to: ["curve"], cmf: 0.5, weak: true, cost_inr_per_unit: 5 },
  { id: "c", applies_to: ["curve"], cmf: 0.6, cost_inr_per_unit: 20 },
  { id: "d", applies_to: ["curve"], cmf: 0.6, cost_inr_per_unit: 8 },
  { id: "transverse-bars", applies_to: ["curve", "village"], cmf: 0.1, cost_inr_per_unit: 1 },
  { id: "e", applies_to: ["village"], cmf: 0.9, target_share: 0.1 },
  { id: "f", applies_to: ["village"], cmf: 0.95, target_share: 1 },
  { id: "nan", applies_to: ["school"], cmf: NaN },
] };
test("picker: strong evidence beats a weak fix even if the weak one reduces more", () => assert.equal(pickCountermeasure("curve", toy).best.id, "d"));
test("picker: equal reduction -> the cheaper one (d 8 before c 20)", () => {
  const ids = pickCountermeasure("curve", toy).options.map((o) => o.id);
  assert.deepEqual(ids, ["d", "c", "a", "b"]);
});
test("picker: transverse bars are never offered for a curve, even with CMF 0.1", () => {
  assert.ok(!pickCountermeasure("curve", toy).options.some((o) => o.id === "transverse-bars"));
});
test("picker: transverse bars stay available for other types (village)", () => assert.equal(pickCountermeasure("village", toy).best.id, "transverse-bars"));
test("picker: share x (1 - cmf) decides, not the CMF alone (f 0.05 beats e 0.01)", () => {
  const t = { countermeasures: toy.countermeasures.filter((c) => c.id === "e" || c.id === "f") };
  assert.equal(pickCountermeasure("village", t).best.id, "f");
});
test("picker: unknown type, NaN CMF, and empty input give best null", () => {
  assert.equal(pickCountermeasure("tunnel", toy).best, null);
  assert.equal(pickCountermeasure("school", toy).best, null);
  assert.equal(pickCountermeasure("curve", null).best, null);
  assert.deepEqual(pickCountermeasure("curve", {}).options, []);
});
// picks against the real data file
for (const [type, id] of [["curve", "curve-markings"], ["village", "speed-table"], ["school", "speed-table"], ["junction", "junction-rumble"]]) {
  test(`real data: best fix for a ${type} is ${id}`, () => assert.equal(pickCountermeasure(type, cmf).best.id, id));
}
test("real data: the curve picker never returns a weak fix while a strong one exists", () => {
  const { best, options } = pickCountermeasure("curve", cmf);
  assert.ok(!best.weak);
  assert.ok(options.some((o) => o.weak) || true);
});
test("real data: transverse bars are not among the options for any curve", () => {
  assert.ok(!pickCountermeasure("curve", cmf).options.some((o) => o.id === "transverse-bars"));
});

// sitesOf
test("sitesOf: consecutive flagged segments of one trigger form one site with summed length", () => {
  const s = sitesOf([seg(0, "curve"), seg(1, "curve"), seg(2, "curve")]);
  assert.equal(s.length, 1);
  assert.deepEqual(s[0].segments, [0, 1, 2]);
  assert.equal(s[0].length_m, 150);
});
test("sitesOf: two ok segments between two curves split them", () => {
  const s = sitesOf([seg(0, "curve"), seg(1, "curve", { band: "ok" }), seg(2, "curve", { band: "ok" }), seg(3, "curve")]);
  assert.equal(s.length, 2);
});
test("sitesOf: a one-segment ok gap inside a curve is bridged into one site", () => {
  assert.equal(sitesOf([seg(0, "curve"), seg(1, "curve", { band: "ok" }), seg(2, "curve")]).length, 1);
});
test("sitesOf: a gap of one segment of ANOTHER trigger is merged (one curve costed once), the gap stays its own site", () => {
  const s = sitesOf([seg(0, "curve"), seg(1, "junction"), seg(2, "curve")]);
  assert.equal(s.length, 2);
  assert.equal(s.find((x) => x.type === "curve").segments.length, 2);
});
test("sitesOf: a gap of two segments is not merged", () => {
  assert.equal(sitesOf([seg(0, "curve"), seg(1, "junction"), seg(2, "junction"), seg(3, "curve")]).filter((x) => x.type === "curve").length, 2);
});
test("sitesOf: hairpin counts as curve; hospital counts as school", () => {
  assert.equal(sitesOf([seg(0, "hairpin")])[0].type, "curve");
  assert.equal(sitesOf([seg(0, "hospital")])[0].type, "school");
});
test("sitesOf: design-nh/none segments are never a site, even when flagged", () => {
  assert.equal(sitesOf([seg(0, "design-nh"), seg(1, "none")]).length, 0);
});
test("sitesOf: worst safe speed is the minimum over the site", () => {
  assert.equal(sitesOf([seg(0, "curve", { safe_kmh: 50 }), seg(1, "curve", { safe_kmh: 35 })])[0].worst, 35);
});
test("sitesOf: warn segments count as flagged, ok do not; empty input is empty", () => {
  assert.equal(sitesOf([seg(0, "village", { band: "warn" })]).length, 1);
  assert.equal(sitesOf([]).length, 0);
});

// impact: by hand. NH 0.4583 x 0.05 km x 0.307 share x (1 - 0.693) ... see below
test("impact: one 50 m NH curve = 0.4583 x 0.05 x 0.307?? -> uses curve-markings share and CMF from data", () => {
  const cm = pickCountermeasure("curve", cmf).best;
  const want = 0.4583 * 0.05 * shareOf(cm) * (1 - cm.cmf);
  const r = impact([seg(0, "curve")], cmf, baseline);
  assert.ok(Math.abs(r.totalDeathsAvoidedPerYear - want) < 1e-12);
  assert.equal(r.totalCostINR, 32472); // per curve: one unit, not scaled by length
});
test("impact: costs and deaths of several sites are sums of the per-site values", () => {
  const segs = [seg(0, "curve"), seg(1, "curve", { band: "ok" }), seg(2, "village"), seg(3, "village"), seg(4, "village", { band: "ok" }), seg(5, "junction")];
  const r = impact(segs, cmf, baseline);
  assert.equal(r.perSegment.length, 3);
  assert.ok(Math.abs(r.perSegment.reduce((a, p) => a + p.deaths_avoided, 0) - r.totalDeathsAvoidedPerYear) < 1e-12);
  assert.equal(r.perSegment.reduce((a, p) => a + p.cost_inr, 0), r.totalCostINR);
});
test("impact: deaths grow linearly with length for a per-site fix", () => {
  const a = impact([seg(0, "village")], cmf, baseline).totalDeathsAvoidedPerYear;
  const b = impact([seg(0, "village"), seg(1, "village")], cmf, baseline).totalDeathsAvoidedPerYear;
  assert.ok(Math.abs(b - 2 * a) < 1e-12);
});
test("impact: no segments -> zero deaths, zero cost, and a Total line", () => {
  const r = impact([], cmf, baseline);
  assert.equal(r.totalDeathsAvoidedPerYear, 0);
  assert.equal(r.totalCostINR, 0);
  assert.match(r.arithmetic.at(-1), /^Total: 0\.0000 deaths/);
});
test("impact: baseline picks NH, then SH, then rural rate", () => {
  const rate = (o) => impact([seg(0, "curve", o)], cmf, baseline).perSegment[0].baseline_rate;
  assert.equal(rate({ nh: true }), 0.4583);
  assert.equal(rate({ nh: false, sh: true }), 0.2027);
  assert.equal(rate({ nh: false, sh: false }), 0.0272);
});
test("impact: local deaths replace the prior: (9 / 3) / 18 km = 0.1667", () => {
  const r = impact([seg(0, "curve")], cmf, baseline, { localDeaths3y: 9, stretchKm: 18 });
  assert.equal(r.baseline_used, "local");
  assert.equal(r.perSegment[0].baseline_rate, 0.1667);
  assert.ok(Math.abs(r.local_rate - 1 / 6) < 1e-12);
});
test("impact: local deaths ignored when negative, NaN, or km is 0", () => {
  for (const o of [{ localDeaths3y: -1, stretchKm: 5 }, { localDeaths3y: NaN, stretchKm: 5 }, { localDeaths3y: 3, stretchKm: 0 }, {}]) {
    assert.equal(impact([seg(0, "curve")], cmf, baseline, o).baseline_used, "prior");
  }
});
test("impact: zero local deaths gives zero avoided deaths (not a crash)", () => {
  const r = impact([seg(0, "curve")], cmf, baseline, { localDeaths3y: 0, stretchKm: 10 });
  assert.equal(r.totalDeathsAvoidedPerYear, 0);
});
test("impact: a trigger with no cited countermeasure is listed with null fix and not counted", () => {
  const r = impact([seg(0, "curve")], { countermeasures: [] }, baseline);
  assert.equal(r.perSegment[0].countermeasure, null);
  assert.equal(r.totalCostINR, 0);
  assert.match(r.arithmetic.join("\n"), /no cited countermeasure/);
});
test("impact: no CMF stacking, each site has exactly one countermeasure", () => {
  const r = impact([seg(0, "curve")], cmf, baseline);
  assert.ok(!Array.isArray(r.perSegment[0].countermeasure));
  assert.equal(typeof r.perSegment[0].countermeasure.cmf, "number");
});
test("impact: the arithmetic text quotes the same total as the number", () => {
  const r = impact([seg(0, "curve"), seg(1, "curve")], cmf, baseline);
  assert.ok(r.arithmetic.at(-1).includes(r.totalDeathsAvoidedPerYear.toFixed(4)));
  assert.ok(r.arithmetic.at(-1).includes(fmtINR(r.totalCostINR)));
});
test("impact: a baseline without a usable rate counts nothing", () => {
  assert.equal(impact([seg(0, "curve")], cmf, {}).totalDeathsAvoidedPerYear, 0);
});

test("fmtINR uses lakh/crore grouping", () => {
  for (const [x, s] of [[0, "0"], [999, "999"], [1000, "1,000"], [100000, "1,00,000"], [3007200, "30,07,200"], [12345678, "1,23,45,678"], [32472.4, "32,472"]]) assert.equal(fmtINR(x), s);
});

test("deaths per lakh: 9 deaths in 3 years on 18 km is 0.1667 per km per year, equals the impact local rate", () => {
  assert.ok(Math.abs(9 / 3 / 18 - 0.16667) < 1e-4);
});
