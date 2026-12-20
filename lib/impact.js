// RoadTempo impact arithmetic: deaths avoided per year and cost, from cited CMFs and a cited baseline.
// MIT licence, see LICENSE.
//
// For each "site" (a run of consecutive flagged segments with the same trigger):
//   deaths avoided / year = baseline deaths per km-year x site length (km) x target share x (1 - CMF)
//   (target share = share of deaths of the crash type the CMF was measured on; cmf.json "target_share")
//   cost (INR)            = unit cost x quantity (per km -> km, per metre -> m, otherwise 1 per site)
// One countermeasure per site (stronger evidence first, then the largest reduction; ties -> cheaper). CMFs are never stacked.

const TYPE_OF_RULE = { curve: "curve", hairpin: "curve", village: "village", school: "school", hospital: "school", junction: "junction" };

export function quantityFor(unit, length_m) {
  const u = String(unit || "").toLowerCase().replace(/\(.*\)/, "").trim();
  if (/\bkm\b|kilomet/.test(u)) return { qty: length_m / 1000, label: `${(length_m / 1000).toFixed(2)} km` };
  if (/^per (m|metre|meter|running m)\b/.test(u)) return { qty: length_m, label: `${Math.round(length_m)} m` };
  const what = (u.match(/^per\s+(\w+)/) || [])[1] || "site";
  return { qty: 1, label: `1 ${what}` };
}

export const shareOf = (c) => (isFinite(c.target_share) ? c.target_share : 1);

export function pickCountermeasure(type, cmf) {
  // transverse bars mark a speed-zone boundary (IRC:99); they are never the fix for a curve
  const list = ((cmf && cmf.countermeasures) || []).filter((c) => (c.applies_to || []).includes(type) && isFinite(c.cmf)
    && !(type === "curve" && c.id === "transverse-bars"));
  // stronger evidence first (fixes with a `weak` note only when nothing else applies),
  // then largest expected reduction: target share x (1 - CMF); ties -> cheaper
  list.sort((a, b) => (a.weak ? 1 : 0) - (b.weak ? 1 : 0)
    || shareOf(b) * (1 - b.cmf) - shareOf(a) * (1 - a.cmf) || (a.cost_inr_per_unit || 0) - (b.cost_inr_per_unit || 0));
  return { best: list[0] || null, options: list };
}

/** Group flagged segments (band warn|crit) into sites. */
export function sitesOf(segments) {
  const sites = [];
  let cur = null;
  for (const s of segments) {
    const flagged = s.band === "warn" || s.band === "crit";
    const type = flagged ? TYPE_OF_RULE[s.ruleId] : null;
    if (!type) { cur = null; continue; }
    if (cur && cur.type === type && cur.last === s.i - 1) {
      cur.segments.push(s.i); cur.length_m += s.length_m; cur.last = s.i;
      cur.worst = Math.min(cur.worst, s.safe_kmh); cur.nh = cur.nh || !!s.nh; cur.sh = cur.sh || !!s.sh;
    } else {
      cur = { type, segments: [s.i], length_m: s.length_m, first: s.i, last: s.i, worst: s.safe_kmh, posted: s.posted_kmh, nh: !!s.nh, sh: !!s.sh };
      sites.push(cur);
    }
  }
  // second pass: one curve (or village, ...) split by a single segment of another trigger is one site,
  // so a per-site countermeasure is costed once. The middle segment stays in its own site.
  const merged = [];
  for (const site of sites) {
    const prev = merged.slice(-2).find((m) => m.type === site.type && site.first - m.last === 2);
    if (prev) {
      prev.segments.push(...site.segments); prev.length_m += site.length_m; prev.last = site.last;
      prev.worst = Math.min(prev.worst, site.worst); prev.nh = prev.nh || site.nh; prev.sh = prev.sh || site.sh;
      prev.merged = (prev.merged || 1) + 1;
    } else merged.push(site);
  }
  return merged;
}

