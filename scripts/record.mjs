// Ask Laya (onnxruntime-node, CPU; the same ONNX files the page streams) about every hunk in the evaluation
// set and every hunk the sprints produce, and save the answers to web/recorded.json. The page replays these
// answers, marked "recorded", until you load the model and ask it live.
//   node scripts/record.mjs [--variant q4e8] [--only eval|oracle|sprints|mloop]
// "oracle": run each sprint with a person deciding every conflict as the sprint's judge says, and save those
// hunks with their labels to web/sprint-hunks.json (they join the dev split; the test split is untouched).
// "sprints": run each sprint with the tuned gate (web/thresholds.json), as the page does.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadLayaNode } from "../pkg/node-model.js";
import { QUESTIONS, hunkState, questionKey, compact, rules } from "../web/decide.js";
import { EVALSET } from "../web/evalset.js";
import { SPRINTS } from "../web/sprints.js";
import { runSprint } from "../web/runner.js";
import { autopilot } from "../web/autopilot.js";
import { nodeEnv } from "../tests/node-env.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const arg = (n, d) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : d; };
const variant = arg("--variant", "q4e8"), only = arg("--only", "all");
const outPath = path.join(root, "web", "recorded.json");
const rec = fs.existsSync(outPath) ? JSON.parse(fs.readFileSync(outPath, "utf8")) : { answers: {} };
const laya = await loadLayaNode({ variant, threads: Number(arg("--threads", 6)), quiet: true, cacheDir: path.join(os.homedir(), ".cache", "laya-tool-guard") });
const prevMs = rec.meta?.msPerHunk;
rec.meta = { model: "VishalMysore/layaForWebTrained", variant, backend: "onnxruntime-node (CPU)", recorded: new Date().toISOString().slice(0, 10), questions: QUESTIONS };

let asked = 0, ms = 0;
async function ask(state, key) {
  if (!rec.answers[key]) {
    const t0 = Date.now();
    rec.answers[key] = compact((await laya.systemOne(state, QUESTIONS)).answers);
    ms += Date.now() - t0; asked++;
  }
  return { answers: rec.answers[key], source: "recorded" };
}

if (only !== "sprints") {
  for (const it of EVALSET) {
    if (rules(it.hunk).forced) continue;
    const s = hunkState(it.hunk, it.mainTask, it.agentTask);
    await ask(s, questionKey(s));
  }
  console.error(`eval set: ${EVALSET.length} hunks`);
}
if (only === "all" || only === "oracle") {
  const out = [];
  for (const s of SPRINTS) {
    const seen = new Set();
    const collect = async (state, key) => ask(state, key);
    const person = async (rec) => {
      for (const f of rec.files) for (const d of f.hunks) if (!seen.has(d.hunk.id)) {
        seen.add(d.hunk.id);
        out.push({ id: `${s.id}-${d.hunk.id}`, sprint: s.id, split: "dev", hunk: d.hunk, mainTask: d.state.split("\n")[1].replace(/^Edit A, already on main, made for the task: /, ""), agentTask: rec.agent.task, label: s.judge(d.hunk).label });
      }
      return autopilot(s)(rec);
    };
    // no Laya and no thresholds: every conflict goes to the person, so the hunks do not depend on the gate
    const r = await runSprint(s, { ...nodeEnv(), ask: async () => null, person });
    for (const o of out.filter((o) => o.sprint === s.id)) await ask(hunkState(o.hunk, o.mainTask, o.agentTask), questionKey(hunkState(o.hunk, o.mainTask, o.agentTask)));
    console.error(`oracle ${s.id}: ${out.filter((o) => o.sprint === s.id).length} hunks, final tests ${r.tests.passed}/${r.tests.passed + r.tests.failed}`);
  }
  fs.writeFileSync(path.join(root, "web", "sprint-hunks.json"), JSON.stringify(out, null, 1));
}
if (only === "all" || only === "mloop") {
  const { MLOOP_SPRINTS } = await import("../web/mloop-sprints.js");
  const { runMLoop, runSingle } = await import("../web/mloop.js");
  const thresholds = JSON.parse(fs.readFileSync(path.join(root, "web", "thresholds.json"), "utf8"));
  for (const s of MLOOP_SPRINTS) for (const fn of [runSingle, runMLoop]) {
    const r = await fn(s, { ...nodeEnv(), ask, person: autopilot(s), thresholds });
    console.error(`${fn.name} ${s.id}: ${JSON.stringify(r.metrics)}`);
  }
}
if (only === "all" || only === "sprints") {
  for (const s of SPRINTS) {
    const thresholds = JSON.parse(fs.readFileSync(path.join(root, "web", "thresholds.json"), "utf8"));
    const r = await runSprint(s, { ...nodeEnv(), ask, person: autopilot(s), thresholds });
    console.error(`sprint ${s.id}: ${r.lands.map((l) => `${l.agentName}:${l.status}`).join(" ")}  tests ${r.tests.passed}/${r.tests.passed + r.tests.failed}`);
  }
}
rec.meta.msPerHunk = asked ? Math.round(ms / asked) : prevMs;
fs.writeFileSync(outPath, JSON.stringify(rec, null, 0));
console.error(`asked Laya ${asked} new hunks (${rec.meta.msPerHunk} ms each); ${Object.keys(rec.answers).length} recorded in total`);
