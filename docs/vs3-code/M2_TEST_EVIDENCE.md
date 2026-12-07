# VS3 Code — M2 Test Evidence (Including M1.1 Hardening)

**Date:** 2026-12-07  
**Branch:** `feat/vscode-foundation`  
**M1 Checkpoint Commit:** `3fa15d2be428de484b009c9dd98e718fe890614f`  
**Host Hardware / OS:** macOS ARM64, Vite+ `vp v1.9.0` (Node `26.13.1`, pnpm `12.14.0`), VS Code `1.96.0` (Electron Node `20.18.1`) & VS Code `1.148.0` (Electron Node `24.22.1`).

---

## 1. Complete Automated Test & Validation Matrix

| Suite                                                         | Exact Command                                                                                                                               | Result   | Files / Tests                                                                                                                  | Duration     | Retries |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------ | ------- |
| **Extension Lint**                                            | `vp lint apps/vscode/src apps/vscode/test`                                                                                                  | **PASS** | 40 files, 206 rules, **0 errors, 0 warnings**                                                                                  | 907ms        | 0       |
| **Extension Typecheck**                                       | `vp run --filter vs3-code typecheck`                                                                                                        | **PASS** | `effect-tsgo tsrs --noEmit`, 0 errors                                                                                          | <2s          | 0       |
| **Extension Build**                                           | `vp run --filter vs3-code build`                                                                                                            | **PASS** | `dist/extension.cjs`, `dist/server-supervisor.cjs`, `dist/test/extension-host-suite.cjs`                                       | 332ms        | 0       |
| **Extension Unit, M1.1 Hardening, Scalability & Integration** | `vp test run apps/vscode/test/unit/ apps/vscode/test/integration/`                                                                          | **PASS** | **10/10 files, 35/35 tests passed** (0 skipped, 0 failed)                                                                      | 26.72s       | 0       |
| **Real Extension Host E2E (VS Code 1.148.0)**                 | `vp run --filter vs3-code test:extension-host`                                                                                              | **PASS** | 21 commands, Activity Bar sidebar opened, reactive create/rename/archive/restore, replay (21 events), stale/reconnect, cleanup | ~12s         | 0       |
| **Real Extension Host E2E (VS Code 1.96.0 min)**              | `VS3CODE_VSCODE_EXECUTABLE=.../1.96.0/.../Electron vp run --filter vs3-code test:extension-host`                                            | **PASS** | Full M2 E2E on declared minimum (`Node 20.18.1` host → `Node 26.13.1` server)                                                  | ~12s         | 0       |
| **Core Typechecks (M0 Reg.)**                                 | `vp run --filter @t3tools/contracts --filter @t3tools/client-runtime --filter t3 --filter @t3tools/web --filter @t3tools/desktop typecheck` | **PASS** | **5/5 packages**                                                                                                               | cached / <3s | 0       |
| **i18n Catalog Check (M0 Reg.)**                              | `vp run i18n:check`                                                                                                                         | **PASS** | `apps/web`, `apps/mobile`, `apps/desktop` match                                                                                | ~25s         | 0       |
| **Contracts & Client Runtime Tests (M0 Reg.)**                | `vp test run packages/contracts/src/ packages/client-runtime/src/`                                                                          | **PASS** | **221/221 files, 1,817/1,817 tests passed**                                                                                    | 26.24s       | 0       |
| **Server Auth & Git Tests (M0 Reg.)**                         | `vp test run apps/server/src/auth/ apps/server/src/git/`                                                                                    | **PASS** | **15/15 files, 210/210 tests passed**                                                                                          | 94.83s       | 0       |

**Total Automated Tests Passed:** **2,062 tests across 246 test files + 2 real VS Code Extension Host E2E passes (`1.96.0` & `1.148.0`) — 0 failures, 0 skipped.**

---

## 2. Measured Performance & Scalability Results (`ViewStateStoreAndScale.test.ts`)

Fixture: **10 environments, 50 projects, 1,000 threads, 5,000 checkpoint records**, followed by a **200-event incremental update burst** (`macOS ARM64`, Node `26.13.1`):

```text
[M2-PERF] envs=10 projects=50 threads=1000 checkpoints=5000 hydrationMs=39.0 burst200Ms=0.3 refreshes=2 heapDeltaMB=-2.2
```

- **Initial Hydration (10 envs / 50 projects / 1,000 threads / 5,000 checkpoints):** `39.0 ms` (single coalesced refresh emission).
- **200-Event Burst Propagation:** `0.3 ms` (coalesced into 1 additional refresh emission; total refreshes = `2` instead of `6,060`).
- **Heap Delta:** `-2.2 MB` (bounded; GC reclaimed transient fixture allocations).
- **Tree Render Bound:** `ThreadsTreeProvider` and `CheckpointsTreeProvider` cap per-group rendered nodes at `250` items (`MAX_RENDERED_THREADS_PER_GROUP`, `MAX_RENDERED_CHECKPOINTS`).

---

## 3. Real Extension Host E2E Output (VS Code `1.96.0` & `1.148.0`)

Verified inside real VS Code Extension Host with Activity Bar container opened (`workbench.view.extension.vs3code`):

```json
{
  "mode": "trusted-m2",
  "passed": true,
  "vscodeVersion": "1.96.0",
  "extensionHostNodeVersion": "20.18.1",
  "registeredCommandCount": 21,
  "sidebarOpened": true,
  "serverPid": 37522,
  "serverPort": 51817,
  "environmentId": "c486d4df-7cf9-4606-8649-61b60edb0790",
  "associatedProjectId": "vs3-proj-ee692f36",
  "nativeThreadId": "vs3-thread-0bae6605",
  "renamedThreadVerified": true,
  "archiveRestoreVerified": true,
  "threadDetailsOpened": true,
  "replayProof": {
    "projectId": "vs3-proj-ee692f36",
    "threadId": "vs3-thread-fb6ad962",
    "streamedItemCount": 21,
    "terminalRunStatus": "completed",
    "messageCount": 2,
    "assistantTextPreview": "first fixture turn complete"
  },
  "discoveredCheckpointCount": 0,
  "staleDisconnectVerified": true,
  "reconciledAfterReconnect": true,
  "persistedMessageCountAfterReconnect": 2,
  "cleanedUp": true
}
```

_(Note: `discoveredCheckpointCount: 0` in the temp E2E workspace because the synthetic temp folder is not a Git repository; `CheckpointsTreeProvider` and `toCheckpointViewModels` are verified against 5,000 structured checkpoint records in `ViewStateStoreAndScale.test.ts`.)_
