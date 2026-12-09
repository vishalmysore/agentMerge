// What the scripted "person" does when a merge needs one: what each sprint's judge says a careful person
// would pick. Used by the Node recorder, the tests, the screenshots and the page's Autopilot switch.
// With Autopilot off, you decide in the page instead.

/** Keep both sides of a JSON hunk and put the commas where JSON needs them. */
export function fixJsonCommas(h) {
  const have = new Set(h.main);
  const ls = [...h.main, ...h.agent.filter((l) => !have.has(l))].map((l) => l.replace(/,\s*$/, ""));
  const nextIsClose = (h.after.find((l) => l.trim()) || "").trim().startsWith("}");
  return ls.map((l, i) => (i < ls.length - 1 || !nextIsClose ? l + "," : l)).join("\n");
}

const choose = (sprint, h) => {
  const pick = sprint.judge(h).pick;
  return pick === "fix_json" ? { action: "custom", text: fixJsonCommas(h) } : { action: pick };
};

export function autopilot(sprint) {
  return async (rec) => {
    const hunks = rec.files.flatMap((f) => f.hunks);
    if (rec.status === "escalated") {
      return { overrides: Object.fromEntries(hunks.filter((d) => d.final.action === "escalate").map((d) => [d.hunk.id, choose(sprint, d.hunk)])) };
    }
    if (rec.status === "rolled_back") {
      const json = hunks.filter((d) => d.hunk.path.endsWith(".json"));
      if (json.length) return { overrides: Object.fromEntries(json.map((d) => [d.hunk.id, { action: "custom", text: fixJsonCommas(d.hunk) }])) };
      return { reject: true };
    }
    return { reject: true };
  };
}
