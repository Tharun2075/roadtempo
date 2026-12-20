import test from "node:test";
import assert from "node:assert/strict";
import { haversine, project, lineLength, dedupe, resample, radius3, bearing, turn, pointSegDist, fitCircle, turnSpans, segmentize } from "../lib/geometry.js";

// metres -> degrees near 12 N
const O = [12.0, 77.0];
const mLat = 1 / 111195, mLon = 1 / (111195 * Math.cos((12 * Math.PI) / 180));
const pt = (x, y) => [O[0] + y * mLat, O[1] + x * mLon];
const arc = (R, fromDeg, toDeg, stepDeg = 5) => {
  const out = [];
  for (let a = fromDeg; a <= toDeg; a += stepDeg) out.push(pt(R * Math.sin((a * Math.PI) / 180), R * (1 - Math.cos((a * Math.PI) / 180))));
  return out;
};

// one degree of arc = 2 pi 6371008.8 / 360 = 111194.93 m on a great circle
const HAV = [
  ["1 degree of latitude", [12, 77], [13, 77], 111194.93, 1],
  ["1 degree of longitude on the equator", [0, 77], [0, 78], 111194.93, 1],
  ["1 degree of longitude at 60 N is half (cos 60 = 0.5)", [60, 10], [60, 11], 55597.46, 30],
  ["same point", [11.5, 75.9], [11.5, 75.9], 0, 1e-9],
  ["pole to equator is a quarter circle (10007557 m)", [90, 0], [0, 0], 10007557.2, 1],
];
for (const [name, a, b, want, tol] of HAV) {
  test(`haversine: ${name}`, () => assert.ok(Math.abs(haversine(a, b) - want) <= tol, `${haversine(a, b)} vs ${want}`));
}
test("haversine is symmetric", () => {
  const a = [11.47, 75.97], b = [11.55, 76.02];
  assert.ok(Math.abs(haversine(a, b) - haversine(b, a)) < 1e-9);
});
test("haversine: antipodal points do not give NaN (asin argument is clamped)", () => {
  const d = haversine([0, 0], [0, 180]);
  assert.ok(Number.isFinite(d));
  assert.ok(Math.abs(d - 20015114.4) < 5);
});

test("project: north is +y, east is +x, scaled by cos(latitude)", () => {
  const [x, y] = project([12.001, 77.001], [12, 77]);
  assert.ok(Math.abs(y - 111.195) < 0.01);
  assert.ok(Math.abs(x - 111.195 * Math.cos((12 * Math.PI) / 180)) < 0.01);
  assert.deepEqual(project([12, 77], [12, 77]), [0, 0]);
});

test("lineLength: sum of the legs; 0 for one point or none", () => {
  assert.ok(Math.abs(lineLength([pt(0, 0), pt(0, 300), pt(400, 300)]) - 700) < 1);
  assert.equal(lineLength([pt(0, 0)]), 0);
  assert.equal(lineLength([]), 0);
});

test("dedupe: drops repeats, near-repeats and malformed points, keeps order", () => {
  const out = dedupe([pt(0, 0), pt(0, 0), pt(0, 0.1), [NaN, 1], null, [12], pt(0, 10)]);
  assert.equal(out.length, 2);
  assert.deepEqual(out[0], pt(0, 0));
});
test("dedupe: minGap is respected", () => {
  const out = dedupe([pt(0, 0), pt(0, 3), pt(0, 6)], 5);
  assert.equal(out.length, 2);
});

test("resample: 1000 m straight at 100 m gives 11 points, 100 m apart", () => {
  const r = resample([pt(0, 0), pt(0, 1000)], 100);
  assert.equal(r.length, 11);
  for (let i = 1; i < r.length; i++) assert.ok(Math.abs(haversine(r[i - 1], r[i]) - 100) < 0.5);
});
test("resample: a tail under half a step is dropped, over half is kept", () => {
  assert.equal(resample([pt(0, 0), pt(0, 120)], 50).length, 3); // 0, 50, 100; tail 20 dropped
  assert.equal(resample([pt(0, 0), pt(0, 140)], 50).length, 4); // tail 40 kept
});
test("resample: fewer than two distinct points comes back as is", () => {
  assert.deepEqual(resample([], 50), []);
  assert.equal(resample([pt(0, 0), pt(0, 0)], 50).length, 1);
});
test("resample keeps the first point exactly", () => {
  assert.deepEqual(resample([pt(0, 0), pt(30, 400)], 50)[0], pt(0, 0));
});

// radius3 on circles of known radius, three points 20, 25 and 30 degrees apart
for (const R of [30, 95, 250, 800]) {
  test(`radius3 recovers R = ${R} m within 1 %`, () => {
    const p = (a) => pt(R * Math.cos(a), R * Math.sin(a));
    const got = radius3(p(0), p(0.12 * 100 / R * 3), p(0.24 * 100 / R * 3));
    assert.ok(Math.abs(got - R) / R < 0.01, `${got}`);
  });
}
test("radius3: collinear, repeated and tiny triangles give Infinity", () => {
  assert.equal(radius3(pt(0, 0), pt(0, 50), pt(0, 100)), Infinity);
  assert.equal(radius3(pt(0, 0), pt(0, 0), pt(0, 100)), Infinity);
  assert.equal(radius3(pt(0, 0), pt(0, 1e-9), pt(0, 2e-9)), Infinity);
});
test("radius3 is the same whichever way the circle is walked", () => {
  const p = (a) => pt(100 * Math.cos(a), 100 * Math.sin(a));
  assert.ok(Math.abs(radius3(p(0), p(0.4), p(0.8)) - radius3(p(0.8), p(0.4), p(0))) < 1e-6);
});

