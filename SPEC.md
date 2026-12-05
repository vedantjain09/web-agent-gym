# web-agent-gym

A TypeScript platform for building and benchmarking browser agents over raw Chrome DevTools Protocol (CDP). Stagehand-style `observe / act / extract` primitives, deterministic web environments with server-side verifiers, and a crash-safe eval harness with paired significance testing.

Target: Browserbase "Software Engineer, Agent Platform" (developer tools for browser agents, benchmarking model capabilities, TypeScript, CDP, Playwright).

## Core question
Do agents that address elements by accessibility-tree refs survive DOM perturbation better than agents that use CSS selectors, and can we measure that with verifiers that cannot be fooled by an agent that just says "done"?

## Monorepo (npm workspaces, TypeScript strict, Node 20+, vitest)

```
packages/shared    types.ts (contract, already written, do not change without telling the lead)
packages/driver    CDP driver: Session, observe, act, extract, trace recorder
packages/envs      local HTTP sites + tasks + verifiers + perturbation knobs
packages/agents    Agent implementations (random, css-oracle, ax-oracle, heuristic, llm)
packages/harness   runner, resumable log, stats, report, CLI
```

## Package responsibilities

### driver (Agent A)
- Launch chromium via `playwright-core` (use the installed browser; if none, `npx playwright install chromium`). Attach a raw CDP session (`context.newCDPSession`) and use CDP directly for: `Accessibility.getFullAXTree`, `DOM.*`, `Input.dispatchMouseEvent/KeyEvent`, `Page.navigate`, `Network.*`, `Runtime.*`. Playwright is only used for launch and context management.
- `Session` implements `BrowserSession` from shared types.
- `observe()` returns a compact AX snapshot: each interactive or meaningful node gets a stable `ref` (derived from backendNodeId, stable across re-observes while the node lives), role, name, value, state (disabled, checked, expanded), and bounding box. Handles iframes and open shadow DOM. Includes url, title, and a content hash.
- `act(action)` executes click, type, select, press, scroll, goto, wait, and returns `ActionResult` (ok, error code, whether the page changed). Clicks use real input events at the element center after scrolling into view; if the target is covered by an overlay, return `error: "occluded"` with the occluding node's role and name rather than clicking blindly.
- `extract(schema)` pulls structured data (a JSON-schema-like list of fields with ref or role/name matchers) from the AX tree and returns typed values.
- Trace recorder: JSONL per session of navigation, network request/response summaries, console errors, each action, and observation hashes. `session.trace()` returns events.
- Tests: unit tests on a tiny static fixture served locally; cover occlusion, iframe, shadow DOM, stale ref, ref stability across re-observe.

### envs (Agent B)
- Zero-dependency node `http` servers, each starting on an ephemeral port, resettable via `env.reset(seed)`. Server holds ground-truth state.
- Six sites: `shop` (search, filters, cart, checkout with address form), `forms` (multi-step wizard, validation errors, conditional fields), `dashboard` (sortable/filterable/paginated table, export button), `portal` (login, cookie session, role-based pages), `flaky` (delayed render, modals, toasts, lazy lists, iframes, shadow DOM), `support` (ticket form with file-less attachment simulation, list/detail).
- 36 tasks minimum (6 per site). Each `TaskSpec`: id, site, instruction (natural language, no selectors), difficulty tag, max steps, and `verify(envState)` that inspects SERVER state (orders placed, form submissions, ticket created), never the page or the agent's claim.
- `PerturbationConfig` knobs applied server-side at render time: `classRename` (randomize all CSS class names and ids), `layoutShuffle` (reorder sibling sections), `latencyMs` (random delay), `overlay` (inject cookie banner or promo modal over target), `labelParaphrase` (swap button text to synonyms, e.g. "Add to cart" to "Add to bag"). Perturbations are seeded and deterministic.
- Tests: every task has a hand-written solution path using the raw Playwright API that passes `verify`; `verify` returns false on the untouched initial state and on a partially completed state for every task.

### agents + harness (Agent C)
- Agents implement `Agent` from shared types:
  - `RandomAgent`: lower bound.
  - `CssOracleAgent`: knows per-task CSS selectors from the unperturbed site (upper bound without perturbation, expected to break under `classRename`). Uses its own `selectors` table keyed by task id.
  - `AxOracleAgent`: solves each task by role+name matching on `observe()` output (expected to survive `classRename` and `layoutShuffle`, partially `labelParaphrase`).
  - `HeuristicAgent`: generic, task-agnostic rule-based agent that tokenizes the instruction and greedily picks AX nodes by name overlap; a real baseline that sometimes fails.
  - `LlmAgent`: OpenAI-compatible chat client, observation to action JSON, budget cap, response cache. Written and unit-tested against a mock server only. Must be clearly labeled unmeasured against any real model in README.
  - `CheaterAgent`: immediately returns `done` with a claim of success. Used only to validate verifiers (must score 0).
- Harness: runs (task x agent x perturbation x seed) trials in parallel browser contexts with per-trial timeout, append-only JSONL log with file locking, resume that skips completed trial keys, and a trial cache keyed by content hash. Metrics: success, steps, wall time, token counts for LLM agents.
- Stats: success rate with Wilson CI, exact McNemar for paired agent comparison on identical (task, perturbation, seed), and a robustness curve (success vs perturbation severity 0..4 stacked knobs).
- CLI: `wag run`, `wag report`, `wag validate-verifiers`. Report writes Markdown and JSON to `results/`.

## Meta-evaluation (the measured claims for the resume)
1. Verifier validity: CheaterAgent false-pass rate across all tasks and perturbations (target 0 of N).
2. Oracle completeness: ax-oracle and css-oracle solve all unperturbed tasks.
3. Perturbation robustness: success vs severity for css-oracle, ax-oracle, heuristic, random, with McNemar p-values.
4. Resumability: kill the harness mid-run, resume, assert 0 duplicate trials and identical final aggregate.
5. Throughput: trials/minute at concurrency 1, 4, 8.

Report only numbers actually produced. No real LLM is run unless an API key is provided; state that.

## Definition of done
`npm ci && npm test` passes; `npx wag validate-verifiers` and a full `npx wag run --suite full` complete and write `results/report.md`; README documents measured numbers and honest limitations.
