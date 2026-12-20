// Curve-radius validation (node tools/radius-test.mjs).
// App radius: 3-point circumradius on the 50 m resample (what RoadTempo shows).
// Independent radius: surveying identity R = arc length / total deflection (radians),
// measured on the RAW OpenStreetMap nodes of the same curve (no resampling).
// Rule fixed before looking: for each ghat NH stretch, the tightest non-hairpin curve with
// app radius >= 50 m is tested; also all curves with app radius 50-300 m are summarised.
import fs from "node:fs";
import { segmentize, haversine, turn } from "../lib/geometry.js";
const d = JSON.parse(fs.readFileSync(new URL("../data/stretches.json", import.meta.url)));

function rawArcRadius(coords, near) {
  let k = 0, best = Infinity;
  for (let i = 1; i < coords.length - 1; i++) { const h = haversine(coords[i], near); if (h < best) { best = h; k = i; } }
  const T = coords.map((_, i) => (i > 0 && i < coords.length - 1 ? turn(coords[i - 1], coords[i], coords[i + 1]) : 0));
  // apex = strongest turning raw vertex within 60 m of the segment
  for (let i = 1; i < coords.length - 1; i++) if (haversine(coords[i], near) < 60 && Math.abs(T[i]) > Math.abs(T[k])) k = i;
  const sgn = Math.sign(T[k]);
  if (!sgn) return null;
  let a = k, b = k;
  while (a > 1 && Math.sign(T[a - 1]) === sgn && Math.abs(T[a - 1]) >= 2) a--;
  while (b < coords.length - 2 && Math.sign(T[b + 1]) === sgn && Math.abs(T[b + 1]) >= 2) b++;
  let L = 0, D = 0;
  for (let i = a; i <= b; i++) {
    D += Math.abs(T[i]);
    L += haversine(coords[i - 1], coords[i]) / 2 + haversine(coords[i], coords[i + 1]) / 2;
  }
  return { R: L / ((D * Math.PI) / 180), nodes: b - a + 1, arc_m: L, defl_deg: D };
}

const out = { tested: [], summary: [] };
for (const id of ["nh766-thamarassery-ghat", "nh181-coonoor-ghat", "nh66-kashedi-ghat"]) {
  const st = d.stretches.find((s) => s.id === id);
  const seg = segmentize(st.coords, 50, "three-point").segments;
  const segNew = segmentize(st.coords, 50, "spans").segments;
  const curves = seg.filter((s) => s.radius_m && s.radius_m >= 50 && s.radius_m <= 300 && !s.hairpin).sort((x, y) => x.radius_m - y.radius_m);
  const seen = []; const errs = []; let over = 0; const errsN = []; let overN = 0;
  for (const c of curves) {
    if (seen.some((x) => Math.abs(x - c.start_m) < 200)) continue;
    seen.push(c.start_m);
    const r = rawArcRadius(st.coords, c.mid);
    if (!r || r.nodes < 2) continue;
    const e = Math.abs(c.radius_m - r.R) / r.R;
    errs.push(e); if (c.radius_m > r.R) over++;
    const nr = Math.min(...segNew.filter((x) => Math.abs(x.start_m - c.start_m) <= 50).map((x) => x.radius_m || Infinity));
    const eN = Math.abs(nr - r.R) / r.R; errsN.push(eN); if (nr > r.R) overN++;
    c._new = nr; c._eN = eN;
    if (out.tested.filter((t) => t.id === id).length === 0)
      out.tested.push({ id, at_km: +(c.start_m / 1000).toFixed(2), lat: +c.mid[0].toFixed(5), lon: +c.mid[1].toFixed(5), app_R: c.radius_m, raw_R: +r.R.toFixed(1), raw_nodes: r.nodes, arc_m: +r.arc_m.toFixed(0), defl_deg: +r.defl_deg.toFixed(0), err_pct: +(e * 100).toFixed(1), pass: e <= 0.2, new_R: +c._new.toFixed(1), new_err_pct: +(c._eN * 100).toFixed(1), new_pass: c._eN <= 0.2 });
  }
  errs.sort((x, y) => x - y);
  out.summary.push({ id, curves: errs.length, within20: errs.filter((e) => e <= 0.2).length, median_err_pct: +(errs[Math.floor(errs.length / 2)] * 100).toFixed(1), app_larger: over, new_within20: errsN.filter((e) => e <= 0.2).length, new_median_err_pct: +([...errsN].sort((x, y) => x - y)[Math.floor(errsN.length / 2)] * 100).toFixed(1), new_larger: overN });
}
console.log(JSON.stringify(out, null, 1));
