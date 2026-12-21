import test from "node:test";
import assert from "node:assert/strict";
import { rng, sample, hav, hitRate, sampleSameClass, pValue, backtest } from "../lib/backtest.js";

test("rng is seeded and repeatable", () => {
  const a = rng(5), b = rng(5), c = rng(6);
  const x = [a(), a(), a()];
  assert.deepEqual(x, [b(), b(), b()]); assert.notEqual(x[0], c());
  assert.ok(x.every((v) => v >= 0 && v < 1));
});
test("sample gives k distinct items, capped at the array length", () => {
  const s = sample([1, 2, 3, 4, 5, 6], 4, rng(1));
  assert.equal(s.length, 4); assert.equal(new Set(s).size, 4);
  assert.equal(sample([1, 2], 5, rng(1)).length, 2);
});
test("hav: 0.001 deg latitude is about 111 m", () => assert.ok(Math.abs(hav([12, 77], [12.001, 77]) - 111.2) < 0.5));
test("hitRate counts spots with a point within r", () => {
  const spots = [[12, 77], [12.01, 77]];
  assert.equal(hitRate(spots, [[12.0005, 77]], 100), 0.5);
  assert.equal(hitRate(spots, [[12.0005, 77]], 50), 0);
  assert.equal(hitRate([], [[12, 77]], 100), null);
});
test("sampleSameClass keeps the class mix of the top N", () => {
  const mids = [...Array(50)].map((_, i) => [12, 77, i % 2 ? "primary" : "trunk"]);
  const top = [[0, 0, "trunk"], [0, 0, "trunk"], [0, 0, "trunk"], [0, 0, "primary"]];
  const d = sampleSameClass(mids, top, rng(3));
  assert.equal(d.filter((m) => m[2] === "trunk").length, 3); assert.equal(d.filter((m) => m[2] === "primary").length, 1);
});
test("pValue is the share of draws >= ours, ties count", () => {
  assert.equal(pValue(0.5, [0.1, 0.5, 0.6, 0.2]), 0.5);
  assert.equal(pValue(1, [0, 0]), 0);
});
test("backtest: sites sitting on the spots beat random with p near 0; repeatable", () => {
  const mids = [...Array(400)].map((_, i) => [12 + (i % 20) * 0.01, 77 + Math.floor(i / 20) * 0.01, "primary"]);
  const spots = [[12.003, 77.003], [12.103, 77.103]];
  const sites = [...spots.map((p) => ({ at: p, highway: "primary" })), ...mids.slice(0, 10).map((m) => ({ at: m, highway: "primary" }))];
  const opt = { sites, mids, spots, Ns: [5], radii: [100], draws: 200 };
  const [r] = backtest(opt);
  assert.equal(r.ours, 1); assert.equal(r.hits, 2); assert.ok(r.random_all.p < 0.05 && r.random_same_class.p < 0.05);
  assert.deepEqual(backtest(opt), [r]);
});
