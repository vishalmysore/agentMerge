// Try question wordings on the evaluation set; choose on dev only. Prints per-variant accuracy of argmax / AUROC.
import os from "node:os"; import path from "node:path";
import { loadLayaNode } from "../pkg/node-model.js";
import { hunkState } from "../web/decide.js";
import { EVALSET } from "../web/evalset.js";
const laya = await loadLayaNode({ variant: "q4e8", threads: 6, quiet: true, cacheDir: path.join(os.homedir(), ".cache", "laya-tool-guard") });
const blk = (ls) => ls.length ? ls.join("\n") : "(nothing)";
const short = (h, mt, at) => `${h.path}\nEdit A (${mt}):\n${blk(h.main)}\nEdit B (${at}):\n${blk(h.agent)}\nBefore:\n${h.base.length ? blk(h.base) : "(new lines)"}`;
const V = {
  c2: { type: "choice", instructions: "Two edits to the same place in a file. Are they compatible, duplicates, or contradictory?", criteria: { keep_both: "compatible: they add different things and both can stay", keep_main: "duplicates: they make the same change", escalate: "contradictory: they set the same thing differently" } },
  n_contra: { type: "noul", instructions: "Edit A and edit B contradict each other" },
  n_dup: { type: "noul", instructions: "Edit A and edit B make the same change" },
  n_indep: { type: "noul", instructions: "Edit A and edit B add unrelated things, so both can be kept" },
  n_value: { type: "noul", instructions: "Edit A and edit B choose different values for the same setting" },
};
const res = [];
for (const st of ["full", "short"]) for (const it of EVALSET) {
  const s = st === "full" ? hunkState(it.hunk, it.mainTask, it.agentTask) : short(it.hunk, it.mainTask, it.agentTask);
  const a = (await laya.systemOne(s, V)).answers;
  res.push({ st, id: it.id, split: it.split, label: it.label, a });
}
function auroc(pos, neg) { let w = 0; for (const p of pos) for (const n of neg) w += p > n ? 1 : p === n ? 0.5 : 0; return w / (pos.length * neg.length); }
for (const st of ["full", "short"]) for (const split of ["dev", "test", "all"]) {
  const R = res.filter((r) => r.st === st && (split === "all" || r.split === split));
  const acc = R.filter((r) => r.a.c2.choice === r.label).length;
  const au = (q, lab) => auroc(R.filter((r) => r.label === lab).map((r) => r.a[q].noul), R.filter((r) => r.label !== lab).map((r) => r.a[q].noul)).toFixed(2);
  const auc = (lab) => auroc(R.filter((r) => r.label === lab).map((r) => r.a.c2.probabilities[lab]), R.filter((r) => r.label !== lab).map((r) => r.a.c2.probabilities[lab])).toFixed(2);
  console.log(st, split, `c2 acc ${acc}/${R.length}`, `c2 auroc both ${auc("keep_both")} main ${auc("keep_main")} esc ${auc("escalate")}`, `contra->esc ${au("n_contra", "escalate")} value->esc ${au("n_value", "escalate")} dup->main ${au("n_dup", "keep_main")} indep->both ${au("n_indep", "keep_both")}`);
}
