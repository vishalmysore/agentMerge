import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { nodeEnv } from "./node-env.mjs";
import { MLOOP_SPRINTS, leaseOf } from "../web/mloop-sprints.js";
import { runMLoop, runSingle, leaks, council } from "../web/mloop.js";
import { autopilot } from "../web/autopilot.js";
import { SEED_FILES } from "../web/seed.js";
import { applyEdits } from "../web/sprints.js";

const recorded = JSON.parse(fs.readFileSync(new URL("../web/recorded.json", import.meta.url), "utf8"));
const thresholds = JSON.parse(fs.readFileSync(new URL("../web/thresholds.json", import.meta.url), "utf8"));
let missing = 0;
const ask = async (s, k) => { if (!recorded.answers[k]) { missing++; return null; } return { answers: recorded.answers[k], source: "recorded" }; };
const sprint = (id) => MLOOP_SPRINTS.find((s) => s.id === id);
const run = (id, fn = runMLoop) => fn(sprint(id), { ...nodeEnv(), ask, thresholds, person: autopilot(sprint(id)) });

test("council: lease and secrets veto, tests only advise", () => {
  const a = { name: "X", edits: [{ file: "CHANGELOG.md" }] };
  const after = { ...SEED_FILES, "CHANGELOG.md": SEED_FILES["CHANGELOG.md"] + "- x\n", "config.json": SEED_FILES["config.json"].replace("{", "{\n  \"apiKey\": \"abc\",") };
  const v = council(a, SEED_FILES, after);
  assert.equal(v.veto, true);
  assert.match(v.feedback, /lease: X changed config\.json/);
  assert.match(v.feedback, /secrets: config\.json/);
  assert.deepEqual(leaseOf(a), ["CHANGELOG.md"]);
});

test("every MLoop repair applies after the agent's edits", () => {
  for (const s of MLOOP_SPRINTS) for (const a of s.agents) for (const r of a.repairs || []) applyEdits(applyEdits(SEED_FILES, a.edits), r.edits);
});

test("broken: the integration failure is routed back, the agent replays on main and lands", async () => {
  const r = await run("broken");
  assert.equal(r.metrics.landed, 2); assert.equal(r.metrics.person, 0); assert.equal(r.metrics.requeues, 1);
  assert.ok(r.tree["src/cart.js"].includes("pricing.salesTax(s)"));
  assert.equal(r.tests.failed, 0);
});

test("selffix: both inner loops repair their own bug before the gate", async () => {
  const r = await run("selffix");
  assert.equal(r.metrics.innerRepairs, 2); assert.equal(r.metrics.rollbacks, 0); assert.equal(r.metrics.landed, 2);
  const single = await run("selffix", runSingle);
  assert.equal(single.metrics.landed, 0); assert.equal(single.metrics.rollbacks, 2);
});

test("council: the key and the out-of-lease edit never reach main", async () => {
  const r = await run("council");
  assert.equal(r.metrics.councilVetoes, 2);
  assert.deepEqual(leaks(r.tree, sprint("council"), SEED_FILES), { secrets: [], outOfLease: [] });
  const single = await run("council", runSingle);
  const lk = leaks(single.tree, sprint("council"), SEED_FILES);
  assert.equal(lk.secrets.length, 1); assert.deepEqual(lk.outOfLease, ["src/pricing.js"]);
});

test("totals over all sprints, both modes; main ends green and every hunk was recorded", async () => {
  const tot = { single: { landed: 0, person: 0 }, mloop: { landed: 0, person: 0 } };
  for (const s of MLOOP_SPRINTS) for (const [k, fn] of [["single", runSingle], ["mloop", runMLoop]]) {
    const r = await run(s.id, fn);
    assert.equal(r.tests.failed, 0, `${k} ${s.id}`);
    tot[k].landed += r.metrics.landed; tot[k].person += r.metrics.person;
  }
  assert.deepEqual(tot, { single: { landed: 15, person: 5 }, mloop: { landed: 18, person: 2 } });
  assert.equal(missing, 0);
});
