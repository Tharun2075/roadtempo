// City mode site ranking, as fixed in RULE.md (sections 2 and 3). Weights are cited there; do not tune.
const SPEED_STEP = 0.97; // IRC:99-2018 cl. 1.7: 1 km/h lower -> about 3% fewer fatal crashes
const JUNCTION_KMH = 50; // IRC:99-2018 cl. 4.3.3
const CLASS_DROP_KMH = 20; // a posted-speed drop this big between neighbouring segments is a conflict point
const FT_PER_M = 3.28084, MI_PER_M = 1 / 1609.344;

/** Share of fatal crash risk tied to a speed gap of gap km/h: 1 - 0.97^gap (0 when gap <= 0). */
export const speedTerm = (gap) => (gap > 0 ? 1 - Math.pow(SPEED_STEP, gap) : 0);

/** HSM eq. 10-13 horizontal curve CMF, S = 0. length_m and radius_m in metres; null radius -> 1. */
export function curveCmf(length_m, radius_m) {
  if (!(radius_m > 0)) return 1;
  const L = Math.max(length_m * MI_PER_M, 0.031);
  const R = Math.max(radius_m * FT_PER_M, 100);
  return (1.55 * L + 80.2 / R) / (1.55 * L);
}

/** Zone key of a school-type site: the amenity whose 200 m zone the site lies in (school first). */
export function zoneKey(site, segs) {
  for (const i of site.segments) if (segs[i] && segs[i].school_zone) return "S:" + segs[i].school_zone;
  for (const i of site.segments) if (segs[i] && segs[i].hospital_zone) return "H:" + segs[i].hospital_zone;
  return null;
}

/** risk(site) = C_curve x SUM over conflict points of speedTerm(gap). segs: the piece's segments. */
export function siteRisk(site, segs) {
  const ss = site.segments.map((i) => segs[i]).filter(Boolean);
  if (!ss.length) return 0;
  const posted = Math.max(...ss.map((s) => s.posted_kmh || 0));
  const worst = Math.min(...ss.map((s) => s.safe_kmh));
  let sum = 0;
  if (site.type === "junction") {
    const ids = new Set(ss.flatMap((s) => s.junction_ids || []));
    sum += Math.max(ids.size, 1) * speedTerm(posted - JUNCTION_KMH);
  } else {
    sum += speedTerm(posted - worst); // curve / hairpin: one point; school/hospital zone: one point
  }
  for (const i of site.segments) {
    const a = segs[i - 1], b = segs[i];
    if (a && b && a.posted_kmh - b.posted_kmh >= CLASS_DROP_KMH) sum += speedTerm(a.posted_kmh - b.posted_kmh);
  }
  const radii = ss.map((s) => s.radius_m).filter((r) => r > 0);
  const length = ss.reduce((t, s) => t + (s.length_m || 0), 0);
  return curveCmf(length, radii.length ? Math.min(...radii) : null) * sum;
}

/**
 * Rank city sites: score each (site.risk), merge school/hospital sites of the same zone into one
 * (lengths, deaths, cost add up; risk = max of its parts, the zone counts once), sort by risk desc,
 * then deaths avoided desc, then cost asc. segsOf(site) -> that site's piece segments.
 */
export function rankCity(sites, segsOf) {
  const out = [], zones = new Map();
  for (const s of sites) {
    const segs = segsOf(s);
    const r = { ...s, risk: siteRisk(s, segs) };
    const key = s.type === "school" ? zoneKey(s, segs) : null;
    if (!key) { out.push(r); continue; }
    const z = zones.get(key);
    if (!z) { r.zone = key; r.zone_parts = 1; zones.set(key, r); out.push(r); continue; }
    z.zone_parts++;
    z.length_m += r.length_m; z.deaths_avoided += r.deaths_avoided; z.cost_inr += r.cost_inr;
    if (r.risk > z.risk) Object.assign(z, { risk: r.risk, piece: r.piece, segments: r.segments, ref: r.ref, posted_kmh: r.posted_kmh, safe_kmh: r.safe_kmh });
  }
  out.sort((a, b) => b.risk - a.risk || b.deaths_avoided - a.deaths_avoided || a.cost_inr - b.cost_inr);
  return out;
}
