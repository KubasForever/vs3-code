# VS3 Code — M1 Implementation Report

**Date:** 2026-12-07  
**Repository:** `https://github.com/KubasForever/vs3-code`  
**Upstream:** `https://github.com/pingdotgg/t3code`  
**Branch:** `feat/vscode-foundation`  
**Base Commit SHA:** `886f8e20d2c706867ec29f0a7a21ccdd1f0765f8`  
**Final Verdict:** **`M1_EXTENSION_CORE_READY`**

---

## 1. Executive Summary

M1 delivered a working, tested, and security-hardened VS Code extension core under `apps/vscode/` (`vs3-code`) that reuses T3 Code's `apps/server`, `@t3tools/contracts`, `@t3tools/client-runtime`, and `@t3tools/shared` with **zero modifications to upstream source code**.

The extension was verified end-to-end inside a **real VS Code `1.148.0` Extension Host on macOS ARM64 (Electron Node `24.22.1`)**, spawning an out-of-process `apps/server` on Node `26.13.1` via `--bootstrap-fd 3`, authenticating over `POST /oauth/token` + `ws` (`directWebSocketHeaders: true`), executing a deterministic `devReplay` (`multi-turn`) orchestration session with 21 live streamed events, reconnecting and verifying persisted readback, confirming zero secret leakage, and cleanly terminating the owned server process.

---

## 2. Actual Architecture Implemented

- **Workspace Package:** `apps/vscode/` (`name: "vs3-code"`, `publisher: "kubasforever"`, `engines.vscode: "^1.96.0"`, `main: "./dist/extension.cjs"`, built with Vite+ `vp pack` in CJS format).
- **Managed Server (`src/server/`, `src/lifecycle/MultiWindowCoordinator.ts`):**
  - `NodeRuntimeDiscovery`: deterministic Node `>=26` discovery (`vs3code.nodePath` → `VS3CODE_NODE_PATH` → Vite+ `~/.local/share/vite-plus/bin/node` → `PATH`), `execFile` probe, no shell interpolation, no silent downloads.
  - `ServerPathGuard`: `realpathSync`-canonicalized guard forbidding `~/.t3` / `~/.t3/userdata`.
  - `PortAllocator` + `ServerManager`: single-flight `start`/`stop`/`restart`, loopback-only `127.0.0.1`, `--bootstrap-fd 3` JSON envelope, HMAC-SHA256 readiness proof (`/.well-known/t3/desktop-readiness`), `T3CODE_TELEMETRY_ENABLED=0`, bounded auto-restart, and owned-PID `SIGTERM`→`SIGKILL` cleanup.
  - `MultiWindowCoordinator`: `"shared"` mode (atomic lock + HMAC readiness proof before attaching; never trusts raw PID files) and `"isolated"` mode (per-window `windows/<windowId>` state directory).
- **Auth & Secret Handling (`src/auth/`, `src/diagnostics/`):**
  - `SecretStorageAdapter`: backs server secrets, `ConnectionCredentialStore`, and `RemoteDpopAccessTokenStore` strictly in `vscode.SecretStorage`.
  - `ServerAuthClient`: reuses upstream `bootstrapRemoteBearerSession` (`@t3tools/client-runtime/authorization`) + `NodeHttpClient.layerNodeHttp`.
  - `SecretRedactor` + `OutputLogger`: redacts exact secrets and auth/token patterns from all OutputChannel diagnostics.
- **Client Runtime (`src/runtime/`):**
  - `VsCodeClientRuntime`, `PlatformAdapters`, `NodeWebSocketLayer`: composes `Connection.layerWithOptions({ directWebSocketHeaders: true })` in the Extension Host with `ws` (including the `ws.on("error", () => undefined)` teardown guard) and `ClientPresentation` `surface: "cli"`.
- **Workspace Trust & Native UI (`src/security/TrustGuard.ts`, `src/commands/index.ts`, `src/lifecycle/StatusBarController.ts`, `src/extension.ts`):**
  - `TrustGuard`: enforces Restricted Mode, virtual workspace denial, empty window policy, `clientRpcRequiredScopes` write gating, and `onDidGrantWorkspaceTrust` transitions.
  - 6 Command Palette commands + 10-state Status Bar indicator (`Not initialized`, `Stopped`, `Starting`, `Connecting`, `Authenticated`, `Ready`, `Reconnecting`, `Stopping`, `Restricted`, `Error`).

