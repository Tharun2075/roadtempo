// Run 4 outcome run (RUN4-RULE.md), run once: run 4, C1-C3 and run 2 vs A2 (any window) and B2 (class-matched windows).
// Run: FEATURES=<features.json> SEGS=<segs.json> OUT=<run4-results.json> node tools/run4.mjs
import fs from "node:fs";
import { rng } from "../lib/backtest.js";
import { pointLineDist, sampleClassMatched, pValuePlus1, wilson, pctRank, topBy } from "../lib/windows.js";

const SEED = 20261221, DRAWS = 1000;
const F = JSON.parse(fs.readFileSync(process.env.FEATURES)), wins = F.windows;
const lines = fs.readFileSync(new URL("../data/blackspots-bengaluru-geocoded.csv", import.meta.url), "utf8").trim().split(/\r?\n/);
const parse = (l) => { const o = [], re = /("([^"]|"")*"|[^,]*)(,|$)/g; let m; while ((m = re.exec(l)) && m[0] !== "") { o.push(m[1].replace(/^"|"$/g, "").replace(/""/g, '"')); if (!m[3]) break; } return o; };
const head = parse(lines[0]), rows = lines.slice(1).map((l) => Object.fromEntries(parse(l).map((v, i) => [head[i], v])));
const pt = (r) => [+r.lat, +r.lon];
const SETS = { s56: rows.filter((r) => r.lat && r.status !== "not-found").map(pt), s46: rows.filter((r) => r.status === "placed").map(pt) };

// run-2 published top-200 sites as lines through their own segment midpoints
const city2 = JSON.parse(fs.readFileSync(new URL("../data/city-bengaluru.json", import.meta.url)));
const segBy = new Map(JSON.parse(fs.readFileSync(process.env.SEGS)).map((p) => [p.id, p.segs]));
const run2 = city2.sites.slice(0, 200).map((s, i) => ({ id: `r2-${i}`, cls: String(s.highway || segBy.get(s.piece)[s.segments[0]][2]).replace(/_link$/, ""), line: s.segments.map((k) => segBy.get(s.piece)[k].slice(0, 2)) }));

const pE = pctRank(wins.map((w) => w.E)), pJ = pctRank(wins.map((w) => w.J)), pG = pctRank(wins.map((w) => w.gap));
const BONUS = { trunk: 2, primary: 1 };
const LISTS = {
  run2: run2,
  run4: topBy(wins, wins.map((_, i) => pE[i] + 0.25 * pJ[i] + 0.25 * pG[i]), 200),
  C1_exposure: topBy(wins, wins.map((w) => w.E), 200),
  C2_junction_class: topBy(wins, wins.map((w, i) => pJ[i] + 0.25 * (BONUS[w.cls] || 0) / 2), 200),
  C3_speedgap: topBy(wins, wins.map((w) => w.gap), 200),
};
const CELLS = [["primary N200 250m s56", 200, 250, "s56"], ["N50 250m s56", 50, 250, "s56"], ["N100 250m s56", 100, 250, "s56"], ["N200 100m s56", 200, 100, "s56"], ["N200 250m s46", 200, 250, "s46"]];

const cache = new Map();
const hits = (w, r, set) => { const k = `${w.id}|${r}|${set}`; if (!cache.has(k)) cache.set(k, SETS[set].map((s) => pointLineDist(s, w.line) <= r)); return cache.get(k); };
const rate = (ws, r, set) => { const n = SETS[set].length, any = new Array(n).fill(false); for (const w of ws) hits(w, r, set).forEach((h, i) => { if (h) any[i] = true; }); return any.filter(Boolean).length / n; };
const byClass = {}; for (const w of wins) (byClass[w.cls] ||= []).push(w);
const res = { rule: "RUN4-RULE.md", windows: wins.length, spots: { s56: SETS.s56.length, s46: SETS.s46.length }, draws: DRAWS, seed: SEED, lists: {} };
for (const [name, list] of Object.entries(LISTS)) {
  res.lists[name] = { classes: list.slice(0, 200).reduce((o, w) => ((o[w.cls] = (o[w.cls] || 0) + 1), o), {}), cells: {} };
  for (const [cell, N, r, set] of CELLS) {
    const top = list.slice(0, N), ours = rate(top, r, set);
    const ra = rng(SEED), rb = rng(SEED + 1), A = [], B = [];
    for (let d = 0; d < DRAWS; d++) {
      const pool = wins.slice(); for (let i = 0; i < N; i++) { const j = i + Math.floor(ra() * (pool.length - i)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
      A.push(rate(pool.slice(0, N), r, set)); B.push(rate(sampleClassMatched(byClass, top, rb), r, set));
    }
    const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length, k = Math.round(ours * SETS[set].length);
    res.lists[name].cells[cell] = { hit: ours, k, n: SETS[set].length, wilson95: wilson(k, SETS[set].length), A2_mean: mean(A), A2_p: pValuePlus1(A, ours), B2_mean: mean(B), B2_p: pValuePlus1(B, ours) };
  }
}
fs.writeFileSync(process.env.OUT, JSON.stringify(res, null, 1));
const f = (x) => (100 * x).toFixed(1);
for (const [name, L] of Object.entries(res.lists)) for (const [cell, c] of Object.entries(L.cells)) console.log([name, cell, `${f(c.hit)}% (${c.k}/${c.n})`, `CI ${f(c.wilson95[0])}-${f(c.wilson95[1])}`, `A2 ${f(c.A2_mean)} p=${c.A2_p.toFixed(3)}`, `B2 ${f(c.B2_mean)} p=${c.B2_p.toFixed(3)}`].join(" | "));
for (const [name, L] of Object.entries(res.lists)) console.log(name, JSON.stringify(L.classes));
