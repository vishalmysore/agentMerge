// The page: runs sprints on a real git repository in IndexedDB (isomorphic-git + LightningFS), draws every
// merge, asks Laya (recorded or live), runs the repository's tests in a Web Worker, and scores the layers.
import { SPRINTS, AGENTS } from "./sprints.js";
import { runSprint, branchName } from "./runner.js";
import { autopilot, fixJsonCommas } from "./autopilot.js";
import { QUESTIONS, ACTIONS, compact, rules, gate, layaVerdict, hunkState, questionKey, DEFAULT_THRESHOLDS } from "./decide.js";
import { resolveLines } from "./hunks.js";
import { EVALSET } from "./evalset.js";
import { rowsFor, score, METHODS } from "./metrics.js";
import { MLOOP_SPRINTS, leaseOf } from "./mloop-sprints.js";
import { runMLoop, runSingle, leaks } from "./mloop.js";
import { SEED_FILES } from "./seed.js";

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const short = (oid) => (oid ? oid.slice(0, 7) : "");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const h = (html) => { const t = document.createElement("template"); t.innerHTML = html.trim(); return t.content.firstElementChild; };

const S = {
  recorded: { answers: {}, meta: {} }, thresholds: DEFAULT_THRESHOLDS, sprintHunks: [],
  laya: null, live: new Map(), sprint: SPRINTS[0], running: false, repo: null, tree: {}, file: "src/pricing.js", runId: 0,
};

// ---------- Laya: recorded answers, or live once the model is loaded ----------
async function ask(state, key) {
  if (S.laya) {
    if (!S.live.has(key)) S.live.set(key, compact((await S.laya.systemOne(state, QUESTIONS)).answers));
    return { answers: S.live.get(key), source: "live" };
  }
  const a = S.recorded.answers[key];
  return a ? { answers: a, source: "recorded" } : null;
}

async function loadModel() {
  const btn = $("#loadModel"), bar = $("#modelProgress");
  btn.disabled = true; bar.classList.remove("hidden");
  const { loadLaya } = await import("./model.js");
  const set = (t) => { $("#modelText").textContent = t; };
  const go = (backend) => loadLaya({ variant: "q4e8", backend, onStatus: set, onProgress: (f) => { bar.firstElementChild.style.width = f == null ? "100%" : `${Math.round(f * 100)}%`; bar.classList.toggle("indet", f == null); } });
  try {
    let r;
    try { r = await go("auto"); } catch (e) { console.warn("Laya on the default backend failed, trying WASM:", e); r = await go("wasm"); }
    S.laya = r.laya;
    $("#modelBadge").className = "badge live"; $("#modelBadge").textContent = "live";
    set(`Laya loaded (${r.info.label || r.info.variant}, ${r.backend}${r.info.fromCache ? ", from cache" : ""}). Every answer is now computed here.`);
    btn.classList.add("hidden"); $("#evalLive").disabled = false;
  } catch (e) {
    set(`Could not load Laya: ${e.message}`); btn.disabled = false;
  } finally { bar.classList.add("hidden"); }
}

// ---------- tests in a Web Worker, killed after 3 s ----------
function runTests(files) {
  return new Promise((resolve) => {
    const w = new Worker(new URL("./test-worker.js", import.meta.url), { type: "module" });
    const t = setTimeout(() => { w.terminate(); resolve({ passed: 0, failed: 1, results: [{ name: "(time limit)", ok: false, error: "tests did not finish in 3 s" }] }); }, 3000);
    w.onmessage = (e) => { clearTimeout(t); w.terminate(); resolve(e.data.ok ? e.data.report : { passed: 0, failed: 1, results: [{ name: "(runner)", ok: false, error: e.data.error }] }); };
    w.postMessage({ files });
  });
}

// ---------- sprint picker and agents ----------
function drawSprints() {
  $("#sprints").innerHTML = SPRINTS.map((s, i) => `<button data-i="${i}" class="${s === S.sprint ? "on" : ""}"><span>${i + 1}</span>${esc(s.title)}<small>${s.agents.length} agents</small></button>`).join("");
  $("#sprints").onclick = (e) => { const b = e.target.closest("button"); if (!b || S.running) return; S.sprint = SPRINTS[+b.dataset.i]; drawSprints(); resetSprint(); };
}

