// CSV of the site table (columns exactly as shown in the panel). MIT licence, see LICENSE.
export const SITE_COLUMNS = ["Site", "Type", "Segments", "Length (m)", "Posted (km/h)", "Safe (km/h)", "Fix", "CMF", "Deaths avoided per year", "Cost (INR)"];

const cell = (v) => {
  let s = String(v ?? "");
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = "'" + s; // no spreadsheet formulas from text cells
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** One row per site, same values as the on-screen table. */
export function siteRows(perSegment) {
  return (perSegment || []).map((p) => [
    p.site, p.type,
    `${p.segments[0] + 1}-${p.segments[p.segments.length - 1] + 1}`,
    Math.round(p.length_m), p.posted_kmh ?? "", p.safe_kmh ?? "",
    p.countermeasure ? p.countermeasure.name : "no cited countermeasure",
    p.countermeasure ? p.countermeasure.cmf : "",
    p.deaths_avoided.toFixed(4), Math.round(p.cost_inr),
  ]);
}

/** extra (optional): { columns: [...], row: (site) => [...] } appended after the standard columns (district page: road, lat, lon). */
export function buildCsv(perSegment, extra) {
  const head = extra ? [...SITE_COLUMNS, ...extra.columns] : SITE_COLUMNS;
  const rows = siteRows(perSegment).map((r, i) => (extra ? [...r, ...extra.row(perSegment[i])] : r));
  return [head, ...rows].map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}
