// RoadTempo Bengaluru page: reads data/city-bengaluru.json (built by tools/build-city.mjs) data/backtest-bengaluru.json and data/run4-results-bengaluru.json. MIT licence, see LICENSE.
import { fmtINR } from "./lib/impact.js";
import { siteRows, SITE_COLUMNS } from "./lib/csv.js";
import { run4Lines } from "./lib/run4.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const num = (x, d = 0) => Number(x).toLocaleString("en-IN", { minimumFractionDigits: d, maximumFractionDigits: d });
const pct = (x) => (100 * x).toFixed(1) + "%";

const map = L.map("map", { zoomControl: true, preferCanvas: true }).setView([12.97, 77.59], 11);
L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 19,
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
}).addTo(map);

function drawPieces(pieces) {
  const col = { r: css("--error"), a: css("--warn"), g: css("--success") };
  const group = L.featureGroup().addTo(map);
  for (const p of pieces) {
    // one polyline per run of equal band, so the map stays light with 17,000 segments
    let start = 0;
    for (let i = 1; i <= p.bands.length; i++) {
      if (i < p.bands.length && p.bands[i] === p.bands[start]) continue;
      L.polyline(p.pts.slice(start, i + 1), { color: col[p.bands[start]], weight: 3, opacity: 0.9 })
        .bindTooltip(`${esc(p.ref)} (piece ${esc(p.id)}, ${p.km} km)`).addTo(group);
      start = i;
    }
  }
  map.fitBounds(group.getBounds(), { padding: [20, 20] });
}

function renderTotals(d) {
  const t = d.totals;
  $("totals").innerHTML = `<h2>Bengaluru, Karnataka</h2>
    <p class="big">${num(t.deaths_avoided_per_year, 1)} <small>deaths avoided per year, model estimate (range ${num(t.deaths_low, 2)} to ${num(t.deaths_high, 1)})</small></p>
    <dl class="kv">
      <dt>Screened</dt><dd>${num(t.km, 1)} km: NH ${num(t.km_nh, 1)} km, SH ${num(t.km_sh, 1)} km, other trunk/primary/secondary ${num(t.km_other, 1)} km (${num(t.refs.length)} named roads)</dd>
      <dt>Segments</dt><dd>${num(t.segments)} of 50 m, ${num(t.curves)} curves</dd>
      <dt>Bands</dt><dd><span class="pill crit">${num(t.red)} red</span> <span class="pill warn">${num(t.amber)} amber</span> <span class="pill ok">${num(t.green)} green</span></dd>
      <dt>Sites</dt><dd>${num(t.sites)} with a costed fix</dd>
      <dt>Cost</dt><dd>INR ${fmtINR(t.cost_inr)} (estimate)</dd>
      <dt>Per INR 1 lakh</dt><dd>${t.deaths_per_lakh.toFixed(4)} deaths avoided per year (estimate)</dd>
      <dt>Left out</dt><dd>second carriageway of divided roads ${num(d.dropped.twin_carriageway_km, 1)} km, ramps ${num(d.dropped.link_km, 1)} km, bits under the minimum length ${num(d.dropped.too_short_km, 1)} km</dd>
    </dl>
    <p class="muted">Death rates: NH ${d.baseline.nh}, SH ${d.baseline.sh}, other roads ${d.baseline.rural} deaths per km per year (network averages, not Bengaluru crash data, so the city total is likely too low). The low end of the range counts weak-evidence fixes as no effect. OpenStreetMap data of ${esc((d.built_utc || "").slice(0, 10))}.</p>`;
}

function renderSites(d) {
  const top = d.sites.slice(0, 50);
  const rows = siteRows(top);
  $("sites").innerHTML = `<h2>Top 50 sites by deaths avoided</h2>
    <div class="row"><a class="btn" href="data/city-bengaluru-sites.csv" download="roadtempo-bengaluru-sites.csv">Download all ${num(d.totals.sites)} ranked sites (CSV)</a></div>
    <div class="tbl"><table><thead><tr><th>#</th><th>Road</th>${SITE_COLUMNS.slice(1).map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead><tbody>
    ${rows.map((r, i) => `<tr data-i="${i}"><td>${i + 1}</td><td>${esc(top[i].ref)}</td>${r.slice(1).map((v) => `<td>${esc(v)}</td>`).join("")}</tr>`).join("")}
    </tbody></table></div>
    <p class="muted">Deaths avoided are model estimates. Segments are counted within each road piece. Click a row to show it on the map.</p>`;
  $("sites").querySelectorAll("tr[data-i]").forEach((tr) => tr.addEventListener("click", () => {
    const s = top[+tr.dataset.i];
    map.setView(s.at, 16);
    L.popup().setLatLng(s.at).setContent(`${esc(s.ref)}: ${esc(s.type)}, ${esc(s.countermeasure ? s.countermeasure.name : "no cited countermeasure")}`).openOn(map);
  }));
}

