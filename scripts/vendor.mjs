// Copy the browser builds of the libraries the page uses into web/vendor/ (git-ignored).
// Node scripts and the tests import the same files, so the page and the recorder run identical code.
//   node scripts/vendor.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const nm = path.join(root, "node_modules");
const out = path.join(root, "web", "vendor");
fs.mkdirSync(out, { recursive: true });
const files = [
  ["onnxruntime-web/dist/ort.min.mjs", "ort.min.mjs"],
  ["onnxruntime-web/dist/ort-wasm-simd-threaded.jsep.mjs", "ort-wasm-simd-threaded.jsep.mjs"],
  ["onnxruntime-web/dist/ort-wasm-simd-threaded.jsep.wasm", "ort-wasm-simd-threaded.jsep.wasm"],
  ["@huggingface/tokenizers/dist/tokenizers.min.mjs", "tokenizers.min.mjs"],
  ["isomorphic-git/index.umd.min.js", "isomorphic-git.umd.min.js"],
  ["@isomorphic-git/lightning-fs/dist/lightning-fs.min.js", "lightning-fs.min.js"],
  ["node-diff3/index.mjs", "diff3.mjs"],
];
for (const [src, dst] of files) {
  const p = path.join(nm, src);
  if (!fs.existsSync(p)) { console.error(`Missing ${src}. Run: npm ci`); process.exit(1); }
  fs.copyFileSync(p, path.join(out, dst));
}
console.log(`web/vendor/: ${files.length} files`);
