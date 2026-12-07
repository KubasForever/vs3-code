# M5 Implementation Report — Remote Environments, Cross-Platform & Security

**Date:** 2026-12-07  
**Branch:** `feat/vscode-foundation`  
**M4.1 Checkpoint:** `58b06a990f`  
**Upstream Pin:** `886f8e20d2c706867ec29f0a7a21ccdd1f0765f8`  
**Validated Host Platform:** macOS ARM64 (`VS Code 1.148.0`, `VS Code 1.96.0`, Node `26.13.1`)

## 1. Summary

M5 configures VS3 Code as a VS Code workspace extension (`"extensionKind": ["workspace"]`), adds host-qualified remote workspace identity (`buildHostWorkspaceIdentity`), `trusted-remote` classification in `TrustGuard`, Windows drive-letter/case-insensitive path handling in `WorkspacePathGuard`, and cross-environment secret scoping. Real macOS ARM64 regression and Extension Host E2E passed. Real Linux x64, Windows x64, Remote SSH, Dev Containers, and WSL hosts are unavailable in this sandbox and are marked `BLOCKED` per Section 28.

## 2. M5 Acceptance Gates (G01–G28)

| Gate | Requirement                                    | Status                                 | Concrete Evidence / Notes                                                                                                                  |
| ---- | ---------------------------------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| G01  | M4.1 hardening complete                        | PASS                                   | `M4_1_HARDENING_REPORT.md`, committed at `58b06a990f`.                                                                                     |
| G02  | Documented platform architecture               | PASS                                   | `REMOTE_ARCHITECTURE.md`, `PLATFORM_COMPATIBILITY_MATRIX.md`.                                                                              |
| G03  | Correct remote Extension Host execution        | PASS (arch/unit)                       | `"extensionKind": ["workspace"]` in `apps/vscode/package.json`; `TrustGuard` `trusted-remote` verified in `M5PlatformAndSecurity.test.ts`. |
| G04  | Portable runtime discovery                     | PASS (macOS real; Win/Linux unit/code) | `NodeRuntimeDiscovery.ts` supports `win32` (`node.exe`, `windowsHide: true`) and POSIX; macOS ARM64 Node 26.13.1 verified live.            |
| G05  | Secure platform-specific server bootstrap      | PASS                                   | `--bootstrap-fd 3` + HMAC readiness + loopback-only binding verified in `ServerManager.integration.test.ts`.                               |
| G06  | Cross-platform process lifecycle               | PASS (macOS real)                      | `MultiWindowHardening.integration.test.ts` (3/3) + `ServerManager.integration.test.ts` (7/7) on macOS ARM64.                               |
| G07  | Remote workspace identity                      | PASS                                   | `buildHostWorkspaceIdentity` in `WorkspaceIdentity.ts` + collision-prevention test in `M5PlatformAndSecurity.test.ts`.                     |
| G08  | Remote project and worktree isolation          | PASS                                   | `WorktreeResolver.ts` + `M4Hardening.integration.test.ts` real two-worktree isolation.                                                     |
| G09  | Remote multi-window coordination               | PASS (macOS real)                      | Lease-supervised `MultiWindowCoordinator` + `MultiWindowHardening.integration.test.ts`.                                                    |
| G10  | Authentication and credential isolation        | PASS                                   | `SecretStorageAdapter` namespaces secrets by `stateDirHash`; `M5PlatformAndSecurity.test.ts` verifies distinct secrets per host stateDir.  |
| G11  | Token renewal and DPoP validation              | PASS (upstream runtime)                | `packages/client-runtime` auth & `supervisor.test.ts` (59/59) + `ClientRuntime.integration.test.ts`.                                       |
| G12  | Network and transport security                 | PASS                                   | Loopback server, `connect-src 'none'` webview CSP, Effect Schema frame bounds (`24 MiB`), header stripping.                                |
| G13  | Remote file navigation and editor context      | PASS (unit + macOS E2E)                | `WorkspacePathGuard.ts` (Windows drive/case-insensitive + POSIX) + `M5PlatformAndSecurity.test.ts`.                                        |
| G14  | Remote native diff and checkpoints             | PASS (macOS real Git)                  | `CheckpointContentProvider.ts`, `CheckpointRestoreService.ts`, `M4Hardening.integration.test.ts`.                                          |
| G15  | Remote terminal and Git integration            | PASS (macOS real)                      | `TerminalBridge.ts`, `GitIntegration.ts`, `M4Hardening.integration.test.ts`.                                                               |
| G16  | Actual Linux x64 Extension Host verification   | BLOCKED                                | Linux x64 host unavailable in this macOS ARM64 sandbox.                                                                                    |
| G17  | Actual Windows x64 Extension Host verification | BLOCKED                                | Windows x64 host unavailable in this macOS ARM64 sandbox.                                                                                  |
| G18  | Actual Remote SSH verification                 | BLOCKED                                | Disposable SSH host unavailable in this sandbox.                                                                                           |
| G19  | Actual Dev Containers verification             | BLOCKED                                | Docker / Dev Containers runtime unavailable in this sandbox.                                                                               |
| G20  | Actual WSL verification                        | BLOCKED                                | Windows / WSL2 host unavailable in this sandbox.                                                                                           |
| G21  | macOS ARM64 regression validation              | PASS                                   | `apps/vscode` 60/60 tests (14 files) + `test:extension-host` on VS Code `1.148.0`.                                                         |
| G22  | Comprehensive security audit                   | PASS                                   | `THREAT_MODEL.md`, `SECURITY_AUDIT.md`, adversarial tests in `M5PlatformAndSecurity.test.ts`.                                              |
| G23  | Restricted Mode enforcement                    | PASS                                   | `VS3CODE_E2E_MODE=restricted` on VS Code `1.148.0` (`agentPanelDenied: true`).                                                             |
| G24  | Original T3 Code UI preservation               | PASS                                   | `apps/web` bundled directly; only 7 upstream files with small `VS3CODE_*` guards.                                                          |
| G25  | Reconnect and failure recovery                 | PASS                                   | `ClientRuntime.integration.test.ts` + `workbench.mjs` reload/restore.                                                                      |
| G26  | Resource and process cleanup                   | PASS                                   | `suite.ts` verifies server PID teardown (`!isPidAlive(ownedPid)`) and terminal disposal.                                                   |
| G27  | Complete regression validation                 | PASS                                   | `vp lint` (0 errors/warnings), `typecheck`, `apps/vscode` 60/60, `i18n:check`, `git diff --check`.                                         |
| G28  | Licensing, provenance and reproducibility      | PASS                                   | MIT `LICENSE`, `TRADEMARK.md`, `REMOTE_TESTING_GUIDE.md` preserved.                                                                        |

**Verdict:** `M5_PARTIALLY_READY` (all macOS ARM64, architecture, security, and unit/integration gates pass; real Linux x64, Windows x64, Remote SSH, Dev Containers, and WSL hosts are `BLOCKED` due to sandbox unavailability).