---

## 3. Differences from M0

1. **HTTP Transport:** Switched from `globalThis.fetch` to `@effect/platform-node/NodeHttpClient.layerNodeHttp` so loopback `127.0.0.1` traffic never routes through `HTTP_PROXY` environment variables.
2. **`ClientSurface` Proven Safe:** Verified across all repo usages that `ClientSurface` is strictly analytics-only (`apps/server/src/ws.ts`), enabling `surface: "cli"` with zero upstream edits.
3. **Multi-Window Ownership Implemented:** Added explicit `MultiWindowCoordinator` supporting both HMAC-verified `"shared"` and `"isolated"` modes.
4. **Actual VS Code Node Version Confirmed:** Local VS Code `1.148.0` ARM64 runs Electron Node `24.22.1` (confirming out-of-process Node `26.13.1` server requirement).

---

## 4. Files Created and Modified

- **Created (`apps/vscode/`):** `package.json`, `tsconfig.json`, `vite.config.ts`, `README.md`, 14 source files under `src/`, 5 unit test files under `test/unit/`, 2 integration test files under `test/integration/`, 2 Extension Host test files under `test/extension-host/`.
- **Created (root config):** `.vscode/launch.json`.
- **Created/Updated (`docs/vs3-code/`):** Created `M1_IMPLEMENTATION_REPORT.md` and `M1_TEST_EVIDENCE.md`; updated `EXTENSION_ARCHITECTURE.md`, `SECURITY_MODEL.md`, `UPSTREAM_COMPATIBILITY.md`, `IMPLEMENTATION_ROADMAP.md`.
- **Modified (lockfile only):** `pnpm-lock.yaml` (added `@types/vscode@1.96.0` and `@vscode/test-electron@2.5.2` for `apps/vscode`).

---

## 5. Upstream Modifications and Justification

**Zero upstream source files were modified.** All M1 functionality is 100% additive under `apps/vscode/`, `.vscode/launch.json`, and `docs/vs3-code/` (plus lockfile entries in `pnpm-lock.yaml`).

---

## 6. Server Lifecycle, Authentication & Extension Host Evidence

Full command logs, JSON output, and test counts are recorded in [`M1_TEST_EVIDENCE.md`](./M1_TEST_EVIDENCE.md):

- **26/26** extension unit & real-process integration tests passed (7/7 files, 26.00s).
- **Real VS Code `1.148.0` Extension Host** activated `kubasforever.vs3-code`, spawned `apps/server` (`pid 12746`, `127.0.0.1:50113`), authenticated via `POST /oauth/token` + `ws`, streamed 21 events for `devReplay` (`multi-turn`) to `completed` (`"first fixture turn complete"`), survived disconnect/reconnect with 2 persisted messages, leaked 0 secrets, and terminated `pid 12746` cleanly.
- **2,027/2,027** upstream M0 regression tests (`contracts`, `client-runtime`, `server/auth`, `server/git`), **5/5** core typechecks, `vp lint` (0 errors, 0 warnings), and `vp run i18n:check` all passed.

---

## 7. Acceptance Gate Matrix (G01–G15)

