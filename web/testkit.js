// Runs the repository's own tests (test/*.test.js) against a { path: text } snapshot of a tree.
// A tiny CommonJS loader resolves require() between the snapshot's files; nothing touches the network.
// In the page this runs inside a Web Worker (test-worker.js) that is killed after a time limit.

function dirname(p) { const i = p.lastIndexOf("/"); return i < 0 ? "" : p.slice(0, i); }
function join(base, rel) {
  const parts = (base ? base.split("/") : []);
  for (const seg of rel.split("/")) {
    if (seg === "." || seg === "") continue;
    if (seg === "..") parts.pop(); else parts.push(seg);
  }
  return parts.join("/");
}

class AssertionError extends Error {}
const assert = {
  ok(v, msg) { if (!v) throw new AssertionError(msg || `expected a truthy value, got ${JSON.stringify(v)}`); },
  equal(a, b, msg) { if (a !== b) throw new AssertionError(msg || `expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); },
  deepEqual(a, b, msg) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new AssertionError(msg || `expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); },
};

export function runRepoTests(files) {
  const cache = {};
  const readFile = (p) => { if (!(p in files)) throw new Error(`no such file: ${p}`); return files[p]; };
  function load(path) {
    if (cache[path]) return cache[path].exports;
    if (path.endsWith(".json")) return JSON.parse(readFile(path));
    const module = { exports: {} };
    cache[path] = module;
    const fn = new Function("require", "module", "exports", "test", "assert", "readFile", readFile(path) + `\n//# sourceURL=${path}`);
    fn((rel) => requireFrom(dirname(path), rel), module, module.exports, test, assert, readFile);
    return module.exports;
  }
  function requireFrom(dir, rel) {
    const p = join(dir, rel);
    for (const c of [p, p + ".js", p + "/index.js"]) if (c in files) return load(c);
    throw new Error(`Cannot find module '${rel}'`);
  }
  const results = [];
  let current = null;
  function test(name, fn) { results.push({ file: current, name, fn }); }

  const out = [];
  for (const path of Object.keys(files).filter((p) => /^test\/.*\.test\.js$/.test(p)).sort()) {
    current = path;
    const before = results.length;
    try { load(path); }
    catch (e) { out.push({ file: path, name: "(loading the test file)", ok: false, error: String(e && e.message || e) }); }
    for (const t of results.slice(before)) {
      try { t.fn(); out.push({ file: t.file, name: t.name, ok: true }); }
      catch (e) { out.push({ file: t.file, name: t.name, ok: false, error: String(e && e.message || e) }); }
    }
  }
  return { passed: out.filter((r) => r.ok).length, failed: out.filter((r) => !r.ok).length, results: out };
}
