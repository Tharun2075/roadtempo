import test from "node:test";
import assert from "node:assert/strict";
import { makeWindows, pointLineDist, lineHitRate, sampleClassMatched, pValuePlus1, wilson, pctRank, topBy } from "../lib/windows.js";
import { rng } from "../lib/backtest.js";

const seg = (i, h = "primary", posted = 60, safe = 40) => [12.9 + i * 0.00045, 77.5, h, posted, safe];
test("windows: 10 segments each, short tail joins previous", () => {
  const w = makeWindows([{ id: "a", ref: "A", segs: Array.from({ length: 24 }, (_, i) => seg(i)) }]);
  assert.deepEqual(w.map((x) => x.line.length), [10, 14]);
  const w2 = makeWindows([{ id: "b", ref: "B", segs: Array.from({ length: 25 }, (_, i) => seg(i)) }]);
  assert.deepEqual(w2.map((x) => x.line.length), [10, 10, 5]);
  const w3 = makeWindows([{ id: "c", ref: "C", segs: Array.from({ length: 3 }, (_, i) => seg(i)) }]);
  assert.equal(w3.length, 1);
});
test("windows: class is the modal tag, link folded; gap is mean positive posted-safe", () => {
  const segs = [seg(0, "trunk", 60, 60), seg(1, "secondary", 60, 30), seg(2, "secondary_link", 30, 50)];
  const [w] = makeWindows([{ id: "d", ref: "D", segs }]);
  assert.equal(w.cls, "secondary");
  assert.equal(w.gap, 10);
});
test("pointLineDist: perpendicular and endpoint", () => {
  const line = [[12.9, 77.5], [12.9, 77.51]];
  assert.ok(Math.abs(pointLineDist([12.901, 77.505], line) - 111.2) < 1);
  assert.ok(Math.abs(pointLineDist([12.9, 77.52], line) - 1084) < 5);
  assert.equal(lineHitRate([[12.901, 77.505], [13, 77]], [line], 250), 0.5);
});
test("B2 matches class counts", () => {
  const byClass = { primary: [{ cls: "primary", id: 1 }, { cls: "primary", id: 2 }, { cls: "primary", id: 3 }], trunk: [{ cls: "trunk", id: 4 }] };
  const top = [{ cls: "primary" }, { cls: "primary" }, { cls: "trunk" }];
  const s = sampleClassMatched(byClass, top, rng(1));
  assert.equal(s.filter((x) => x.cls === "primary").length, 2);
  assert.equal(s.filter((x) => x.cls === "trunk").length, 1);
  assert.equal(new Set(s.map((x) => x.id)).size, 3);
});
test("p with +1, Wilson, percentile, topBy", () => {
  assert.equal(pValuePlus1([0.1, 0.2, 0.3], 0.2), 0.75);
  assert.equal(pValuePlus1([0.1], 0.5), 0.5);
  const [lo, hi] = wilson(13, 56);
  assert.ok(lo > 0.13 && lo < 0.15 && hi > 0.35 && hi < 0.37);
  assert.deepEqual(pctRank([3, 1, 1, 2]), [1, 1 / 6, 1 / 6, 2 / 3]);
  assert.deepEqual(topBy([{ id: 0 }, { id: 1 }, { id: 2 }], [1, 2, 2], 2).map((w) => w.id), [1, 2]);
});
