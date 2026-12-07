# web-agent-gym

A TypeScript platform for building and benchmarking browser agents over raw Chrome DevTools Protocol (CDP): Stagehand-style `observe / act / extract` primitives, six deterministic local web environments with server-side verifiers, and a crash-safe, resumable eval harness with paired significance tests.

Core question: do agents that address elements by accessibility-tree refs survive DOM perturbation better than agents that use CSS selectors, measured with verifiers that cannot be fooled by an agent that just says "done"?

See `SPEC.md` for the full spec and `packages/harness/README.md` for harness details.

## Status (read this first)

**The real-browser path has never been executed.** The sandbox this was built in is arm64 Linux with the Chromium CDN blocked, so no Chromium ever ran. Everything that touches a real browser (the CDP driver, ax-oracle/css-oracle/heuristic/random behaviour against real pages, throughput) is unverified code until you run `scripts/run-on-mac.sh`. Expect first-run bugs.

| Item | Status |
|---|---|
| Unit/integration tests | 165 passed, 15 skipped (14 real-browser driver tests + 1 envs test that need Chromium). Run in a clean `npm ci` copy. Real-browser tests auto-skip without Chromium. |
| Envs: 36 tasks, verifiers, perturbations | Tested with a jsdom simulation of the pages (hand-written solution passes `verify`, partial/initial states fail), not in a real browser. |
| Driver (CDP) | Pure logic unit-tested; click/occlusion path tested against a scripted fake CDP client. Never run against Chromium. |
| Verifier validity (cheater, 0 false passes) | Measured only with the HTTP-only stub driver (`WAG_DRIVER=stub`): 0 / 540 trials, 0 / 180 initial states (`results/verifier-validity.json`). Not re-run with the real driver. |
| Kill-and-resume | Measured for harness plumbing only, with the stub driver (`results/meta/resume-stubdriver.json`): 0 duplicate / 0 missing keys. Every trial was a failure there, so "identical aggregate" is trivial. |
| Oracle completeness (ax-/css-oracle solve all unperturbed tasks) | NOT MEASURED |
| Robustness vs perturbation severity, McNemar p-values | NOT MEASURED (no numbers exist) |
| Throughput at concurrency 1/4/8 | NOT MEASURED |
| LlmAgent | Unit-tested against a mock HTTP server only. Never run against a real model. |

No result in this repo should be quoted as an agent-performance number until `scripts/run-on-mac.sh` has produced it.

## Architecture

```
packages/shared    types.ts: the contract (Agent, BrowserSession, Env, TaskSpec, ...)
packages/driver    Session over playwright-core launch + raw CDP: observe (AX snapshot), act, extract, trace
packages/envs      one zero-dependency HTTP server per Env; 6 sites, 36 tasks, server-state verifiers, perturbation knobs
packages/agents    random, css-oracle, ax-oracle, heuristic, llm, cheater
packages/harness   runner, resumable JSONL log (lock file), trial cache, stats, report, CLI (`wag`)
```

Key seams:

- **Refs**: the driver emits `ref = "e" + backendNodeId` for every AX node. The css-oracle resolves a CSS selector with `Runtime.evaluate` and `DOM.describeNode` to the same `e<backendNodeId>`, so both agent families drive the same `click/type/select` path. The driver accepts any `e<id>` of a live node, not only those in the AX snapshot.
- **Clicks**: the driver scrolls the node into view, computes the centre of its rect in top-frame viewport coordinates (adding each `<iframe>` offset, border and padding for same-origin frames), hit-tests with `DOM.getNodeForLocation`, and returns `error.code = "occluded"` with the occluder's role/name instead of clicking blindly. `>>>` in css selectors means "inside the same-origin iframe matched by the left side"; open shadow roots are pierced.
- **Isolation**: server state is global per `Env`, so the runner gives each concurrent worker its own `Env` (own port) and its own browser; every trial gets a fresh browser context and an `env.reset(seed, perturbation)`.
- **Perturbations**: severity k enables the first k of classRename, layoutShuffle, labelParaphrase, overlay, latencyMs (250 ms at k=5). Default suites use severities 0..4.
- **ax-oracle** is not hand-written per task: `wag calibrate` replays the CSS solution table on the unperturbed site and records role, name, ordinal and nearby context of each target. It therefore shares task knowledge with the css-oracle; `ax-oracle-nodismiss` is the ablation without overlay dismissal.

