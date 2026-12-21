// Black-spot backtest for one screen variant.
// Run: node tools/backtest.mjs <city.json> <mids.json> <geocoded.csv> <out.json>
// geocoded.csv rows need status (placed|approx|not-found), lat, lon. Two spot sets: placed+approx, and placed only.
import fs from "node:fs";
import { backtest } from "../lib/backtest.js";
const [city, midsF, geo, out] = process.argv.slice(2);
const C = JSON.parse(fs.readFileSync(city, "utf8")), mids = JSON.parse(fs.readFileSync(midsF, "utf8"));
const lines = fs.readFileSync(geo, "utf8").trim().split(/\r?\n/);
const parse = (l) => { const o = [], re = /("([^"]|"")*"|[^,]*)(,|$)/g; let m; while ((m = re.exec(l)) && m[0] !== "") { o.push(m[1].replace(/^"|"$/g, "").replace(/""/g, '"')); if (!m[3]) break; } return o; };
const head = parse(lines[0]), rows = lines.slice(1).map((l) => Object.fromEntries(parse(l).map((v, i) => [head[i], v])));
const pt = (r) => [+r.lat, +r.lon];
const sets = { placed_or_approx: rows.filter((r) => r.lat && r.status !== "not-found").map(pt), placed_only: rows.filter((r) => r.status === "placed").map(pt) };
const res = { city, speed: C.speed, official_total: rows.length, placed: sets.placed_only.length, placed_or_approx: sets.placed_or_approx.length,
  sites_available: C.sites.length, segments_screened: mids.length, draws: 1000, seed: 20261221, results: {} };
for (const [name, spots] of Object.entries(sets)) res.results[name] = backtest({ sites: C.sites, mids, spots });
fs.writeFileSync(out, JSON.stringify(res, null, 1));
for (const [name, rs] of Object.entries(res.results)) for (const r of rs)
  console.log(C.speed, name, `N${r.N} r${r.radius_m}`, r.ours.toFixed(3), "A", r.random_all.mean.toFixed(3), "p", r.random_all.p, "B", r.random_same_class.mean.toFixed(3), "p", r.random_same_class.p);
