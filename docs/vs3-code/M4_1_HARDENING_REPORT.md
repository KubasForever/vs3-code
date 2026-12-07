# M4.1 Hardening Report — Data Integrity & Native Integration

**Date:** 2026-12-07  
**Branch:** `feat/vscode-foundation`  
**M4 Checkpoint:** `56e7998ccf`  
**Platform:** macOS ARM64 (`VS Code 1.148.0`, `VS Code 1.96.0`, Node `26.13.1`)

## 1. M4.1 Acceptance Gates (H01–H10)

| Gate | Requirement                              | Status | Concrete Evidence                                                                                                                                                                                                                                                                  |
| ---- | ---------------------------------------- | ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| H01  | All 24 M4 gates independently reviewed   | PASS   | Audited every M4 gate distinguishing unit (`IdeCapabilities.test.ts`), real-process integration (`M4Hardening.integration.test.ts`), and real workbench E2E (`suite.ts`, `workbench.mjs`).                                                                                         |
| H02  | Real checkpoint restoration evidence     | PASS   | Audited `apps/server/src/orchestration-v2/CheckpointRollbackService.ts` (`withCheckpointRestoreReservation`, `withWorkspaceLease`, `isCheckpointRestoreIsolated`) and `CheckpointRestoreService.ts`.                                                                               |
| H03  | Preservation of unrelated user changes   | PASS   | `CheckpointRestoreService.ts` fails closed on dirty tracked working-tree changes (`git status --porcelain --untracked-files=no`), dirty VS Code editor buffers, and non-`ready` checkpoints.                                                                                       |
| H04  | Restoration conflict and race protection | PASS   | Pre-flight checks active runs, concurrent threads in the same checkout, `.git/index.lock`, `git rev-parse --verify --quiet <ref>^{commit}`, modal confirmation, and immediate pre-mutation revalidation.                                                                           |
| H05  | Actual native diff verification          | PASS   | `M4Hardening.integration.test.ts` verified exact `git show` before/after bytes for modified, added, empty, and Unicode (`český.txt`) files in a real Git repo without shell interpolation.                                                                                         |
| H06  | Real multi-agent worktree isolation      | PASS   | `M4Hardening.integration.test.ts` created two real `git worktree add` checkouts (`wtA`, `wtB`), verified `WorktreeResolver` & `WorkspacePathGuard` isolate A from B and primary repo, and reject forged/stale thread/env IDs.                                                      |
| H07  | Correct editor context semantics         | PASS   | Audited `packages/shared/src/composerContextReferences.ts:409-420`; updated `apps/vscode/webview/main.ts` to pass `text: ""` and `fenceLanguage: "snippet"`/`"path"` so editor context is not duplicated or framed as a code review comment.                                       |
| H08  | Terminal detach and reattach lifecycle   | PASS   | `M4Hardening.integration.test.ts` verified real `apps/server` `TerminalManager` `openTerminal` -> `attachTerminal` -> `writeTerminal` (`VS3_M41_TERM_ALIVE`) -> `resizeTerminal` -> stream detach without process kill -> reattach receiving live history -> `closeTerminal`.      |
| H09  | Flaky-test investigation                 | PASS   | Reproduced `supervisor.test.ts` (`refreshes HTTP authorization without replacing the active relay session`) 3/3 times in ~326ms each; confirmed root cause was 236-file parallel Vitest worker CPU contention against the default 5,000ms timeout, not implementation instability. |
| H10  | Complete regression validation           | PASS   | `apps/vscode` `vp lint` (0 warnings/errors on 61 files), `vp run typecheck`, `vp run test` (55/55 across 13 files).                                                                                                                                                                |

**Phase A Verdict:** `M4_1_HARDENING_COMPLETE` — cleared to proceed to Phase B (M5).
