# web-agent-gym report

Generated 2026-12-07T08:49:38.329Z. 3240 trials (duplicates in log: 0, torn lines skipped: 0).

Severity k enables the first k knobs of: classRename, layoutShuffle, labelParaphrase, overlay, latencyMs=250. Intervals are 95% Wilson.

## Verifier validity

CheaterAgent (immediately claims success, takes no action): **0 false passes out of 540 trials** (rate 0.0% [0.0, 0.7] (0/540)).

## Success rate by agent and severity

| agent | overall | sev 0 | sev 1 | sev 2 | sev 3 | sev 4 |
|---|---|---|---|---|---|---|
| ax-oracle | 95.0% [92.8, 96.5] (513/540) | 100.0% [96.6, 100.0] (108/108) | 100.0% [96.6, 100.0] (108/108) | 100.0% [96.6, 100.0] (108/108) | 88.0% [80.5, 92.8] (95/108) | 87.0% [79.4, 92.1] (94/108) |
| ax-oracle-nodismiss | 80.7% [77.2, 83.8] (436/540) | 100.0% [96.6, 100.0] (108/108) | 100.0% [96.6, 100.0] (108/108) | 100.0% [96.6, 100.0] (108/108) | 88.0% [80.5, 92.8] (95/108) | 15.7% [10.1, 23.8] (17/108) |
| cheater | 0.0% [0.0, 0.7] (0/540) | 0.0% [0.0, 3.4] (0/108) | 0.0% [0.0, 3.4] (0/108) | 0.0% [0.0, 3.4] (0/108) | 0.0% [0.0, 3.4] (0/108) | 0.0% [0.0, 3.4] (0/108) |
| css-oracle | 20.0% [16.8, 23.6] (108/540) | 100.0% [96.6, 100.0] (108/108) | 0.0% [0.0, 3.4] (0/108) | 0.0% [0.0, 3.4] (0/108) | 0.0% [0.0, 3.4] (0/108) | 0.0% [0.0, 3.4] (0/108) |
| heuristic | 3.7% [2.4, 5.7] (20/540) | 5.6% [2.6, 11.6] (6/108) | 5.6% [2.6, 11.6] (6/108) | 5.6% [2.6, 11.6] (6/108) | 0.9% [0.2, 5.1] (1/108) | 0.9% [0.2, 5.1] (1/108) |
| random | 0.0% [0.0, 0.7] (0/540) | 0.0% [0.0, 3.4] (0/108) | 0.0% [0.0, 3.4] (0/108) | 0.0% [0.0, 3.4] (0/108) | 0.0% [0.0, 3.4] (0/108) | 0.0% [0.0, 3.4] (0/108) |

## Cost

| agent | mean steps | mean wall ms | claimed done | timeouts | errors | tokens in/out |
|---|---|---|---|---|---|---|
| ax-oracle | 6.0 | 1672 | 100% | 0 | 0 | - |
| ax-oracle-nodismiss | 5.5 | 1950 | 100% | 0 | 0 | - |
| cheater | 0.0 | 318 | 100% | 0 | 0 | - |
| css-oracle | 2.1 | 4869 | 100% | 0 | 0 | - |
| heuristic | 8.3 | 1709 | 35% | 0 | 0 | - |
| random | 7.7 | 1484 | 67% | 0 | 0 | - |

## Paired comparisons (exact McNemar, two-sided)

Pairs are identical (task, severity, seed). "A only" = A succeeded and B failed. "all" pools severities, so its trials are not independent (same tasks reused); treat that p-value as descriptive.

