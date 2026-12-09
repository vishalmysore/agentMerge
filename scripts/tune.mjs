// Choose the gate thresholds on the dev split only, then report every method on both splits.
//   node scripts/tune.mjs [--write]   (--write saves web/thresholds.json)
import fs from "node:fs";
import { EVALSET } from "../web/evalset.js";
import { rowsFor, score } from "../web/metrics.js";

const rec = JSON.parse(fs.readFileSync(new URL("../web/recorded.json", import.meta.url), "utf8"));
const sprintHunks = JSON.parse(fs.readFileSync(new URL("../web/sprint-hunks.json", import.meta.url), "utf8"));
const rows = rowsFor([...EVALSET, ...sprintHunks], rec.answers);
const dev = rows.filter((r) => r.split === "dev"), test = rows.filter((r) => r.split === "test");
// Fewest wrong automatic merges first, then the most hunks decided without a person.
let best = null;
const R = (lo, hi, st) => { const o = []; for (let x = lo; x <= hi + 1e-9; x += st) o.push(+x.toFixed(2)); return o; };
for (const contra of [...R(0.2, 0.6, 0.02), 1.01]) for (const sum of R(0, 0.8, 0.05)) for (const both of R(-0.1, 0.5, 0.02)) for (const main of R(both, 0.6, 0.02)) {
  const t = { contra, sum, both, main };
  // Calibrate Laya's own verdict on dev: most correct, then fewest disagreements merged, then the strictest cutoffs.
  // The gate then uses the same cutoffs; it is not tuned on its own.
  const m = score(dev, "laya", t);
  const k = [-m.correct, m.unsafe, contra - sum, -(main - both)];
  let better = !best;
  if (best) for (let i = 0; i < k.length; i++) { if (k[i] < best.k[i] - 1e-9) { better = true; break; } if (k[i] > best.k[i] + 1e-9) break; }
  if (better) best = { t, k };
}
console.log("thresholds (dev):", best.t);
const fmt = (m) => `acc ${m.correct}/${m.n}  auto ${m.auto}  wrong-auto ${m.wrongAuto}  unsafe ${m.unsafe}  person ${m.needPerson}  ` + Object.entries(m.byLabel).map(([k, v]) => `${k} ${v.correct}/${v.n}`).join(" ");
for (const [name, set] of [["dev", dev], ["test", test]]) for (const meth of ["rules", "laya", "gate"]) console.log(name.padEnd(5), meth.padEnd(6), fmt(score(set, meth, best.t)));
if (process.argv.includes("--v")) for (const r of rows) {
  const a = r.answers;
  console.log(r.id, r.split, r.label.padEnd(9), "rules:", String(r.rules.hint).padEnd(9), "laya:", a ? `indep=${a.indep.toFixed(2)} dup=${a.dup.toFixed(2)} contra=${a.contra.toFixed(2)}` : "-", "->", r.out?.gate);
}
if (process.argv.includes("--write")) fs.writeFileSync(new URL("../web/thresholds.json", import.meta.url), JSON.stringify({ ...best.t, chosenOn: "dev split", recorded: rec.meta.recorded }, null, 2) + "\n");
