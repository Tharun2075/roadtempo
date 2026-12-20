// RoadTempo safe-speed rules. Every number comes from a data/irc-rules.json row.
// MIT licence, see LICENSE.

/** Find a rule by id in {rules:[...]} or an array. */
export function ruleById(rules, id) {
  const list = Array.isArray(rules) ? rules : (rules && rules.rules) || [];
  return list.find((r) => r.id === id) || null;
}

/**
 * Curve design speed from IRC:73 / IRC:38 superelevation equation:
 *   e + f = V^2 / (127 R)  ->  V = sqrt(127 R (e + f))
 * rounded DOWN to the nearest 5 km/h (an engineer's posted value).
 */
export function curveSpeed(radius_m, e, f) {
  if (!isFinite(radius_m) || radius_m <= 0) return Infinity;
  const v = Math.sqrt(127 * radius_m * (e + f));
  return Math.floor(v / 5) * 5;
}

/**
 * safeSpeed(segment, rules) -> {kmh, reason, ruleId, candidates[]}
 * segment: {radius_m, hairpin, village, school, junction, posted_kmh}
 * kmh is the lowest speed any applicable rule allows; with no applicable rule it is the posted speed
 * (no cut) and ruleId is "none".
 */
export function safeSpeed(segment, rules) {
  const cands = [];
  const curve = ruleById(rules, "curve");
  if (curve && segment.radius_m && isFinite(segment.radius_m)) {
    const p = curve.params || { e: 0.07, f: 0.15 };
    const v = curveSpeed(segment.radius_m, p.e, p.f);
    const maxR = curve.max_radius_m || Infinity;
    if (isFinite(v) && segment.radius_m <= maxR) {
      cands.push({
        kmh: v,
        ruleId: "curve",
        reason: `curve radius ${Math.round(segment.radius_m)} m: V = sqrt(127 x ${Math.round(segment.radius_m)} x (${p.e} + ${p.f})) = ${Math.sqrt(127 * segment.radius_m * (p.e + p.f)).toFixed(1)}, rounded down to ${v} km/h`,
      });
    }
  }
  const flat = [
    ["hairpin", segment.hairpin, (r) => `hairpin bend (direction changes ${Math.round(segment.deflection_deg || 0)} deg within about 250 m)`],
    ["village", segment.village, (r) => `built-up village section${segment.village_name ? " (" + segment.village_name + ")" : ""}`],
    ["school", segment.school, (r) => `school within ${r.radius_m || 200} m${segment.school_name ? " (" + segment.school_name + ")" : ""}`],
    ["hospital", segment.hospital, (r) => `hospital within ${r.radius_m || 200} m${segment.hospital_name ? " (" + segment.hospital_name + ")" : ""}`],
    ["junction", segment.junction, (r) => "road junction"],
  ];
  for (const [id, applies, why] of flat) {
    if (!applies) continue;
    const r = ruleById(rules, id);
    if (r && isFinite(r.safe_kmh)) cands.push({ kmh: r.safe_kmh, ruleId: id, reason: why(r) });
  }
  const posted = isFinite(segment.posted_kmh) ? segment.posted_kmh : Infinity;
  if (cands.length === 0) {
    return { kmh: posted, ruleId: "none", reason: "straight or gentle alignment, no roadside trigger: no cut below posted speed", candidates: [] };
  }
  cands.sort((a, b) => a.kmh - b.kmh);
  const best = cands[0];
  return { kmh: best.kmh, ruleId: best.ruleId, reason: best.reason, candidates: cands };
}

/** Ribbon class from posted vs safe speed: green (ok), amber (over by 1-20 km/h), red (over by more than 20). */
export function band(posted, safe) {
  if (!isFinite(posted) || !isFinite(safe)) return "ok";
  const over = posted - safe;
  if (over <= 0) return "ok";
  if (over <= 20) return "warn";
  return "crit";
}
