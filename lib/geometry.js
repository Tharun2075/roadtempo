// RoadTempo geometry: small, dependency-free. Points are [lat, lon] in degrees.
// MIT licence, see LICENSE.

const R_EARTH = 6371008.8; // mean Earth radius, metres
const toRad = (d) => (d * Math.PI) / 180;

/** Great-circle distance in metres between a and b ([lat, lon]). */
export function haversine(a, b) {
  const dLat = toRad(b[0] - a[0]);
  const dLon = toRad(b[1] - a[1]);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a[0])) * Math.cos(toRad(b[0])) * Math.sin(dLon / 2) ** 2;
  return 2 * R_EARTH * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** Local flat projection (metres) around an origin; fine for spans of a few km. */
export function project(p, origin) {
  const x = toRad(p[1] - origin[1]) * R_EARTH * Math.cos(toRad(origin[0]));
  const y = toRad(p[0] - origin[0]) * R_EARTH;
  return [x, y];
}

/** Total length of a polyline in metres. */
export function lineLength(line) {
  let L = 0;
  for (let i = 1; i < line.length; i++) L += haversine(line[i - 1], line[i]);
  return L;
}

/** Drop consecutive points closer than minGap metres (duplicate OSM nodes, double clicks). */
export function dedupe(line, minGap = 0.5) {
  const out = [];
  for (const p of line) {
    if (!Array.isArray(p) || p.length < 2 || !isFinite(p[0]) || !isFinite(p[1])) continue;
    if (out.length === 0 || haversine(out[out.length - 1], p) >= minGap) out.push([+p[0], +p[1]]);
  }
  return out;
}

/** Points every `step` metres along the line (start included; end kept if the tail is over step/2). */
export function resample(line, step = 50) {
  const pts = dedupe(line);
  if (pts.length < 2) return pts.slice();
  const out = [pts[0]];
  let carry = 0; // distance walked since the last emitted point
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const d = haversine(a, b);
    let pos = step - carry; // distance along a->b of the next sample
    while (pos <= d) {
      const t = pos / d;
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      pos += step;
    }
    carry = d - (pos - step);
  }
  const last = pts[pts.length - 1];
  if (carry > step / 2) out.push(last);
  return out;
}

/** Radius (m) of the circle through three points; Infinity if they are collinear or degenerate. */
export function radius3(p0, p1, p2) {
  const a = project(p0, p1);
  const c = project(p2, p1);
  const b = [0, 0];
  const ab = Math.hypot(a[0] - b[0], a[1] - b[1]);
  const bc = Math.hypot(c[0] - b[0], c[1] - b[1]);
  const ca = Math.hypot(a[0] - c[0], a[1] - c[1]);
  const cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const area2 = Math.abs(cross); // twice the triangle area
  if (ab < 1e-6 || bc < 1e-6 || ca < 1e-6 || area2 < 1e-6) return Infinity;
  const r = (ab * bc * ca) / (2 * area2);
  return r > 1e5 ? Infinity : r;
}

/** Bearing in degrees (0 = north, clockwise). */
export function bearing(a, b) {
  const p = project(b, a);
  return (Math.atan2(p[0], p[1]) * 180) / Math.PI;
}

/** Signed heading change in degrees from a->b to b->c, in (-180, 180]. */
export function turn(a, b, c) {
  let d = bearing(b, c) - bearing(a, b);
  while (d <= -180) d += 360;
  while (d > 180) d -= 360;
  return d;
}

/** Shortest distance (m) from point p to segment a-b. */
export function pointSegDist(p, a, b) {
  const A = project(a, p);
  const B = project(b, p);
  const dx = B[0] - A[0];
  const dy = B[1] - A[1];
  const L2 = dx * dx + dy * dy;
  let t = L2 > 0 ? -(A[0] * dx + A[1] * dy) / L2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(A[0] + t * dx, A[1] + t * dy);
}