| A vs B | severity | n | A only | B only | both ok | both fail | p |
|---|---|---|---|---|---|---|---|
| ax-oracle vs css-oracle | 0 | 108 | 0 | 0 | 108 | 0 | 1.000 |
| ax-oracle vs css-oracle | 1 | 108 | 108 | 0 | 0 | 0 | <0.001 |
| ax-oracle vs css-oracle | 2 | 108 | 108 | 0 | 0 | 0 | <0.001 |
| ax-oracle vs css-oracle | 3 | 108 | 95 | 0 | 0 | 13 | <0.001 |
| ax-oracle vs css-oracle | 4 | 108 | 94 | 0 | 0 | 14 | <0.001 |
| ax-oracle vs css-oracle | all | 540 | 405 | 0 | 108 | 27 | <0.001 |
| ax-oracle vs heuristic | 0 | 108 | 102 | 0 | 6 | 0 | <0.001 |
| ax-oracle vs heuristic | 1 | 108 | 102 | 0 | 6 | 0 | <0.001 |
| ax-oracle vs heuristic | 2 | 108 | 102 | 0 | 6 | 0 | <0.001 |
| ax-oracle vs heuristic | 3 | 108 | 94 | 0 | 1 | 13 | <0.001 |
| ax-oracle vs heuristic | 4 | 108 | 93 | 0 | 1 | 14 | <0.001 |
| ax-oracle vs heuristic | all | 540 | 493 | 0 | 20 | 27 | <0.001 |
| css-oracle vs heuristic | 0 | 108 | 102 | 0 | 6 | 0 | <0.001 |
| css-oracle vs heuristic | 1 | 108 | 0 | 6 | 0 | 102 | 0.031 |
| css-oracle vs heuristic | 2 | 108 | 0 | 6 | 0 | 102 | 0.031 |
| css-oracle vs heuristic | 3 | 108 | 0 | 1 | 0 | 107 | 1.000 |
| css-oracle vs heuristic | 4 | 108 | 0 | 1 | 0 | 107 | 1.000 |
| css-oracle vs heuristic | all | 540 | 102 | 14 | 6 | 418 | <0.001 |
| ax-oracle vs random | 0 | 108 | 108 | 0 | 0 | 0 | <0.001 |
| ax-oracle vs random | 1 | 108 | 108 | 0 | 0 | 0 | <0.001 |
| ax-oracle vs random | 2 | 108 | 108 | 0 | 0 | 0 | <0.001 |
| ax-oracle vs random | 3 | 108 | 95 | 0 | 0 | 13 | <0.001 |
| ax-oracle vs random | 4 | 108 | 94 | 0 | 0 | 14 | <0.001 |
| ax-oracle vs random | all | 540 | 513 | 0 | 0 | 27 | <0.001 |
| heuristic vs random | 0 | 108 | 6 | 0 | 0 | 102 | 0.031 |
| heuristic vs random | 1 | 108 | 6 | 0 | 0 | 102 | 0.031 |
| heuristic vs random | 2 | 108 | 6 | 0 | 0 | 102 | 0.031 |
| heuristic vs random | 3 | 108 | 1 | 0 | 0 | 107 | 1.000 |
| heuristic vs random | 4 | 108 | 1 | 0 | 0 | 107 | 1.000 |
| heuristic vs random | all | 540 | 20 | 0 | 0 | 520 | <0.001 |
| ax-oracle vs ax-oracle-nodismiss | 0 | 108 | 0 | 0 | 108 | 0 | 1.000 |
| ax-oracle vs ax-oracle-nodismiss | 1 | 108 | 0 | 0 | 108 | 0 | 1.000 |
| ax-oracle vs ax-oracle-nodismiss | 2 | 108 | 0 | 0 | 108 | 0 | 1.000 |
| ax-oracle vs ax-oracle-nodismiss | 3 | 108 | 0 | 0 | 95 | 13 | 1.000 |
| ax-oracle vs ax-oracle-nodismiss | 4 | 108 | 77 | 0 | 17 | 14 | <0.001 |
| ax-oracle vs ax-oracle-nodismiss | all | 540 | 77 | 0 | 436 | 27 | <0.001 |

## Degradation vs severity 0 (within agent, paired on task and seed)

| agent | n | solved at 0 only | solved at k only | p |
|---|---|---|---|---|
| ax-oracle@0 vs ax-oracle@1 | 108 | 0 | 0 | 1.000 |
| ax-oracle@0 vs ax-oracle@2 | 108 | 0 | 0 | 1.000 |
| ax-oracle@0 vs ax-oracle@3 | 108 | 13 | 0 | <0.001 |
| ax-oracle@0 vs ax-oracle@4 | 108 | 14 | 0 | <0.001 |
| css-oracle@0 vs css-oracle@1 | 108 | 108 | 0 | <0.001 |
| css-oracle@0 vs css-oracle@2 | 108 | 108 | 0 | <0.001 |
| css-oracle@0 vs css-oracle@3 | 108 | 108 | 0 | <0.001 |
| css-oracle@0 vs css-oracle@4 | 108 | 108 | 0 | <0.001 |
| heuristic@0 vs heuristic@1 | 108 | 0 | 0 | 1.000 |
| heuristic@0 vs heuristic@2 | 108 | 0 | 0 | 1.000 |
| heuristic@0 vs heuristic@3 | 108 | 5 | 0 | 0.063 |
| heuristic@0 vs heuristic@4 | 108 | 5 | 0 | 0.063 |
| random@0 vs random@1 | 108 | 0 | 0 | 1.000 |
| random@0 vs random@2 | 108 | 0 | 0 | 1.000 |
| random@0 vs random@3 | 108 | 0 | 0 | 1.000 |
| random@0 vs random@4 | 108 | 0 | 0 | 1.000 |

## Robustness curves (success rate vs severity)

- **ax-oracle**: k=0: 100%, k=1: 100%, k=2: 100%, k=3: 88%, k=4: 87%
- **ax-oracle-nodismiss**: k=0: 100%, k=1: 100%, k=2: 100%, k=3: 88%, k=4: 16%
- **cheater**: k=0: 0%, k=1: 0%, k=2: 0%, k=3: 0%, k=4: 0%
- **css-oracle**: k=0: 100%, k=1: 0%, k=2: 0%, k=3: 0%, k=4: 0%
- **heuristic**: k=0: 6%, k=1: 6%, k=2: 6%, k=3: 1%, k=4: 1%
- **random**: k=0: 0%, k=1: 0%, k=2: 0%, k=3: 0%, k=4: 0%
