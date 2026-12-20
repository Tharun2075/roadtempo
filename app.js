// RoadTempo app (static, no server, no keys). MIT licence, see LICENSE.
import { analyse, terrainOf } from "./lib/analyse.js";
import { safeSpeed, band, ruleById } from "./lib/safespeed.js";
import { impact, fmtINR } from "./lib/impact.js";
import { fetchOverpass, fetchOsmApi, parseOsm, routeThrough, bboxOf, MAX_API_AREA } from "./lib/osm.js";
import { lineLength } from "./lib/geometry.js";
import { deathsRange, METHOD_LINE } from "./lib/range.js";
import { SITE_COLUMNS, siteRows, buildCsv } from "./lib/csv.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const link = (url, text) => (url ? `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(text || "source")}</a>` : "");
const ph = (row) => (row && row.placeholder ? '<span class="tag" title="not yet checked against its source">placeholder</span>' : "");
const params = new URLSearchParams(location.search);
const OVERPASS_OFF = params.get("overpass") === "off"; // test switch for the fallback path (T4)

const state = { rules: null, cmf: null, baseline: null, stretches: [], segments: [], impact: null, layer: null, selected: null, label: "" };

const map = L.map("map", { zoomControl: true, preferCanvas: false }).setView([20.5, 78.9], 5);
L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 19,
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
}).addTo(map);
const drawn = new L.FeatureGroup().addTo(map);

function css(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }
const COLOR = () => ({ ok: css("--success"), warn: css("--warn"), crit: css("--error") });

function setStatus(msg, err = false) { const el = $("status"); el.textContent = msg; el.classList.toggle("err", err); }
function notice(html) { const n = $("fallback-notice"); if (!html) { n.hidden = true; n.innerHTML = ""; return; } n.hidden = false; n.innerHTML = html; }

async function loadJSON(path) {
  const r = await fetch(path, { cache: "no-cache" });
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
  return r.json();
}

/** Re-score bundled segments with the current rule table (bundle keeps the geometry and OSM tags). */
function rescore(segs, terrain) {
  for (const s of segs) {
    const r = safeSpeed(s, state.rules, { terrain });
    s.safe_kmh = isFinite(r.kmh) ? r.kmh : s.posted_kmh;
    s.ruleId = r.ruleId; s.reason = r.reason; s.candidates = r.candidates;
    s.band = band(s.posted_kmh, s.safe_kmh);
  }
  return segs;
}

function drawRibbon(segs) {
  if (state.layer) map.removeLayer(state.layer);
  const group = L.featureGroup().addTo(map);
  state.layer = group;
  const col = COLOR();
  const lines = segs.map((s) => {
    const pl = L.polyline([s.from, s.to], { color: col[s.band], weight: 7, opacity: 0.95, lineCap: "butt" });
    pl.on("click", () => selectSegment(s.i));
    pl.bindTooltip(`${s.safe_kmh} km/h safe, ${s.posted_kmh} posted`, { sticky: true });
    s._pl = pl;
    return pl;
  });
  const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reduce) { lines.forEach((l) => l.addTo(group)); return group; }
  // the one animation: the ribbon draws itself along the stretch over 600 ms
  const t0 = performance.now(); let k = 0;
  const step = (t) => {
    const upto = Math.min(lines.length, Math.ceil(((t - t0) / 600) * lines.length));
    for (; k < upto; k++) lines[k].addTo(group);
    if (k < lines.length) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
  return group;
}

function ruleRow(id) { return ruleById(state.rules, id); }