## How to run

Requires Node 20+.

```bash
./scripts/run-on-mac.sh          # everything below, in order, with a summary of exit codes
```

or manually:

```bash
npm ci
npx playwright-core install chromium     # or set WAG_CHROMIUM_PATH to an existing chrome binary
npm test                                 # driver browser tests un-skip once Chromium is found
npx wag calibrate                        # builds results/ax-plans.json
npx wag validate-verifiers               # -> results/verifier-validity.json
npx wag run --suite full                 # -> results/full.jsonl, results/report.{md,json}
npx wag meta resume-test                 # -> results/meta/resume.json
npx wag meta throughput                  # -> results/meta/throughput.json
```

Other commands: `wag run --suite smoke`, `wag report [--log file]`, `--agents`, `--tasks`, `--severities`, `--seeds`, `--concurrency`, `--headed`, `--no-cache`. `WAG_DRIVER=stub` swaps in an HTTP-only driver for plumbing tests (its agent numbers are meaningless). The LLM agent runs only if `WAG_LLM_BASE_URL`, `WAG_LLM_MODEL` (and `WAG_LLM_API_KEY`) are set and `llm` is named in `--agents`.

## Known limitations / risks

- Same-origin iframes only (offset math and `>>>` rely on `frameElement` / `contentDocument`); cross-origin and out-of-process frames are skipped in `observe`.
- `settle()` waits for network/frame load to go quiet (max 4 s), not for timers: late renders (modal after 300 ms, delayed content after 1.2 s) rely on the oracles' own polling.
- Long-lived requests (SSE, long-poll) would keep `settle` waiting up to its cap; the bundled sites do not use them.
- Cached trials are keyed on a hash of source files; errored trials are never cached.


## Measured on real Chromium (GitHub Actions, run 2, commit 54530fb, results on the `ci-results` branch)

Hardware: 4 vCPU / 16 GB GitHub runner, Node 20, headless Chromium. All agents are scripted or rule-based; **no real LLM was run**.

- Tests: 60/60 driver, agents and harness tests and 228/228 envs tests pass against real Chromium.
- Verifier validity: the cheater agent (claims success, does nothing) passed **0 of 540** trials (Wilson 95% upper bound 0.7%); 0 of 180 untouched initial states verified true.
- Full suite: 36 tasks x 6 agents x 5 perturbation severities x 3 seeds = 3,240 trials, 0 duplicates, 0 timeouts, 0 errors, 101 trials/min at concurrency 4.

| agent | sev 0 | sev 1 (classRename) | sev 2 (+layoutShuffle) | sev 3 (+labelParaphrase) | sev 4 (+overlay) |
|---|---|---|---|---|---|
| css-oracle | 100% | 0% | 0% | 0% | 0% |
| ax-oracle | 100% | 100% | 100% | 22% | 22% |
| ax-oracle (no overlay dismissal) | 100% | 100% | 100% | 22% | 6% |
| heuristic (task-agnostic) | 6% | 6% | 6% | 1% | 1% |
| random / cheater | 0% | 0% | 0% | 0% | 0% |

Exact McNemar, ax-oracle vs css-oracle: p<0.001 at every severity from 1 to 4 (108 paired trials each). Dismissing overlays matters at severity 4 (22% vs 6%, p<0.001).

- Kill-and-resume: SIGKILL after 86 of 216 trials, 0 torn lines, no stale lock; resumed to 216 trials with 0 duplicate, 0 missing and 0 differing outcomes. (The report's `identicalAggregate` flag was false only because of a key-order bug in the comparison, now fixed; the per-agent counts match.)
- Throughput: 40 / 131 / 179 trials per minute at concurrency 1 / 4 / 8.

### Honest limitations of these numbers
- The oracles know the tasks. This measures robustness of the locator strategy (CSS vs accessibility refs), not model capability.
- The ax-oracle collapses at severity 3 because its role+name matching uses a small generic synonym table that does not cover the label paraphrases. Structural perturbations (class renames, layout shuffle) do not hurt it; text paraphrase does. That is a real weakness, not a fixed result.
- The ax-oracle's plans were calibrated by replaying the CSS plan on the unperturbed site, so it shares the CSS plan's task knowledge.
- LlmAgent is tested only against a mock server.
