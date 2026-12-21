// Run 4 back-check panel text (line measure), built only from data/run4-results-bengaluru.json. MIT licence, see LICENSE.
const PRIMARY = "primary N200 250m s56";
const whole = (x) => Math.round(100 * x) + "%";
const pv = (x) => (x < 0.001 ? "<0.001" : x.toFixed(2));

// Returns plain-text lines; the page wraps them in HTML.
export function run4Lines(r) {
  const c = r.lists.run2.cells[PRIMARY], alt = r.lists.run4.cells[PRIMARY];
  const [lo, hi] = c.wilson95;
  return {
    title: "Back-check: official black spots on our top 200 sites",
    lead: `${whole(c.hit)} (${c.k} of ${c.n}) of the placed Bengaluru Traffic Police black spots lie within 250 m of our top 200 sites (95% interval ${whole(lo)} to ${whole(hi)}).`,
    random: `Random roads: ${whole(c.A2_mean)} on average over ${r.draws.toLocaleString("en-IN")} draws (p ${pv(c.A2_p)}).`,
    same: `Random roads of the same type (same number of trunk, primary and secondary roads as ours): ${whole(c.B2_mean)} on average (p ${pv(c.B2_p)}).`,
    read: `Honest read: we clearly beat random roads, but random roads of the same type come close to ours (${whole(c.B2_mean)} vs ${whole(c.hit)}), so most of the gain comes from picking the right kind of road.`,
    note: `Measured to the line of each site, not one point. Rule written before the run and not changed after it. A new exposure-led ranking tried in the same run caught ${whole(alt.hit)} (${alt.k} of ${alt.n}), no better than random, so the page keeps the published list.`,
  };
}
