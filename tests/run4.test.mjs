import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { run4Lines } from "../lib/run4.js";

const r = JSON.parse(readFileSync(new URL("../data/run4-results-bengaluru.json", import.meta.url)));
const t = run4Lines(r);
test("run4 panel states the deck's figures from the stored results", () => {
  assert.ok(t.lead.startsWith("41% (23 of 56)"), t.lead);
  assert.ok(t.lead.includes("29% to 54%"), t.lead);
  assert.ok(t.random.startsWith("Random roads: 18%"), t.random);
  assert.ok(t.same.includes(": 38% on average"), t.same);
  assert.ok(t.read.includes("38% vs 41%"), t.read);
});
test("run4 panel reports the exposure-led alternative too", () => assert.ok(t.note.includes("21% (12 of 56)"), t.note));
