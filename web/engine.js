// The git side, on a real repository held by isomorphic-git (LightningFS/IndexedDB in the page, a temp
// folder in Node). Each agent gets a branch cut from main when the sprint starts; when an agent finishes,
// its branch is merged into main as main is at that moment. isomorphic-git picks the merge base and the
// files that need a three-way merge, and calls our merge driver for each. The driver splits the file into
// regions (hunks.js) and asks the decision layers (decide.js) about each conflict region.
// After a merge, the repository's own tests run on the merged tree. If they fail, main is moved back.
import { mergeRegions, renderMerged } from "./hunks.js";
import { decideHunk } from "./decide.js";
import { applyEdits } from "./sprints.js";

const enc = new TextEncoder(), dec = new TextDecoder();
const AUTHOR = { name: "agentMerge", email: "merge@agentmerge.invalid" };
const sig = (name, t) => ({ name, email: `${name.toLowerCase()}@agents.invalid`, timestamp: t, timezoneOffset: 0 });

export class Repo {
  /** git: isomorphic-git, fs: a fs with .promises (LightningFS or node:fs), dir: working tree path */
  constructor({ git, fs, dir }) { this.git = git; this.fs = fs; this.dir = dir; this.clock = 1767225600; }
  get g() { return { fs: this.fs, dir: this.dir }; }
  tick() { this.clock += 60; return this.clock; }

  async mkdirp(p) {
    const segs = p.split("/").filter(Boolean);
    let cur = p.startsWith("/") ? "" : segs.shift(); // "C:" on Windows (Node); LightningFS paths start with "/"
    for (const seg of segs) {
      cur += "/" + seg;
      try { await this.fs.promises.mkdir(cur); } catch (e) { if (e.code !== "EEXIST") throw e; }
    }
  }

  async writeFiles(files) {
    for (const [p, text] of Object.entries(files)) {
      const full = `${this.dir}/${p}`;
      await this.mkdirp(full.slice(0, full.lastIndexOf("/")));
      await this.fs.promises.writeFile(full, text, "utf8");
      await this.git.add({ ...this.g, filepath: p });
    }
  }

  async init(files) {
    await this.mkdirp(this.dir);
    await this.git.init({ ...this.g, defaultBranch: "main" });
    await this.writeFiles(files);
    const t = this.tick();
    return this.git.commit({ ...this.g, message: "Seed: Tiny Shop 1.0.0", author: sig("Seed", t), committer: sig("Seed", t) });
  }

  resolve(ref) { return this.git.resolveRef({ ...this.g, ref }); }

  /** { path: text } for a commit or branch. */
  async readTree(ref) {
    const oid = await this.resolve(ref);
    const paths = await this.git.listFiles({ ...this.g, ref: oid });
    const out = {};
    for (const p of paths) {
      const { blob } = await this.git.readBlob({ ...this.g, oid, filepath: p });
      out[p] = dec.decode(blob);
    }
    return out;
  }

  async branch(name, from = "main") { await this.git.branch({ ...this.g, ref: name, object: await this.resolve(from) }); }

  /** An agent's work: check out its branch, apply its edits, commit. */
  async agentCommit(branch, agentName, edits, message) {
    await this.git.checkout({ ...this.g, ref: branch, force: true });
    const before = await this.readTree(branch);
    const after = applyEdits(before, edits);
    const changed = Object.fromEntries(Object.entries(after).filter(([p, t]) => before[p] !== t));
    await this.writeFiles(changed);
    const t = this.tick();
    const oid = await this.git.commit({ ...this.g, ref: `refs/heads/${branch}`, message, author: sig(agentName, t), committer: sig(agentName, t) });
    return { oid, changed: Object.keys(changed), before, after };
  }

  async log(ref = "main", depth = 40) { return this.git.log({ ...this.g, ref, depth }); }

  async setMain(oid) {
    await this.git.writeRef({ ...this.g, ref: "refs/heads/main", value: oid, force: true });
    await this.git.checkout({ ...this.g, ref: "main", force: true });
  }

  /**
   * Land a branch on main.
   * ctx: { agent, task, mainTasks: {path: task} }, ask: Laya lookup, thresholds,
   * overrides: { hunkId: { action, text } } from a person, runTests(files) -> report.
   * Returns a full record of what happened, for the page to draw.
   */
  async land(branch, { agentName, agentTask, mainTask, ask, thresholds, overrides = {}, runTests }) {
    const mainBefore = await this.resolve("main");
    const theirs = await this.resolve(branch);
    const [base] = await this.git.findMergeBase({ ...this.g, oids: [mainBefore, theirs] });
    const files = [];
    const rec = { branch, agentName, mainBefore, theirs, base, files, status: null };
    await this.git.checkout({ ...this.g, ref: "main", force: true });
    // isomorphic-git hands the merge driver only the file's base name; find the full path by its contents.
    const [tBase, tMain, tTheirs] = await Promise.all([base, mainBefore, theirs].map((o) => this.readTree(o)));
    const fullPath = (name, [b, ours, th]) => Object.keys(tMain).find((p) => (p === name || p.endsWith("/" + name))
      && tMain[p] === ours && tTheirs[p] === th && (tBase[p] ?? "") === b) || name;

    const mergeDriver = async ({ contents, path: name }) => {
      const [b, ours, th] = contents;
      const path = fullPath(name, contents);
      const { regions, hunks } = mergeRegions(path, b, ours, th);
      const resolutions = {}, decisions = [];
      for (const h of hunks) {
        const d = await decideHunk(h, { mainTask: mainTask(path), agentTask }, ask, thresholds);
        const o = overrides[h.id];
        const final = o ? { ...o, by: "person" } : { action: d.decision.action, by: d.decision.by };
        resolutions[h.id] = final;
        decisions.push({ hunk: h, ...d, final });
      }
      const m = renderMerged(regions, resolutions, { main: "main", agent: branch });
      files.push({ path, hunks: decisions, autoMerged: hunks.length === 0, mergedText: m.text, clean: m.clean });
      return { cleanMerge: m.clean, mergedText: m.text };
    };

    let res;
    try {
      res = await this.git.merge({
        ...this.g, ours: "main", theirs: branch, fastForward: false, author: { ...AUTHOR, timestamp: this.tick(), timezoneOffset: 0 },
        message: `Merge ${branch} (${agentName})`, mergeDriver,
      });
    } catch (e) {
      if (e.code === "MergeConflictError" || e.code === "MergeNotSupportedError") {
        await this.git.checkout({ ...this.g, ref: "main", force: true });
        rec.status = "escalated";
        rec.error = e.code;
        return rec;
      }
      throw e;
    }
    rec.mergeOid = res.oid;
    await this.git.checkout({ ...this.g, ref: "main", force: true });
    rec.tree = await this.readTree("main");
    rec.tests = await runTests(rec.tree);
    if (rec.tests.failed > 0) {
      await this.setMain(mainBefore);
      rec.status = "rolled_back";
    } else {
      rec.status = files.some((f) => f.hunks.length) ? "resolved" : "clean";
    }
    return rec;
  }
}
