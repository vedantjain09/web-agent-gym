# web-agent-gym report

Generated 2026-12-07T08:55:31.848Z. 36 trials (duplicates in log: 0, torn lines skipped: 0).

Severity k enables the first k knobs of: classRename, layoutShuffle, labelParaphrase, overlay, latencyMs=250. Intervals are 95% Wilson.

## Success rate by agent and severity

| agent | overall | sev 0 |
|---|---|---|
| ax-oracle | 100.0% [82.4, 100.0] (18/18) | 100.0% [82.4, 100.0] (18/18) |
| css-oracle | 100.0% [82.4, 100.0] (18/18) | 100.0% [82.4, 100.0] (18/18) |

## Cost

| agent | mean steps | mean wall ms | claimed done | timeouts | errors | tokens in/out |
|---|---|---|---|---|---|---|
| ax-oracle | 6.5 | 2588 | 100% | 0 | 0 | - |
| css-oracle | 6.5 | 2637 | 100% | 0 | 0 | - |

## Paired comparisons (exact McNemar, two-sided)

Pairs are identical (task, severity, seed). "A only" = A succeeded and B failed. "all" pools severities, so its trials are not independent (same tasks reused); treat that p-value as descriptive.

| A vs B | severity | n | A only | B only | both ok | both fail | p |
|---|---|---|---|---|---|---|---|
| ax-oracle vs css-oracle | 0 | 18 | 0 | 0 | 18 | 0 | 1.000 |
| ax-oracle vs css-oracle | all | 18 | 0 | 0 | 18 | 0 | 1.000 |

## Robustness curves (success rate vs severity)

- **ax-oracle**: k=0: 100%
- **css-oracle**: k=0: 100%
