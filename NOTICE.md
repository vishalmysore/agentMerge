# Notice

agentMerge is an unofficial demo. It is not affiliated with or endorsed by ConvAI Innovations, Perplexity, Microsoft, Hugging Face, Answer.AI, LightOn or the isomorphic-git authors.

## This project

The merge engine, rules, gate, questions, sprints, evaluation set, pages and scripts in this repository are Copyright 2026 vishalmysore and licensed under the Apache License, Version 2.0 (see `LICENSE`).

## The Laya model

The page loads [`VishalMysore/layaForWebTrained`](https://huggingface.co/VishalMysore/layaForWebTrained) at run time when you press "Load Laya live". That is a modified derivative of [`convaiinnovations/laya-typed-decisions`](https://huggingface.co/convaiinnovations/laya-typed-decisions) (Copyright ConvAI Innovations, Apache-2.0), exported to ONNX and quantized by the [layaForWeb](https://github.com/vishalmysore/layaForWeb) project. Laya is built on ModernBERT-large by Answer.AI and LightOn (Apache-2.0). The model files are not part of this repository.

`web/laya-core.js`, `web/laya-batch.js`, `web/model.js` and `pkg/node-model.js` are copied from [layaToolGuard](https://github.com/vishalmysore/layaToolGuard) (which took them from layaAgent and layaForWeb). `laya-core.js` is a JavaScript port of `laya/common.py` (`build_sequence`) and `laya/agent.py` (`system_one`) from https://github.com/NandhaKishorM/laya (Apache-2.0).

## Third-party software shipped with the page (`vendor/`)

- **isomorphic-git** 1.29.0: MIT License, `licenses/isomorphic-git-LICENSE.md`.
- **LightningFS** (`@isomorphic-git/lightning-fs` 4.6.0): MIT License, `licenses/lightning-fs-LICENSE.md`.
- **node-diff3** 3.1.2: MIT License, `licenses/node-diff3-LICENSE.md`.
- **ONNX Runtime Web** (`onnxruntime-web` 1.30.0): Copyright (c) Microsoft Corporation, MIT License, `licenses/onnxruntime-LICENSE.txt` and `licenses/onnxruntime-ThirdPartyNotices.txt`.
- **Tokenizers.js** (`@huggingface/tokenizers` 0.2.0): Hugging Face, Apache License 2.0, `licenses/tokenizers.js-LICENSE.txt`.

The Node scripts optionally use **onnxruntime-node** (MIT, Microsoft).
