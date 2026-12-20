import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { safeSpeed, band } from "../lib/safespeed.js";
import { impact, fmtINR } from "../lib/impact.js";
import { deathsRange } from "../lib/range.js";

const J = (f) => JSON.parse(fs.readFileSync(new URL(`../data/${f}`, import.meta.url)));
const cmf = J("cmf.json"), baseline = J("baseline.json"), stretches = J("stretches.json"), rules = J("irc-rules.json");
const arith = baseline.arithmetic.join(" ");

// ---- CMF table: every entry is traceable ----
for (const c of cmf.countermeasures) {
  test(`cmf ${c.id}: has a CMF id, an https source URL, a CMF in (0,1], a cost and a target share`, () => {
    assert.ok(Number.isInteger(c.cmf_id) && c.cmf_id > 0, "cmf_id");
    assert.ok(c.cmf_source_url.endsWith("facid=" + c.cmf_id), "URL names its own CMF id");
    assert.match(c.cmf_source_url, /^https:\/\/cmfclearinghouse\.fhwa\.dot\.gov\//);
    assert.ok(c.cmf > 0 && c.cmf <= 1, "cmf " + c.cmf);
    assert.ok(c.cost_inr_per_unit > 0, "cost");
    assert.ok(c.cmf_status && c.cost_status && c.target_share_status, "status labels");
    assert.ok(c.target_share > 0 && c.target_share <= 1, "share");
    assert.ok(Array.isArray(c.applies_to) && c.applies_to.length > 0);
  });
}
test("countermeasure ids and CMF ids are unique", () => {
  for (const k of ["id", "cmf_id"]) {
    const ids = cmf.countermeasures.map((c) => c[k]);
    assert.equal(new Set(ids).size, ids.length, k);
  }
});
test("every countermeasure has a cost source URL and a quote", () => {
  for (const c of cmf.countermeasures) { assert.match(c.cost_source_url, /^https?:\/\//, c.id); assert.ok(String(c.quote).length > 10, c.id); }
});
test("the standard error, where given, is positive and smaller than the CMF itself (a sane interval)", () => {
  const given = cmf.countermeasures.filter((c) => c.cmf_se !== undefined);
  assert.ok(given.length >= 1);
  for (const c of given) assert.ok(c.cmf_se > 0 && c.cmf_se < c.cmf, c.id);
});
test("every type the picker can meet has at least one countermeasure", () => {
  for (const t of ["curve", "village", "school", "junction", "straight-high-speed"]) assert.ok(cmf.countermeasures.some((c) => c.applies_to.includes(t)), t);
});
test("exchange rate used for USD costs is the published fixed value", () => assert.equal(cmf.fx.inr_per_usd, 94.5975));
test("the CMF cited for curve markings is 0.693 with a standard error", () => {
  const c = cmf.countermeasures.find((x) => x.id === "curve-markings");
  assert.equal(c.cmf, 0.693); assert.equal(c.cmf_se, 0.144); assert.equal(c.cmf_id, 10313);
});

// ---- baseline arithmetic ----
test("baseline: NH rate = 64,772 deaths / 1,41,344 km = 0.4583", () => {
  assert.equal(+(64772 / 141344).toFixed(4), 0.4583);
  assert.equal(baseline.nh_deaths_per_km_year, 0.4583);
});
test("baseline: SH rate = 39,277 deaths / 1,93,741 km = 0.2027", () => {
  assert.equal(+(39277 / 193741).toFixed(4), 0.2027);
  assert.equal(baseline.sh_deaths_per_km_year, 0.2027);
});
test("baseline: rural rate 1,25,422 / (65,92,802 x 69.92%) = 0.0272", () => {
  assert.equal(+(125422 / (6592802 * 0.6992)).toFixed(4), 0.0272);
  assert.equal(baseline.rural_deaths_per_km_year, 0.0272);
});
test("baseline: the arithmetic strings quote the same numerators and denominators", () => {
  assert.match(arith, /64,772/); assert.match(arith, /1,41,344/); assert.match(arith, /0\.4583/);
  assert.match(arith, /39,277/); assert.match(arith, /1,93,741/);
});
test("baseline: has a source URL, a year and a quote; NH > SH > rural rate", () => {
  assert.match(baseline.source_url, /^https?:\/\//);
  assert.equal(baseline.year, 2024); assert.ok(baseline.quote.includes("64,772"));
  assert.ok(baseline.nh_deaths_per_km_year > baseline.sh_deaths_per_km_year && baseline.sh_deaths_per_km_year > baseline.rural_deaths_per_km_year);
});

// ---- stretches ----
test("five bundled stretches with unique ids", () => {
  assert.equal(stretches.stretches.length, 5);
  assert.equal(new Set(stretches.stretches.map((s) => s.id)).size, 5);
});
for (const st of stretches.stretches) {
  test(`stretch ${st.id}: segment lengths add up to length_m`, () => {
    const sum = st.segments.reduce((a, s) => a + s.length_m, 0);
    assert.ok(Math.abs(sum - st.length_m) < 1, `${sum} vs ${st.length_m}`);
  });
  test(`stretch ${st.id}: segments are numbered 0..n-1, start_m is cumulative, and they join end to start`, () => {
    let run = 0;
    st.segments.forEach((s, k) => {
      assert.equal(s.i, k);
      assert.ok(Math.abs(s.start_m - run) < 1, `start_m at ${k}`);
      run += s.length_m;
      if (k) assert.deepEqual(s.from, st.segments[k - 1].to);
    });
  });
  test(`stretch ${st.id}: terrain is plain or hilly, a source and OSM way ids are recorded`, () => {
    assert.ok(["plain", "hilly"].includes(st.terrain));
    assert.ok(st.source && st.osm_way_ids.length > 0 && /^\d{4}-\d\d-\d\dT/.test(st.fetched_utc));
  });
  test(`stretch ${st.id}: every segment has speeds, a band and a rule, and a flagged one is below posted`, () => {
    for (const s of st.segments) {
      assert.ok(s.posted_kmh > 0 && s.safe_kmh > 0, "speeds at " + s.i);
      assert.ok(["ok", "warn", "crit"].includes(s.band));
      assert.ok(typeof s.ruleId === "string" && s.reason.length > 0);
      if (s.band !== "ok") assert.ok(s.safe_kmh < s.posted_kmh, "flagged but not below posted at " + s.i);
    }
  });
  test(`stretch ${st.id}: stored band agrees with band(posted, safe)`, () => {
    for (const s of st.segments) assert.equal(s.band, band(s.posted_kmh, s.safe_kmh), "segment " + s.i);
  });
}
test("stretches.json sums: total km of the five is the sum of their lengths (80.8 km)", () => {
  const km = stretches.stretches.reduce((a, s) => a + s.length_m, 0) / 1000;
  assert.equal(km.toFixed(1), "80.8");
});

// ---- the headline reproduces from data ----
function run(st, opts) {
  const segs = st.segments.map((s) => ({ ...s }));
  for (const s of segs) { const r = safeSpeed(s, rules, { terrain: st.terrain }); s.safe_kmh = r.kmh; s.ruleId = r.ruleId; s.band = band(s.posted_kmh, s.safe_kmh); }
  return impact(segs, cmf, baseline, opts);
}
function runStored(st, opts) {
  return impact(st.segments.map((s) => ({ ...s })), cmf, baseline, opts);
}
const nh766 = stretches.stretches.find((s) => s.id === "nh766-thamarassery-ghat");
test("NH 766: the stored bands/speeds give the same headline as recomputing them from the rules", () => {
  assert.equal(runStored(nh766).totalDeathsAvoidedPerYear, run(nh766).totalDeathsAvoidedPerYear);
  assert.equal(runStored(nh766).totalCostINR, run(nh766).totalCostINR);
});
test("NH 766 headline: 1.67 deaths avoided per year", () => assert.equal(run(nh766).totalDeathsAvoidedPerYear.toFixed(2), "1.67"));
test("NH 766 headline range: 0.08 to 2.56 deaths a year (lib/range.js, same method as the district range)", () => {
  const r = deathsRange(run(nh766).perSegment);
  assert.equal(r.low.toFixed(2), "0.08");
  assert.equal(r.high.toFixed(2), "2.56");
  assert.equal(r.point.toFixed(2), "1.67");
});
test("NH 766 headline: cost INR 30,07,200 and 42 sites", () => {
  const r = run(nh766);
  assert.equal(r.totalCostINR, 3007200);
  assert.equal(fmtINR(r.totalCostINR), "30,07,200");
  assert.equal(r.perSegment.length, 42);
});
test("NH 766 with 9 local deaths in 3 years drops the figure to 0.63 (as in the README)", () => {
  const r = run(nh766, { localDeaths3y: 9, stretchKm: nh766.length_m / 1000 });
  assert.equal(r.totalDeathsAvoidedPerYear.toFixed(2), "0.63");
});
test("NH 766 headline equals the sum of its per-site rows and the cost the sum of site costs", () => {
  const r = run(nh766);
  assert.ok(Math.abs(r.perSegment.reduce((a, p) => a + p.deaths_avoided, 0) - r.totalDeathsAvoidedPerYear) < 1e-9);
  assert.equal(r.perSegment.reduce((a, p) => a + p.cost_inr, 0), r.totalCostINR);
});
test("NH 766: no site is counted twice (segment indices across sites are disjoint)", () => {
  const seen = new Set();
  for (const p of run(nh766).perSegment) for (const i of p.segments) { assert.ok(!seen.has(i), "segment " + i); seen.add(i); }
});
test("NH 766: deaths avoided never exceed the whole stretch's baseline deaths (0.4583 x 17.4462 = 8.0 / yr)", () => {
  assert.ok(run(nh766).totalDeathsAvoidedPerYear < 0.4583 * 17.4462);
});
for (const st of stretches.stretches) {
  test(`${st.id}: impact is positive, finite and below the stretch baseline`, () => {
    const r = run(st);
    assert.ok(r.totalDeathsAvoidedPerYear > 0 && Number.isFinite(r.totalDeathsAvoidedPerYear));
    assert.ok(r.totalDeathsAvoidedPerYear < 0.4583 * st.length_m / 1000);
    assert.ok(r.totalCostINR > 0);
  });
}