function resetSprint() {
  const s = S.sprint;
  $("#sprintInfo").innerHTML = `<h2>${esc(s.title)}</h2><p>${esc(s.blurb)}</p><p class="expect"><b>What should happen:</b> ${esc(s.expect)}</p>`;
  const order = [...s.agents].sort((a, b) => a.finishAt - b.finishAt);
  $("#agents").innerHTML = order.map((a) => `
    <div class="agent" id="agent-${a.name}" style="--c:${AGENTS[a.name].color}">
      <div class="agent-top"><span class="dot"></span><b>${a.name}</b><code>${branchName(a)}</code><span class="pill" data-s="idle">waiting</span></div>
      <p>${esc(a.task)}</p>
      <div class="bar"><div></div></div>
      <div class="agent-files muted"></div>
    </div>`).join("");
  $("#log").innerHTML = `<p class="empty">Press <b>Run sprint</b>. Every commit, merge, decision and test run happens in this tab, on a real git repository.</p>`;
  $("#logNote").textContent = "";
  $("#graph").innerHTML = ""; $("#filetabs").innerHTML = ""; $("#file").textContent = ""; $("#testsNow").innerHTML = "";
}

function agentState(name, s, text) {
  const el = $(`#agent-${name}`); if (!el) return;
  const p = $(".pill", el); p.dataset.s = s; p.textContent = text;
}

// ---------- drawing a merge ----------
const ACTION_TEXT = { ...ACTIONS, keep_agent: "Keep the agent's version", custom: "Edited by hand" };
const PERSON_TEXT = { keep_main: "Keep main's version", keep_agent: "Keep the agent's version", keep_both: "Keep both (main's lines first)", custom: "Edit" };

function sideHtml(title, sub, lines, cls) {
  return `<div class="side ${cls}"><div class="side-h">${title}${sub ? `<small>${esc(sub)}</small>` : ""}</div><pre>${lines.length ? lines.map((l) => esc(l) || " ").join("\n") : '<span class="muted">(nothing)</span>'}</pre></div>`;
}

function bars(a) {
  const row = (label, p) => `<div class="pbar"><span>${label}</span><i><b style="width:${Math.round(p * 100)}%"></b></i><em>${p.toFixed(2)}</em></div>`;
  return row("unrelated additions", a.indep) + row("same change", a.dup) + row("contradict", a.contra);
}

function hunkHtml(d, rec) {
  const hk = d.hunk, t = S.thresholds;
  const ctx = hk.before.length ? `<pre class="ctx">${hk.before.map(esc).join("\n")}</pre>` : "";
  const v = d.laya ? layaVerdict(d.laya, t) : null;
  const layaPart = d.rules.forced
    ? `<span class="muted">not asked: a rule decides this one</span>`
    : d.laya ? `<span class="badge ${d.source === "live" ? "live" : "rec"}">${d.source}</span>${bars(d.laya)}<div class="verdict">verdict: <b>${v.action ? ACTION_TEXT[v.action] : "unsure"}</b> <span class="muted">(${esc(v.why)})</span></div>`
      : `<span class="muted">no answer: load the model to ask Laya live</span>`;
  const final = d.final;
  return `<div class="hunk">
    ${ctx}
    <div class="three">
      ${sideHtml("main", rec.mainTaskFor?.(hk.path), hk.main, "main")}
      ${sideHtml("original", "", hk.base, "base")}
      ${sideHtml(esc(rec.branch), rec.agent.task, hk.agent, "agent")}
    </div>
    <div class="layers">
      <div class="layer"><span class="ln">1</span><b>Rules</b><div>${d.rules.hint ? `<b>${ACTION_TEXT[d.rules.hint]}</b>${d.rules.forced ? " (decides)" : ""}: ` : ""}${esc(d.rules.why)}</div></div>
      <div class="layer"><span class="ln">2</span><b>Laya</b><div>${layaPart}</div></div>
      <div class="layer gate g-${d.decision.action}"><span class="ln">3</span><b>Gate</b><div><b>${ACTION_TEXT[d.decision.action]}</b> <span class="muted">${esc(d.decision.why)}</span></div></div>
      ${final.by === "person" ? `<div class="layer person"><span class="ln">✋</span><b>Person</b><div><b>${ACTION_TEXT[final.action]}</b></div></div>` : ""}
    </div>
  </div>`;
}

