// RoadTempo pipeline: line -> 50 m segments -> roadside context -> safe speed -> ribbon band.
// MIT licence, see LICENSE.
import { segmentize } from "./geometry.js";
import { tagSegments } from "./osm.js";
import { safeSpeed, band, ruleById } from "./safespeed.js";

export function analyse(line, osm, rules, { step = 50, defaultPosted } = {}) {
  const geo = segmentize(line, step);
  if (!geo.ok) return geo;
  const other = ruleById(rules, "legal-other");
  const div = ruleById(rules, "legal-4lane-divided");
  tagSegments(geo.segments, osm, {
    defaultPosted: defaultPosted || (other && other.safe_kmh) || 70,
    defaultPostedDivided: (div && div.safe_kmh) || 100,
    defaultNote: "MoRTH S.O. 1522(E), 2018",
  });
  for (const s of geo.segments) {
    const r = safeSpeed(s, rules);
    s.safe_kmh = isFinite(r.kmh) ? r.kmh : s.posted_kmh;
    s.ruleId = r.ruleId;
    s.reason = r.reason;
    s.band = band(s.posted_kmh, s.safe_kmh);
  }
  return geo;
}

/** Compact copy of a segment for bundling in data/stretches.json. */
export function slimSegment(s) {
  const r5 = (p) => [+p[0].toFixed(6), +p[1].toFixed(6)];
  return {
    i: s.i, from: r5(s.from), to: r5(s.to), length_m: s.length_m, radius_m: s.radius_m, deflection_deg: s.deflection_deg,
    hairpin: s.hairpin, village: s.village, village_name: s.village_name, school: s.school, school_name: s.school_name,
    hospital: s.hospital, hospital_name: s.hospital_name, junction: s.junction, posted_kmh: s.posted_kmh, posted_source: s.posted_source, nh: s.nh, way_id: s.way_id,
    safe_kmh: s.safe_kmh, ruleId: s.ruleId, reason: s.reason, band: s.band,
  };
}
