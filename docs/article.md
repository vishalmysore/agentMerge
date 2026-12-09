# When parallel agents collide: deciding merge conflicts with rules, a small model, and the tests

*Several coding agents, one repository, one `main`. A browser demo where every merge is real and every decision shows its reasons.*

Live demo: https://vishalmysore.github.io/agentMerge/ · Code: https://github.com/vishalmysore/agentMerge

![Three agents land their work on main; each conflict shows the rules, Laya's answers and the gate](https://raw.githubusercontent.com/vishalmysore/agentMerge/main/docs/images/01-overview.png)

## The problem

Running one coding agent is easy to picture: it takes a task, edits files, opens a pull request. Running four at once is where it gets hard. Each agent works in its own sandbox on its own copy of the code. When one of them finishes, its work goes into the shared project. The next agent that finishes now has to fit its changes on top of a project that moved while it was working.

Most of the time git handles this by itself. When it can't, you get a conflict: two changes to the same lines. Someone has to decide what the file should say. With one agent that someone is you, once in a while. With four agents running all day it becomes a queue of small decisions, and most of them are boring:

- Two agents both added a line to the changelog. Keep both.
- Two agents fixed the same bug in slightly different ways. Keep one.
- Two agents were told different things about the tax rate. **Don't guess. Ask a person.**

The first two kinds are safe to automate. The third kind is dangerous to automate, because a confident wrong answer ships silently. The useful question is not "can a model resolve conflicts?" but "can we tell which conflicts are safe to resolve without a person, and catch our own mistakes when we get it wrong?"

## The idea

Put four checks between an agent's branch and `main`, each one cheap and each one able to say no:

1. **Git.** Find the merge base and the lines both sides changed. Lines that only one side touched merge on their own.
2. **Rules.** Facts about the conflict that need no model: did both sides only add lines? Is it the same code with a different number in it? Are the two edits nearly the same text? Does a line hold a secret?
3. **Laya.** A small typed-decision model ([Laya](https://huggingface.co/VishalMysore/layaForWebTrained), a ModernBERT-large encoder) reads the conflict and the two agents' task descriptions and answers three yes/no questions: do the edits add unrelated things, make the same change, or contradict each other?
4. **Gate.** Resolve the conflict without a person only when a rule and Laya's verdict **agree**. Anything else waits for you.

Then one more check that sees what no conflict-level judge can: **run the project's tests on the merged code**. If they fail, move `main` back to where it was and ask a person.

There are three possible outcomes for each conflict:

| Outcome | Meaning |
|---|---|
| Rebase: keep both | The edits add different things. Put the later agent's lines after main's. |
| Keep main | Both edits do the same job. Keep the one that landed first; the duplicate goes. |
| Ask a person | The edits disagree, or the checks don't agree with each other. |

## What the demo does

Everything runs in one browser tab. There is a real git repository (isomorphic-git, stored in IndexedDB) holding a tiny pricing library with its own tests. You pick a *sprint*: two to four agents, each with a task, each on its own branch cut from `main` at the start. The agents finish at different times and land on `main` in that order, so a later agent is merged against a `main` that already has the earlier agents' work.

The agents' edits are scripted (find-and-replace on files), so every run is the same and you can check the outcome. Everything after that is computed in the page: the commits, merge bases, three-way merges, rules, gate, test runs and rollbacks. Laya's answers are replayed from a recorded run on the same model files until you press **Load Laya live**; then every answer is computed on your machine. Each answer carries a badge that says which.

### Sprint 1: three features at once

Three agents add three different features. Two of them insert a function at the same spot in `pricing.js`, and all three add a line to the changelog. Git reports conflicts, but nobody actually disagrees.

![Two functions inserted at the same place: the rule and Laya agree, so the gate rebases and keeps both](https://raw.githubusercontent.com/vishalmysore/agentMerge/main/docs/images/02-features-rebase.png)

Each conflict shows main's version, the original, and the agent's version, then the decision layers. Here the rule sees that both sides only added lines. Laya's answer to "same change" is not far enough ahead of "unrelated additions" for a "keep main" verdict, so its verdict is "keep both". The two agree, so the gate rebases. After the merge the tests run on the merged tree: all seven pass, including the two new tests the agents wrote.

![The changelog conflict, resolved the same way](https://raw.githubusercontent.com/vishalmysore/agentMerge/main/docs/images/03-features-changelog.png)

### Sprint 2: two agents, one tax rate

One agent was told the new rate is 8.25%. The other was told finance wants 8.5%. Both change the same line.

![The tax-rate conflict waits for a person; you choose main's version, the agent's, both, or edit it](https://raw.githubusercontent.com/vishalmysore/agentMerge/main/docs/images/04-taxrate-your-call.png)

The rule sees the same code with a different number: a disagreement about a value. That rule is enough to stop the merge on its own. Laya is unsure here: "same change" leads, but not by enough for a verdict. The gate stops and asks you. You can keep main's version, take the agent's, keep both, or edit the lines by hand, and the merge runs again with your decision.

This sprint also shows a miss. The two changelog lines ("Tax rate is now 8.25%" and "Tax rate set to 8.5%") are two added lines, so the rule says keep both, and Laya agrees. A careful person would keep only one. Nothing breaks, but the changelog now announces two rates. It is listed as a mistake in the numbers below.

### Sprint 3: same bug, fixed twice

A customer reported a NaN total when an item has no quantity. Two agents picked up the same ticket. One wrote `it.qty ?? 1`, the other `it.qty || 1`.

![Two fixes for the same bug: rules and Laya agree it is the same change, keep main's](https://raw.githubusercontent.com/vishalmysore/agentMerge/main/docs/images/05-dupe-keep-main.png)

The rule sees two edits that are 90% the same text. Laya's "same change" is well ahead. Keep main's, drop the duplicate. The two new tests the agents wrote are different, so those are kept side by side.

### Sprint 4: clean merge, broken build

This is the one no conflict resolver can catch. One agent renames `tax()` to `salesTax()`. Another adds a tax line to the receipt by calling `tax()`. They touch different lines, so git merges them without a single conflict.

![No conflict at all, but the tests fail: main is moved back and the branch goes to a person](https://raw.githubusercontent.com/vishalmysore/agentMerge/main/docs/images/06-broken-rollback.png)

The tests run on the merged tree, one fails with `pricing.tax is not a function`, and `main` is moved back to where it was. The merge commit is thrown away and the branch waits for a person.

![The whole sprint: Ada landed, Bo was rolled back, main stays green](https://raw.githubusercontent.com/vishalmysore/agentMerge/main/docs/images/07-broken-overview.png)

### Sprint 5: four agents, one config file

Two agents add a setting to `config.json` at the same place. "Keep both" looks right, but JSON needs a comma between the two lines.

![The config.json conflict: the rule says keep both, Laya says same change, so the gate asks a person](https://raw.githubusercontent.com/vishalmysore/agentMerge/main/docs/images/08-config-json.png)

Here the rule says keep both and Laya leans towards "same change". They disagree, so the gate asks a person, who fixes the comma. Had the two agreed on "keep both", the config test (`config.json is valid JSON`) would have failed and the merge would have been rolled back. Either way the broken file never stays on `main`.

![main after the sprint: every merge commit, and the files as they are now](https://raw.githubusercontent.com/vishalmysore/agentMerge/main/docs/images/09-repo-panel.png)

## How well does it decide?

I wrote 48 conflicts by hand, each with the right answer, across JavaScript, Python, Go, CSS, JSON, YAML, Markdown and Makefiles. The labels were written before Laya saw any of them. Every third one is a **dev** example, used to choose the question wording and the cutoffs. The 12 conflicts the sprints produce were added to dev too. The other 32 are the **test** set and were not used for any choice.

![The Evaluate tab computes these numbers in the page from the recorded answers](https://raw.githubusercontent.com/vishalmysore/agentMerge/main/docs/images/10-evaluate.png)

On the 32 test conflicts (11 of which need a person):

| | right | decided without a person | wrong without a person | disagreements merged anyway |
|---|---|---|---|---|
| Rules alone | 27 | 20 | 2 | 2 |
| Laya alone | 26 | 22 | 4 | 3 |
| Rules + Laya + gate | 26 | 17 | **1** | **1** |

What this says:

- **The rules are good and cheap**, and they get the most answers right. But two real disagreements slip through them. One is "delete inactive accounts" against "archive them instead": two lines that look almost the same, so the rule calls them the same change.
- **Laya alone is not reliable enough to act on.** Its answers rank conflicts well (for "same change" and "unrelated additions" the right kind usually scores higher), but its raw probabilities sit close together, and it makes more wrong calls than the rules.
- **Requiring agreement is what makes it safe.** When the rule and Laya agree, the gate was wrong once in 17 automatic decisions. It caught the account-deletion case because Laya disagreed with the rule. The price is that 15 of 32 go to a person instead of 12.

The one disagreement that still got through: two agents both added a `SAVE10` discount code, one as "10% off", the other as "$10 off". Both are pure additions, and Laya also read them as unrelated, so the gate kept both. JavaScript then silently keeps the second key. That is exactly the kind of mistake the test step exists for: a test of the discount would fail and roll the merge back.

![The test conflicts the gate got wrong or sent to a person](https://raw.githubusercontent.com/vishalmysore/agentMerge/main/docs/images/11-evaluate-misses.png)

With the model loaded you can press **Re-ask Laya live** and the page recomputes the whole table from fresh answers instead of recorded ones.

## Try your own conflict

The third tab takes any two edits of the same lines plus the two task descriptions, and shows what each layer says.

![Your own conflict: rules, Laya's three answers, and the gate](https://raw.githubusercontent.com/vishalmysore/agentMerge/main/docs/images/12-own-recorded.png)

That example was one of the recorded conflicts. For anything new, press **Load Laya live**. The model (278 MB, int4) downloads once, is cached by the browser, and runs on your GPU through WebGPU, or on the CPU if WebGPU isn't available. Here is a conflict nobody recorded: one agent makes the phone number required at checkout, the other makes it optional. No rule applies, and Laya's "contradict" answer is above its cutoff, so it goes to a person.

![A new conflict, answered live in the browser](https://raw.githubusercontent.com/vishalmysore/agentMerge/main/docs/images/13-own-live.png)

With the model loaded, the sprints use live answers too. They come out the same as the recorded ones: the recording was made with the same ONNX files in Node.

![The same changelog conflict as above, now answered live](https://raw.githubusercontent.com/vishalmysore/agentMerge/main/docs/images/14-features-live.png)

Re-asking Laya live about all 60 evaluation conflicts in the browser gives exactly the numbers in the table above.

![The evaluation recomputed from live answers](https://raw.githubusercontent.com/vishalmysore/agentMerge/main/docs/images/15-evaluate-live.png)

## Where this is useful

- **Merge queues for agent fleets.** Any setup where several agents push to one repository, such as background agents that fix lint, update dependencies or write tests. Most of their conflicts are boring and can be cleared automatically. The few that are real reach a person with the reasons attached.
- **A pattern, not a product.** The shape is cheap checks that can each say no, then automation only when independent checks agree, then the project's own tests. It works with any judge in Laya's place. A larger model would likely raise the share decided without a person. The gate and the tests keep it honest either way.
- **Small models as a second opinion.** Laya is not good enough to decide alone, and the numbers show that. As a check next to a rule it is useful: it turned one of the rules' two unsafe merges into a question for a person.
- **Private by default.** Everything, including the model, runs on your machine. No code leaves the browser.

## Limits

- The agents are scripted. That keeps the runs reproducible, but real agents make messier conflicts: larger hunks, whole-file rewrites, moved code.
- 48 hand-written conflicts is a small test. The numbers show the trade-off; they are not a benchmark.
- "Keep both" only puts the later lines after the earlier ones. Anything that needs a real combination of the two edits (a comma in JSON, a shared function signature) has to come from a person or fail the tests.
- The tests can only catch what they test. In the SAVE10 case, a project with no discount test would keep the wrong code.
- Laya's answers depend on the wording of the questions, and the wording was chosen on a small dev set.

## Try it

Open https://vishalmysore.github.io/agentMerge/, pick a sprint, and press **Run sprint**. Switch **Autopilot person** off to make the calls yourself. Press **Load Laya live** (278 MB, cached after the first time) to have every answer computed in your browser.

Laya typed-decisions model by ConvAI Innovations (Apache-2.0). Git in the browser by isomorphic-git. The idea of agents working in separate sandboxes and submitting back to one shared project, and the problem of one agent's work landing first, comes from recent public descriptions of multi-agent coding tools.
