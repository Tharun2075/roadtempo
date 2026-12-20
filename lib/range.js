// Low/high range for deaths avoided per year.
// Method: redo the impact arithmetic per site with (low) the upper 95% bound of the CMF where cmf.json has a standard error,
// weak-evidence fixes set to CMF 1.0 (no effect); (high) the lower 95% bound where a standard error is given, else the point CMF.
// MIT licence, see LICENSE.

export const METHOD_LINE = "Range: low = each CMF at the upper end of its published 95% interval (CMF + 1.96 x SE), and weak-evidence fixes with no interval set to CMF 1.0 (no effect); high = the lower end of the interval, or the point CMF where none is published.";

export function cmfBounds(c) {
  const se = Number(c.cmf_se);
  const hasCI = isFinite(se) && se > 0;
  const lo = hasCI ? Math.max(0, c.cmf - 1.96 * se) : c.cmf;
  const hi = hasCI ? Math.min(1, c.cmf + 1.96 * se) : c.cmf;
  return {
    // CMF for the low-deaths case and the high-deaths case
    cmfForLow: hasCI ? hi : c.weak ? 1 : c.cmf,
    cmfForHigh: lo,
    hasCI,
  };
}

/** perSegment: the impact().perSegment list. Returns { low, high, point }. */
export function deathsRange(perSegment) {
  let low = 0, high = 0, point = 0;
  for (const s of perSegment || []) {
    if (!s.countermeasure) continue;
    const c = s.countermeasure;
    const base = s.baseline_rate * (s.length_m / 1000) * s.target_share;
    const b = cmfBounds(c);
    low += base * (1 - b.cmfForLow);
    high += base * (1 - b.cmfForHigh);
    point += base * (1 - c.cmf);
  }
  return { low, high, point };
}
