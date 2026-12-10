# agentMerge

**Several coding agents work on one git repository, each on its own branch. When their work collides, who decides?**

Live demo: https://vishalmysore.github.io/agentMerge/ · Articles: [the merge gate](docs/article.md), [MLoop engineering](docs/mloop-article.md)

![agentMerge running the "Three features at once" sprint](https://raw.githubusercontent.com/vishalmysore/agentMerge/main/docs/images/01-overview.png)

agentMerge runs entirely in your browser tab:

- a real git repository (isomorphic-git on IndexedDB) with a small library and its own tests,
- two to four agents, each committing on its own branch cut from `main`,
- a merge queue that lands each branch on `main` as `main` is at that moment, so later agents must fit on top of earlier ones,
- for every conflict hunk, three layers decide: **rules** (structural facts), **Laya** (a typed-decision encoder answering three yes/no questions), and a **gate** that acts alone only when both agree,
- after every merge the repository's **tests** run in a Web Worker; if they fail, `main` is moved back and a person is asked.

The outcomes are rebase and keep both, keep one copy (the same change made twice), or ask a person.

## MLoop: multi-agent loop engineering

The **MLoop** tab puts loops around the merge gate. Each agent runs an inner loop on its branch (edit, own tests, repair from the failure). A council reviews the change before it queues (lease, secrets, tests). The outer loop on `main` routes integration failures back to the agent that caused them, which replays its work on the new `main` and tries again. Every loop has a budget, and real disagreements always go to a person. Article: [docs/mloop-article.md](docs/mloop-article.md)

| 7 sprints, 18 branches | single loop | MLoop |
|---|---|---|
| branches landed | 15 | **18** |
| times a person was needed | 5 | **2** |
| secrets / out-of-lease edits that reached main | 1 / 1 | **0 / 0** |
| test runs | 18 | 42 |

![MLoop lanes](https://raw.githubusercontent.com/vishalmysore/agentMerge/main/docs/images/17-mloop-broken-lanes.png)

## What is live and what is scripted

| Part | Live in the page | Notes |
|---|---|---|
| Agents' edits and repairs | scripted | find-and-replace on files; a repair runs only if the real failure text matches its trigger |
| Commits, branches, merge base, three-way merge | live | isomorphic-git + diff3 merge driver |
| Rules, gate, rollback | live | `web/decide.js`, `web/engine.js` |
| Repository tests | live | run on the merged tree in a Web Worker |
| Laya answers | recorded, or live after **Load Laya live** | recorded with onnxruntime-node on the same ONNX files; badges say which |
| Evaluation numbers | computed in the page | from the recorded (or re-asked live) answers |

## Results (32 held-out hunks)

| | right | decided without a person | wrong without a person | disagreements merged anyway |
|---|---|---|---|---|
| Rules alone | 27 | 20 | 2 | 2 of 11 |
| Laya alone | 26 | 22 | 4 | 3 of 11 |
| **agentMerge** (rules + Laya + gate) | 26 | 17 | **1** | **1 of 11** |

Thresholds were chosen on the dev split (16 written hunks plus the 12 hunks the sprints produce). The test split was not used for any choice. The set is small and hand-written, so read the numbers as a sanity check, not a benchmark.

## Run it locally

```
npm ci
node scripts/prepare_site.mjs
python serve.py 5197          # http://localhost:5197
npm test                      # unit tests + all five sprints on real git in Node
```

Re-record Laya's answers (needs `onnxruntime-node`, downloads the model once):

```
node scripts/record.mjs --only eval
node scripts/record.mjs --only oracle
node scripts/tune.mjs --write
node scripts/record.mjs --only sprints
```

## Credits

Laya typed-decisions model by ConvAI Innovations (Apache-2.0), served as ONNX from [VishalMysore/layaForWebTrained](https://huggingface.co/VishalMysore/layaForWebTrained). isomorphic-git, LightningFS and node-diff3 (MIT). See [NOTICE.md](NOTICE.md). The idea of agents in separate sandboxes submitting to one shared project comes from public descriptions of multi-agent coding products; this demo is not affiliated with any of them.

Apache-2.0.