| Gate    | Description                                | Status   | Concrete Evidence                                                                                                                                                                                      |
| ------- | ------------------------------------------ | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **G01** | Extension workspace & manifest             | **PASS** | `apps/vscode/package.json` (VS3 Code identity, `engines.vscode: ^1.96.0`, 6 commands, Restricted Mode & virtual workspace declarations), `.vscode/launch.json`.                                        |
| **G02** | Extension build & typecheck                | **PASS** | `vp run --filter vs3-code typecheck` (0 errors), `vp run --filter vs3-code build` (333ms), `vp lint apps/vscode/src apps/vscode/test` (0 errors, 0 warnings).                                          |
| **G03** | Real VS Code Extension Host activation     | **PASS** | `vp run --filter vs3-code test:extension-host` activated `kubasforever.vs3-code` inside real VS Code `1.148.0` ARM64 (`Extension Host Node 24.22.1`) with all 6 commands registered.                   |
| **G04** | Managed server lifecycle                   | **PASS** | `ServerManager.integration.test.ts` (7/7 tests) + Extension Host E2E verified `--bootstrap-fd 3`, HMAC readiness, port conflict recovery, concurrent start/restart, timeout, and bounded auto-restart. |
| **G05** | State-directory isolation                  | **PASS** | `ServerPathGuard.test.ts` (4/4) + `ServerManager.integration.test.ts` confirmed `~/.t3` / `~/.t3/userdata` (and symlinks) are hard-rejected; isolated temp/globalStorage used exclusively.             |
| **G06** | Multi-window process & DB safety           | **PASS** | `ServerManager.integration.test.ts` verified both `"shared"` (HMAC-verified attach + last-window protection) and `"isolated"` (distinct dirs/ports/PIDs) modes.                                        |
| **G07** | Authenticated client-runtime RPC           | **PASS** | `ClientRuntime.integration.test.ts` + Extension Host E2E verified `POST /oauth/token`, `directWebSocketHeaders: true`, `server.getConfig`, `server.probe`, and `401`/`426`/narrow-scope rejections.    |
| **G08** | SecretStorage & credential redaction       | **PASS** | `RedactorAndSecrets.test.ts` + integration + Extension Host E2E verified `SecretStorageAdapter` persistence and zero secret leakage in logs.                                                           |
| **G09** | Workspace Trust enforcement                | **PASS** | `TrustGuard.test.ts` (4/4) verified Restricted Mode server/write/RPC denial, trust transition, virtual workspace denial, and `package.json` declarations.                                              |
| **G10** | End-to-end replay session & streaming      | **PASS** | `ClientRuntime.integration.test.ts` + Extension Host E2E streamed 21 live orchestration events for `devReplay` (`multi-turn`) to `completed`.                                                          |
| **G11** | Reconnection & persistence                 | **PASS** | `ClientRuntime.integration.test.ts` + Extension Host E2E disconnected, reconnected, and verified persisted `getThreadProjection` (2 messages intact).                                                  |
| **G12** | Process & resource cleanup                 | **PASS** | Integration & Extension Host E2E verified owned server PID exit (`cleanedUp: true`) and Effect `ManagedRuntime.dispose()`.                                                                             |
| **G13** | Mandatory automated tests                  | **PASS** | 7/7 extension test files (26/26 tests) + real Extension Host E2E suite all passed (0 failures, 0 skipped).                                                                                             |
| **G14** | Upstream regression validation             | **PASS** | `vp i`, 5/5 core typechecks, `i18n:check`, 221/221 `contracts`+`client-runtime` files (1,817 tests), 15/15 `server/auth`+`git` files (210 tests) all passed.                                           |
| **G15** | Licensing, documentation & reproducibility | **PASS** | MIT `LICENSE` preserved, unofficial fork notice prominent, `apps/vscode/README.md` + 6 docs under `docs/vs3-code/` + `.vscode/launch.json` complete.                                                   |

---

## 8. Known Limitations & Unresolved Risks

- **Target Scope:** Verified on local desktop macOS ARM64; Remote SSH, WSL, Dev Containers, Linux/Windows desktop, and production VSIX distribution remain deferred to M5–M6.
- **VS Code Harness Trust Behavior:** VS Code's `--extensionTestsPath` harness runs test workspaces as trusted; Restricted Mode enforcement is automated via `TrustGuard` unit tests and verified manually in Extension Development Host.
- **Shared Server Ownership Handoff:** When the original owning window closes while a secondary window remains attached in `"shared"` mode, the server stays alive for the secondary window; in M2+, consider an explicit shutdown RPC or owner handoff protocol so the final non-owner window can cleanly signal graceful server stop without relying on parent exit.

---

## 9. Readiness Recommendation for M2

**`M1_EXTENSION_CORE_READY`** — All 15 acceptance gates (G01–G15) passed with real Extension Host and real-process evidence. Ready for review and authorization to proceed to **M2 (Native Sidebar Views & Workspace Synchronization)**.
