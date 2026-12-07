# VS3 Code — M1.1 Hardening & M2 Native Sidebar Implementation Report

**Date:** 2026-12-07  
**Repository:** `https://github.com/KubasForever/vs3-code`  
**Upstream:** `https://github.com/pingdotgg/t3code`  
**Branch:** `feat/vscode-foundation`  
**M1 Checkpoint Commit:** `3fa15d2be428de484b009c9dd98e718fe890614f`  
**Final Verdict:** **`M2_NATIVE_WORKSPACE_READY`**

---

## 1. Executive Summary

Both **Phase A (M1.1 Core Hardening)** and **Phase B (M2 Native Sidebar & Workspace Synchronization)** have been implemented and verified with **zero upstream source modifications**.

- **M1.1 Hardening (H01–H08 PASS):** Established reproducible M1 Git checkpoint (`3fa15d2be4`), solved shared-server multi-window ownership using a lease-based detached `ServerSupervisor` (`dist/server-supervisor.cjs`), hardened stale/corrupted PID & lock recovery, and verified `engines.vscode: "^1.96.0"` against **both** real VS Code `1.96.0` (Node `20.18.1`) and `1.148.0` (Node `24.22.1`).
- **M2 Native Sidebar & Workspace Sync (G01–G16 PASS):** Delivered an independent VS3 Code Activity Bar container (`media/vs3code-activitybar.svg`), 3 native `TreeDataProvider` views (**Environments**, **Threads**, **Checkpoints**), a single-socket reactive state store (`SubscriptionCoordinator` + coalesced `ViewStateStore`), deterministic canonical `WorkspaceSync`, 15 new M2 commands (21 total), scalability verification (10 envs / 50 projects / 1,000 threads / 5,000 checkpoints in `39.0ms`), and full real Extension Host E2E validation on both VS Code `1.96.0` and `1.148.0`.

---

## 2. M1.1 & M2 Acceptance Gate Matrices

### Phase A — M1.1 Hardening Gates (H01–H08)

| Gate    | Description                                | Status   | Evidence                                                                                                                       |
| ------- | ------------------------------------------ | -------- | ------------------------------------------------------------------------------------------------------------------------------ |
| **H01** | Reproducible M1 Git checkpoint             | **PASS** | Commit `3fa15d2be428de484b009c9dd98e718fe890614f`.                                                                             |
| **H02** | Safe owner-window closure                  | **PASS** | `MultiWindowHardening.integration.test.ts` (`server-supervisor.cjs` keeps `apps/server` alive for Window B).                   |
| **H03** | Safe final-client shutdown                 | **PASS** | `MultiWindowHardening.integration.test.ts` (final Window B exit → supervisor terminates server + exits cleanly).               |
| **H04** | Stale ownership & crash recovery           | **PASS** | `MultiWindowHardening.integration.test.ts` (dead lock + forged PID/port rejected via HMAC proof).                              |
| **H05** | Concurrent multi-window DB safety          | **PASS** | `MultiWindowHardening.integration.test.ts` (3 concurrent starts launch 1 server against `statev2.sqlite`).                     |
| **H06** | Workspace Trust enforcement evidence       | **PASS** | `TrustGuard.test.ts` (4/4), `WorkspaceSync.test.ts`, manifest declarations, real Extension Host harness boundaries documented. |
| **H07** | Accurate VS Code compatibility declaration | **PASS** | Real Extension Host E2E passed on both **VS Code `1.96.0`** (Node `20.18.1`) and **`1.148.0`** (Node `24.22.1`).               |
| **H08** | No M1 regressions                          | **PASS** | All M1 unit, integration, lint, typecheck, and Extension Host suites pass.                                                     |

### Phase B — M2 Acceptance Gates (G01–G16)

