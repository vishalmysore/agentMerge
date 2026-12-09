// Scores the decision methods on the labelled hunks (web/evalset.js) using recorded Laya answers.
// Computed in the page from the records, so the numbers on the Evaluate tab are not typed in.
import { rules, gate, rulesOnly, layaOnly, hunkState, questionKey } from "./decide.js";

export const METHODS = {
  rules: { label: "Rules alone", run: (r) => rulesOnly(r) },
  laya: { label: "Laya alone", run: (r, a, t) => (r.forced ? { action: r.hint } : layaOnly(a, t)) },
  gate: { label: "agentMerge (rules + Laya + gate)", run: (r, a, t) => gate(r, a, t) },
};

/** rows: [{ id, split, label, rules, answers }] */
export function rowsFor(evalset, answers) {
  return evalset.map((it) => {
    const r = rules(it.hunk);
    const key = questionKey(hunkState(it.hunk, it.mainTask, it.agentTask));
    return { ...it, rules: r, key, answers: r.forced ? null : answers[key] || null };
  });
}

/**
 * auto: decided without a person. wrongAuto: decided without a person and wrong.
 * unsafe: a hunk that needed a person (label escalate) but was merged automatically.
 */
export function score(rows, method, t) {
  const m = { n: 0, correct: 0, auto: 0, autoCorrect: 0, wrongAuto: 0, unsafe: 0, needPerson: 0, missing: 0, byLabel: {} };
  for (const row of rows) {
    if (!row.rules.forced && !row.answers) { m.missing++; continue; }
    const d = METHODS[method].run(row.rules, row.answers, t);
    m.n++;
    const ok = d.action === row.label;
    if (ok) m.correct++;
    const bl = (m.byLabel[row.label] ||= { n: 0, correct: 0 });
    bl.n++; if (ok) bl.correct++;
    if (d.action === "escalate") m.needPerson++;
    else { m.auto++; if (ok) m.autoCorrect++; else m.wrongAuto++; if (row.label === "escalate") m.unsafe++; }
    (row.out ||= {})[method] = d.action;
  }
  return m;
}
