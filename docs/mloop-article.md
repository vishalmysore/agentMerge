# MLoop Engineering: when one agent loop becomes many

*Prompt engineering, then context engineering, then harness engineering, then loop engineering. The next problem is many loops sharing one codebase.*

Live demo: https://vishalmysore.github.io/agentMerge/#mloop · Code: https://github.com/vishalmysore/agentMerge

![MLoop: a clean merge breaks the build, the failure goes back to the agent, which repairs, replays and lands](https://raw.githubusercontent.com/vishalmysore/agentMerge/main/docs/images/mloop-hero.gif)

## The definition

**MLoop engineering (multi-agent loop engineering) is designing the loops that let many agents change one shared state, such as a repository's `main`, without one agent's work silently breaking another's.**

The M has three meanings, and each one is a part you have to build:

- **Multi-agent:** several agents run their own loops at the same time.
- **Merge:** their results have to be reconciled against a shared state that keeps moving.
- **Meta:** an outer loop watches the inner loops, sends failures back to the agent that caused them, and knows when to stop and ask a person.

## The problem

Loop engineering made a single agent reliable: discover, plan, execute, verify, and go round again until the checks pass. That works when the agent owns everything it touches.

Run four of those loops on one repository and each one can be green while the combination is red. Agent A renames a function. Agent B, working from an older copy, adds a call to the old name. Both pass their own tests. Git merges them without a conflict. `main` is now broken, and neither agent knows, because neither loop ever saw the other's work.

Three other things go wrong once there are many loops:

- **A loop that stops at the first failure.** A merge gate that rolls back a bad merge keeps `main` safe, but it hands the failure to a person even when the agent could have fixed it in seconds.
- **Checks that only run code.** An agent that puts an API key in a config file, or edits a file it was never asked to touch, passes every test.
- **No budget.** A loop that retries forever is worse than one that gives up.

## The idea: loops inside loops

1. **Inner loop, one per agent, on its own branch:** edit, run its own tests, and repair from the failure message. Repeat until green or out of attempts.
2. **Council, before the queue:** reviewers that look at the change itself, not just whether it runs. In the demo:
   - a **lease** reviewer: did the agent only touch the files it declared up front (its blast radius)?
   - a **secrets** reviewer: did it add a line that looks like a key or password?
   - a **tests** reviewer, which only gives advice: was the source changed without a test?
   A veto goes back to the agent's inner loop as feedback.
3. **Outer loop, on `main`:** the merge gate from [agentMerge](https://github.com/vishalmysore/agentMerge) (git, structural rules, a small local model, a gate that acts only when they agree). Then the integration tests run on the merged tree. If they fail, `main` is moved back. The difference from a plain merge gate is what happens next: **the failure goes back to the agent that caused it**. The agent replays its work on the new `main`, runs its inner loop again, faces the council again, and queues again.

Every loop has a budget: three inner attempts, two council rounds, two requeues. When a budget runs out, or nothing the agent can do matches the failure, the branch goes to a person. A real disagreement between two agents, such as two different tax rates, always goes to a person. **MLoop removes busywork, not judgement.**

## What the demo does

Everything runs in one browser tab on a real git repository (isomorphic-git on IndexedDB). It holds a tiny pricing library with its own tests. The agents' edits and their repairs are scripted, so every run is the same and can be checked. What is not scripted is **which repair runs, and whether any runs**. Each repair has a trigger, and it fires only if the actual failure text matches: from the agent's own tests, the council, or the integration tests after a merge. If nothing matches, the agent has nothing to offer and the branch goes to a person.

![A real MLoop run, recorded in the browser](https://raw.githubusercontent.com/vishalmysore/agentMerge/main/docs/images/mloop-run.gif)

Each agent gets a lane. Every chip is a step that really happened. Click one to see the test output, the council's reviews, the merge with its conflict hunks, or the failure text the agent received.

### The broken build that fixes itself

One agent renames `tax()` to `salesTax()`. Another adds a tax line to the receipt by calling `tax()`. Both pass their own tests. The council approves both. Git merges the second branch without a conflict, and the integration tests fail.

![Bo's lane: merge, tests fail, failure routed back, repair, replay on the new main, tests, council, merged](https://raw.githubusercontent.com/vishalmysore/agentMerge/main/docs/images/17-mloop-broken-lanes.png)

With a single loop, that is where it ends: `main` is rolled back and a person gets the branch. With MLoop, the failure text goes back to Bo:

![The failure text the agent receives](https://raw.githubusercontent.com/vishalmysore/agentMerge/main/docs/images/18-mloop-feedback.png)

Bo's repair is triggered by "pricing.tax is not a function". It replays its work on the new `main` (which now has the rename), calls `salesTax()`, passes its tests and the council, and lands. No person was needed.

![The repair, and the failure that triggered it](https://raw.githubusercontent.com/vishalmysore/agentMerge/main/docs/images/19-mloop-repair.png)

### Agents that fix their own bugs

Both agents get their first attempt wrong: one returns a negative amount, the other prints `-$-1.23`. With a single loop, both bugs reach the merge gate, both merges are rolled back, and both go to a person. With MLoop, the inner loop catches them first.

![Both inner loops fail once, repair, pass, and land](https://raw.githubusercontent.com/vishalmysore/agentMerge/main/docs/images/20-mloop-selffix-lanes.png)

![The inner loop's test output: the agent's own branch, before main ever sees it](https://raw.githubusercontent.com/vishalmysore/agentMerge/main/docs/images/21-mloop-selffix-tests.png)

### The council says no

One agent adds payment settings to `config.json`, including an API key (a placeholder). Another agent's task is a changelog line, but it also "tidies" a comment in `src/pricing.js`, a file outside its lease. Every test passes. A merge gate alone lets both onto `main`.

![The council vetoes both; each agent repairs from the veto message](https://raw.githubusercontent.com/vishalmysore/agentMerge/main/docs/images/22-mloop-council-lanes.png)

![The council's three reviewers on the API key](https://raw.githubusercontent.com/vishalmysore/agentMerge/main/docs/images/23-mloop-council-veto.png)

The first agent's repair reads the key from an environment variable. The second undoes the edit outside its lease. Both land.

## Single loop vs MLoop

The **Compare** button runs all seven sprints both ways, in the tab, on fresh repositories: 18 agent branches, the same scripted agents, and the same person answering the questions that need one.

![Single loop vs MLoop on all seven sprints, computed in the page](https://raw.githubusercontent.com/vishalmysore/agentMerge/main/docs/images/24-mloop-compare.png)

| | single loop | MLoop |
|---|---|---|
| branches landed | 15 of 18 | **18 of 18** |
| times a person was needed | 5 | **2** |
| merges rolled back | 3 | 1 |
| secrets that reached main | 1 | **0** |
| edits outside a lease that reached main | 1 | **0** |
| test runs | 18 | 42 |

What this says:

- **Every branch lands, and a person is needed less than half as often.** The three branches a single loop drops are ones the agents could fix themselves, given the failure text.
- **The two person calls left are the right ones:** two agents disagreeing about a tax rate, and a JSON file whose two new settings need a comma only a person (or a smarter agent) would add.
- **It is not free:** 42 test runs instead of 18. Inner loops test before the queue, and the outer loop tests after every merge. Tests are the cheapest check there is, so this is usually a good trade, but it is a trade.
- `main` was green at the end of every run in both modes. A plain merge gate already keeps `main` safe. What MLoop adds is that the work still lands.

## Where this is useful

- **Background agent fleets.** Agents that fix lint, bump dependencies, write tests or migrate APIs, all pushing to one repository. Most of their collisions are mechanical, and an outer loop that routes failures back clears them without a person.
- **Any shared state, not just git.** A shared config, a schema, a knowledge base, a document several agents edit. The shape is the same: inner loops verify their own work, a council checks what tests can't, and an outer loop reconciles, rolls back and routes the failure to whoever can fix it.
- **Deciding where a person belongs.** Budgets and an "always a person" rule for real disagreements make that explicit, instead of leaving it to whichever loop fails first.

## Limits

- The agents and their repairs are scripted. Real agents would write their repairs from the failure text. The point here is the loop structure: what reaches the agent, when, and what happens when nothing fits. It is not about how clever the repair is.
- The council's reviewers are deliberately simple: a lease list and a regular expression for secrets. Real councils would add a security review, a performance check and spec compliance, and could use a model as one voice.
- Seven sprints and 18 branches show the shape of the trade-off; they are not a benchmark.
- Leases are checked after the fact. A stricter MLoop would grant leases before work starts and serialize agents whose leases overlap.

## Try it

Open https://vishalmysore.github.io/agentMerge/#mloop, pick a sprint, press **Run as MLoop**, and click the chips. Press **Compare single loop vs MLoop on all sprints** to recompute the table. The Sprint tab is the plain merge gate, where you make the calls yourself. The previous article, on the merge gate, is [here](https://github.com/vishalmysore/agentMerge/blob/main/docs/article.md). The single-agent loop and harness layers are in [harnessEngineeringDemo](https://github.com/vishalmysore/harnessEngineeringDemo).

The small decision model in the merge gate is Laya, a typed-decision encoder by ConvAI Innovations (Apache-2.0). Git in the browser is isomorphic-git.
