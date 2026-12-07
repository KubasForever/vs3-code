# VS3 Code — M1.1 Extension Core Hardening Report

**Date:** 2026-12-07  
**Branch:** `feat/vscode-foundation`  
**M1 Checkpoint Commit:** `3fa15d2be428de484b009c9dd98e718fe890614f`  
**Status:** **ALL M1.1 GATES PASSED (H01–H08)**

---

## 1. Multi-Window Lease-Supervised Architecture (H02–H05)

### Root Cause Identified in Upstream

Inspection of `apps/server/src/launcherWatch.ts` (`stopOnLauncherLoss`) revealed that `apps/server` in `--mode desktop` captures `startupParentPid = process.ppid` and self-terminates within 2s if its direct parent exits. Therefore, spawning `apps/server` directly from Window A breaks Window B when Window A closes.

### Implemented Solution (`src/server/serverSupervisor.ts` + `MultiWindowCoordinator.ts` + `ServerManager.ts`)

- **Detached Lease Supervisor (`dist/server-supervisor.cjs`):** In `"shared"` mode, `ServerManager` spawns `server-supervisor.cjs` (`detached: true`, `unref()` after handshake) passing `{ serverEntry, stateDir, port, bootstrapJson, shutdownTimeoutMs }` over inherited **fd 3** (zero secrets in `argv`/env, zero network shutdown RPC).
- **Direct Parent Stability:** `apps/server` runs as the direct child of `server-supervisor.cjs` (`ppid = supervisor.pid`), so closing Window A never triggers `launcherWatch` while Window B holds an active lease. If the supervisor itself crashes (`SIGKILL`), `launcherWatch` still terminates `apps/server` within 2s.
- **Authenticated Lease Presence:** Each attached trusted VS Code window verifies cryptographic HMAC-SHA256 readiness proof (`/.well-known/t3/desktop-readiness`) against `vscode.SecretStorage`'s `readinessSecret` before attaching, then writes and refreshes `<stateDir>/vs3-clients/<windowId>.json` (`heartbeatAt`, `leaseTtlMs`, `extensionHostPid`).
- **Safe Final-Client Shutdown & Crash Recovery:** Every 250ms, `server-supervisor.cjs` prunes leases whose `extensionHostPid` is dead or whose TTL expired. When live leases drop to `0`, the supervisor terminates its own child `apps/server` (`SIGTERM` → `SIGKILL`), clears `vs3-server-instance.json`, and exits `0`.
- **Explicit Multi-Client Restart Guard:** `ServerManager.restart()` refuses to kill a shared server while other windows are attached unless `forceStopShared: true` is explicitly passed.
- **Corrupted/Malicious PID Hardening:** Forged or corrupted `vs3-server-instance.json` or dead `.vs3-coordinator.lock` files fail HMAC verification or PID checks and are safely cleared without ever signaling unrelated processes.

---

## 2. Workspace Trust Verification Matrix (H06)

| Verification Layer                                     | What Was Verified                                                                                                                                                                                                                     | Evidence                                 |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| **Unit Tests** (`TrustGuard.test.ts`)                  | Restricted Mode blocks `startManagedServer`, `assertCanRunWorkspaceWrite`, and privileged RPCs (`projects.mutate`, `server.updateSettings`); `onDidGrantWorkspaceTrust` unlocks cleanly; virtual workspaces & empty windows rejected. | 4/4 tests PASS                           |
| **Manifest Declarations** (`apps/vscode/package.json`) | `capabilities.untrustedWorkspaces.supported: "limited"` and `capabilities.virtualWorkspaces.supported: false` declared.                                                                                                               | Inspected & validated                    |
| **Real Extension Host** (`test:extension-host`)        | Executed without `--disable-workspace-trust`. Confirmed VS Code's `--extensionTestsPath` harness runs test workspaces with in-memory shared storage (`isTrusted === true`); documented as harness limitation.                         | Verified on VS Code `1.96.0` & `1.148.0` |
| **Manual Verification** (`apps/vscode/README.md`)      | Documented step-by-step Restricted Mode launch check in Extension Development Host.                                                                                                                                                   | Included in README                       |

---

## 3. VS Code Version Compatibility Matrix (H07)

Declared `engines.vscode: "^1.96.0"` was independently validated against **both** the declared minimum and latest local VS Code binaries using `@vscode/test-electron`:

| VS Code Version            | Platform / Arch | Extension Host Node | Managed Server Node | Result                                                             |
| -------------------------- | --------------- | ------------------- | ------------------- | ------------------------------------------------------------------ |
| **1.96.0** (declared min)  | macOS ARM64     | `20.18.1`           | `26.13.1`           | **PASS** (15-step E2E replay proof, 21 events, reconnect, cleanup) |
| **1.148.0** (latest local) | macOS ARM64     | `24.22.1`           | `26.13.1`           | **PASS** (15-step E2E replay proof, 21 events, reconnect, cleanup) |

---

## 4. M1.1 Acceptance Gates (H01–H08)

| Gate    | Description                                | Status   | Evidence                                                                                                                   |
| ------- | ------------------------------------------ | -------- | -------------------------------------------------------------------------------------------------------------------------- |
| **H01** | Reproducible M1 Git checkpoint             | **PASS** | Local commit `3fa15d2be428de484b009c9dd98e718fe890614f` on `feat/vscode-foundation`.                                       |
| **H02** | Safe owner-window closure                  | **PASS** | `MultiWindowHardening.integration.test.ts` (owner Window A disposed; Window B retains live HMAC-verified server).          |
| **H03** | Safe final-client shutdown                 | **PASS** | `MultiWindowHardening.integration.test.ts` (final Window B disposed; supervisor terminates `apps/server` + exits cleanly). |
| **H04** | Stale ownership & crash recovery           | **PASS** | `MultiWindowHardening.integration.test.ts` (dead lock + forged PID/port metadata rejected & recovered safely).             |
| **H05** | Concurrent multi-window DB safety          | **PASS** | `MultiWindowHardening.integration.test.ts` (3 concurrent window starts launch exactly 1 server against `statev2.sqlite`).  |
| **H06** | Workspace Trust enforcement evidence       | **PASS** | `TrustGuard.test.ts` (4/4), manifest declarations, and verified harness boundaries.                                        |
| **H07** | Accurate VS Code compatibility declaration | **PASS** | Real Extension Host E2E passed on both VS Code `1.96.0` (Node `20.18.1`) and `1.148.0` (Node `24.22.1`).                   |
| **H08** | No M1 regressions                          | **PASS** | All M1 unit, integration, lint, typecheck, and Extension Host suites pass.                                                 |
