# VS3 Code — M5.1 Final Local Security & Data Integrity Hardening Report

**Branch:** `feat/vscode-foundation`
**Upstream Baseline:** `pingdotgg/t3code` (`886f8e20d2c706867ec29f0a7a21ccdd1f0765f8`)
**Host Verified:** macOS ARM64 (`darwin/arm64`)
**Date:** 2026-12-07

## Executive Verdict

`M5_1_LOCAL_HARDENING_READY` (macOS ARM64 local hardening complete; M5 `G16–G20` cross-platform/remote host gates remain `BLOCKED` and preserved for later certification).

## Hardening Findings & Remediation (H01–H09)

| Gate / ID | Area                                                     | Finding & Remediation                                                                                                                                                                                                                                                                                                                                                                                                                                  | Evidence                                                                               |
| --------- | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------- |
| **H01**   | Untracked & ignored file safety on `checkpoint.rollback` | Upstream `GitVcsDriver.restoreCheckpoint` executes `git clean -fd`, deleting untracked non-ignored files while preserving `.gitignore`d files. Previously `CheckpointRestoreService` used `git status --porcelain --untracked-files=no`, silently missing untracked files. Extracted `CheckpointSafety.ts` and switched to `--untracked-files=normal` so untracked non-ignored files fail closed while `.gitignore`d files remain allowed.             | `apps/vscode/src/ide/CheckpointSafety.ts`, `M51CheckpointRollback.integration.test.ts` |
| **H02**   | Linked Git worktree `index.lock` detection               | Previously checked `<root>/.git/index.lock`, which misses linked worktrees where `.git` is a file. Replaced with `git -C <cwd> rev-parse --git-path index.lock`.                                                                                                                                                                                                                                                                                       | `resolveGitIndexLockPath` in `CheckpointSafety.ts`                                     |
| **H03**   | Real upstream `checkpoint.rollback` execution            | Executed real `ServerManager` + `VsCodeClientRuntime` + `devReplay` (`approval`) in a disposable Git repo worktree (`tracked.txt` mutated mid-turn, `.gitignore` + `ignored.log` present, root checkout modified separately). Verified `checkpoint.rollback` (`restoreFiles: true`) restored `tracked.txt` to `v1`, preserved `ignored.log`, and left root checkout untouched. Verified upstream rejects `restoreFiles: true` on non-worktree threads. | `M51CheckpointRollback.integration.test.ts` (2/2 PASS)                                 |
| **H04**   | Webview RPC boundary for `checkpoint.rollback`           | Verified `isConversationCommand` in `apps/vscode/src/webview/rpcPolicy.ts` strictly rejects `checkpoint.rollback` over the untrusted webview RPC bridge; rollback is only reachable via native `CheckpointRestoreService`.                                                                                                                                                                                                                             | `M51CheckpointRollback.integration.test.ts`                                            |
| **H05**   | Unverified remote host fail-closed guard                 | `TrustGuard` previously allowed `trusted-remote` identically to `trusted-local`. Added `vs3code.experimental.allowRemoteHost` (default `false`); `assertCanStartManagedServer`, `assertCanRunWorkspaceWrite`, and privileged `assertCanInvokeRpc` now fail closed on `trusted-remote` unless explicitly opted in.                                                                                                                                      | `TrustGuard.ts`, `extension.ts`, `package.json`, `M5PlatformAndSecurity.test.ts`       |
| **H06**   | `WorkspaceIdentity` propagation                          | Wired `buildHostWorkspaceIdentity` into `normalizeWorkspaceFolders` and `WorkspaceSync` so every canonical workspace folder carries a host-scoped identity (`remoteName`, `canonicalPath`, `platform`, `arch`, `hostname`).                                                                                                                                                                                                                            | `WorkspaceIdentity.ts`, `WorkspaceSync.ts`                                             |
| **H07**   | Metadata-only shell snapshot resync race                 | Real VS Code Extension Host E2E exposed a race on reconnect where upstream `subscribeShell` emitted a second `snapshot` at the same `snapshotSequence` (`seq=40`) with `threads: []` (`loadProjectMetadataSnapshot`), clearing hydrated threads in `ViewStateStore`. Guarded `applyShellSnapshot` to preserve hydrated threads on same-sequence metadata-only resyncs.                                                                                 | `ViewStateStore.ts`, `ViewStateStoreAndScale.test.ts`, Extension Host E2E              |
| **H08**   | Core & supervisor stability                              | Re-ran `@t3tools/contracts`, `@t3tools/client-runtime`, `@t3tools/web` typechecks, `i18n:check`, and `packages/client-runtime/src/connection/supervisor.test.ts` (3/3 isolated runs, 59/59 tests each).                                                                                                                                                                                                                                                | Observed command outputs                                                               |
| **H09**   | Multi-version VS Code Extension Host E2E                 | Executed real Extension Host E2E against both VS Code `1.148.0` and VS Code `1.96.0` after the `ViewStateStore` fix; both passed with `passed: true`, 34 commands, `devReplay` 21 events, reconnect reconciliation, and native file/terminal checks.                                                                                                                                                                                                   | `task-1434` (`1.148.0` & `1.96.0` PASS)                                                |

## Verification Summary (Current Run)

- `vp run --filter vs3-code typecheck`: PASS (`0` errors)
- `vp lint apps/vscode`: PASS (`0` warnings, `0` errors across `65` files)
- `vp run --filter vs3-code test`: PASS (`15` files, `63/63` tests)
- `vp run --filter @t3tools/contracts typecheck`: PASS
- `vp run --filter @t3tools/client-runtime typecheck`: PASS
- `vp run --filter @t3tools/web typecheck`: PASS
- `vp run i18n:check`: PASS
- `packages/client-runtime/src/connection/supervisor.test.ts` (3 consecutive isolated runs): PASS (`59/59` each)
- `vp run --filter vs3-code test:extension-host` (VS Code `1.148.0`): PASS
- `VS3CODE_VSCODE_EXECUTABLE=...1.96.0... node apps/vscode/test/extension-host/runTest.mjs` (VS Code `1.96.0`): PASS

## Preserved Outstanding Gates (M5)

- `G16` Linux x64 host validation: `BLOCKED` (unavailable in macOS ARM64 sandbox)
- `G17` Windows x64 host validation: `BLOCKED`
- `G18` Remote-SSH host validation: `BLOCKED`
- `G19` Dev Containers host validation: `BLOCKED`
- `G20` WSL host validation: `BLOCKED`