/**
 * Least-squares (Kasa) circle fit through many points; returns radius in m.
 * Used only by the curve-radius validation as an independent measure.
 */
export function fitCircle(points) {
  const o = points[Math.floor(points.length / 2)];
  const P = points.map((p) => project(p, o));
  let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, sxz = 0, syz = 0, sz = 0;
  const n = P.length;
  for (const [x, y] of P) {
    const z = x * x + y * y;
    sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y; sxz += x * z; syz += y * z; sz += z;
  }
  // Solve [sxx sxy sx; sxy syy sy; sx sy n] [A B C] = -[sxz syz sz]
  const M = [[sxx, sxy, sx, -sxz], [sxy, syy, sy, -syz], [sx, sy, n, -sz]];
  for (let i = 0; i < 3; i++) {
    let piv = i;
    for (let r = i + 1; r < 3; r++) if (Math.abs(M[r][i]) > Math.abs(M[piv][i])) piv = r;
    [M[i], M[piv]] = [M[piv], M[i]];
    if (Math.abs(M[i][i]) < 1e-12) return Infinity;
    for (let r = 0; r < 3; r++) {
      if (r === i) continue;
      const f = M[r][i] / M[i][i];
      for (let c = i; c < 4; c++) M[r][c] -= f * M[i][c];
    }
  }
  const A = M[0][3] / M[0][0], B = M[1][3] / M[1][1], C = M[2][3] / M[2][2];
  const r2 = (A * A + B * B) / 4 - C;
  return r2 > 0 ? Math.sqrt(r2) : Infinity;
}


/**
 * Curve radii from the raw nodes (no resampling). A turn span is a run of consecutive nodes that
 * turn the same way by at least minTurn degrees. Its radius is a least-squares (Kasa) circle fit
 * through the span nodes when there are 3 or more, else arc length / deflection (R = L / delta),
 * with L = half of each edge next to a turning node. Returns [{start_m, end_m, R, nodes, defl_deg}].
 */
export function turnSpans(line, minTurn = 1) {
  const pts = dedupe(line);
  const n = pts.length;
  if (n < 3) return [];
  const along = [0];
  for (let i = 1; i < n; i++) along.push(along[i - 1] + haversine(pts[i - 1], pts[i]));
  const T = pts.map((_, i) => (i > 0 && i < n - 1 ? turn(pts[i - 1], pts[i], pts[i + 1]) : 0));
  const spans = [];
  let i = 1;
  while (i < n - 1) {
    if (Math.abs(T[i]) < minTurn) { i++; continue; }
    const sg = Math.sign(T[i]);
    let b = i;
    while (b + 1 < n - 1 && Math.sign(T[b + 1]) === sg && Math.abs(T[b + 1]) >= minTurn) b++;
    let L = 0, D = 0;
    for (let k = i; k <= b; k++) {
      D += Math.abs(T[k]);
      // half of each neighbouring edge, capped at 30 m so a long straight next to a corner
      // node does not inflate the radius (a larger radius would give a too-high safe speed)
      L += Math.min((along[k] - along[k - 1]) / 2, 30) + Math.min((along[k + 1] - along[k]) / 2, 30);
    }
    let R = L / ((D * Math.PI) / 180);
    if (b - i + 1 >= 3) {
      const f = fitCircle(pts.slice(i, b + 1));
      if (isFinite(f)) R = f;
    }
    const half = (k) => (along[k + 1] - along[k - 1]) / 4;
    spans.push({ start_m: along[i] - half(i), end_m: along[b] + half(b), R, nodes: b - i + 1, defl_deg: D });
    i = b + 1;
  }
  return spans;
}

/**
 * Cut a line into ~step-metre segments with geometry attributes.
 * Returns {ok:false, error} with a readable message when the input cannot be computed.
 * Each segment: {i, from:[lat,lon], to:[lat,lon], mid, length_m (along the road), chord_m (straight from->to),
 * start_m (along the road), radius_m, deflection_deg, hairpin}. The segment lengths add up to length_m of the result.
 */
