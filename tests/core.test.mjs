import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { mergeRegions, renderMerged, resolveLines } from "../web/hunks.js";
import { rules, gate, hunkState, questionKey } from "../web/decide.js";
import { runRepoTests } from "../web/testkit.js";
import { SEED_FILES } from "../web/seed.js";
import { SPRINTS, applyEdits } from "../web/sprints.js";
import { EVALSET } from "../web/evalset.js";
import { rowsFor, score } from "../web/metrics.js";
import { fixJsonCommas } from "../web/autopilot.js";

const recorded = JSON.parse(fs.readFileSync(new URL("../web/recorded.json", import.meta.url), "utf8"));
const thresholds = JSON.parse(fs.readFileSync(new URL("../web/thresholds.json", import.meta.url), "utf8"));

test("seed repository passes its own tests", () => {
  const r = runRepoTests(SEED_FILES);
  assert.equal(r.failed, 0);
  assert.ok(r.passed >= 5);
});

test("a broken file fails the tests instead of throwing", () => {
  const r = runRepoTests({ ...SEED_FILES, "src/pricing.js": "module.exports = {" });
  assert.ok(r.failed > 0);
});

test("every scripted agent edit applies to the seed", () => {
  for (const s of SPRINTS) for (const a of s.agents) applyEdits(SEED_FILES, a.edits);
});

test("diff3 regions: non-overlapping edits merge, same-spot inserts conflict", () => {
  const base = "a\nb\nc\nd\ne\n";
  const clean = mergeRegions("f", base, "A\nb\nc\nd\ne\n", "a\nb\nc\nd\nE\n");
  assert.equal(clean.hunks.length, 0);
  assert.equal(renderMerged(clean.regions, {}).text, "A\nb\nc\nd\nE\n");
  const c = mergeRegions("f", base, "a\nX\nb\nc\nd\ne\n", "a\nY\nb\nc\nd\ne\n");
  assert.equal(c.hunks.length, 1);
  const both = renderMerged(c.regions, { [c.hunks[0].id]: { action: "keep_both" } });
  assert.equal(both.text, "a\nX\nY\nb\nc\nd\ne\n");
  assert.ok(renderMerged(c.regions, {}).text.includes("<<<<<<< main"));
});

test("keep_both keeps repeated closing lines", () => {
  assert.deepEqual(resolveLines({ main: ["f() {", "});"], agent: ["g() {", "});"] }, "keep_both"), ["f() {", "});", "g() {", "});"]);
});

test("rules: value disagreement, pure insert, whitespace, secrets", () => {
  const h = (base, main, agent) => ({ path: "x", base, main, agent, before: [], after: [] });
  assert.equal(rules(h(["const R = 0.08;"], ["const R = 0.0825;"], ["const R = 0.085;"])).hint, "escalate");
  assert.equal(rules(h([], ["- a"], ["- b"])).hint, "keep_both");
  const ws = rules(h(["x"], ["y = 1;"], ["y = 1; "]));
  assert.equal(ws.hint, "keep_main"); assert.ok(ws.forced);
  const sec = rules(h([], ["API_KEY=abc"], ["DEBUG=1"]));
  assert.equal(sec.hint, "escalate"); assert.ok(sec.forced);
  assert.equal(rules(h(["  \"currency\": \"USD\""], ["  \"currency\": \"USD\",", "  \"a\": 1"], ["  \"currency\": \"USD\",", "  \"b\": false"])).hint, "keep_both");
});

test("gate: no answer means a person decides", () => {
  const r = rules({ path: "x", base: [], main: ["a"], agent: ["b"], before: [], after: [] });
  assert.equal(gate(r, null, thresholds).action, "escalate");
});

test("JSON comma fix produces valid JSON", () => {
  const h = { main: ["  \"currency\": \"USD\",", "  \"locale\": \"en-US\""], agent: ["  \"currency\": \"USD\",", "  \"taxIncluded\": false"], after: ["}"] };
  const text = "{\n  \"store\": \"x\",\n" + fixJsonCommas(h) + "\n}";
  assert.deepEqual(Object.keys(JSON.parse(text)), ["store", "currency", "locale", "taxIncluded"]);
});

test("every evaluation hunk has a recorded Laya answer (re-record if the questions change)", () => {
  const missing = EVALSET.filter((it) => !rules(it.hunk).forced && !recorded.answers[questionKey(hunkState(it.hunk, it.mainTask, it.agentTask))]);
  assert.deepEqual(missing.map((m) => m.id), []);
});

test("the gate makes no more wrong automatic merges than rules alone on the test split", () => {
  const rows = rowsFor(EVALSET.filter((e) => e.split === "test"), recorded.answers);
  const g = score(rows, "gate", thresholds), r = score(rows, "rules", thresholds);
  assert.ok(g.wrongAuto <= r.wrongAuto, `gate ${g.wrongAuto} vs rules ${r.wrongAuto}`);
});
