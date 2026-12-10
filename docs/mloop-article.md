# MLoop Engineering: when one agent loop becomes many

*Prompt engineering, then context engineering, then harness engineering, then loop engineering. The next problem is many loops sharing one codebase.*

Live demo: https://vishalmysore.github.io/agentMerge/#mloop · Code: https://github.com/vishalmysore/agentMerge

![MLoop: a clean merge breaks the build, the failure goes back to the agent, which repairs, replays and lands](https://raw.githubusercontent.com/vishalmysore/agentMerge/main/docs/images/mloop-hero.gif)

## What MLoop engineering is

**MLoop engineering (multi-agent loop engineering) is designing the loops that let many agents change one shared state, such as a repository's `main`, without one agent's work silently breaking another's.**

![M is for Multi-agent, Merge and Meta](https://raw.githubusercontent.com/vishalmysore/agentMerge/main/docs/images/ill-01-define.png)

The M has three meanings, and each one is a part you have to build: several agents looping at once, a shared state that keeps moving under them, and a loop above theirs that decides what happens when their work does not fit together.

## The problem: every loop is green, main is red

Loop engineering made one agent reliable: plan, act, check, and go round again until the checks pass. That works while the agent owns everything it touches.

Put two of those loops on one repository and both can be green while the result is red.

![Ada renames tax(), Bo calls tax() on an older main; git merges without a conflict; main's tests fail](https://raw.githubusercontent.com/vishalmysore/agentMerge/main/docs/images/ill-02-problem.png)

Ada renames `tax()` to `salesTax()`. Bo, working from an older copy of `main`, adds a receipt line that calls `tax()`. Both pass their own tests. Git merges them without a conflict, because they touched different lines. `main` is now broken, and neither agent knows, because neither loop ever saw the other's work.

There are three more ways it goes wrong once there are many loops:

![It stops at the first failure; its checks only run code; it has no budget](https://raw.githubusercontent.com/vishalmysore/agentMerge/main/docs/images/ill-03-three.png)

## The idea: loops inside loops

![Inner loop per agent, a council, and an outer loop on main that routes failures back](https://raw.githubusercontent.com/vishalmysore/agentMerge/main/docs/images/ill-04-loops.png)

- **Inner loop, one per agent, on its own branch.** Edit, run its own tests, repair from the failure message, and go round again. At most 3 attempts.
- **Council, before the merge queue.** Reviewers look at the change itself, not just whether it runs. A **lease** reviewer checks that the agent only touched the files it declared up front. A **secrets** reviewer looks for anything that reads like a key or a password. A **tests** reviewer only gives advice. A veto goes back to the agent's inner loop as feedback. At most 2 rounds.
- **Outer loop, on `main`.** The [agentMerge](https://github.com/vishalmysore/agentMerge) merge gate (git, structural rules, a small local model, and a gate that acts only when they agree), then the integration tests on the merged code. If they fail, `main` is moved back. What makes it a loop is the next step: **the failure goes back to the agent that caused it**. That agent replays its work on the new `main`, runs its inner loop again, faces the council again, and queues again. At most 2 requeues.
- **A person** is called when a budget runs out, or when the gate finds a real disagreement between two agents.

## What it looks like in the demo

The demo runs entirely in a browser tab, on a real git repository (isomorphic-git on IndexedDB) holding a small pricing library and its tests. The agents' edits and repairs are scripted, so every run is the same and can be checked. What is not scripted is **which repair runs, and whether any runs**. Each repair has a trigger, and it fires only when the real failure text matches it. If nothing matches, the agent has nothing to offer and the branch goes to a person.

### 1. The outer loop sends the failure back

This is the story in the GIF at the top. Bo's merge is clean, the integration tests fail with `pricing.tax is not a function`, and `main` is rolled back. A single loop stops there and hands the branch to a person. In MLoop, the failure text goes back to Bo. Bo's repair matches it, so Bo replays its work on the new `main`, calls `salesTax()`, passes its tests and the council again, and lands. No person was needed.

Here is the same run, recorded in the demo. Every chip is a step that really happened:

![A real MLoop run, recorded in the browser](https://raw.githubusercontent.com/vishalmysore/agentMerge/main/docs/images/mloop-run.gif)

### 2. The inner loop catches the bug before main sees it

![Ada's and Bo's own tests fail, each repairs from the failure, passes and lands](https://raw.githubusercontent.com/vishalmysore/agentMerge/main/docs/images/ill-05-selffix.png)

Both agents get their first attempt wrong: one returns a negative amount, the other prints `-$-1.23`. With a single loop, both bugs reach the merge gate, both merges are rolled back, and both go to a person. With MLoop, each agent's own tests fail on its branch, it repairs from the message, and it lands. `main` never sees the bug.

### 3. The council checks what tests can't

![The council vetoes an API key and an edit outside the lease; each agent repairs from the veto and lands](https://raw.githubusercontent.com/vishalmysore/agentMerge/main/docs/images/ill-06-council.png)

Bo adds payment settings with an API key (a placeholder) written into `config.json`. Dee's task is one changelog line, but it also "tidies" a comment in `src/pricing.js`, a file outside its lease. Every test passes, so a merge gate alone lets both onto `main`. The council vetoes both. Bo's repair reads the key from an environment variable. Dee's repair undoes the edit outside its lease. Both land.

### 4. A person still decides the real disagreements

![Ada sets 8.25%, Bo sets 8.5%; the gate sends it to a person](https://raw.githubusercontent.com/vishalmysore/agentMerge/main/docs/images/ill-07-person.png)

Ada was told to use the new state rate of 8.25%. Bo was told finance wants 8.5%. That is not a bug any loop can fix by retrying, so MLoop sends it straight to a person. **MLoop removes busywork, not judgement.**

## The numbers

The **Compare** button on the MLoop tab runs all seven sprints both ways on fresh repositories: 18 agent branches, the same scripted agents, and the same person answering the questions that need one.

![Single loop vs MLoop: branches landed, person calls, leaks, test runs](https://raw.githubusercontent.com/vishalmysore/agentMerge/main/docs/images/ill-09-numbers.png)

| | single loop | MLoop |
|---|---|---|
| branches landed | 15 of 18 | **18 of 18** |
| times a person was needed | 5 | **2** |
| merges rolled back | 3 | 1 |
| secrets that reached main | 1 | **0** |
| edits outside a lease that reached main | 1 | **0** |
| test runs | 18 | 42 |

- **Every branch lands, and a person is needed less than half as often.** The three branches a single loop drops are ones the agents could fix themselves, given the failure text.
- **The two calls left for a person are the right ones:** the tax-rate disagreement, and a JSON file where two new settings need a comma between them.
- **It is not free:** 42 test runs instead of 18. Inner loops test before the queue, and the outer loop tests after every merge. Tests are the cheapest check there is, so this is usually a good trade, but it is a trade.
- `main` was green at the end of every run in both modes. A plain merge gate already keeps `main` safe; what MLoop adds is that the work still lands.

The same table, computed live in the page:

![The Compare table on the MLoop tab](https://raw.githubusercontent.com/vishalmysore/agentMerge/main/docs/images/24-mloop-compare.png)

## Where this helps

![Background agent fleets, any shared state, and knowing where a person belongs](https://raw.githubusercontent.com/vishalmysore/agentMerge/main/docs/images/ill-08-useful.png)

## Limits

- The agents and their repairs are scripted. Real agents would write their repairs from the failure text. The point here is the shape of the loops: what reaches the agent, when, and what happens when nothing fits. It is not about how clever the repair is.
- The council's reviewers are deliberately simple: a lease list and a regular expression for secrets. A real council would add a security review, a performance check and spec compliance, and could use a model as one of its voices.
- Seven sprints and 18 branches show the shape of the trade-off; they are not a benchmark.
- Leases are checked after the fact. A stricter MLoop would grant leases before work starts and run agents whose leases overlap one after another.

## Try it

Open https://vishalmysore.github.io/agentMerge/#mloop, pick a sprint, press **Run as MLoop**, and click any step to see what happened. Press **Compare single loop vs MLoop on all sprints** to recompute the numbers. The Sprint tab is the plain merge gate, where you make the calls yourself; its article is [here](https://github.com/vishalmysore/agentMerge/blob/main/docs/article.md).

The small decision model in the merge gate is Laya, a typed-decision encoder by ConvAI Innovations (Apache-2.0). Git in the browser is isomorphic-git.
