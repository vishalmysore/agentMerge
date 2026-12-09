// Runs one sprint end to end: seed the repo, cut a branch per agent, let each agent commit its work,
// then land the branches on main in the order the agents finish. Shared by the page and the Node scripts.
import { Repo } from "./engine.js";
import { SEED_FILES } from "./seed.js";

export const branchName = (a) => `agent/${a.name.toLowerCase()}`;

/**
 * opts: { git, fs, dir, ask, thresholds, runTests, person(rec, agent) -> {overrides}|{reject}, onEvent(type, data), pace(ms) }
 * person() is called when a merge is escalated or rolled back. It returns per-hunk decisions or rejects the branch.
 */
export async function runSprint(sprint, opts) {
  const { onEvent = () => {}, pace = async () => {} } = opts;
  const repo = new Repo(opts);
  const seed = await repo.init(SEED_FILES);
  onEvent("seed", { oid: seed, repo });
  const order = [...sprint.agents].sort((a, b) => a.finishAt - b.finishAt);
  for (const a of order) { await repo.branch(branchName(a)); onEvent("branch", { agent: a, branch: branchName(a) }); }
  const lastTask = {}; // path -> task of the agent whose work on that path is on main
  const lands = [];
  let prevAt = 0;
  for (const a of order) {
    await pace((a.finishAt - prevAt) * 1000, a); prevAt = a.finishAt;
    const c = await repo.agentCommit(branchName(a), a.name, a.edits, `${a.name}: ${a.task}`);
    onEvent("commit", { agent: a, ...c });
    let overrides = {};
    for (let round = 0; round < 4; round++) {
      const rec = await repo.land(branchName(a), {
        agentName: a.name, agentTask: a.task, mainTask: (p) => lastTask[p], ask: opts.ask,
        thresholds: opts.thresholds, overrides, runTests: opts.runTests,
      });
      rec.round = round;
      rec.mainTasks = { ...lastTask };
      rec.agent = a;
      lands.push(rec);
      onEvent("land", rec);
      if (rec.status === "clean" || rec.status === "resolved") {
        for (const p of c.changed) lastTask[p] = a.task;
        break;
      }
      const choice = await opts.person(rec, a);
      onEvent("person", { agent: a, rec, choice });
      if (!choice || choice.reject) { rec.rejected = true; break; }
      overrides = { ...overrides, ...choice.overrides };
    }
  }
  const finalTree = await repo.readTree("main");
  const tests = await opts.runTests(finalTree);
  const log = await repo.log("main");
  onEvent("done", { tree: finalTree, tests, log });
  return { repo, lands, tree: finalTree, tests, log };
}
