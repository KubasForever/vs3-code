# M8 Routing Policy

## Capability-First Filtering

Before scoring any model, `selectModelForRole()` filters out candidates that fail any hard constraint:

1. Provider disabled, not installed, in `error` status, or `unauthenticated`.
2. Excluded by `budget.allowedProviders` or `budget.allowedModels`.
3. Missing required capabilities (`reasoning` via `optionDescriptors`).
4. Known exhausted quota pool (`remainingPercent <= 0`).

## Quota Pool Semantics

- Reuses M7 `ServerProvider.usageLimits` (`windows`, `needsUsageAccess`, `unavailable`, `checkedAt`).
- Enforces Antigravity `gemini-*` vs `3p-*` pool isolation and Codex shared `primary`/`secondary` windows.
- Takes `min(remainingPercent)` across all applicable windows so a high short-term window never masks an exhausted longer-term window.
- Never fabricates limits: `usage_access_denied`, `unsupported`, `unavailable`, and `stale` (`> 15 min`) are preserved explicitly and never treated as unlimited or zero.

## Policies & Budgets

- **`quality_first`**: Prioritizes reasoning-capable, full-tier models for planning, implementation, and review.
- **`balanced`**: Uses reasoning-capable models for implementation while favoring efficient models for planning/research.
- **`quota_saver`**: Prioritizes deterministic operations and fast/efficient models for routine stages, reserving strong models for critical work.
- **`manual`**: Honors explicit per-step `(instanceId, model)` assignments.
- **Hard limits**: `maxAgentRuns`, `maxSteps`, `maxRetries`, `maxParallelAgents`, `quotaReservePercent` (default `10%`), and `allowCrossProviderHandoff`.
