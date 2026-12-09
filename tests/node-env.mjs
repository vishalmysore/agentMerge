import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import git from "isomorphic-git";
import { runRepoTests } from "../web/testkit.js";

export function nodeEnv() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agentmerge-")).replace(/\\/g, "/");
  return { git, fs, dir, runTests: async (files) => runRepoTests(files) };
}
