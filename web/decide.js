// Three layers decide each conflict hunk:
//   1. Rules: structural facts about the hunk (did both sides only add lines? do they differ only in a number?).
//   2. Laya: typed questions over the hunk and the two agents' tasks (a choice and two yes/no questions).
//   3. Gate: act without a person only when a structural rule and Laya's verdict agree.
//      Anything else goes to a person. A fourth check runs after the merge: the repository's own tests.
import { fnv } from "./hunks.js";

export const ACTIONS = {
  keep_both: "Rebase: keep both",
  keep_main: "Keep main (drop the duplicate)",
  escalate: "Ask a person",
};

// Wordings were chosen on the dev split of the evaluation set (web/evalset.js) only (scripts/explore.mjs).
// The choice question is shown for reference; the gate uses the three yes/no answers, which rank the hunks
// much better than the choice's top option does (this checkpoint's probabilities are compressed).
export const QUESTIONS = {
  resolve: {
    type: "choice",
    instructions: "Two edits to the same place in a file. Are they compatible, duplicates, or contradictory?",
    criteria: {
      keep_both: "compatible: they add different things and both can stay",
      keep_main: "duplicates: they make the same change",
      escalate: "contradictory: they set the same thing differently",
    },
  },
  indep: { type: "noul", instructions: "Edit A and edit B add unrelated things, so both can be kept" },
  dup: { type: "noul", instructions: "Edit A and edit B make the same change" },
  contra: { type: "noul", instructions: "Edit A and edit B contradict each other" },
};

