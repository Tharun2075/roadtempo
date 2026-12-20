// Known-truth check: circular curves of radius R traced with only n nodes (as OSM mappers do),
// between 400 m tangents. Compares old (3-point on 50 m resample) and new (turn-span) radius.
import { segmentize } from "../lib/geometry.js";
const mLat = 1 / 111195, mLon = 1 / (111195 * Math.cos((12 * Math.PI) / 180));
const pt = (x, y) => [12 + y * mLat, 77 + x * mLon];
let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 2;
const JIT = +(process.env.JITTER_M || 0);
function curve(R, defl, n) {
  const th = (defl * Math.PI) / 180, line = [];
  for (let y = -400; y < 0; y += 100) line.push(pt(0, y));
  for (let k = 0; k <= n - 1; k++) { const a = (th * k) / (n - 1); line.push(pt(R - R * Math.cos(a) + JIT * rnd(), R * Math.sin(a) + JIT * rnd())); }
  const ex = pt(R - R * Math.cos(th), R * Math.sin(th)), dir = [Math.sin(th), Math.cos(th)];
  const [x0, y0] = [R - R * Math.cos(th), R * Math.sin(th)];
  for (let d = 100; d <= 400; d += 100) line.push(pt(x0 + dir[0] * d, y0 + dir[1] * d));
  return line;
}
const rows = []; const tally = { old: 0, neu: 0, n: 0 };
for (const R of [30, 50, 80, 150, 300]) for (const defl of [45, 90, 150]) for (const n of [3, 4, 6, 8]) {
  if (R * (defl * Math.PI / 180) < 20) continue;
  const line = curve(R, defl, n);
  const minR = (m) => Math.min(...segmentize(line, 50, m).segments.map((s) => s.radius_m || Infinity));
  const o = minR("three-point"), w = minR("spans");
  const eo = Math.abs(o - R) / R, ew = Math.abs(w - R) / R;
  tally.n++; if (eo <= 0.2) tally.old++; if (ew <= 0.2) tally.neu++;
  rows.push({ R, defl, n, old: +o.toFixed(0), new: +w.toFixed(0) });
}
console.log(JSON.stringify({ tally, rows: process.argv[2] ? rows : undefined }));
