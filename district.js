// RoadTempo whole-district page: reads data/district-kozhikode.json (built by tools/build-district.mjs). MIT licence, see LICENSE.
import { fmtINR } from "./lib/impact.js";
import { siteRows, SITE_COLUMNS, buildCsv } from "./lib/csv.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const num = (x, d = 0) => Number(x).toLocaleString("en-IN", { minimumFractionDigits: d, maximumFractionDigits: d });

const map = L.map("map", { zoomControl: true, preferCanvas: true }).setView([11.4, 75.85], 9);
L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 19,
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
}).addTo(map);

function drawPieces(pieces) {
  const col = { r: css("--error"), a: css("--warn"), g: css("--success") };
  const group = L.featureGroup().addTo(map);
  for (const p of pieces) {
    // one polyline per run of equal band, so the map stays light with 9,000 segments
    let start = 0;
    for (let i = 1; i <= p.bands.length; i++) {
      if (i < p.bands.length && p.bands[i] === p.bands[start]) continue;
      L.polyline(p.pts.slice(start, i + 1), { color: col[p.bands[start]], weight: 4, opacity: 0.95 })
        .bindTooltip(`${esc(p.ref)} (piece ${esc(p.id)}, ${p.km} km, ${esc(p.terrain)})`).addTo(group);
      start = i;
    }
  }
  map.fitBounds(group.getBounds(), { padding: [20, 20] });
}

function renderTotals(d) {
  const t = d.totals;
  $("totals").innerHTML = `<h2>Kozhikode district, Kerala</h2>
    <p class="big">${num(t.deaths_avoided_per_year, 1)} <small>deaths avoided per year (range ${num(t.deaths_low, 1)} to ${num(t.deaths_high, 1)})</small></p>
    <dl class="kv">
      <dt>Screened</dt><dd>${num(t.km, 1)} km: NH ${num(t.km_nh, 1)} km, SH ${num(t.km_sh, 1)} km (${t.refs.map(esc).join(", ")})</dd>
      <dt>Segments</dt><dd>${num(t.segments)} of 50 m, ${num(t.curves)} curves</dd>
      <dt>Bands</dt><dd><span class="pill crit">${num(t.red)} red</span> <span class="pill warn">${num(t.amber)} amber</span> <span class="pill ok">${num(t.green)} green</span></dd>
      <dt>Sites</dt><dd>${num(t.sites)} with a costed fix</dd>
      <dt>Cost</dt><dd>INR ${fmtINR(t.cost_inr)}</dd>
      <dt>Per INR 1 lakh</dt><dd>${t.deaths_per_lakh.toFixed(4)} deaths avoided per year</dd>
      <dt>Not screened</dt><dd>${num(d.roads.not_screened_km)} km of other mapped roads (district roads, village roads, streets)</dd>
    </dl>
    <p class="muted">Death rates: NH ${d.baseline.nh}, SH ${d.baseline.sh} deaths per km per year (network averages). OpenStreetMap data of ${esc((d.osm_base || "").slice(0, 10))}.</p>`;
}

function renderSites(d) {
  const rows = siteRows(d.sites);
  $("sites").innerHTML = `<h2>Top 50 sites by deaths avoided</h2>
    <div class="row"><button id="csv-btn" type="button" class="btn">Download CSV</button></div>
    <div class="tbl"><table><thead><tr><th>#</th><th>Road</th>${SITE_COLUMNS.slice(1).map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead><tbody>
    ${rows.map((r, i) => `<tr data-i="${i}"><td>${i + 1}</td><td>${esc(d.sites[i].ref)}</td>${r.slice(1).map((v) => `<td>${esc(v)}</td>`).join("")}</tr>`).join("")}
    </tbody></table></div>
    <p class="muted">Segments are counted within each road piece. Click a row to show it on the map.</p>`;
  $("sites").querySelectorAll("tr[data-i]").forEach((tr) => tr.addEventListener("click", () => {
    const s = d.sites[+tr.dataset.i];
    map.setView(s.at, 15);
    L.popup().setLatLng(s.at).setContent(`${esc(s.ref)}: ${esc(s.type)}, ${esc(s.countermeasure ? s.countermeasure.name : "no cited countermeasure")}`).openOn(map);
  }));
  $("csv-btn").addEventListener("click", () => {
    const csv = buildCsv(d.sites, { columns: ["Road", "Piece", "Lat", "Lon"], row: (s) => [s.ref, s.piece, s.at[0], s.at[1]] });
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url; a.download = "roadtempo-kozhikode-top50.csv";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
}

try {
  const r = await fetch("data/district-kozhikode.json");
  if (!r.ok) throw new Error("HTTP " + r.status);
  const d = await r.json();
  renderTotals(d);
  renderSites(d);
  drawPieces(d.pieces);
  $("method").innerHTML = `Method: the unchanged one-stretch screen (IRC safe speed every 50 m, one cited fix per site, deaths = rate x km x share x (1 - CMF)) run on every NH/SH way inside the district boundary, built per road into ordered paths (no node used twice, split at branches, cut where the road doubles back) and cut into pieces of at most 18 km. <a href="limits.html">Limits and sources</a>.`;
  $("status").textContent = "";
} catch (e) {
  $("status").textContent = "Could not load the district screen: " + e.message;
  $("status").classList.add("err");
}