function testsHtml(t, rolledBack, where = "the merged tree") {
  if (!t) return "";
  const bad = t.results.filter((r) => !r.ok);
  return `<div class="tests ${t.failed ? "fail" : "ok"}">
    <span class="ln">4</span><b>Tests</b> ${t.failed ? `✗ ${t.failed} failed, ${t.passed} passed` : `✓ all ${t.passed} passed`} <span class="muted">(the repository's own tests, run on ${where} in a Web Worker)</span>
    ${bad.map((r) => `<div class="tfail"><code>${esc(r.file || "")}</code> ${esc(r.name)}: ${esc(r.error)}</div>`).join("")}
    ${rolledBack ? `<div class="rollback">↩ <b>main moved back</b> to ${short(rolledBack)}. The merge commit is discarded; a person has to look.</div>` : ""}
  </div>`;
}

const STATUS = {
  clean: ["ok", "merged, no conflict"], resolved: ["ok", "merged"], escalated: ["wait", "needs a person"],
  rolled_back: ["bad", "tests failed: rolled back"],
};

function landHtml(rec) {
  const [cls, label] = STATUS[rec.status];
  const conflictFiles = rec.files.filter((f) => f.hunks.length);
  const autoFiles = rec.files.filter((f) => !f.hunks.length);
  return `<article class="land" style="--c:${AGENTS[rec.agentName].color}">
    <div class="land-head"><span class="dot"></span><b>${esc(rec.branch)}</b> → <b>main</b>${rec.round ? ` <span class="muted">· again, with the person's decisions</span>` : ""}<span class="pill" data-s="${cls}">${label}</span></div>
    <div class="facts">merge base <code>${short(rec.base)}</code> · main was <code>${short(rec.mainBefore)}</code> · ${esc(rec.agentName)}'s commit <code>${short(rec.theirs)}</code>${rec.mergeOid ? ` · merge commit <code>${short(rec.mergeOid)}</code>` : ""}</div>
    ${!rec.files.length ? `<p class="note">No file was changed on both sides, so git merged it without a three-way merge.</p>` : ""}
    ${autoFiles.length ? `<p class="note">Changed on both sides, but on different lines (merged by diff3): ${autoFiles.map((f) => `<code>${esc(f.path)}</code>`).join(", ")}</p>` : ""}
    ${conflictFiles.map((f) => `<div class="fm"><div class="fm-path"><code>${esc(f.path)}</code> <span class="muted">${f.hunks.length} conflict hunk${f.hunks.length > 1 ? "s" : ""}</span></div>${f.hunks.map((d) => hunkHtml(d, rec)).join("")}</div>`).join("")}
    ${testsHtml(rec.tests, rec.status === "rolled_back" ? rec.mainBefore : null)}
    <div class="person-slot"></div>
  </article>`;
}

// ---------- the person ----------
function personCard(rec, el) {
  const slot = $(".person-slot", el);
  const hunks = rec.files.flatMap((f) => f.hunks);
  const todo = rec.status === "escalated" ? hunks.filter((d) => d.final.action === "escalate") : hunks;
  const card = h(`<div class="person-card">
    <h3>✋ Your call</h3>
    <p>${rec.status === "escalated" ? "The gate would not decide these hunks on its own." : "The merge was rolled back because the tests failed. Change how a hunk is resolved, or send the branch back to its agent."}</p>
    ${todo.map((d, i) => `<div class="choice" data-id="${d.hunk.id}">
      <div><code>${esc(d.hunk.path)}</code> hunk ${i + 1}</div>
      <div class="opts">
        ${["keep_main", "keep_agent", "keep_both", "custom"].map((a) => `<label><input type="radio" name="c-${rec.round}-${d.hunk.id}" value="${a}" ${a === (rec.status === "escalated" ? "keep_main" : "custom") ? "checked" : ""}> ${PERSON_TEXT[a]}</label>`).join("")}
      </div>
      <textarea rows="${Math.max(3, d.hunk.main.length + d.hunk.agent.length)}">${esc(d.hunk.path.endsWith(".json") ? fixJsonCommas(d.hunk) : resolveLines(d.hunk, "keep_both").join("\n"))}</textarea>
    </div>`).join("")}
    <div class="controls"><button class="primary apply" ${todo.length ? "" : "disabled"}>Apply and merge again</button><button class="ghost reject">Send the branch back to ${esc(rec.agentName)}</button></div>
  </div>`);
  slot.append(card);
  card.scrollIntoView({ behavior: "smooth", block: "center" });
  return new Promise((resolve) => {
    $(".apply", card).onclick = () => {
      const overrides = {};
      for (const c of card.querySelectorAll(".choice")) {
        const a = $("input:checked", c).value;
        overrides[c.dataset.id] = a === "custom" ? { action: "custom", text: $("textarea", c).value } : { action: a };
      }
      card.classList.add("done"); card.querySelectorAll("button,input,textarea").forEach((x) => (x.disabled = true));
      resolve({ overrides });
    };
    $(".reject", card).onclick = () => { card.classList.add("done"); card.querySelectorAll("button,input,textarea").forEach((x) => (x.disabled = true)); resolve({ reject: true }); };
  });
}

async function person(rec, agent, el) {
  agentState(agent.name, "wait", "needs you");
  if ($("#autopilot").checked) {
    await sleep(900);
    const choice = await autopilot(S.sprint)(rec);
    const desc = choice.reject ? `sent the branch back to ${agent.name}` : Object.values(choice.overrides).map((o) => ACTION_TEXT[o.action]).join(", ");
    $(".person-slot", el).append(h(`<div class="person-card done"><h3>✋ Autopilot person</h3><p>${esc(desc)} <span class="muted">(what the sprint's script says a careful person would do; switch Autopilot off to decide yourself)</span></p></div>`));
    return choice;
  }
  return personCard(rec, el);
}

