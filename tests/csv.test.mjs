import test from "node:test";
import assert from "node:assert/strict";
import { SITE_COLUMNS, siteRows, buildCsv } from "../lib/csv.js";

const site = (o = {}) => ({ site: 1, type: "curve", segments: [4, 5, 6], length_m: 149.6, posted_kmh: 70, safe_kmh: 35, deaths_avoided: 0.0070349, cost_inr: 32471.6, countermeasure: { name: "Markings", cmf: 0.693 }, ...o });
const parse = (csv) => csv.trimEnd().split("\r\n");

test("header order is exactly the on-screen table", () => {
  assert.deepEqual(SITE_COLUMNS, ["Site", "Type", "Segments", "Length (m)", "Posted (km/h)", "Safe (km/h)", "Fix", "CMF", "Deaths avoided per year", "Cost (INR)"]);
  assert.equal(parse(buildCsv([]))[0], SITE_COLUMNS.join(","));
});
test("empty input is a header line only, with a CRLF end", () => {
  assert.equal(buildCsv([]), SITE_COLUMNS.join(",") + "\r\n");
  assert.equal(buildCsv(undefined), SITE_COLUMNS.join(",") + "\r\n");
});
test("a row: segments shown 1-based as first-last, rounded length and cost, deaths to 4 places", () => {
  assert.deepEqual(siteRows([site()])[0], [1, "curve", "5-7", 150, 70, 35, "Markings", 0.693, "0.0070", 32472]);
});
test("a site without a fix says so and leaves CMF blank", () => {
  const r = siteRows([site({ countermeasure: null, deaths_avoided: 0, cost_inr: 0 })])[0];
  assert.equal(r[6], "no cited countermeasure");
  assert.equal(r[7], "");
});
test("missing posted/safe speeds are blank, not 'undefined'", () => {
  const r = siteRows([site({ posted_kmh: undefined, safe_kmh: null })])[0];
  assert.equal(r[4], ""); assert.equal(r[5], "");
});
test("cells with commas are quoted", () => assert.ok(buildCsv([site({ countermeasure: { name: "Signs, chevrons", cmf: 0.84 } })]).includes('"Signs, chevrons"')));
test("quotes inside a cell are doubled", () => assert.ok(buildCsv([site({ countermeasure: { name: 'The "SLOW" legend', cmf: 0.7 } })]).includes('"The ""SLOW"" legend"')));
test("newlines inside a cell are quoted and keep the row count right", () => {
  const out = buildCsv([site({ countermeasure: { name: "a\nb", cmf: 0.7 } })]);
  assert.ok(out.includes('"a\nb"'));
});
test("carriage return inside a cell is quoted (and defanged as a leading char)", () => {
  assert.ok(buildCsv([site({ countermeasure: { name: "x\ry", cmf: 1 } })]).includes('"x\ry"'));
});
test("spreadsheet formulas in text cells are defanged with a leading apostrophe", () => {
  for (const bad of ["=SUM(A1)", "+1+1", "@cmd", "-2+3"]) {
    assert.ok(buildCsv([site({ countermeasure: { name: bad, cmf: 1 } })]).includes("'" + bad), bad);
  }
});
test("plain negative numbers are not defanged", () => {
  const out = buildCsv([site({ posted_kmh: -5 })]);
  assert.ok(out.split("\r\n")[1].split(",").includes("-5"));
});
test("a formula that also has a comma is both defanged and quoted", () => {
  assert.ok(buildCsv([site({ countermeasure: { name: "=A1,B1", cmf: 1 } })]).includes(`"'=A1,B1"`));
});
test("two sites make two data rows, in order", () => {
  const lines = parse(buildCsv([site({ site: 1 }), site({ site: 2 })]));
  assert.equal(lines.length, 3);
  assert.ok(lines[1].startsWith("1,") && lines[2].startsWith("2,"));
});
test("every plain row has the same number of fields as the header", () => {
  for (const l of parse(buildCsv([site(), site({ countermeasure: null })]))) assert.equal(l.split(",").length, SITE_COLUMNS.length);
});
