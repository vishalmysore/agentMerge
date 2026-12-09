// Assemble the static site into dist/: the pages from web/, the vendored libraries and the license files.
// No model is bundled: Laya streams from Hugging Face (VishalMysore/layaForWebTrained) when you load it.
//   npm ci && node scripts/prepare_site.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "dist");
execFileSync(process.execPath, [path.join(root, "scripts", "vendor.mjs")], { stdio: "inherit" });
fs.mkdirSync(dist, { recursive: true });
for (const e of fs.readdirSync(dist)) fs.rmSync(path.join(dist, e), { recursive: true, force: true });
fs.cpSync(path.join(root, "web"), dist, { recursive: true });
for (const f of ["NOTICE.md", "LICENSE"]) fs.copyFileSync(path.join(root, f), path.join(dist, f));
fs.cpSync(path.join(root, "licenses"), path.join(dist, "licenses"), { recursive: true });
fs.writeFileSync(path.join(dist, ".nojekyll"), "");
let total = 0;
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else total += fs.statSync(p).size; });
walk(dist);
console.log(`dist/ ready: ${(total / 1e6).toFixed(1)} MB`);