export function segmentize(line, step = 50, radiusMethod = "auto") {
  const clean = dedupe(line || []);
  if (clean.length < 2) {
    return { ok: false, error: "Cannot compute: the stretch needs at least two different points (duplicate points are removed first)." };
  }
  if (clean.length < 3) {
    return { ok: false, error: "Cannot compute curves: the stretch has only 2 points, so its shape is unknown. Draw it along the road or paste more survey points." };
  }
  const total = lineLength(clean);
  if (total < 2 * step) {
    return {
      ok: false,
      error: `Cannot compute: the stretch is ${Math.round(total)} m long; RoadTempo needs at least ${2 * step} m to measure a curve.`,
    };
  }
  const pts = resample(clean, step);
  // snap the last sample to the true end of the line, so the segments cover the whole road:
  // every segment is `step` m along the road except the last one, which takes the remainder
  const end = clean[clean.length - 1];
  const tailKept = haversine(pts[pts.length - 1], end) < 1e-6;
  if (!tailKept) pts[pts.length - 1] = end;
  const n = pts.length;
  const alongAt = (i) => (i === n - 1 ? total : i * step);
  const radAt = new Array(n).fill(Infinity);
  const turnAt = new Array(n).fill(0);
  for (let i = 1; i < n - 1; i++) {
    radAt[i] = radius3(pts[i - 1], pts[i], pts[i + 1]);
    turnAt[i] = turn(pts[i - 1], pts[i], pts[i + 1]);
  }
  const segs = [];
  for (let i = 0; i < n - 1; i++) {
    const chord = haversine(pts[i], pts[i + 1]);
    const len = alongAt(i + 1) - alongAt(i); // along-road length (the chord cuts corners)
    const radius = Math.min(radAt[i], radAt[i + 1]);
    // signed deflection over a ~200 m window centred on the segment (hairpin detector)
    let defl = 0;
    for (let k = Math.max(1, i - 1); k <= Math.min(n - 2, i + 2); k++) defl += turnAt[k];
    segs.push({
      i,
      from: pts[i],
      to: pts[i + 1],
      mid: [(pts[i][0] + pts[i + 1][0]) / 2, (pts[i][1] + pts[i + 1][1]) / 2],
      length_m: +len.toFixed(1),
      chord_m: +chord.toFixed(1),
      start_m: +alongAt(i).toFixed(1),
      radius_m: isFinite(radius) ? +radius.toFixed(1) : null,
      deflection_deg: +Math.abs(defl).toFixed(1),
      hairpin: Math.abs(defl) >= 120,
    });
  }
  // Radius from the raw-node turn spans (more faithful on sparse OSM curves than the 3-point
  // radius on the 50 m resample; see RADIUS-TEST.md). Straight between spans -> no radius.
  // auto: sparse nodes (median gap >= 12 m, typical OSM) -> turn spans; dense survey or GPS points
  // -> three-point radius on the 50 m resample, which smooths point noise.
  if (radiusMethod === "auto") {
    const gaps = []; for (let k = 1; k < clean.length; k++) gaps.push(haversine(clean[k - 1], clean[k]));
    gaps.sort((x, y) => x - y);
    radiusMethod = gaps[Math.floor(gaps.length / 2)] >= 12 ? "spans" : "three-point";
  }
  if (radiusMethod === "spans") {
    const spans = turnSpans(clean).filter((sp) => sp.defl_deg >= 5);
    for (const sg of segs) {
      const a = sg.start_m, b = sg.start_m + sg.length_m;
      let r = Infinity;
      for (const sp of spans) if (sp.end_m >= a && sp.start_m <= b) r = Math.min(r, sp.R);
      sg.radius_m = isFinite(r) && r < 1e4 ? +r.toFixed(1) : null;
    }
  }
  return { ok: true, points: pts, segments: segs, length_m: +total.toFixed(1) };
}
