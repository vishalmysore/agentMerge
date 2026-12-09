import { runRepoTests } from "./testkit.js";
self.onmessage = (e) => {
  try { self.postMessage({ ok: true, report: runRepoTests(e.data.files) }); }
  catch (err) { self.postMessage({ ok: false, error: String(err && err.message || err) }); }
};
