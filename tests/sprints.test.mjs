import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { nodeEnv } from "./node-env.mjs";
import { runSprint } from "../web/runner.js";
import { SPRINTS } from "../web/sprints.js";
import { autopilot } from "../web/autopilot.js";

const recorded = JSON.parse(fs.readFileSync(new URL("../web/recorded.json", import.meta.url), "utf8"));
const thresholds = JSON.parse(fs.readFileSync(new URL("../web/thresholds.json", import.meta.url), "utf8"));
const ask = async (s, k) => (recorded.answers[k] ? { answers: recorded.answers[k], source: "recorded" } : null);
const run = (id) => runSprint(SPRINTS.find((s) => s.id === id), { ...nodeEnv(), ask, thresholds, person: autopilot(SPRINTS.find((s) => s.id === id)) });
const statuses = (r) => r.lands.map((l) => `${l.agentName}:${l.status}`).join(" ");

for (const s of SPRINTS) {
  test(`sprint ${s.id}: every hunk the page meets has a recorded answer, and main ends green`, async () => {
    const r = await run(s.id);
    assert.equal(r.tests.failed, 0);
    for (const l of r.lands) for (const f of l.files) for (const d of f.hunks) if (!d.rules.forced) assert.ok(d.laya, `${s.id} ${f.path}: no recorded answer`);
  });
}

test("features: all conflicts rebased automatically", async () => {
  const r = await run("features");
  assert.equal(statuses(r), "Ada:clean Bo:resolved Cy:resolved");
  assert.ok(r.tree["src/pricing.js"].includes("discount,") && r.tree["src/pricing.js"].includes("amountToFreeShipping,"));
});

test("taxrate: the rate goes to a person", async () => {
  const r = await run("taxrate");
  assert.equal(r.lands[1].status, "escalated");
  assert.ok(r.tree["src/pricing.js"].includes("0.0825"));
});

test("broken: a clean merge whose tests fail is rolled back", async () => {
  const r = await run("broken");
  const bo = r.lands.find((l) => l.agentName === "Bo");
  assert.equal(bo.status, "rolled_back");
  assert.equal(bo.files.length, 0);
  assert.ok(!r.tree["src/cart.js"].includes("pricing.tax("));
  const log = r.log.map((c) => c.commit.message);
  assert.ok(!log.some((m) => m.startsWith("Merge agent/bo")));
});

test("config: valid JSON with both settings at the end", async () => {
  const r = await run("config");
  const c = JSON.parse(r.tree["config.json"]);
  assert.equal(c.locale, "en-US"); assert.equal(c.taxIncluded, false);
});
