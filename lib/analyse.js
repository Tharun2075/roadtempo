// RoadTempo pipeline: line -> 50 m segments -> roadside context -> safe speed -> ribbon band.
// MIT licence, see LICENSE.
import { segmentize } from "./geometry.js";
import { tagSegments } from "./osm.js";
import { safeSpeed, band, ruleById } from "./safespeed.js";

/** Terrain for the curve rule: hilly if the stretch has any hairpin bend, else plain. */
export function terrainOf(segments) {
  return (segments || []).some((s) => s.hairpin) ? "hilly" : "plain";
}

/**
 * opts.terrain: "plain" | "hilly" (IRC:73 superelevation e = 0.07 / 0.10). When not given, a stretch
 * with any hairpin is hilly, else plain (terrainOf). The result carries .terrain.
 * opts.municipal: the line lies inside municipal limits, so an untagged road (divided or not) gets the
 * legal-municipal posted speed (70 km/h, MoRTH S.O. 1522(E), 2018) instead of 70 / 100.
 * opts.speedRule: a class -> km/h rule (data/speed-blr.json, IRC:86-2018) for untagged roads; overrides municipal.
 * opts.taggedOnly: untagged roads get no posted speed, so they are never flagged.
 * opts.city: city mode (RULE.md section 1): the rural village rule (IRC:99-2018 Table 4.1) is switched off.
 */
export function analyse(line, osm, rules, { step = 50, defaultPosted, terrain, municipal = false, speedRule = null, taggedOnly = false, city = false } = {}) {
  const geo = segmentize(line, step);
  if (!geo.ok) return geo;
  const other = ruleById(rules, "legal-other");
  const div = ruleById(rules, municipal ? "legal-municipal" : "legal-4lane-divided");
  const mun = municipal ? ruleById(rules, "legal-municipal") : null;
  tagSegments(geo.segments, osm, {
    defaultPosted: defaultPosted || (mun && mun.safe_kmh) || (other && other.safe_kmh) || 70,
    defaultPostedDivided: (div && div.safe_kmh) || (municipal ? 70 : 100),
    defaultNote: "MoRTH S.O. 1522(E), 2018",
    speedRule, taggedOnly,
  });
  if (city) for (const s of geo.segments) { s.village = false; s.village_name = null; }
  geo.terrain = terrain === "hilly" || terrain === "plain" ? terrain : terrainOf(geo.segments);
  for (const s of geo.segments) {
    const r = safeSpeed(s, rules, { terrain: geo.terrain });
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
    i: s.i, from: r5(s.from), to: r5(s.to), length_m: s.length_m, chord_m: s.chord_m, start_m: s.start_m, radius_m: s.radius_m, deflection_deg: s.deflection_deg,
    hairpin: s.hairpin, village: s.village, village_name: s.village_name, school: s.school, school_name: s.school_name,
    hospital: s.hospital, hospital_name: s.hospital_name, junction: s.junction, posted_kmh: s.posted_kmh, posted_source: s.posted_source, nh: s.nh, sh: s.sh, way_id: s.way_id,
    safe_kmh: s.safe_kmh, ruleId: s.ruleId, reason: s.reason, band: s.band,
  };
}
