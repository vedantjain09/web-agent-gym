# web-agent-gym report

Generated 2026-12-07T08:54:06.028Z. 216 trials (duplicates in log: 0, torn lines skipped: 0).

Severity k enables the first k knobs of: classRename, layoutShuffle, labelParaphrase, overlay, latencyMs=250. Intervals are 95% Wilson.

## Success rate by agent and severity

| agent | overall | sev 0 | sev 2 | sev 4 |
|---|---|---|---|---|
| ax-oracle | 98.1% [90.2, 99.7] (53/54) | 100.0% [82.4, 100.0] (18/18) | 100.0% [82.4, 100.0] (18/18) | 94.4% [74.2, 99.0] (17/18) |
| css-oracle | 33.3% [22.2, 46.6] (18/54) | 100.0% [82.4, 100.0] (18/18) | 0.0% [0.0, 17.6] (0/18) | 0.0% [0.0, 17.6] (0/18) |
| heuristic | 0.0% [0.0, 6.6] (0/54) | 0.0% [0.0, 17.6] (0/18) | 0.0% [0.0, 17.6] (0/18) | 0.0% [0.0, 17.6] (0/18) |
| random | 0.0% [0.0, 6.6] (0/54) | 0.0% [0.0, 17.6] (0/18) | 0.0% [0.0, 17.6] (0/18) | 0.0% [0.0, 17.6] (0/18) |

## Cost

| agent | mean steps | mean wall ms | claimed done | timeouts | errors | tokens in/out |
|---|---|---|---|---|---|---|
| ax-oracle | 7.9 | 1817 | 100% | 0 | 0 | - |
| css-oracle | 3.1 | 4413 | 100% | 0 | 0 | - |
| heuristic | 9.2 | 1820 | 37% | 0 | 0 | - |
| random | 7.9 | 1525 | 83% | 0 | 0 | - |

## Paired comparisons (exact McNemar, two-sided)

Pairs are identical (task, severity, seed). "A only" = A succeeded and B failed. "all" pools severities, so its trials are not independent (same tasks reused); treat that p-value as descriptive.

| A vs B | severity | n | A only | B only | both ok | both fail | p |
|---|---|---|---|---|---|---|---|
| ax-oracle vs css-oracle | 0 | 18 | 0 | 0 | 18 | 0 | 1.000 |
| ax-oracle vs css-oracle | 2 | 18 | 18 | 0 | 0 | 0 | <0.001 |
| ax-oracle vs css-oracle | 4 | 18 | 17 | 0 | 0 | 1 | <0.001 |
| ax-oracle vs css-oracle | all | 54 | 35 | 0 | 18 | 1 | <0.001 |
| ax-oracle vs heuristic | 0 | 18 | 18 | 0 | 0 | 0 | <0.001 |
| ax-oracle vs heuristic | 2 | 18 | 18 | 0 | 0 | 0 | <0.001 |
| ax-oracle vs heuristic | 4 | 18 | 17 | 0 | 0 | 1 | <0.001 |
| ax-oracle vs heuristic | all | 54 | 53 | 0 | 0 | 1 | <0.001 |
| css-oracle vs heuristic | 0 | 18 | 18 | 0 | 0 | 0 | <0.001 |
| css-oracle vs heuristic | 2 | 18 | 0 | 0 | 0 | 18 | 1.000 |
| css-oracle vs heuristic | 4 | 18 | 0 | 0 | 0 | 18 | 1.000 |
| css-oracle vs heuristic | all | 54 | 18 | 0 | 0 | 36 | <0.001 |
| ax-oracle vs random | 0 | 18 | 18 | 0 | 0 | 0 | <0.001 |
| ax-oracle vs random | 2 | 18 | 18 | 0 | 0 | 0 | <0.001 |
| ax-oracle vs random | 4 | 18 | 17 | 0 | 0 | 1 | <0.001 |
| ax-oracle vs random | all | 54 | 53 | 0 | 0 | 1 | <0.001 |
| heuristic vs random | 0 | 18 | 0 | 0 | 0 | 18 | 1.000 |
| heuristic vs random | 2 | 18 | 0 | 0 | 0 | 18 | 1.000 |
| heuristic vs random | 4 | 18 | 0 | 0 | 0 | 18 | 1.000 |
| heuristic vs random | all | 54 | 0 | 0 | 0 | 54 | 1.000 |

## Degradation vs severity 0 (within agent, paired on task and seed)

| agent | n | solved at 0 only | solved at k only | p |
|---|---|---|---|---|
| ax-oracle@0 vs ax-oracle@2 | 18 | 0 | 0 | 1.000 |
| ax-oracle@0 vs ax-oracle@4 | 18 | 1 | 0 | 1.000 |
| css-oracle@0 vs css-oracle@2 | 18 | 18 | 0 | <0.001 |
| css-oracle@0 vs css-oracle@4 | 18 | 18 | 0 | <0.001 |
| heuristic@0 vs heuristic@2 | 18 | 0 | 0 | 1.000 |
| heuristic@0 vs heuristic@4 | 18 | 0 | 0 | 1.000 |
| random@0 vs random@2 | 18 | 0 | 0 | 1.000 |
| random@0 vs random@4 | 18 | 0 | 0 | 1.000 |

## Robustness curves (success rate vs severity)

- **ax-oracle**: k=0: 100%, k=2: 100%, k=4: 94%
- **css-oracle**: k=0: 100%, k=2: 0%, k=4: 0%
- **heuristic**: k=0: 0%, k=2: 0%, k=4: 0%
- **random**: k=0: 0%, k=2: 0%, k=4: 0%
