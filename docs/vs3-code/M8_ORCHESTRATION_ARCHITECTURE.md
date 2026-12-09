# M8 Orchestration Architecture

## Design Overview

VS3 Code M8 adds an optional, host-owned **Orchestrator** mode layered over the existing T3 Code runtime (`VsCodeClientRuntime`, `orchestration.launchThread`, `orchestration.getThreadProjection`, `ServerProviderUsageLimits`, and `TrustGuard`). **Single Agent** remains the default execution mode.

## Key Modules

- **`apps/vscode/src/orchestration/OrchestrationContracts.ts`**: Typed workflow DAG, execution roles (`planner`, `implementer`, `test_executor`, `reviewer`, `researcher`), explicit state machine (`draft`, `planning`, `awaiting_approval`, `queued`, `running`, `awaiting_agent_approval`, `paused`, `blocked`, `completed`, `failed`, `cancelled`, `interrupted_unknown`), execution budgets, and `validateWorkflowPlan()` (cycle detection, permission boundary checks, budget bounds).
- **`apps/vscode/src/orchestration/ModelRouter.ts`**: Deterministic capability filtering before policy scoring (`quality_first`, `balanced`, `quota_saver`, `manual`), M7 `ServerProviderUsageLimits` pool semantics, `SecretRedactor`-protected `buildRoleContextHandoff()`.
- **`apps/vscode/src/orchestration/WorkflowStore.ts`**: Atomic JSON persistence under `globalStorageUri/orchestration-workflows.json` and `reconcileInterruptedPlan()` startup recovery (marking interrupted write steps `interrupted_unknown`).
- **`apps/vscode/src/orchestration/WorkflowEngine.ts`**: Deterministic complexity classification (`simple` / `standard` / `complex`), user approval gate, dependency-aware scheduling, bounded parallelism with worktree/sequential write isolation, allowlisted deterministic command execution, and bounded provider-failure fallback.
- **`apps/vscode/src/orchestration/OrchestrationCoordinator.ts`**: Extension-host coordinator integrating `WorkflowEngine` with `VsCodeClientRuntime` and `TrustGuard`.
- **`apps/web/src/components/chat/Vs3OrchestratorPanel.tsx`** & **`Vs3SidebarHeader.tsx`**: Compact native mode toggle and plan/execution UI reusing upstream `Button`, `Badge`, and `Spinner` primitives.
