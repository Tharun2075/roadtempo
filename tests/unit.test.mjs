// node --test tests/*.test.mjs   (no dependencies)
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { haversine, resample, radius3, segmentize, fitCircle } from "../lib/geometry.js";
import { safeSpeed, curveSpeed, band } from "../lib/safespeed.js";
import { impact, pickCountermeasure } from "../lib/impact.js";
import { buildCsv, SITE_COLUMNS } from "../lib/csv.js";
import { deathsRange, cmfBounds } from "../lib/range.js";
import { analyse } from "../lib/analyse.js";
import { fetchOverpass, osmApiToOverpass, parseOsm } from "../lib/osm.js";

const rules = JSON.parse(fs.readFileSync(new URL("../data/irc-rules.json", import.meta.url)));
const cmf = JSON.parse(fs.readFileSync(new URL("../data/cmf.json", import.meta.url)));
const baseline = JSON.parse(fs.readFileSync(new URL("../data/baseline.json", import.meta.url)));
const stretches = JSON.parse(fs.readFileSync(new URL("../data/stretches.json", import.meta.url)));

// helpers: metres -> degrees near 12 N
const O = [12.0, 77.0];
const mLat = 1 / 111195, mLon = 1 / (111195 * Math.cos((12 * Math.PI) / 180));
const pt = (x, y) => [O[0] + y * mLat, O[1] + x * mLon];
const straight = (len, step = 25) => Array.from({ length: len / step + 1 }, (_, i) => pt(0, i * step));
function hairpin(R) {
  const line = [];
  for (let y = -400; y <= 0; y += 20) line.push(pt(-R, y));
  for (let a = 180; a >= 0; a -= 10) line.push(pt(R * Math.cos((a * Math.PI) / 180), R * Math.sin((a * Math.PI) / 180)));
  for (let y = -20; y >= -400; y -= 20) line.push(pt(R, y));
  return line;
}

test("haversine: 1 degree of latitude is about 111.2 km", () => {
  assert.ok(Math.abs(haversine([12, 77], [13, 77]) - 111195) < 50);
});

test("radius3 recovers a known circle and returns Infinity on a straight line", () => {
  const R = 95;
  const p = (a) => pt(R * Math.cos(a), R * Math.sin(a));
  assert.ok(Math.abs(radius3(p(0.1), p(0.6), p(1.1)) - R) < 0.5);
  assert.equal(radius3(pt(0, 0), pt(0, 50), pt(0, 100)), Infinity);
});

test("resample gives points about 50 m apart", () => {
  const r = resample(straight(1000), 50);
  assert.equal(r.length, 21);
  for (let i = 1; i < r.length; i++) assert.ok(Math.abs(haversine(r[i - 1], r[i]) - 50) < 0.5);
});

test("curve speed formula: R = 95 m -> 51.5 km/h -> 50", () => {
  assert.equal(curveSpeed(95, 0.07, 0.15), 50);
});

test("T3a straight road gives no speed cut", () => {
  const res = analyse(straight(2000), null, rules, { defaultPosted: 80 });
  assert.equal(res.ok, true);
  assert.ok(res.segments.length >= 39);
  for (const s of res.segments) {
    assert.equal(s.ruleId, "none");
    assert.equal(s.safe_kmh, 80);
    assert.equal(s.band, "ok");
  }
});

test("T3b 60 m hairpin gives a safe speed under 40 km/h", () => {
  const res = analyse(hairpin(60), null, rules, { defaultPosted: 80 });
  assert.equal(res.ok, true);
  const min = Math.min(...res.segments.map((s) => s.safe_kmh));
  assert.ok(min < 40, `min safe speed ${min}`);
  assert.ok(res.segments.some((s) => s.hairpin));
  assert.ok(res.segments.some((s) => s.band === "crit"));
  const r = Math.min(...res.segments.map((s) => s.radius_m || Infinity));
  assert.ok(r > 40 && r < 80, `radius ${r}`);
});

test("T3c duplicate nodes: all duplicates -> readable message; mixed duplicates -> computes without NaN", () => {
  const dup = [pt(0, 0), pt(0, 0), pt(0, 0)];
  const r1 = segmentize(dup);
  assert.equal(r1.ok, false);
  assert.match(r1.error, /Cannot compute/);
  const mixed = straight(1000).flatMap((p) => [p, p]);
  const r2 = analyse(mixed, null, rules, {});
  assert.equal(r2.ok, true);
  for (const s of r2.segments) assert.ok(Number.isFinite(s.safe_kmh) && Number.isFinite(s.length_m));
});

