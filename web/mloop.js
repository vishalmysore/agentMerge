// MLoop: multi-agent loop engineering on top of the agentMerge merge gate.
//
//   inner loop (per agent, on its own branch):  edit -> run tests -> repair from the failure -> run tests ...
//   council (before the queue):                 lease reviewer + secrets reviewer (vetoes), tests reviewer (advice)
//   outer loop (main):                          merge gate (git -> rules -> Laya -> gate -> integration tests)
//                                               on rollback: route the failing tests back to the agent, which
//                                               replays its work on the new main and runs its inner loop again
//
// Budgets end every loop: 3 inner attempts per round, 2 council rounds, 2 requeues. When a budget runs out,
// or nothing in the agent's repairs matches the failure, the branch goes to a person. Disagreements the gate
// will not decide also go to a person: MLoop removes busywork, not judgement.
import { Repo } from "./engine.js";
import { SEED_FILES } from "./seed.js";
import { applyEdits } from "./sprints.js";
import { leaseOf } from "./mloop-sprints.js";
import { branchName } from "./runner.js";

export const BUDGET = { inner: 3, council: 2, requeue: 2 };
const SECRET_LINE = /(api[_-]?key|secret|token|password)["']?\s*[:=]/i;

const failText = (t) => t.results.filter((r) => !r.ok).map((r) => `${r.name}: ${r.error}`).join("\n");

/** The council: reviews a branch's change against the merge base before it may join the queue. */
export function council(agent, before, after) {
  const changed = Object.keys(after).filter((p) => before[p] !== after[p]).sort();
  const lease = leaseOf(agent);
  const outside = changed.filter((p) => !lease.includes(p));
  const added = changed.flatMap((p) => {
    const old = new Set((before[p] || "").split("\n"));
    return after[p].split("\n").filter((l) => !old.has(l)).map((l) => ({ p, l }));
  });
  const secrets = added.filter(({ l }) => SECRET_LINE.test(l));
  const srcChanged = changed.some((p) => p.startsWith("src/")), testChanged = changed.some((p) => p.startsWith("test/"));
  const reviewers = [
    { name: "lease", veto: outside.length > 0,
      text: outside.length ? `lease: ${agent.name} changed ${outside.join(", ")} outside its lease [${lease.join(", ")}]` : `every change is inside the lease [${lease.join(", ")}]` },
    { name: "secrets", veto: secrets.length > 0,
      text: secrets.length ? `secrets: ${secrets.map(({ p, l }) => `${p}: ${l.trim()}`).join("; ")}` : "no secret-looking lines added" },
    { name: "tests", veto: false, advice: srcChanged && !testChanged,
      text: srcChanged && !testChanged ? "advice: source changed but no test changed" : "tests changed with the source, or no source changed" },
  ];
  return { changed, lease, reviewers, veto: reviewers.some((r) => r.veto), feedback: reviewers.filter((r) => r.veto).map((r) => r.text).join("\n") };
}

/**
 * Run one sprint as an MLoop.
 * opts: { git, fs, dir, ask, thresholds, runTests, person(rec, agent), onEvent(type, data), pace(ms, agent) }
 * Events: ("step", { agent, loop: "inner"|"council"|"outer", kind, ok, text, data }) plus "seed", "land", "done".
 */
export async function runMLoop(sprint, opts) {
  const { onEvent = () => {}, pace = async () => {} } = opts;
  const repo = new Repo(opts);
  const seed = await repo.init(SEED_FILES);
  onEvent("seed", { oid: seed, repo });
  const order = [...sprint.agents].sort((a, b) => a.finishAt - b.finishAt);
  for (const a of order) await repo.branch(branchName(a));
  const m = { testRuns: 0, innerRepairs: 0, councilVetoes: 0, requeues: 0, rollbacks: 0, person: 0, landed: 0, sentBack: 0 };
  const step = (a, loop, kind, ok, text, data) => onEvent("step", { agent: a, loop, kind, ok, text, data });
  const tests = async (files) => { m.testRuns++; return opts.runTests(files); };
  const lastTask = {};
  const lands = [];

  // An agent's whole attempt: its edits plus the repairs it has applied so far, replayed on a base commit.
  async function attempt(a, st, baseOid, why) {
    await repo.git.writeRef({ fs: repo.fs, dir: repo.dir, ref: `refs/heads/${branchName(a)}`, value: baseOid, force: true });
    const edits = [...a.edits, ...st.applied.flatMap((r) => r.edits)];
    try {
      const c = await repo.agentCommit(branchName(a), a.name, edits, `${a.name}: ${a.task}${st.applied.length ? ` (with ${st.applied.length} repair${st.applied.length > 1 ? "s" : ""})` : ""}`);
      step(a, "inner", why === "first" ? "edit" : why === "replay" ? "replay" : "commit", true,
        why === "replay" ? `replayed its work on main ${baseOid.slice(0, 7)}` : why === "first" ? `committed ${c.oid.slice(0, 7)}` : `committed the repair as ${c.oid.slice(0, 7)}`, { oid: c.oid, changed: c.changed });
      return c;
    } catch (e) {
      step(a, "inner", "replay", false, `could not replay on main ${baseOid.slice(0, 7)}: ${e.message}`);
      return null;
    }
  }

  // Inner loop: test the branch; on failure apply the first unused repair whose trigger matches, and retry.
  async function inner(a, st, baseOid) {
    for (let i = 0; i < BUDGET.inner; i++) {
      const tree = await repo.readTree(branchName(a));
      const t = await tests(tree);
      step(a, "inner", "tests", !t.failed, t.failed ? `own tests: ${t.failed} failed` : `own tests: all ${t.passed} pass`, { tests: t });
      if (!t.failed) return { ok: true };
      if (!repairFrom(a, st, failText(t), "inner")) return { ok: false, why: `no repair matches: ${failText(t)}` };
      if (!(await attempt(a, st, baseOid, "repair"))) return { ok: false, why: "the repair did not apply" };
    }
    return { ok: false, why: `inner budget of ${BUDGET.inner} attempts used up` };
  }

  function repairFrom(a, st, text, loop) {
    const r = (a.repairs || []).find((x) => !st.applied.includes(x) && x.when.test(text));
    if (!r) { step(a, loop, "repair", false, "no repair matches the failure", { feedback: text }); return false; }
    st.applied.push(r);
    if (loop === "inner") m.innerRepairs++;
    step(a, loop, "repair", true, r.what, { feedback: text });
    return true;
  }

  const giveUp = async (a, why) => {
    step(a, "outer", "person", false, `to a person: ${why}`);
    m.person++; m.sentBack++;
  };

  let prevAt = 0;
  for (const a of order) {
    await pace((a.finishAt - prevAt) * 1000, a); prevAt = a.finishAt;
    const st = { applied: [] };
    let base = await repo.resolve("main");
    // the agent's branch was cut at the start; its first attempt goes on that seed commit
    if (!(await attempt(a, st, seed, "first"))) { await giveUp(a, "its edits do not apply"); continue; }
    let r = await inner(a, st, seed);
    if (!r.ok) { await giveUp(a, r.why); continue; }

    let done = false;
    for (let requeue = 0; requeue <= BUDGET.requeue && !done; requeue++) {
      // council
      let passed = false;
      for (let round = 0; round < BUDGET.council; round++) {
        const mb = (await repo.git.findMergeBase({ fs: repo.fs, dir: repo.dir, oids: [await repo.resolve("main"), await repo.resolve(branchName(a))] }))[0];
        const v = council(a, await repo.readTree(mb), await repo.readTree(branchName(a)));
        step(a, "council", "review", !v.veto, v.veto ? "veto" : "approved", v);
        if (!v.veto) { passed = true; break; }
        m.councilVetoes++;
        if (!repairFrom(a, st, v.feedback, "council")) break;
        if (!(await attempt(a, st, mb, "repair"))) break;
        r = await inner(a, st, mb);
        if (!r.ok) break;
      }
      if (!passed) { await giveUp(a, "the council's veto stands"); done = true; break; }

      // outer loop: the merge gate
      base = await repo.resolve("main");
      let overrides = {};
      for (let pr = 0; pr < 3; pr++) {
        const rec = await repo.land(branchName(a), {
          agentName: a.name, agentTask: a.task, mainTask: (p) => lastTask[p], ask: opts.ask,
          thresholds: opts.thresholds, overrides, runTests: async (f) => tests(f),
        });
        rec.round = pr; rec.agent = a; rec.mainTasks = { ...lastTask }; rec.requeue = requeue;
        lands.push(rec);
        onEvent("land", rec);
        step(a, "outer", "gate", rec.status === "clean" || rec.status === "resolved", rec.status, rec);
        if (rec.status === "clean" || rec.status === "resolved") {
          for (const p of Object.keys(rec.tree)) if (rec.tree[p] !== (await repo.readTree(rec.mainBefore))[p]) lastTask[p] = a.task;
          m.landed++; done = true; break;
        }
        if (rec.status === "escalated") {
          // a disagreement: only a person decides it
          m.person++;
          const choice = await opts.person(rec, a);
          step(a, "outer", "person", !choice?.reject, choice?.reject ? "a person sent it back" : "a person decided the hunks the gate would not", choice);
          if (!choice || choice.reject) { m.sentBack++; done = true; break; }
          overrides = { ...overrides, ...choice.overrides };
          continue;
        }
        // rolled back: integration tests failed on the merged tree. Route the failure back to the agent.
        m.rollbacks++;
        const fb = failText(rec.tests);
        step(a, "outer", "feedback", false, `rolled back; failure routed to ${a.name}`, { feedback: fb });
        if (requeue >= BUDGET.requeue) { await giveUp(a, `requeue budget of ${BUDGET.requeue} used up`); done = true; break; }
        if (!repairFrom(a, st, fb, "outer")) {
          // nothing the agent can do on its own; a person may still fix the merged text (e.g. JSON)
          m.person++;
          const choice = await opts.person(rec, a);
          step(a, "outer", "person", !choice?.reject, choice?.reject ? "a person sent it back" : "a person fixed the merge by hand", choice);
          if (!choice || choice.reject) { m.sentBack++; done = true; break; }
          overrides = { ...overrides, ...choice.overrides };
          continue;
        }
        m.requeues++;
        const mainNow = await repo.resolve("main");
        if (!(await attempt(a, st, mainNow, "replay"))) { await giveUp(a, "its work does not replay on the new main"); done = true; break; }
        r = await inner(a, st, mainNow);
        if (!r.ok) { await giveUp(a, r.why); done = true; }
        break; // back to the council with the replayed branch
      }
    }
  }
  const tree = await repo.readTree("main");
  const t = await opts.runTests(tree);
  const log = await repo.log("main");
  onEvent("done", { tree, tests: t, log, metrics: m });
  return { repo, lands, tree, tests: t, log, metrics: m };
}

/** What reached main that should not have: secret-looking lines, and edits outside an agent's lease. */
export function leaks(tree, sprint, seedTree) {
  const secrets = Object.entries(tree).flatMap(([p, t]) => t.split("\n").filter((l) => SECRET_LINE.test(l)).map((l) => `${p}: ${l.trim()}`));
  const allLeases = new Set(sprint.agents.flatMap((a) => leaseOf(a)));
  const outOfLease = Object.keys(tree).filter((p) => tree[p] !== seedTree[p] && !allLeases.has(p));
  return { secrets, outOfLease };
}

/** The same sprint as a single loop (the plain agentMerge queue), with the same counters, for comparison. */
export async function runSingle(sprint, opts) {
  const { runSprint } = await import("./runner.js");
  const m = { testRuns: 0, innerRepairs: 0, councilVetoes: 0, requeues: 0, rollbacks: 0, person: 0, landed: 0, sentBack: 0 };
  const out = await runSprint(sprint, {
    ...opts,
    runTests: async (f) => { m.testRuns++; return opts.runTests(f); },
    person: async (rec, a) => { m.person++; const c = await opts.person(rec, a); if (!c || c.reject) m.sentBack++; return c; },
  });
  for (const l of out.lands) if (l.status === "rolled_back") m.rollbacks++;
  m.landed = out.lands.filter((l) => l.status === "clean" || l.status === "resolved").length;
  m.testRuns--; // the final check on main is not part of the loop
  return { ...out, metrics: m };
}