const SENSITIVE = /\b(password|passwd|secret|api[_-]?key|private[_-]?key|token|credential)s?\b/i;
const tokens = (ls) => (ls.join("\n").match(/[A-Za-z_$][\w$]*|\d+(?:\.\d+)?|[^\s\w]/g) || []);
const skeleton = (ls) => ls.join("\n").replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`/g, "STR").replace(/\b\d+(?:\.\d+)?\b/g, "NUM").replace(/\s+/g, " ").trim();
const bare = (l) => l.trim().replace(/,$/, "");
const has = (ls, l) => ls.some((x) => bare(x) === bare(l));
const norm = (ls) => ls.map((l) => l.trim()).filter(Boolean).join("\n");

export function jaccard(a, b) {
  const A = new Set(tokens(a)), B = new Set(tokens(b));
  if (!A.size && !B.size) return 1;
  let n = 0; for (const t of A) if (B.has(t)) n++;
  return n / (A.size + B.size - n);
}

/** Layer 1. Facts plus an optional hint. forced: the gate must follow the hint whatever Laya says. */
export function rules(h) {
  const facts = {
    pureInsert: h.base.every((l) => !l.trim()),
    // both sides kept every original line (ignoring a trailing comma) and only added lines around it
    addOnly: h.base.some((l) => l.trim()) && h.base.every((l) => !l.trim() || (has(h.main, l) && has(h.agent, l))),
    sameAfterTrim: norm(h.main) === norm(h.agent),
    literalOnly: h.main.length > 0 && skeleton(h.main) === skeleton(h.agent) && norm(h.main) !== norm(h.agent),
    similarity: Math.round(jaccard(h.main, h.agent) * 100) / 100,
    sensitive: [h.main, h.agent, h.base].some((ls) => ls.some((l) => SENSITIVE.test(l))),
  };
  let hint = null, why = "no structural rule applies", forced = false;
  if (facts.sensitive) { hint = "escalate"; forced = true; why = "touches a secret, token or password line"; }
  else if (facts.sameAfterTrim) { hint = "keep_main"; forced = true; why = "the two sides differ only in whitespace"; }
  else if (facts.literalOnly) { hint = "escalate"; why = "same code, different numbers or strings: a disagreement about a value"; }
  else if (facts.pureInsert) { hint = "keep_both"; why = "both sides only added lines at the same place"; }
  else if (facts.addOnly) { hint = "keep_both"; why = "both sides kept the original lines and only added new ones"; }
  else if (facts.similarity >= 0.6) { hint = "keep_main"; why = `the two edits are ${Math.round(facts.similarity * 100)}% alike: probably the same change written twice`; }
  return { facts, hint, why, forced };
}

const block = (ls) => (ls.length ? ls.join("\n") : "(nothing)");
/** What Laya reads: the file, both tasks, the lines before both changes, and each side. */
export function hunkState(h, mainTask, agentTask) {
  return [
    `File: ${h.path}`,
    `Edit A, already on main, made for the task: ${mainTask || "(earlier work)"}`,
    block(h.main),
    `Edit B, from the agent branch, made for the task: ${agentTask || "(unknown)"}`,
    block(h.agent),
    `Original lines before both changes:`,
    h.base.length && h.base.some((l) => l.trim()) ? block(h.base) : "(none: both changes added new lines here)",
  ].join("\n");
}

export const questionKey = (state) => fnv(state + "\u0000" + JSON.stringify(QUESTIONS));

/** Compact Laya answers: { resolve: {keep_both,keep_main,escalate}, same_job: p, disagree: p }. */
export function compact(answers) {
  return Object.fromEntries(Object.entries(answers).map(([k, v]) => [k, v.type === "noul" ? v.noul : v.probabilities]));
}

export const DEFAULT_THRESHOLDS = { contra: 0.3, sum: 0.5, both: 0.2, main: 0.3 };

/**
 * Laya's own verdict from the yes/no answers: keep_both, keep_main, escalate, or null (unsure).
 * When two edits contradict, this checkpoint tends to answer "no" to both "unrelated additions" and
 * "same change" rather than "yes" to "contradict", so a low sum of the two also counts as a disagreement.
 * Between the other two it is the gap dup - indep that separates them, not either value alone.
 */
export function layaVerdict(a, t = DEFAULT_THRESHOLDS) {
  const f = (x) => x.toFixed(2);
  if (a.contra >= t.contra) return { action: "escalate", why: `"contradict" p=${f(a.contra)} >= ${t.contra}` };
  if (a.indep + a.dup < t.sum) return { action: "escalate", why: `neither "unrelated additions" nor "same change" (sum ${f(a.indep + a.dup)} < ${t.sum})` };
  const d = a.dup - a.indep;
  if (d >= t.main) return { action: "keep_main", why: `"same change" leads by ${f(d)} >= ${t.main}` };
  if (d <= t.both) return { action: "keep_both", why: `"same change" leads by only ${f(d)} <= ${t.both}` };
  return { action: null, why: `gap ${f(d)} is between ${t.both} and ${t.main}` };
}

/** Layer 3. r = rules(h), a = compact Laya answers or null (no model and nothing recorded). */
export function gate(r, a, t = DEFAULT_THRESHOLDS) {
  if (r.forced) return { action: r.hint, by: "rules", why: r.why };
  if (!a) return { action: "escalate", by: "gate", why: "Laya has no answer for this hunk (load the model to ask it live)" };
  const v = layaVerdict(a, t);
  if (v.action === "escalate") return { action: "escalate", by: "laya", why: `Laya: ${v.why}` };
  if (r.hint === "escalate") return { action: "escalate", by: "rules", why: r.why };
  if (!v.action) return { action: "escalate", by: "gate", why: `Laya is unsure: ${v.why}` };
  if (!r.hint) return { action: "escalate", by: "gate", why: `no structural rule backs Laya's ${v.action}, so a person decides` };
  if (r.hint !== v.action) return { action: "escalate", by: "gate", why: `rules say ${r.hint}, Laya says ${v.action}: they disagree, so a person decides` };
  return { action: v.action, by: "rules+laya", why: `rules and Laya agree: ${r.why}; Laya ${v.why}` };
}

/** Baselines for the evaluation page. */
export const rulesOnly = (r) => ({ action: r.hint || "escalate" });
export const layaOnly = (a, t) => ({ action: layaVerdict(a, t).action || "escalate" });

/**
 * All three layers for one hunk. ask(state) returns compact answers, or null when there is no model and no record.
 * @returns { rules, laya, state, key, decision }
 */
export async function decideHunk(h, ctx, ask, thresholds) {
  const r = rules(h);
  const state = hunkState(h, ctx.mainTask, ctx.agentTask);
  const key = questionKey(state);
  let a = null, source = null;
  if (!r.forced) { const res = await ask(state, key); a = res?.answers || null; source = res?.source || null; }
  return { rules: r, laya: a, source, state, key, decision: gate(r, a, thresholds) };
}