test("T3d two nodes -> readable 'cannot compute' message, no crash", () => {
  const r = analyse([pt(0, 0), pt(0, 1000)], null, rules, {});
  assert.equal(r.ok, false);
  assert.match(r.error, /Cannot compute/);
  const tiny = analyse([pt(0, 0), pt(0, 30), pt(0, 60)], null, rules, {});
  assert.equal(tiny.ok, false);
  assert.match(tiny.error, /Cannot compute/);
  assert.equal(analyse([], null, rules, {}).ok, false);
  assert.equal(analyse(null, null, rules, {}).ok, false);
});

test("safeSpeed takes the lowest applicable rule", () => {
  const r = safeSpeed({ radius_m: 300, village: true, junction: true, posted_kmh: 80 }, rules);
  assert.equal(r.ruleId, "village");
  assert.equal(r.kmh, rules.rules.find((x) => x.id === "village").safe_kmh);
  assert.equal(band(80, 60), "warn");
  assert.equal(band(80, 50), "crit");
  assert.equal(band(60, 60), "ok");
});

test("T5 impact arithmetic recomputes by hand to 2 decimals on a bundled stretch", () => {
  const st = stretches.stretches[0];
  const segs = st.segments.map((s) => ({ ...s }));
  for (const s of segs) { const r = safeSpeed(s, rules); s.safe_kmh = r.kmh; s.ruleId = r.ruleId; s.band = band(s.posted_kmh, s.safe_kmh); }
  const im = impact(segs, cmf, baseline);
  let hand = 0;
  for (const p of im.perSegment) {
    if (!p.countermeasure) continue;
    const rate = p.nh ? baseline.nh_deaths_per_km_year : baseline.rural_deaths_per_km_year;
    const share = p.countermeasure.target_share ?? 1;
    hand += rate * (p.length_m / 1000) * share * (1 - p.countermeasure.cmf);
    assert.match(p.countermeasure.cmf_source_url, /^https:\/\//);
  }
  assert.equal(hand.toFixed(2), im.totalDeathsAvoidedPerYear.toFixed(2));
  assert.ok(im.totalDeathsAvoidedPerYear > 0);
  assert.ok(im.arithmetic.length === im.perSegment.length + 2);
  assert.match(im.arithmetic[0], /national prior/);
  assert.equal(im.baseline_used, "prior");
});

test("every bundled stretch has segments, way ids and a fetch date", () => {
  assert.equal(stretches.stretches.length, 5);
  for (const s of stretches.stretches) {
    assert.ok(s.segments.length >= 100, s.id);
    assert.ok(s.osm_way_ids.length > 0 && /\d{4}-\d{2}-\d{2}/.test(s.fetched_utc), s.id);
    assert.ok(s.length_m >= 5000 && s.length_m <= 20000, s.id);
  }
  assert.ok(stretches.stretches.some((s) => s.segments.some((x) => x.hairpin)), "at least one ghat with hairpins");
});

test("T4 Overpass failure: fetchOverpass rejects quickly; analyse still computes curves without OSM", async () => {
  const failing = async () => { throw new TypeError("Failed to fetch"); };
  await assert.rejects(fetchOverpass([12, 77, 12.01, 77.01], { fetchFn: failing, timeoutMs: 2000 }));
  const errorPage = async () => ({ ok: true, status: 200, text: async () => "<html>runtime error</html>" });
  await assert.rejects(fetchOverpass([12, 77, 12.01, 77.01], { fetchFn: errorPage, timeoutMs: 2000 }));
  const hang = () => new Promise(() => {});
  const t0 = Date.now();
  await assert.rejects(fetchOverpass([12, 77, 12.01, 77.01], { fetchFn: hang, timeoutMs: 300 }), /no Overpass answer/);
  assert.ok(Date.now() - t0 < 2000);
  const res = analyse(hairpin(60), null, rules, {});
  assert.equal(res.ok, true);
});

test("OSM API answer converts to the Overpass shape", () => {
  const api = { elements: [
    { type: "node", id: 1, lat: 12, lon: 77 }, { type: "node", id: 2, lat: 12.001, lon: 77 }, { type: "node", id: 3, lat: 12.001, lon: 77.001 },
    { type: "node", id: 4, lat: 12.0005, lon: 77.0005, tags: { amenity: "school", name: "ZP school" } },
    { type: "way", id: 10, nodes: [1, 2, 3], tags: { highway: "trunk", ref: "NH44", maxspeed: "60" } },
  ] };
  const osm = parseOsm(osmApiToOverpass(api));
  assert.equal(osm.roads.length, 1);
  assert.equal(osm.schools.length, 1);
});

test("fitCircle recovers a radius from noisy-free arc points", () => {
  const R = 120;
  const pts = [0, 0.2, 0.4, 0.6, 0.8].map((a) => pt(R * Math.cos(a), R * Math.sin(a)));
  assert.ok(Math.abs(fitCircle(pts) - R) < 1);
});

test("turn-span radius recovers a sparse 150 m curve that the 3-point resample misses; dense noisy points use the smoothed method", () => {
  const R = 150, th = Math.PI * 150 / 180, line = [];
  for (let y = -400; y < 0; y += 100) line.push(pt(0, y));
  for (let k = 0; k < 4; k++) { const a = (th * k) / 3; line.push(pt(R - R * Math.cos(a), R * Math.sin(a))); }
  const [x0, y0] = [R - R * Math.cos(th), R * Math.sin(th)];
  for (let d = 100; d <= 400; d += 100) line.push(pt(x0 + Math.sin(th) * d, y0 + Math.cos(th) * d));
  const minR = (m) => Math.min(...segmentize(line, 50, m).segments.map((s) => s.radius_m || Infinity));
  assert.ok(Math.abs(minR("auto") - R) / R < 0.05, `auto ${minR("auto")}`);
  assert.ok(Math.abs(minR("three-point") - R) / R > 0.2);
  // straight GPS trace every 5 m with +-1 m noise must not invent tight curves
  let seed = 3; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 2;
  const gps = Array.from({ length: 300 }, (_, i) => pt(rnd(), i * 5));
  const r = Math.min(...segmentize(gps).segments.map((s) => s.radius_m || Infinity));
  assert.ok(r > 300, `noisy straight gave R ${r}`);
});

test("local deaths override replaces the national prior: rate = deaths / 3 / km", () => {
  const st = stretches.stretches[0];
  const segs = st.segments.map((s) => ({ ...s }));
  for (const s of segs) { const r = safeSpeed(s, rules); s.safe_kmh = r.kmh; s.ruleId = r.ruleId; s.band = band(s.posted_kmh, s.safe_kmh); }
  const km = 15;
  const prior = impact(segs, cmf, baseline);
  const im = impact(segs, cmf, baseline, { localDeaths3y: 9, stretchKm: km });
  assert.equal(im.baseline_used, "local");
  assert.equal(im.local_rate, 9 / 3 / km);
  assert.match(im.arithmetic[0], /LOCAL, 9 deaths in 3 years/);
  let hand = 0;
  for (const p of im.perSegment) if (p.countermeasure) {
    assert.equal(p.baseline_rate, +(0.2).toFixed(4));
    assert.match(p.baseline_kind, /^local/);
    hand += 0.2 * (p.length_m / 1000) * (p.countermeasure.target_share ?? 1) * (1 - p.countermeasure.cmf);
  }
  assert.equal(hand.toFixed(4), im.totalDeathsAvoidedPerYear.toFixed(4));
  assert.ok(im.totalDeathsAvoidedPerYear < prior.totalDeathsAvoidedPerYear);
  // zero local deaths -> zero avoided; bad input -> prior kept
  assert.equal(impact(segs, cmf, baseline, { localDeaths3y: 0, stretchKm: km }).totalDeathsAvoidedPerYear, 0);
  assert.equal(impact(segs, cmf, baseline, { localDeaths3y: NaN, stretchKm: km }).baseline_used, "prior");
});

test("fix1 design-speed cap: a gentle curve never shows a safe speed above 100 km/h (IRC:73 Table 2)", () => {
  const r = safeSpeed({ radius_m: 900, posted_kmh: 120 }, rules);
  assert.equal(r.kmh, 100);
  assert.equal(r.ruleId, "design-nh");
  assert.match(r.reason, /design-speed cap 100/);
  const s = safeSpeed({ radius_m: null, posted_kmh: 120 }, rules);
  assert.equal(s.kmh, 100);
  const t = safeSpeed({ radius_m: null, posted_kmh: 70 }, rules);
  assert.equal(t.kmh, 70);
  assert.equal(t.ruleId, "none");
  for (const st of stretches.stretches) for (const seg of st.segments) assert.ok(safeSpeed(seg, rules).kmh <= 100, `${st.id} seg ${seg.i}`);
});

test("fix2 hilly terrain uses e = 0.10 (IRC:73 hilly areas); a stretch with a hairpin is hilly", () => {
  // R = 80 m: plain e = 0.07, hilly e = 0.10
  const plain = safeSpeed({ radius_m: 80, posted_kmh: 70 }, rules, { terrain: "plain" });
  const hilly = safeSpeed({ radius_m: 80, posted_kmh: 70 }, rules, { terrain: "hilly" });
  assert.equal(plain.kmh, 45); // sqrt(127*80*0.22) = 47.3 -> 45
  assert.equal(hilly.kmh, 50); // sqrt(127*80*0.25) = 50.4 -> 50
  assert.match(hilly.reason, /0\.1 \+ 0\.15/);
  const hp = analyse(hairpin(60), null, rules, {});
  assert.equal(hp.terrain, "hilly");
  const st = analyse(straight(1000), null, rules, {});
  assert.equal(st.terrain, "plain");
  assert.equal(analyse(straight(1000), null, rules, { terrain: "hilly" }).terrain, "hilly");
});

test("fix5 a curve split by one junction segment is one curve site, costed once", async () => {
  const { sitesOf } = await import("../lib/impact.js");
  const mk = (i, ruleId) => ({ i, ruleId, band: "crit", length_m: 50, safe_kmh: ruleId === "curve" ? 40 : 50, posted_kmh: 80, nh: true });
  const segs = [mk(0, "curve"), mk(1, "curve"), mk(2, "junction"), mk(3, "curve"), { i: 4, ruleId: "none", band: "ok", length_m: 50 }, mk(5, "curve")];
  const sites = sitesOf(segs);
  const curves = sites.filter((s) => s.type === "curve");
  assert.equal(curves.length, 1); // 0-1 + 3 joined across the junction, 5 joined across one green segment
  assert.deepEqual(curves[0].segments, [0, 1, 3, 5]);
  assert.equal(curves[0].length_m, 200);
  assert.equal(sites.filter((s) => s.type === "junction").length, 1);
  const two = sitesOf([mk(0, "curve"), mk(1, "junction"), mk(2, "junction"), mk(3, "curve")]);
  assert.equal(two.filter((s) => s.type === "curve").length, 2); // two segments apart -> separate sites
  const im = impact(segs, cmf, baseline);
  assert.equal(im.perSegment.filter((p) => p.type === "curve").length, 1);
});

test("fix4 one length: segment lengths are along the road and add up to the stretch length", () => {
  for (const line of [hairpin(60), straight(1010), straight(1030)]) {
    const r = segmentize(line, 50);
    assert.ok(r.ok);
    const sum = r.segments.reduce((a, s) => a + s.length_m, 0);
    assert.ok(Math.abs(sum - r.length_m) < 0.5, `sum ${sum} vs ${r.length_m}`);
    const last = r.segments[r.segments.length - 1];
    assert.ok(Math.abs(haversine(last.to, line[line.length - 1])) < 0.01, "last segment ends at the true end");
    r.segments.slice(0, -1).forEach((s, k) => { assert.equal(s.length_m, 50); assert.equal(s.start_m, k * 50); });
    r.segments.forEach((s) => assert.ok(s.chord_m <= s.length_m + 0.5));
  }
  // on the hairpin the chords cut corners, so chord sum < along-road sum
  const hp = segmentize(hairpin(60), 50);
  assert.ok(hp.segments.reduce((a, s) => a + s.chord_m, 0) < hp.length_m);
});

test("shown safe speed is min(design cap 100, posted): a gentle curve under a 70 km/h limit shows 70, green", () => {
  const r = safeSpeed({ radius_m: 900, posted_kmh: 70 }, rules);
  assert.equal(r.kmh, 70);
  assert.equal(r.ruleId, "none");
  assert.equal(r.reason, "no curve limit; posted 70 km/h applies");
  assert.equal(band(70, r.kmh), "ok");
  const c = safeSpeed({ radius_m: 200, posted_kmh: 60 }, rules); // curve allows 75 > posted 60
  assert.equal(c.kmh, 60);
  assert.match(c.reason, /posted 60 km\/h applies/);
  for (const st of stretches.stretches) for (const seg of st.segments) {
    const k = safeSpeed(seg, rules, { terrain: st.terrain }).kmh;
    assert.ok(k <= Math.min(100, seg.posted_kmh), `${st.id} seg ${seg.i}: ${k}`);
  }
});

test("picker prefers fixes without a weak-evidence note; weak only when nothing else applies", () => {
  for (const type of ["curve", "village", "school", "junction"]) {
    const { best, options } = pickCountermeasure(type, cmf);
    if (options.some((c) => !c.weak)) assert.ok(!best.weak, `${type}: picked weak ${best.id}`);
    else assert.ok(best, `${type}: a weak fix is still picked when it is the only kind`);
  }
  assert.equal(pickCountermeasure("curve", cmf).best.id, "curve-markings");
});

test("transverse bars are never picked or offered for a curve site", () => {
  assert.ok(!pickCountermeasure("curve", cmf).options.some((c) => c.id === "transverse-bars"));
  for (const st of stretches.stretches) {
    const segs = st.segments.map((s) => ({ ...s }));
    for (const s of segs) { const r = safeSpeed(s, rules, { terrain: st.terrain }); s.safe_kmh = r.kmh; s.ruleId = r.ruleId; s.band = band(s.posted_kmh, s.safe_kmh); }
    for (const p of impact(segs, cmf, baseline).perSegment)
      if (p.type === "curve" && p.countermeasure) assert.notEqual(p.countermeasure.id, "transverse-bars", `${st.id} site ${p.site}`);
  }
});

test("CSV builder: header as shown, one row per site, quoting and formula guard", () => {
  const cm = { name: 'Sign, "big"', cmf: 0.7 };
  const csv = buildCsv([
    { site: 1, type: "curve", segments: [4, 5], length_m: 99.6, posted_kmh: 70, safe_kmh: 40, countermeasure: cm, deaths_avoided: 0.12345, cost_inr: 1000.4 },
    { site: 2, type: "village", segments: [9], length_m: 50, countermeasure: null, deaths_avoided: 0, cost_inr: 0 },
  ]);
  const lines = csv.trimEnd().split("\r\n");
  assert.equal(lines[0], SITE_COLUMNS.join(","));
  assert.equal(lines.length, 3);
  assert.equal(lines[1], '1,curve,5-6,100,70,40,"Sign, ""big""",0.7,0.1235,1000');
  assert.equal(lines[2], "2,village,10-10,50,,,no cited countermeasure,,0.0000,0");
  assert.ok(buildCsv([{ site: 1, type: "=x", segments: [0], length_m: 1, countermeasure: null, deaths_avoided: 0, cost_inr: 0 }]).includes(",'=x,"));
  assert.equal(buildCsv([]), SITE_COLUMNS.join(",") + "\r\n");
});

test("deaths range on NH 766: low sets weak fixes to CMF 1.0 and uses the CI bound, high uses the lower CI bound", () => {
  const st = stretches.stretches[0];
  const segs = st.segments.map((s) => ({ ...s }));
  for (const s of segs) { const r = safeSpeed(s, rules, { terrain: "hilly" }); s.safe_kmh = r.kmh; s.ruleId = r.ruleId; s.band = band(s.posted_kmh, s.safe_kmh); }
  const im = impact(segs, cmf, baseline);
  assert.equal(im.totalDeathsAvoidedPerYear.toFixed(2), "1.67"); // the headline on the site
  const r = deathsRange(im.perSegment);
  assert.equal(r.point.toFixed(4), im.totalDeathsAvoidedPerYear.toFixed(4));
  assert.ok(r.low < r.point && r.point <= r.high);
  // by hand: curve-markings CMF 0.693, SE 0.144 -> upper bound 0.975; weak fixes -> 1.0 -> no deaths avoided
  let low = 0;
  for (const p of im.perSegment) {
    const c = p.countermeasure; if (!c) continue;
    const base = p.baseline_rate * (p.length_m / 1000) * p.target_share;
    if (c.id === "curve-markings") low += base * (1 - Math.min(1, 0.693 + 1.96 * 0.144));
    else if (c.weak) low += 0;
    else low += base * (1 - c.cmf);
  }
  assert.equal(r.low.toFixed(4), low.toFixed(4));
  assert.deepEqual(cmfBounds({ cmf: 0.6, weak: "x" }), { cmfForLow: 1, cmfForHigh: 0.6, hasCI: false });
  assert.equal(r.low.toFixed(2), "0.08");
  assert.equal(r.high.toFixed(2), "2.56");
});