function selectSegment(i) {
  const s = state.segments[i];
  if (!s) return;
  if (state.selected != null && state.segments[state.selected] && state.segments[state.selected]._pl) state.segments[state.selected]._pl.setStyle({ weight: 7 });
  state.selected = i;
  if (s._pl) { s._pl.setStyle({ weight: 12 }); s._pl.bringToFront(); }
  const r = ruleRow(s.ruleId);
  const over = s.posted_kmh - s.safe_kmh;
  const bandTxt = { ok: "within safe speed", warn: `posted is ${over} km/h over safe`, crit: `posted is ${over} km/h over safe` }[s.band];
  const others = (s.candidates || []).slice(s.ruleId === "none" ? 0 : 1).map((c) => `<li>${esc(c.kmh)} km/h: ${esc(c.reason)} (${esc(ruleRow(c.ruleId)?.source_title?.split(" ")[0] || c.ruleId)})</li>`).join("");
  $("segment-card").innerHTML = `
    <h2>Segment ${i + 1} of ${state.segments.length} <span class="pill ${s.band}">${esc(bandTxt)}</span></h2>
    <p class="big">${esc(s.safe_kmh)} km/h <small>design safe speed, posted ${esc(s.posted_kmh)}</small></p>
    <dl class="kv">
      <dt>Radius</dt><dd>${s.radius_m ? Math.round(s.radius_m) + " m" : "straight (no measurable curve)"} <span class="muted">${state.survey ? "from your survey points" : 'from OpenStreetMap geometry: screening grade (' + link("https://github.com/Tharun2075/roadtempo/blob/main/RADIUS-TEST.md", "radius test") + ")"}</span></dd>
      <dt>Why</dt><dd>${esc(s.reason)}</dd>
      <dt>Rule</dt><dd>${r ? esc(r.source_title) + " " + link(r.source_url, "source") + ph(r) : "no rule cuts the speed here"}</dd>
      <dt>Posted</dt><dd>${esc(s.posted_source || "")}</dd>
      <dt>Context</dt><dd>${[s.hairpin && "hairpin", s.village && "village: " + (s.village_name || ""), s.school && "school: " + (s.school_name || ""), s.hospital && "hospital: " + (s.hospital_name || ""), s.junction && "junction"].filter(Boolean).map(esc).join("; ") || "none tagged in OpenStreetMap"}</dd>
      <dt>Where</dt><dd>${s.from[0].toFixed(5)}, ${s.from[1].toFixed(5)} ${s.way_id ? "(" + link("https://www.openstreetmap.org/way/" + s.way_id, "OSM way " + s.way_id) + ")" : ""}</dd>
    </dl>
    <p class="muted">Why this colour: the ribbon compares the posted limit with the safe speed, not how hard the road looks. Posted here is ${esc(s.posted_kmh)} km/h (${esc((s.posted_source || "").startsWith("OSM") ? "OpenStreetMap maxspeed tag" : "legal default")}), so a ${esc(s.safe_kmh)} km/h ${esc(s.ruleId === "none" ? "free-flow" : s.ruleId)} section is ${s.band === "ok" ? "green" : s.band === "warn" ? "amber" : "red"}.</p>
    ${r && r.quote ? `<p class="muted">"${esc(r.quote)}"</p>` : ""}
    ${others ? `<p class="muted">Other rules that also apply here:</p><ul class="opts">${others}</ul>` : ""}`;
  renderCountermeasure(i);
}

function renderCountermeasure(i) {
  const el = $("countermeasure-card");
  const site = state.impact && state.impact.perSegment.find((p) => p.segments.includes(i));
  if (!site) {
    el.innerHTML = `<h2>Countermeasure</h2><p class="muted">No countermeasure needed: the posted speed is within the design safe speed on this segment.</p>`;
    return;
  }
  const c = site.countermeasure;
  if (!c) { el.innerHTML = `<h2>Countermeasure</h2><p class="muted">No cited countermeasure for a ${esc(site.type)} site in the table.</p>`; return; }
  const b = state.baseline;
  const opts = (site.options || []).slice(1, 4).map((o) => `<li>${esc(o.name)}: CMF ${esc(o.cmf)}, target share ${esc(o.target_share ?? 1)}, INR ${fmtINR(o.cost_inr_per_unit)} ${esc(o.unit)} ${link(o.cmf_source_url, "CMF source")}${ph(o)}</li>`).join("");
  el.innerHTML = `
    <h2>Fix for site ${site.site}: ${esc(c.name)} ${ph(c)}</h2>
    <p class="muted">${esc(site.type)} site, ${Math.round(site.length_m)} m (segments ${site.segments[0] + 1}-${site.segments[site.segments.length - 1] + 1}), posted ${esc(site.posted_kmh)}, lowest safe speed ${esc(site.safe_kmh)} km/h</p>
    <dl class="kv">
      <dt>CMF</dt><dd>${esc(c.cmf)} on ${esc(c.crash_type)}${c.star_rating ? ", " + esc(c.star_rating) + " Clearinghouse rating points" : ""}${c.cmf_id ? ", CMF ID " + esc(c.cmf_id) : ""} ${link(c.cmf_source_url, "source")}</dd>
      <dt>Target share</dt><dd>${esc(site.target_share)}: ${esc(c.target_share_basis || "")} ${link(c.target_share_source_url, "source")}</dd>
      <dt>Cost</dt><dd>INR ${fmtINR(site.cost_inr)} (${esc(site.quantity)} x INR ${fmtINR(c.cost_inr_per_unit)} ${esc(c.unit)}) ${link(c.cost_source_url, "cost source")}</dd>
      <dt>Deaths avoided</dt><dd>${site.deaths_avoided.toFixed(4)} per year</dd>
    </dl>
    <p class="arith">${esc(site.baseline_rate)} deaths/km/yr (${esc(site.baseline_kind)}) x ${(site.length_m / 1000).toFixed(3)} km x ${esc(site.target_share)} x (1 - ${esc(c.cmf)}) = ${site.deaths_avoided.toFixed(4)}</p>
    ${c.weak ? `<p class="weak">Weak evidence: ${esc(c.weak)}</p>` : ""}
    ${c.quote ? `<p class="muted">"${esc(c.quote)}"</p>` : ""}
    ${opts ? `<p class="muted">Other options for this site:</p><ul class="opts">${opts}</ul>` : ""}`;
}