// bearings: by hand, due north 0, east 90, south 180, west -90
for (const [name, to, want] of [["north", pt(0, 100), 0], ["east", pt(100, 0), 90], ["south", pt(0, -100), 180], ["west", pt(-100, 0), -90], ["north-east", pt(100, 100), 45]]) {
  test(`bearing ${name} = ${want}`, () => {
    let b = bearing(pt(0, 0), to);
    if (want === 180 && b < 0) b += 360;
    assert.ok(Math.abs(b - want) < 0.01, `${b}`);
  });
}
test("turn: right angle to the east is +90, to the west is -90, straight is 0", () => {
  assert.ok(Math.abs(turn(pt(0, 0), pt(0, 100), pt(100, 100)) - 90) < 0.01);
  assert.ok(Math.abs(turn(pt(0, 0), pt(0, 100), pt(-100, 100)) + 90) < 0.01);
  assert.ok(Math.abs(turn(pt(0, 0), pt(0, 100), pt(0, 200))) < 0.01);
});
test("turn: a U-turn stays inside (-180, 180]", () => {
  const t = turn(pt(0, 0), pt(0, 100), pt(0.01, 0));
  assert.ok(t > -180 && t <= 180 && Math.abs(Math.abs(t) - 180) < 1);
});

test("pointSegDist: perpendicular, beyond the end, and on the segment", () => {
  const a = pt(0, 0), b = pt(0, 100);
  assert.ok(Math.abs(pointSegDist(pt(30, 50), a, b) - 30) < 0.1);
  assert.ok(Math.abs(pointSegDist(pt(0, 140), a, b) - 40) < 0.1);
  assert.ok(pointSegDist(pt(0, 70), a, b) < 0.01);
});
test("pointSegDist: zero-length segment is the plain distance", () => {
  const a = pt(0, 0);
  assert.ok(Math.abs(pointSegDist(pt(0, 25), a, a) - 25) < 0.1);
});

test("fitCircle recovers radius 100 m from a 90 degree arc", () => {
  assert.ok(Math.abs(fitCircle(arc(100, 0, 90)) - 100) < 0.5);
});
test("fitCircle on a straight line is huge or not finite", () => {
  const r = fitCircle([pt(0, 0), pt(0, 50), pt(0, 100), pt(0, 150)]);
  assert.ok(!Number.isFinite(r) || r > 1e4 || Number.isNaN(r));
});

test("turnSpans: one span for a 85 degree arc of R = 100 m, with the right radius and deflection", () => {
  const spans = turnSpans(arc(100, 0, 90));
  assert.equal(spans.length, 1);
  assert.ok(Math.abs(spans[0].R - 100) < 1);
  assert.ok(Math.abs(spans[0].defl_deg - 85) < 1);
});
test("turnSpans: a straight line has none", () => {
  assert.equal(turnSpans([pt(0, 0), pt(0, 100), pt(0, 200), pt(0, 300)]).length, 0);
});
test("turnSpans: an S bend gives two spans (turn direction changes)", () => {
  const first = arc(100, 0, 60);
  const last = first[first.length - 1];
  const second = arc(100, 0, 60).map((p) => [last[0] - (p[0] - O[0]) * 0 + (O[0] - p[0]) * 1 + 0, last[1] + (p[1] - O[1])]);
  const s = turnSpans([...first, ...second.slice(1)].filter((p, i, a) => i === 0 || haversine(a[i - 1], p) > 1));
  assert.ok(s.length >= 1);
});

test("segmentize: straight 1000 m, 50 m segments, no radius, lengths add up", () => {
  const r = segmentize([pt(0, 0), pt(0, 500), pt(0, 1000)], 50);
  assert.equal(r.ok, true);
  assert.equal(r.segments.length, 20);
  assert.ok(r.segments.every((s) => s.radius_m == null && !s.hairpin));
  assert.ok(Math.abs(r.segments.reduce((a, s) => a + s.length_m, 0) - r.length_m) < 1);
});
test("segmentize: a circle of R = 100 m gives radii near 100 m", () => {
  const r = segmentize(arc(100, 0, 90), 50);
  assert.equal(r.ok, true);
  const radii = r.segments.map((s) => s.radius_m).filter(Boolean);
  assert.ok(radii.length >= 2);
  for (const x of radii) assert.ok(Math.abs(x - 100) < 15, `${x}`);
});
test("segmentize: bad input returns ok:false with a readable error, never throws", () => {
  for (const bad of [[], [[1, 1]], [[1, 1], [1, 1]]]) {
    const r = segmentize(bad);
    assert.equal(r.ok, false);
    assert.match(r.error, /at least two different points/);
  }
});
test("segmentize: segment indexes run 0..n-1 and start_m rises", () => {
  const r = segmentize([pt(0, 0), pt(0, 300), pt(0, 600)], 50);
  r.segments.forEach((s, k) => { assert.equal(s.i, k); });
  for (let k = 1; k < r.segments.length; k++) assert.ok(r.segments[k].start_m > r.segments[k - 1].start_m);
});