| Gate    | Description                                | Status   | Evidence                                                                                                                                                                                      |
| ------- | ------------------------------------------ | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **G01** | M1.1 hardening complete                    | **PASS** | H01–H08 all PASS ([`M1_1_HARDENING_REPORT.md`](./M1_1_HARDENING_REPORT.md)).                                                                                                                  |
| **G02** | Native Activity Bar & view container       | **PASS** | `apps/vscode/package.json` (`vs3code` container, `media/vs3code-activitybar.svg`, 3 views, `viewsWelcome`), opened in real VS Code via `workbench.view.extension.vs3code`.                    |
| **G03** | Real environments & projects view          | **PASS** | `EnvironmentsTreeProvider.ts` hydrated from live server + `vs3code.registerCurrentWorkspace` verified in Extension Host E2E.                                                                  |
| **G04** | Real threads view                          | **PASS** | `ThreadsTreeProvider.ts` reactive create, rename (`thread.metadata.update`), archive (`thread.archive`), restore (`thread.unarchive`), and read-only details verified in Extension Host E2E.  |
| **G05** | Real checkpoints view                      | **PASS** | `CheckpointsTreeProvider.ts` + `toCheckpointViewModels` verified against upstream `OrchestrationV2Checkpoint` / `OrchestrationV2CheckpointScope` (5,000 records in scale test + E2E refresh). |
| **G06** | Deterministic workspace identity           | **PASS** | `WorkspaceIdentity.ts` (`realpathSync`, symlink/alias dedupe, missing folder & virtual scheme rejection) verified in `WorkspaceSync.test.ts`.                                                 |
| **G07** | Single-folder & multi-root synchronization | **PASS** | `WorkspaceSync.test.ts` + Extension Host E2E (`ProjectResolver.ts`, no silent server deletion).                                                                                               |
| **G08** | Reactive orchestration event updates       | **PASS** | Single shared `orchestration.subscribeShell` via `SubscriptionCoordinator` + `ViewStateStore` verified live in Extension Host E2E (no manual refresh).                                        |
| **G09** | Reconnect & snapshot reconciliation        | **PASS** | Extension Host E2E verified disconnect (`stale: true`) → reconnect (`forceFullSnapshot`) → live state & renamed thread reconciled.                                                            |
| **G10** | Secure native commands                     | **PASS** | All 21 commands validate args, enforce `TrustGuard` + ready state + exclusive execution + modal confirmation on destructive ops.                                                              |
| **G11** | Workspace Trust enforcement                | **PASS** | `TrustGuard.test.ts` + `WorkspaceSync.test.ts` + manifest `untrustedWorkspaces: limited`.                                                                                                     |
| **G12** | Cross-environment state isolation          | **PASS** | `ViewStateStoreAndScale.test.ts` verified Env A mutations/disconnects do not affect Env B.                                                                                                    |
| **G13** | Performance & resource validation          | **PASS** | `ViewStateStoreAndScale.test.ts`: 10 envs, 50 projects, 1,000 threads, 5,000 checkpoints hydrated in `39.0ms`; 200 burst events in `0.3ms` with 2 coalesced refreshes.                        |
| **G14** | Actual Extension Host E2E                  | **PASS** | Real VS Code `1.148.0` and `1.96.0` Extension Host E2E passed (`sidebarOpened: true`, 21 commands, replay, reconnect, cleanup).                                                               |
| **G15** | Complete regression validation             | **PASS** | 2,062 automated tests across 246 files + 5/5 core typechecks + `i18n:check` + `vp lint` (0 errors/warnings) all passed ([`M2_TEST_EVIDENCE.md`](./M2_TEST_EVIDENCE.md)).                      |
| **G16** | Licensing, documentation & reproducibility | **PASS** | MIT `LICENSE` preserved, original monochrome icon, 10 docs under `docs/vs3-code/` + `apps/vscode/README.md` complete.                                                                         |

---

## 3. Upstream Modifications & Known Limitations

- **Upstream Source Modifications:** **None (0 upstream source files modified).**
- **Known Limitations:**
  - Verified on local desktop macOS ARM64 (`VS Code 1.96.0` and `1.148.0`); Remote SSH/WSL/Dev Containers/Linux/Windows/VSIX remain scoped to M5–M6.
  - VS Code's `--extensionTestsPath` harness runs test workspaces as trusted; Restricted Mode enforcement is automated via `TrustGuard.test.ts` / `WorkspaceSync.test.ts` and documented for manual verification.
  - Temp E2E workspace is non-Git (`discoveredCheckpointCount: 0`); real Git turn checkpoint inspection + native diff editor belong to M4.

---

## 4. Readiness Recommendation for M3

**`M2_NATIVE_WORKSPACE_READY`** — All M1.1 hardening gates (H01–H08) and M2 acceptance gates (G01–G16) passed. Ready for review and authorization to proceed to **M3 (Agent Chat Webview & Streaming Orchestration)**.
