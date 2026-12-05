# @wag/agents and @wag/harness: measured results

Everything below was produced by code in this repo. Nothing here was run against a real LLM.

## IMPORTANT: what was and was not measured

The sandbox these packages were built in has no usable Chromium (arm64 Linux, Playwright CDN and all browser mirrors are
blocked by the network allowlist; the only Chromium binary on disk is x86-64). Therefore:

| Meta-evaluation item | Status |
|---|---|
| 1. Verifier validity (CheaterAgent) | MEASURED, with a caveat: 0 false passes / 540 trials (36 tasks x severities 0..4 x 3 seeds), Wilson 95% upper bound 0.71%. Also 0 / 180 untouched initial states verify true. The cheater took no action and the start page was fetched over HTTP by a stub driver (`WAG_DRIVER=stub`), not rendered in a browser. Verifiers read server state so this is a valid test of "an agent that only claims done cannot pass", but it was not re-run with the real driver. `results/verifier-validity.json` |
| 2. Oracle completeness (ax-oracle and css-oracle solve all unperturbed tasks) | NOT MEASURED. Needs a browser. |
| 3. Robustness vs severity, McNemar | NOT MEASURED. The report code is unit-tested; no numbers exist. |
| 4. Kill and resume | MEASURED for the harness plumbing only: `wag meta resume-test` SIGKILLed a real `wag run` process after 86 of 216 trials were logged, restarted it, and got 216 trials, 0 duplicate keys, 0 missing keys, 0 torn lines, no stale lock, identical key set and aggregate versus an uninterrupted run. Caveat: run with the stub driver and agents random/heuristic/cheater, so every trial is a failure and "identical aggregate" is trivial; the no-duplicate / no-missing / same-key-set properties are the real result. `results/meta/resume-stubdriver.json` |
| 5. Throughput at concurrency 1/4/8 | NOT MEASURED (stub throughput would be meaningless). Run `wag meta throughput` on a machine with Chromium. |

The agents were unit-tested only against a mock `BrowserSession`; agent-versus-real-page behaviour is unverified. In
particular the css-oracle selector resolution (`Runtime.evaluate` plus `DOM.describeNode`, assuming ref = "e" + backendNodeId)
and the ax-oracle calibration have never run against the real driver.

## Commands

```
npm test
npx wag validate-verifiers            # cheater over all tasks x severities x seeds, plus initial-state check
npx wag run --suite smoke|full [--agents a,b] [--tasks id,site] [--severities 0,1,2] [--seeds N] [--concurrency N] [--no-cache]
npx wag report [--log results/full.jsonl]
npx wag meta resume-test | throughput
```
`WAG_DRIVER=stub` swaps in an HTTP-only driver (no AX nodes, cannot click); use it only to test plumbing.

## Design notes and limitations

- Perturbation severity k enables the first k knobs of: classRename, layoutShuffle, labelParaphrase, overlay, then latencyMs=250 (k=5). Default suites use k = 0..4, so latency is off unless `--severities 0,1,2,3,4,5`.
- ax-oracle is not hand-written per task. `wag calibrate` replays Agent B's CSS selector table on the unperturbed site and records the role, accessible name, ordinal and nearby-node context of each target; the agent then re-finds targets by role+name with a small generic synonym table. It therefore shares the CSS table's task knowledge, and its handling of labelParaphrase depends on that synonym table (written without tuning to the env's paraphrase list).
- ax-oracle dismisses overlays (clicks Accept/No thanks after an `occluded` error); css-oracle does not. `ax-oracle-nodismiss` is the ablation, so the overlay step of the curve is not a pure "AX vs CSS" comparison.
- Agents are stateless (state derived from `ctx.history`), so one instance is safely shared by parallel trials.
- Each worker owns one Env (server state is global per Env) and one browser; each trial gets a fresh context.
- Trial cache key = sha256(trial key, instruction, maxSteps, startPath, fingerprint of agents/harness/driver/envs sources). Errored trials are never cached.
- Log lock is an O_EXCL lock file with dead-pid / stale-age breaking, not kernel flock. Verified with 4 concurrent processes writing the same 40 keys: 40 records, 0 duplicates.
- LlmAgent: OpenAI-compatible, token budget, in-memory response cache. Tested against a mock HTTP server only. UNMEASURED against any real model; no key was provided.
- "all" pooled McNemar p-values reuse the same tasks across severities, so they are descriptive, not independent tests.