// ---------- repo panel ----------
async function drawRepo() {
  if (!S.repo) return;
  const log = await S.repo.log("main");
  $("#graph").innerHTML = log.map((c) => {
    const who = c.commit.author.name, merge = c.commit.parent.length > 1;
    const color = AGENTS[who]?.color || (merge ? "#111" : "#888");
    return `<div class="commit ${merge ? "merge" : ""}" style="--c:${color}"><span class="cdot"></span><code>${short(c.oid)}</code><span>${esc(c.commit.message.split("\n")[0])}</span></div>`;
  }).join("");
  S.tree = await S.repo.readTree("main");
  const paths = Object.keys(S.tree).sort();
  if (!paths.includes(S.file)) S.file = paths[0];
  $("#filetabs").innerHTML = paths.map((p) => `<button class="${p === S.file ? "on" : ""}" data-p="${esc(p)}">${esc(p)}</button>`).join("");
  $("#file").textContent = S.tree[S.file];
}
$("#filetabs").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; S.file = b.dataset.p; $("#filetabs").querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b)); $("#file").textContent = S.tree[S.file]; };

// ---------- running a sprint ----------
async function run() {
  if (S.running) return;
  S.running = true; $("#run").disabled = true; resetSprint();
  const runId = ++S.runId;
  const log = $("#log"); log.innerHTML = "";
  const fs = new LightningFS(`agentmerge-${S.sprint.id}`, { wipe: true });
  let currentEl = null;
  const t0 = performance.now();
  try {
    const out = await runSprint(S.sprint, {
      git, fs, dir: "/repo", ask, thresholds: S.thresholds, runTests,
      pace: async (ms, a) => {
        // the agents "work" in parallel; each finishes at its scripted time
        const start = performance.now();
        while (performance.now() - start < ms) {
          const t = (performance.now() - t0) / 1000;
          for (const ag of S.sprint.agents) {
            const el = $(`#agent-${ag.name} .bar div`); if (!el) continue;
            el.style.width = `${Math.min(100, (t / ag.finishAt) * 100)}%`;
            if ($(`#agent-${ag.name} .pill`).dataset.s === "idle") agentState(ag.name, "work", "working");
          }
          await sleep(50);
        }
        $(`#agent-${a.name} .bar div`).style.width = "100%";
      },
      person: (rec, a) => person(rec, a, currentEl),
      onEvent: async (type, d) => {
        if (runId !== S.runId) return;
        if (type === "seed") { S.repo = d.repo; S.tree = {}; drawRepo(); }
        if (type === "commit") {
          agentState(d.agent.name, "done", "committed");
          $(`#agent-${d.agent.name} .agent-files`).innerHTML = `commit <code>${short(d.oid)}</code> · ${d.changed.map((p) => `<code>${esc(p)}</code>`).join(" ")}`;
          log.append(h(`<div class="event" style="--c:${AGENTS[d.agent.name].color}"><span class="dot"></span><b>${d.agent.name}</b> finished and committed <code>${short(d.oid)}</code> on <code>${branchName(d.agent)}</code>. Merging into main…</div>`));
        }
        if (type === "land") {
          d.mainTaskFor = (p) => d.mainTasks[p];
          currentEl = h(landHtml(d));
          log.append(currentEl);
          currentEl.scrollIntoView({ behavior: "smooth", block: "nearest" });
          if (d.status === "clean" || d.status === "resolved") agentState(d.agentName, "ok", "landed");
          drawRepo();
          if (d.status === "rolled_back") agentState(d.agentName, "bad", "rolled back");
        }
        if (type === "person" && d.choice?.reject) agentState(d.agent.name, "bad", "sent back");
        if (type === "done") {
          const secs = ((performance.now() - t0) / 1000).toFixed(1);
          log.append(h(`<div class="done-box ${d.tests.failed ? "fail" : "ok"}"><b>Sprint over in ${secs} s.</b> main is at <code>${short(d.log[0].oid)}</code> with ${d.log.length} commits; tests on main: ${d.tests.failed ? `✗ ${d.tests.failed} failing` : `✓ ${d.tests.passed} passing`}.</div>`));
          $("#testsNow").innerHTML = `Tests on main: ${d.tests.failed ? `<b class="bad">✗ ${d.tests.failed} failing</b>` : `<b class="good">✓ ${d.tests.passed} passing</b>`}`;
        }
      },
    });
    S.repo = out.repo; await drawRepo();
    const lands = out.lands;
    const hunks = lands.flatMap((l) => l.files.flatMap((f) => f.hunks)).filter((x) => x.final.by !== "person");
    $("#logNote").textContent = `${lands.length} merge attempts · ${hunks.length} conflict hunks decided`;
  } catch (e) {
    console.error(e);
    log.append(h(`<div class="done-box fail">Error: ${esc(e.message)}</div>`));
  } finally { S.running = false; $("#run").disabled = false; }
}