/**
 * opts.localDeaths3y: deaths recorded on this stretch in the last 3 years (police FIR / iRAD), with
 * opts.stretchKm. When given, it replaces the national prior: rate = (deaths / 3) / stretch km.
 */
export function impact(segments, cmf, baseline, opts = {}) {
  const local = Number.isFinite(opts.localDeaths3y) && opts.localDeaths3y >= 0 && opts.stretchKm > 0
    ? (opts.localDeaths3y / 3) / opts.stretchKm : null;
  const sites = sitesOf(segments || []);
  const perSegment = [];
  const arithmetic = [];
  let totalDeaths = 0;
  let totalCost = 0;
  const b = baseline || {};
  sites.forEach((site, k) => {
    const useSh = !site.nh && site.sh && isFinite(b.sh_deaths_per_km_year);
    const rate = local != null ? +local.toFixed(4) : site.nh ? b.nh_deaths_per_km_year : useSh ? b.sh_deaths_per_km_year : b.rural_deaths_per_km_year;
    const rateName = local != null
      ? `local (${opts.localDeaths3y} deaths in 3 years / 3 / ${opts.stretchKm.toFixed(1)} km)`
      : site.nh ? "national-highway prior (MoRTH 2024 average, not a local measurement)"
      : useSh ? "state-highway prior (MoRTH 2024 average, not a local measurement)"
      : "rural-road prior (MoRTH 2024 average, not a local measurement)";
    const { best, options } = pickCountermeasure(site.type, cmf);
    const km = site.length_m / 1000;
    if (!best || !isFinite(rate)) {
      perSegment.push({ site: k + 1, type: site.type, segments: site.segments, length_m: site.length_m, countermeasure: null, deaths_avoided: 0, cost_inr: 0 });
      arithmetic.push(`Site ${k + 1} (${site.type}, ${Math.round(site.length_m)} m): no cited countermeasure for this trigger, not counted.`);
      return;
    }
    const share = shareOf(best);
    const deaths = rate * km * share * (1 - best.cmf);
    const q = quantityFor(best.unit, site.length_m);
    const cost = (best.cost_inr_per_unit || 0) * q.qty;
    totalDeaths += deaths;
    totalCost += cost;
    perSegment.push({
      site: k + 1, type: site.type, segments: site.segments, length_m: +site.length_m.toFixed(1),
      posted_kmh: site.posted, safe_kmh: site.worst, nh: site.nh, sh: !!site.sh,
      countermeasure: best, options, target_share: share, deaths_avoided: deaths, cost_inr: cost, quantity: q.label,
      baseline_rate: rate, baseline_kind: rateName,
      placeholder: !!(best.placeholder || b.placeholder),
    });
    arithmetic.push(
      `Site ${k + 1} (${site.type}, ${Math.round(site.length_m)} m): ${rate} ${rateName} deaths/km/yr x ${km.toFixed(3)} km x target share ${share} x (1 - ${best.cmf}) = ${deaths.toFixed(4)} deaths/yr; ` +
      `${best.name}: ${q.label} x INR ${fmtINR(best.cost_inr_per_unit || 0)} = INR ${fmtINR(cost)}`
    );
  });
  arithmetic.push(`Total: ${totalDeaths.toFixed(4)} deaths avoided per year (shown as ${totalDeaths.toFixed(2)}); cost INR ${fmtINR(totalCost)}.`);
  arithmetic.unshift(local != null
    ? `Baseline used: LOCAL, ${opts.localDeaths3y} deaths in 3 years on this ${opts.stretchKm.toFixed(1)} km stretch = ${local.toFixed(4)} deaths/km/yr (replaces the national prior).`
    : `Baseline used: national prior (MoRTH 2024 network average), not a local measurement. Enter local deaths above to replace it.`);
  return { perSegment, totalDeathsAvoidedPerYear: totalDeaths, totalCostINR: totalCost, arithmetic, baseline_used: local != null ? "local" : "prior", local_rate: local };
}

export function fmtINR(x) {
  return Math.round(x).toLocaleString("en-IN");
}