function renderLimits(d) {
  const src = Object.entries(d.segments_by.posted_source);
  const kmh = Object.entries(d.segments_by.posted_kmh).sort((a, b) => b[1] - a[1]);
  $("limits").innerHTML = `<h2>Assumed speed limits (assumption)</h2>
    <div class="tbl"><table><thead><tr><th>Posted speed taken from</th><th>Segments</th></tr></thead><tbody>
    ${src.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${num(v)}</td></tr>`).join("")}</tbody></table></div>
    <p class="muted">Roads with an OpenStreetMap maxspeed tag use that tag. A road without a tag is given the design speed of its class from IRC:86-2018, Table 3.1, plain terrain (arterial and sub-arterial 60 km/h, collector 40, local 30, urban expressway 80). This is a design speed, not a notified limit, so it is an assumption. Posted speeds used: ${kmh.map(([k, v]) => `${esc(k)} km/h ${num(v)}`).join(", ")} segments.</p>`;
}

function renderBacktest(b) {
  const p = (x) => (x < 0.001 ? "<0.001" : x.toFixed(3));
  const row = (set) => (r) => `<tr><td>${set === "placed_only" ? "placed only" : "placed or approximate"}</td><td>${r.N}</td><td>${r.radius_m} m</td><td>${pct(r.ours)} (${r.hits} of ${r.spots})</td><td>${pct(r.random_all.mean)}</td><td>${p(r.random_all.p)}</td><td>${pct(r.random_same_class.mean)}</td><td>${p(r.random_same_class.p)}</td></tr>`;
  const rows = Object.entries(b.results).flatMap(([set, rs]) => rs.map(row(set)));
  $("backtest").innerHTML = `<h2>Backtest: official black spots</h2>
    <p>Share of official black spots within 100 m or 250 m of one of our top N sites, against ${num(b.draws)} random draws of N screened 50 m segments: from all screened roads, and from the same road classes as our top N. p is the share of random draws that did at least as well as ours.</p>
    <p class="muted">Source: <a href="${esc(b.source_url)}">${esc(b.source)}</a>, published ${esc(b.list_date)} (<a href="${esc(b.data_url)}">data</a>). A black spot is ${esc(b.definition)}. ${b.placed} of ${b.official_total} spots were placed on the named road and ${b.placed_or_approx - b.placed} more approximately (${esc(b.geocoder)}). The list names a place, not coordinates, so placement can be off by hundreds of metres.</p>
    <div class="tbl"><table><thead><tr><th>Spots</th><th>Top N</th><th>Within</th><th>Ours</th><th>Random, all roads</th><th>p</th><th>Random, same road class</th><th>p</th></tr></thead><tbody>
    ${rows.join("")}</tbody></table></div>
    <p class="muted">Read: at N = 200 our sites catch more official spots than random sites on any screened road (p about 0.001), but no more than random sites on the same road classes (p 0.4 to 0.6). So the screen picks the right kind of road, but within those roads it does not yet rank crash spots better than chance. At N = 50 and 100 it is no better than random. The screen ranks speed risk, not crash history.</p>`;
}

function renderRun4(r4) {
  const t = run4Lines(r4);
  $("run4").innerHTML = `<h2>${esc(t.title)}</h2>
    <p class="big">${esc(t.lead.split(" ")[0])}</p>
    <p>${esc(t.lead)}</p>
    <p>${esc(t.random)}</p>
    <p>${esc(t.same)}</p>
    <p>${esc(t.read)}</p>
    <p class="muted">${esc(t.note)} <a href="https://github.com/Tharun2075/roadtempo/blob/main/RUN4-RULE.md">Rule</a>, <a href="data/run4-results-bengaluru.json">results</a>. The older point measure is in the table below.</p>`;
}

try {
  const [r, rb, r4] = await Promise.all([fetch("data/city-bengaluru.json"), fetch("data/backtest-bengaluru.json"), fetch("data/run4-results-bengaluru.json")]);
  if (!r.ok) throw new Error("HTTP " + r.status);
  const d = await r.json();
  renderTotals(d);
  renderSites(d);
  renderLimits(d);
  drawPieces(d.pieces);
  if (r4.ok) renderRun4(await r4.json());
  if (rb.ok) renderBacktest(await rb.json());
  $("method").innerHTML = `Method: ${esc(d.method)} <a href="limits.html">Limits and sources</a>.`;
  $("status").textContent = "";
} catch (e) {
  $("status").textContent = "Could not load the Bengaluru screen: " + e.message;
  $("status").classList.add("err");
}