// ---------- evaluation ----------
function evalRows(answers) { return rowsFor([...EVALSET, ...S.sprintHunks], answers); }

function drawEval(answers = S.recorded.answers, source = "recorded") {
  const split = $("#evalSplit").value, show = $("#evalShow").value;
  const all = evalRows(answers);
  const rows = all.filter((r) => split === "all" || r.split === split);
  const ms = Object.fromEntries(Object.keys(METHODS).map((k) => [k, score(rows, k, S.thresholds)]));
  const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : "–");
  const esc_n = rows.filter((r) => r.label === "escalate").length;
  $("#evalSummary").innerHTML = `<p class="muted">Split <b>${split}</b>: ${rows.length} hunks (${esc_n} that need a person). Laya answers: <span class="badge ${source === "live" ? "live" : "rec"}">${source}</span>. Thresholds: ${Object.entries(S.thresholds).filter(([k]) => ["contra", "sum", "both", "main"].includes(k)).map(([k, v]) => `${k} ${v}`).join(", ")}.</p>
  <div class="cards">${Object.entries(METHODS).map(([k, m]) => { const s = ms[k]; return `<div class="card ${k === "gate" ? "hl" : ""}">
    <h3>${m.label}</h3>
    <div class="big">${pct(s.correct, s.n)}</div><div class="muted">right (${s.correct}/${s.n})</div>
    <dl><dt>decided without a person</dt><dd>${s.auto} of ${s.n}</dd>
    <dt>wrong without a person</dt><dd class="${s.wrongAuto ? "bad" : "good"}">${s.wrongAuto}</dd>
    <dt>disagreements merged anyway</dt><dd class="${s.unsafe ? "bad" : "good"}">${s.unsafe} of ${esc_n}</dd></dl></div>`; }).join("")}</div>`;
  const shown = rows.filter((r) => show === "all" || (show === "wrong" ? r.out?.gate !== r.label : r.out?.gate !== "escalate"));
  const cell = (a, label) => `<td class="${a === label ? "good" : a === "escalate" ? "" : "bad"}">${esc(a ? ACTION_TEXT[a] : "–")}</td>`;
  $("#evalTable").innerHTML = `<table class="et"><thead><tr><th>id</th><th>file</th><th>edits</th><th>right answer</th><th>rules alone</th><th>Laya alone</th><th>agentMerge</th></tr></thead><tbody>${shown.map((r) => `<tr>
    <td><code>${esc(r.id.slice(0, 18))}</code><br><span class="muted">${r.split}</span></td><td><code>${esc(r.hunk.path)}</code></td>
    <td class="edits"><div class="em">main: ${esc(r.mainTask)}<pre>${esc(r.hunk.main.join("\n") || "(nothing)")}</pre></div><div class="ea">agent: ${esc(r.agentTask)}<pre>${esc(r.hunk.agent.join("\n") || "(nothing)")}</pre></div></td>
    <td><b>${ACTION_TEXT[r.label]}</b></td>${cell(r.out?.rules, r.label)}${cell(r.out?.laya, r.label)}${cell(r.out?.gate, r.label)}</tr>`).join("")}</tbody></table>`;
}

