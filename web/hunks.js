// Three-way merge of one file, region by region (node-diff3), and how each resolution turns a conflict
// region back into text. Used inside isomorphic-git's merge driver, so git decides WHICH files need a
// merge and this decides what happens inside them.
import { diff3Merge } from "./vendor/diff3.mjs";

const lines = (t) => {
  const a = String(t ?? "").split("\n");
  return a;
};

/** Short stable hash (FNV-1a, 32 bit) for ids and recorded-answer keys. */
export function fnv(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16).padStart(8, "0");
}

/**
 * Split a three-way merge of one file into regions.
 * @returns { regions: [{ ok: string[] } | { conflict: { base, main, agent } }], hunks: [...] }
 * Each hunk carries 3 lines of context on each side, which the decision layers see too.
 */
export function mergeRegions(path, baseText, mainText, agentText) {
  const regions = diff3Merge(lines(mainText), lines(baseText), lines(agentText), { excludeFalseConflicts: true });
  const hunks = [];
  regions.forEach((r, i) => {
    if (!r.conflict) return;
    const prev = regions[i - 1]?.ok || [], next = regions[i + 1]?.ok || [];
    const h = {
      path,
      base: r.conflict.o, main: r.conflict.a, agent: r.conflict.b,
      before: prev.slice(-3), after: next.slice(0, 3),
    };
    h.id = fnv([path, h.base.join("\n"), h.main.join("\n"), h.agent.join("\n")].join("\u0000"));
    hunks.push(h);
    r.hunk = h;
  });
  return { regions, hunks };
}

/** The lines a resolution puts in place of a conflict region. */
export function resolveLines(h, action, customText) {
  switch (action) {
    case "keep_main": return h.main;
    case "keep_agent": return h.agent;
    // Rebase the agent's lines onto main: main's lines first, then the agent's.
    case "keep_both": return [...h.main, ...h.agent];
    case "custom": return lines(customText);
    default: throw new Error(`cannot resolve with "${action}"`);
  }
}

/** Rebuild the file from regions and a { hunkId: { action, text } } map. Unresolved hunks get conflict markers. */
export function renderMerged(regions, resolutions, labels = { main: "main", agent: "agent" }) {
  const out = []; let clean = true;
  for (const r of regions) {
    if (r.ok) { out.push(...r.ok); continue; }
    const res = resolutions[r.hunk.id];
    if (res && res.action !== "escalate") { out.push(...resolveLines(r.hunk, res.action, res.text)); continue; }
    clean = false;
    out.push(`<<<<<<< ${labels.main}`, ...r.hunk.main, "||||||| base", ...r.hunk.base, "=======", ...r.hunk.agent, `>>>>>>> ${labels.agent}`);
  }
  return { text: out.join("\n"), clean };
}