/** Stretch length along the road: the sum of the segment lengths (one figure everywhere). */
function stretchKm() {
  return state.segments.reduce((a, s) => a + (s.length_m || 0), 0) / 1000;
}
function computeImpact() {
  return impact(state.segments, state.cmf, state.baseline, state.localDeaths != null ? { localDeaths3y: state.localDeaths, stretchKm: stretchKm() } : {});
}
function renderImpact() {
  const im = state.impact; const b = state.baseline;
  const sites = im.perSegment.filter((p) => p.countermeasure);
  const counts = { ok: 0, warn: 0, crit: 0 };
  state.segments.forEach((s) => counts[s.band]++);
  const used = new Map(); sites.forEach((p) => used.set(p.countermeasure.id, p.countermeasure));
  const anyPh = sites.some((p) => p.placeholder) || b.placeholder;
  const rg = deathsRange(im.perSegment);
  $("impact-panel").innerHTML = `
    <h2>Whole stretch: ${esc(state.label)} ${anyPh ? '<span class="tag">placeholder rows</span>' : ""}</h2>
    <p class="big">${im.totalDeathsAvoidedPerYear.toFixed(2)} <small>deaths avoided per year if every flagged site gets its fix</small></p>
    <p class="muted">Range ${rg.low.toFixed(2)} to ${rg.high.toFixed(2)} deaths per year. ${esc(METHOD_LINE)}</p>
    <p class="big">INR ${fmtINR(im.totalCostINR)} <small>one-time cost, ${sites.length} sites</small></p>
    <p class="muted">${stretchKm().toFixed(1)} km, ${state.segments.length} segments of about 50 m: ${counts.crit} red, ${counts.warn} amber, ${counts.ok} green.</p>
    <p class="muted">${im.baseline_used === "local" ? `Baseline: local record, ${esc(state.localDeaths)} deaths in 3 years (${im.local_rate.toFixed(4)} deaths/km/yr).` : `Baseline: national-highway prior (MoRTH 2024), not a local measurement.`}</p>
    <label class="lbl" for="local-deaths">Local deaths on this stretch, last 3 years (from police FIR / iRAD records)</label>
    <div class="row"><input id="local-deaths" type="number" min="0" step="1" inputmode="numeric" value="${state.localDeaths ?? ""}" placeholder="leave empty to use the national prior">
    <button id="local-apply" type="button" class="btn">Use</button></div>
    <details open><summary>Sites and fixes (${im.perSegment.length})</summary>
    <div class="tbl"><table id="site-table"><thead><tr>${SITE_COLUMNS.map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead>
    <tbody>${siteRows(im.perSegment).map((r) => `<tr>${r.map((v) => `<td>${esc(v)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>
    <button id="csv-btn" type="button" class="btn">Download CSV</button></details>
    <details><summary>Show the arithmetic</summary><div class="arith">${im.arithmetic.map(esc).join("\n")}</div></details>
    <p class="src">National-highway prior (MoRTH 2024), not a local measurement: ${esc(b.source_title || "MoRTH")} ${link(b.source_url, "source")}${ph(b)}. ${Array.isArray(b.arithmetic) ? esc(b.arithmetic[0]) : ""}</p>
    <p class="src">Countermeasure sources used: ${[...used.values()].map((c) => `${esc(c.name)} ${link(c.cmf_source_url, "CMF")} ${link(c.cost_source_url, "cost")}${ph(c)}`).join("; ") || "none"}</p>
    <p class="muted">One fix per site, CMFs never stacked. Without local records the death rate is a network average; see <a href="limits.html">limits</a>.</p>`;
  const apply = () => {
    const v = $("local-deaths").value.trim();
    const n = v === "" ? null : Number(v);
    if (n != null && (!Number.isFinite(n) || n < 0)) { setStatus("Local deaths must be a number of 0 or more.", true); return; }
    state.localDeaths = n;
    state.impact = computeImpact();
    renderImpact();
    if (state.selected != null) renderCountermeasure(state.selected);
  };
  $("local-apply").addEventListener("click", apply);
  $("csv-btn").addEventListener("click", () => {
    const url = URL.createObjectURL(new Blob([buildCsv(state.impact.perSegment)], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url; a.download = `roadtempo-sites-${(state.label || "stretch").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  $("local-deaths").addEventListener("keydown", (e) => { if (e.key === "Enter") apply(); });
}

function show(segs, label, { fit = true } = {}) {
  state.segments = segs; state.label = label; state.selected = null;
  state.survey = /pasted/.test(label);
  state.localDeaths = null;
  state.impact = computeImpact();
  const g = drawRibbon(segs);
  if (fit) map.fitBounds(L.latLngBounds(segs.flatMap((s) => [s.from, s.to])), { padding: [30, 30] });
  renderImpact();
  // open the worst site first so the first screen shows a fix
  let worst = segs.findIndex((s) => s.band === "crit");
  if (worst < 0) worst = segs.findIndex((s) => s.band === "warn");
  selectSegment(worst >= 0 ? worst : 0);
  return g;
}

function loadBundled(idx) {
  const st = state.stretches[idx];
  if (!st) return;
  const segs = rescore(st.segments.map((s) => ({ ...s })), st.terrain || terrainOf(st.segments));
  show(segs, st.name);
  setStatus(`Bundled: ${st.name}: ${st.osm_way_ids.length} OpenStreetMap ways fetched ${st.fetched_utc.slice(0, 10)} (ids in data/stretches.json).`);
}

async function computeLine(line, { follow, label }) {
  const t0 = performance.now();
  notice(null);
  setStatus("Reading OpenStreetMap for this area...");
  let osm = null; let geom = line; let note = "";
  try {
    if (OVERPASS_OFF) throw new Error("Overpass switched off by ?overpass=off");
    const bb = bboxOf(line, 0.003);
    // small boxes: the main OSM API answers in about a second; Overpass is the source for larger boxes and the second try
    const small = (bb[2] - bb[0]) * (bb[3] - bb[1]) <= MAX_API_AREA;
    const tries = small
      ? [["OpenStreetMap API", () => fetchOsmApi(bb, { timeoutMs: 5000 })], ["Overpass API", () => fetchOverpass(bb, { timeoutMs: 5000 })]]
      : [["Overpass API", () => fetchOverpass(bb, { timeoutMs: 9000 })]];
    let json = null; const errs = [];
    for (const [name, go] of tries) {
      try { json = await go(); note = ` Roadside data: ${name}.`; break; } catch (e) { errs.push(`${name}: ${e.message || e}`); setStatus(`${name} did not answer; trying the next source...`); }
    }
    if (!json) throw new Error(errs.join("; "));
    osm = parseOsm(json);
    if (follow) {
      const r = routeThrough(osm, line);
      if (r && lineLength(r.coords) < 3 * lineLength(line) + 500) { geom = r.coords; drawn.clearLayers(); } // the ribbon replaces the click-line
      else note = " Could not follow an OpenStreetMap road between your clicks, so your drawn line is used as drawn.";
    }
  } catch (err) {
    osm = null;
    notice(`<strong>OpenStreetMap (Overpass API and the OSM API) did not answer</strong> (${esc(err.message || err)}). Curves are computed on your line as drawn; villages, schools, junctions and posted speeds are unknown, so the legal limit is assumed. The five bundled stretches in the list above still work fully offline from this site.`);
  }
  const res = analyse(geom, osm, state.rules, {});
  if (!res.ok) { setStatus(res.error, true); return null; }
  show(res.segments, label);
  const secs = ((performance.now() - t0) / 1000).toFixed(1);
  setStatus(`Computed ${res.segments.length} segments over ${stretchKm().toFixed(1)} km in ${secs} s, ${res.terrain} terrain (${res.terrain === "hilly" ? "hairpin found" : "no hairpin"}).${note}`);
  return res;
}

/** Parse pasted text: GeoJSON (LineString, MultiLineString, Feature, FeatureCollection) or "lat, lon" lines. */
export function parsePasted(text) {
  const t = text.trim();
  if (!t) throw new Error("Paste a GeoJSON LineString or one \"lat, lon\" per line.");
  if (t.startsWith("{") || t.startsWith("[")) {
    const g = JSON.parse(t);
    const lines = [];
    const walk = (o) => {
      if (!o) return;
      if (o.type === "FeatureCollection") o.features.forEach(walk);
      else if (o.type === "Feature") walk(o.geometry);
      else if (o.type === "LineString") lines.push(o.coordinates);
      else if (o.type === "MultiLineString") o.coordinates.forEach((c) => lines.push(c));
      else if (Array.isArray(o)) lines.push(o);
    };
    walk(g);
    if (!lines.length) throw new Error("No LineString found in the GeoJSON.");
    return lines.flat().map((c) => [c[1], c[0]]); // GeoJSON is [lon, lat]
  }
  return t.split(/\n+/).map((l) => l.split(/[,\s]+/).filter(Boolean).map(Number)).filter((p) => p.length >= 2 && p.every(isFinite)).map((p) => [p[0], p[1]]);
}

function wire() {
  const sel = $("stretch-select");
  sel.innerHTML = state.stretches.map((s, i) => `<option value="${i}">${esc(s.name)} (${(s.length_m / 1000).toFixed(1)} km, ${esc(s.state)})</option>`).join("");
  sel.addEventListener("change", () => { drawn.clearLayers(); notice(null); loadBundled(+sel.value); });
  const drawer = new L.Draw.Polyline(map, { shapeOptions: { color: css("--highlight"), weight: 3 } });
  $("draw-btn").addEventListener("click", () => { setStatus("Click along a road; finish by clicking the last point again."); drawer.enable(); });
  map.on(L.Draw.Event.CREATED, (e) => {
    drawn.clearLayers(); drawn.addLayer(e.layer);
    const line = e.layer.getLatLngs().map((p) => [p.lat, p.lng]);
    computeLine(line, { follow: true, label: "your drawn stretch" });
  });
  $("paste-btn").addEventListener("click", () => {
    let line;
    try { line = parsePasted($("stretch-input").value); } catch (err) { setStatus("Cannot read the pasted text: " + err.message, true); return; }
    drawn.clearLayers();
    if (line.length >= 2) drawn.addLayer(L.polyline(line, { color: css("--highlight"), weight: 2, dashArray: "4 4" }));
    computeLine(line, { follow: false, label: "your pasted stretch" });
  });
}

async function boot() {
  try {
    const [rules, cmf, baseline, stretches] = await Promise.all(["data/irc-rules.json", "data/cmf.json", "data/baseline.json", "data/stretches.json"].map(loadJSON));
    Object.assign(state, { rules, cmf, baseline, stretches: stretches.stretches });
  } catch (err) {
    setStatus("Could not load the bundled data: " + err.message, true);
    return;
  }
  wire();
  const want = params.get("stretch");
  const idx = Math.max(0, state.stretches.findIndex((s) => s.id === want));
  $("stretch-select").value = String(idx);
  loadBundled(idx);
  window.__roadtempo = { state, computeLine, parsePasted }; // test hook
}
boot();