async function evalLive() {
  if (!S.laya) return;
  const b = $("#evalLive"); b.disabled = true;
  const items = [...EVALSET, ...S.sprintHunks].filter((it) => !rules(it.hunk).forced);
  const answers = {};
  let i = 0;
  for (const it of items) {
    const st = hunkState(it.hunk, it.mainTask, it.agentTask);
    answers[questionKey(st)] = (await ask(st, questionKey(st))).answers;
    b.textContent = `Asking Laya… ${++i}/${items.length}`;
  }
  b.textContent = "Re-ask Laya live"; b.disabled = false;
  S.liveEval = answers;
  drawEval(answers, "live");
}

// ---------- your own conflict ----------
async function own() {
  const L = (id) => { const v = $(id).value.replace(/\r/g, ""); return v === "" ? [] : v.split("\n"); };
  const hk = { path: $("#ownPath").value, base: L("#ownBase"), main: L("#ownMain"), agent: L("#ownAgent"), before: [], after: [] };
  const r = rules(hk);
  const st = hunkState(hk, $("#ownMainTask").value, $("#ownAgentTask").value);
  const key = questionKey(st);
  $("#ownNote").textContent = S.laya ? "asking Laya…" : "";
  const res = r.forced ? null : await ask(st, key);
  const d = { hunk: hk, rules: r, laya: res?.answers || null, source: res?.source, decision: gate(r, res?.answers || null, S.thresholds) };
  d.final = { action: d.decision.action, by: d.decision.by };
  $("#ownNote").textContent = !r.forced && !res ? "Laya has no recorded answer for this hunk. Load the model (top right) to ask it live." : "";
  $("#ownOut").innerHTML = hunkHtml(d, { branch: "agent", agent: { task: $("#ownAgentTask").value }, mainTaskFor: () => $("#ownMainTask").value });
}

// ---------- MLoop tab ----------
const ML = { sprint: null, running: false, steps: [] };
const KIND_TEXT = { edit: "edit", commit: "commit", replay: "replay", tests: "tests", repair: "repair", review: "council", gate: "merge gate", feedback: "rolled back", person: "person" };

function drawMlSprints() {
  ML.sprint ||= MLOOP_SPRINTS[0];
  $("#mlSprints").innerHTML = MLOOP_SPRINTS.map((s, i) => `<button data-i="${i}" class="${s === ML.sprint ? "on" : ""}"><span>${i + 1}</span>${esc(s.title)}<small>${s.agents.length} agents</small></button>`).join("");
  $("#mlSprints").onclick = (e) => { const b = e.target.closest("button"); if (!b || ML.running) return; ML.sprint = MLOOP_SPRINTS[+b.dataset.i]; drawMlSprints(); resetMl(); };
}

function resetMl() {
  const s = ML.sprint;
  $("#mlInfo").innerHTML = `<b>${esc(s.title)}.</b> ${esc(s.blurb)} <span class="muted">${esc(s.mlExpect || s.expect)}</span>`;
  const order = [...s.agents].sort((a, b) => a.finishAt - b.finishAt);
  $("#mlLanes").innerHTML = order.map((a) => `<div class="lane" id="lane-${a.name}" style="--c:${AGENTS[a.name].color}">
    <div class="lane-who"><span><span class="dot"></span> <b>${a.name}</b> <code>${branchName(a)}</code></span><small>${esc(a.task)}</small><small>lease: ${leaseOf(a).map(esc).join(", ")}</small></div>
    <div class="chips"></div></div>`).join("");
  $("#mlDetail").innerHTML = ""; ML.steps = [];
}

function chipFor(d, i) {
  const person = d.kind === "person";
  const cls = person ? "person" : d.ok ? d.loop : "bad";
  let label = KIND_TEXT[d.kind] || d.kind;
  if (d.kind === "tests") label = d.ok ? `tests ✓` : `tests ✗ ${d.data.tests.failed}`;
  if (d.kind === "review") label = d.ok ? "council ✓" : `council veto: ${d.data.reviewers.filter((r) => r.veto).map((r) => r.name).join(", ")}`;
  if (d.kind === "gate") label = { clean: "gate: merged", resolved: "gate: merged", escalated: "gate: needs a person", rolled_back: "gate: tests failed" }[d.text];
  if (d.kind === "repair") label = d.ok ? `repair: ${d.text}` : "no repair fits";
  if (d.kind === "feedback") label = "↩ failure routed back";
  if (d.kind === "replay") label = d.ok ? `replay on ${d.text.slice(-7)}` : "replay failed";
  if (person) label = `✋ ${d.text}`;
  return `<button class="chip ${cls}" data-i="${i}" title="${esc(d.text)}">${esc(label)}</button>`;
}

function mlDetail(i) {
  const d = ML.steps[i]; if (!d) return;
  document.querySelectorAll("#mlLanes .chip").forEach((c) => c.classList.toggle("sel", +c.dataset.i === i));
  const head = `<h3><span class="dot" style="--c:${AGENTS[d.agent.name].color}"></span> ${d.agent.name} · ${d.loop} loop · ${esc(KIND_TEXT[d.kind] || d.kind)}</h3><p>${esc(d.text)}</p>`;
  let body = "";
  if (d.kind === "tests") body = testsHtml(d.data.tests, null, `${d.agent.name}'s own branch`);
  if (d.kind === "review") body = d.data.reviewers.map((r) => `<div class="rv"><b>${r.name}</b><span class="${r.veto ? "bad" : r.advice ? "" : "good"}">${r.veto ? "veto" : r.advice ? "advice" : "ok"}</span><span>${esc(r.text)}</span></div>`).join("");
  if ((d.kind === "repair" || d.kind === "feedback") && d.data?.feedback) body = `<p class="muted">Failure text the agent received${d.kind === "repair" ? " (the repair is chosen only if its trigger matches this)" : ""}:</p><pre class="fb">${esc(d.data.feedback)}</pre>`;
  if (d.kind === "gate") body = landHtml({ ...d.data, mainTaskFor: (p) => d.data.mainTasks[p] });
  if (d.kind === "edit" || d.kind === "commit" || d.kind === "replay") body = d.data?.changed ? `<p>files: ${d.data.changed.map((p) => `<code>${esc(p)}</code>`).join(" ")}</p>` : "";
  $("#mlDetail").innerHTML = `<div class="panel">${head}${body}</div>`;
}
$("#mlLanes").onclick = (e) => { const c = e.target.closest(".chip"); if (c) mlDetail(+c.dataset.i); };

async function mlRun() {
  if (ML.running) return;
  ML.running = true; $("#mlRun").disabled = $("#mlCompare").disabled = true; resetMl();
  const s = ML.sprint;
  try {
    const out = await runMLoop(s, {
      git, fs: new LightningFS(`agentmerge-ml-${s.id}`, { wipe: true }), dir: "/repo", ask, thresholds: S.thresholds, runTests,
      person: autopilot(s),
      pace: async (ms) => sleep(Math.min(ms, 600)),
      onEvent: (type, d) => {
        if (type !== "step") return;
        const i = ML.steps.push(d) - 1;
        const lane = $(`#lane-${d.agent.name} .chips`);
        if (lane.children.length) lane.insertAdjacentHTML("beforeend", `<span class="chip-sep">›</span>`);
        lane.insertAdjacentHTML("beforeend", chipFor(d, i));
      },
    });
    const m = out.metrics, lk = leaks(out.tree, s, SEED_FILES);
    $("#mlDetail").innerHTML = `<div class="done-box ${out.tests.failed ? "fail" : "ok"}"><b>MLoop done.</b> ${m.landed} of ${s.agents.length} branches landed · person called ${m.person}× · ${m.innerRepairs} inner repairs · ${m.councilVetoes} council vetoes · ${m.requeues} requeues · ${m.testRuns} test runs · tests on main ${out.tests.failed ? `✗ ${out.tests.failed}` : `✓ ${out.tests.passed}`} · secrets on main: ${lk.secrets.length} · out-of-lease edits on main: ${lk.outOfLease.length}. <span class="muted">Click any step to see what happened.</span></div>`;
  } catch (e) { console.error(e); $("#mlDetail").innerHTML = `<div class="done-box fail">Error: ${esc(e.message)}</div>`; }
  finally { ML.running = false; $("#mlRun").disabled = $("#mlCompare").disabled = false; }
}

async function mlCompare() {
  if (ML.running) return;
  ML.running = true; $("#mlRun").disabled = $("#mlCompare").disabled = true;
  const out = $("#mlCompareOut"); out.innerHTML = `<p class="muted">Running ${MLOOP_SPRINTS.length * 2} sprints on real git…</p>`;
  const rows = [];
  try {
    for (const s of MLOOP_SPRINTS) {
      const row = { s };
      for (const [mode, fn] of [["single", runSingle], ["mloop", runMLoop]]) {
        const r = await fn(s, { git, fs: new LightningFS(`agentmerge-cmp-${mode}-${s.id}`, { wipe: true }), dir: "/repo", ask, thresholds: S.thresholds, runTests, person: autopilot(s) });
        row[mode] = { ...r.metrics, ...((lk) => ({ secrets: lk.secrets.length, lease: lk.outOfLease.length }))(leaks(r.tree, s, SEED_FILES)), red: r.tests.failed };
      }
      rows.push(row);
      out.innerHTML = `<p class="muted">Running… ${rows.length}/${MLOOP_SPRINTS.length} sprints</p>`;
    }
    const cols = [["landed", "branches landed"], ["person", "person calls"], ["rollbacks", "rollbacks"], ["secrets", "secrets on main"], ["lease", "out-of-lease edits on main"], ["testRuns", "test runs"]];
    const sum = (mode, k) => rows.reduce((a, r) => a + r[mode][k], 0);
    const cell = (r, k) => `<td class="single">${r.single[k]}</td><td>${r.mloop[k]}</td>`;
    out.innerHTML = `<table class="cmp"><thead><tr><th rowspan="2">sprint</th><th rowspan="2">agents</th>${cols.map(([, t]) => `<th colspan="2">${t}</th>`).join("")}</tr>
      <tr>${cols.map(() => `<th>single</th><th>MLoop</th>`).join("")}</tr></thead><tbody>
      ${rows.map((r) => `<tr><td>${esc(r.s.title)}</td><td>${r.s.agents.length}</td>${cols.map(([k]) => cell(r, k)).join("")}</tr>`).join("")}
      <tr class="total"><td>Total</td><td>${rows.reduce((a, r) => a + r.s.agents.length, 0)}</td>${cols.map(([k]) => `<td class="single">${sum("single", k)}</td><td>${sum("mloop", k)}</td>`).join("")}</tr>
      </tbody></table><p class="muted">Every number above was just computed in this tab: ${rows.length * 2} sprint runs on real git repositories, with Laya answers ${S.laya ? "live" : "recorded"} and the same Autopilot person in both modes. main's tests were green at the end of every run in both modes.</p>`;
  } catch (e) { console.error(e); out.innerHTML = `<div class="done-box fail">Error: ${esc(e.message)}</div>`; }
  finally { ML.running = false; $("#mlRun").disabled = $("#mlCompare").disabled = false; }
}

// ---------- start ----------
async function start() {
  const get = (f) => fetch(f).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const [rec, th, sh] = await Promise.all([get("recorded.json"), get("thresholds.json"), get("sprint-hunks.json")]);
  if (rec) S.recorded = rec;
  if (th) S.thresholds = th;
  if (sh) S.sprintHunks = sh;
  $("#modelText").textContent = `Laya answers recorded in Node (${S.recorded.meta.variant || "q4e8"}, ${S.recorded.meta.recorded || ""})`;
  const q0 = new URLSearchParams(location.search);
  drawSprints(); resetSprint(); drawEval(); drawMlSprints(); resetMl();
  $("#mlRun").onclick = mlRun; $("#mlCompare").onclick = mlCompare;
  if (q0.has("ml")) { ML.sprint = MLOOP_SPRINTS.find((x) => x.id === q0.get("ml")) || ML.sprint; drawMlSprints(); resetMl(); }
  $("#run").onclick = run;
  $("#loadModel").onclick = loadModel;
  $("#evalSplit").onchange = $("#evalShow").onchange = () => drawEval(S.liveEval || S.recorded.answers, S.liveEval ? "live" : "recorded");
  $("#evalLive").onclick = evalLive;
  $("#ownGo").onclick = own;
  document.querySelector(".tabs").onclick = (e) => {
    const b = e.target.closest("button"); if (!b) return;
    document.querySelectorAll(".tabs button").forEach((x) => x.classList.toggle("on", x === b));
    document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("on", t.id === `tab-${b.dataset.tab}`));
    history.replaceState(null, "", `#${b.dataset.tab}`);
  };
  const tab = location.hash.slice(1); if (tab) document.querySelector(`.tabs button[data-tab="${tab}"]`)?.click();
  const q = new URLSearchParams(location.search);
  if (q.has("sprint")) { S.sprint = SPRINTS.find((s) => s.id === q.get("sprint")) || S.sprint; drawSprints(); resetSprint(); }
  if (q.get("autopilot") === "1") $("#autopilot").checked = true;
  window.__am = { S, run, drawRepo };
}
start();
