# VS3 Code — M1 Test Evidence

**Date:** 2026-12-07  
**Branch:** `feat/vscode-foundation`  
**Base Commit SHA:** `886f8e20d2c706867ec29f0a7a21ccdd1f0765f8` (uncommitted M1 working tree on top)  
**Host Environment:** macOS ARM64, VS Code `1.148.0` (Extension Host Electron Node `24.22.1` arm64), Vite+ `vp v1.9.0` (Node `26.13.1`, pnpm `12.14.0`).

---

## 1. Summary of Executed Commands & Results

| Suite                                          | Exact Command                                                                                                                               | Result   | Files / Tests                                               | Duration     | Retries |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | -------- | ----------------------------------------------------------- | ------------ | ------- |
| **Workspace Install & Lockfile**               | `vp i`                                                                                                                                      | **PASS** | 56 workspace projects, supply-chain policy verified         | 14.8s        | 0       |
| **Server Build**                               | `vp run --filter t3 build`                                                                                                                  | **PASS** | 2/2 (`@t3tools/web` + `t3` `dist/bin.mjs`)                  | ~27s         | 0       |
| **Extension Lint**                             | `vp lint apps/vscode/src apps/vscode/test`                                                                                                  | **PASS** | 26 files, 206 rules, **0 errors, 0 warnings**               | 605ms        | 0       |
| **Extension Typecheck**                        | `vp run --filter vs3-code typecheck`                                                                                                        | **PASS** | `effect-tsgo tsrs --noEmit`, 0 errors                       | <2s          | 0       |
| **Extension Build**                            | `vp run --filter vs3-code build`                                                                                                            | **PASS** | `dist/extension.cjs` + `dist/test/extension-host-suite.cjs` | 333ms        | 0       |
| **Extension Unit & Integration Tests**         | `vp test run apps/vscode/test/unit/ apps/vscode/test/integration/`                                                                          | **PASS** | **7/7 files, 26/26 tests passed** (0 skipped, 0 failed)     | 26.00s       | 0       |
| **Real VS Code Extension Host E2E**            | `vp run --filter vs3-code test:extension-host`                                                                                              | **PASS** | Real VS Code `1.148.0` (`arm64`), 15-step E2E proof         | ~10s         | 0       |
| **Core Package Typechecks (M0 Reg.)**          | `vp run --filter @t3tools/contracts --filter @t3tools/client-runtime --filter t3 --filter @t3tools/web --filter @t3tools/desktop typecheck` | **PASS** | **5/5 packages**                                            | cached / <3s | 0       |
| **i18n Catalog Check (M0 Reg.)**               | `vp run i18n:check`                                                                                                                         | **PASS** | `apps/web`, `apps/mobile`, `apps/desktop` match             | ~25s         | 0       |
| **Contracts & Client Runtime Tests (M0 Reg.)** | `vp test run packages/contracts/src/ packages/client-runtime/src/`                                                                          | **PASS** | **221/221 files, 1,817/1,817 tests passed**                 | 32.28s       | 0       |
| **Server Auth & Git Tests (M0 Reg.)**          | `vp test run apps/server/src/auth/ apps/server/src/git/`                                                                                    | **PASS** | **15/15 files, 210/210 tests passed**                       | 111.69s      | 0       |

**Total Automated Tests Passed:** **2,053 tests across 243 test files + 1 full real VS Code Extension Host E2E suite (0 failures, 0 skipped).**

---

## 2. Detailed Coverage Breakdown (`apps/vscode/`)

### Unit Tests (`apps/vscode/test/unit/` — 5 files, 17 tests)

- `NodeRuntimeDiscovery.test.ts` (6 tests): semver parsing, valid Node 26 setting, missing explicit binary, incompatible Node 24 binary, unexecutable probe error, empty `PATH`/home missing error.
- `ServerPathGuard.test.ts` (4 tests): isolated stateDir allowed, `~/.t3` rejected, `~/.t3/userdata` rejected, symlink resolving into `~/.t3/userdata` rejected, empty path rejected.
- `TrustGuard.test.ts` (4 tests): trusted local & multi-root workspaces allowed, Restricted Mode blocks `startManagedServer` + workspace writes + privileged RPCs (`projects.mutate`, `server.updateSettings`), `onDidGrantWorkspaceTrust` transition unlocks operations, virtual workspaces (`vscode-vfs`) and empty windows rejected by default.
- `RedactorAndSecrets.test.ts` (2 tests): exact secret + Bearer/`wsTicket`/`token` redaction in `OutputLogger`, `SecretStorageAdapter` server secrets + `ConnectionCredentialStore` roundtrip via `@effect/vitest` `it.effect`.
- `StatusBarController.test.ts` (1 test): all 10 status transitions (`Not initialized` → `Stopped` → `Starting` → `Connecting` → `Authenticated` → `Ready` → `Reconnecting` → `Stopping` → `Restricted` → `Error`).

### Real-Process Integration Tests (`apps/vscode/test/integration/` — 2 files, 9 tests)

- `ServerManager.integration.test.ts` (7 tests):
  1. Real `apps/server/dist/bin.mjs` startup via `--bootstrap-fd 3`, HMAC readiness verification, secret non-leakage in logs, and clean PID teardown on `stop()`.
  2. Invalid entrypoint & unsafe `~/.t3/userdata` rejection.
  3. Bootstrap early-exit failure and startup timeout handling.
  4. Startup port conflict recovery (occupied `preferredPort` automatically falls back to fresh loopback port).
  5. Concurrent `start()` and concurrent `restart()` deduplication without racing.
  6. Unexpected server exit (`SIGKILL`) supervised with bounded automatic restart (`restartCount === 1`) and clean `dispose()` teardown.
  7. Multi-window safety: `"shared"` mode (Window B attaches to Window A via HMAC readiness proof; stopping Window A keeps server alive for Window B) and `"isolated"` mode (distinct per-window state dirs, ports, and PIDs).
- `ClientRuntime.integration.test.ts` (2 tests):
  1. Missing HTTP credentials (`authenticated: false`), invalid bootstrap token rejected, narrowed read-only scope (`["orchestration:read"]`) rejected on `server.updateSettings`, missing WS credentials (`401`), invalid WS bearer token (`401`), and protocol mismatch `?orchestrationProtocol=999` (`426`).
  2. Authenticated RPC session (`server.getConfig`, `server.probe`), deterministic `devReplay` (`multi-turn`) session with live event stream, terminal `completed` status, disconnect/reconnect persistence verification, and log redaction check.

---

## 3. Real VS Code Extension Host E2E Execution Log

Executed inside `/Applications/Visual Studio Code.app/Contents/MacOS/Code` (`1.148.0`, macOS ARM64, Electron Node `24.22.1`) via `@vscode/test-electron` (`apps/vscode/test/extension-host/runTest.mjs`):

```json
{
  "mode": "trusted",
  "passed": true,
  "vscodeVersion": "1.148.0",
  "extensionHostNodeVersion": "24.22.1",
  "serverPid": 12746,
  "serverPort": 50113,
  "environmentId": "bce4d034-e84d-4f44-bc72-7f1fe29a0d55",
  "statusHistory": [
    "Not initialized",
    "Stopped",
    "Starting",
    "Connecting",
    "Authenticated",
    "Ready",
    "Reconnecting",
    "Connecting",
    "Authenticated",
    "Ready",
    "Stopped",
    "Stopping",
    "Stopped"
  ],
  "replayProof": {
    "projectId": "vs3-proj-464ecc9d",
    "threadId": "vs3-thread-2c10a4c7",
    "streamedItemCount": 21,
    "streamedEventTypes": [
      "snapshot",
      "thread.metadata-updated",
      "checkpoint-scope.created",
      "node.updated",
      "turn-item.updated",
      "run.updated",
      "provider-session.attached",
      "provider-session.updated",
      "provider-thread.updated",
      "run.updated",
      "run-attempt.updated",
      "node.updated",
      "provider-turn.updated",
      "provider-thread.updated",
      "node.updated",
      "message.updated",
      "turn-item.updated",
      "provider-turn.updated",
      "provider-thread.updated",
      "run-attempt.updated",
      "run.updated"
    ],
    "terminalRunStatus": "completed",
    "messageCount": 2,
    "assistantTextPreview": "first fixture turn complete"
  },
  "persistedMessageCountAfterReconnect": 2,
  "cleanedUp": true
}
```

---

## 4. Test Environment Limitations & Observed Fixes During M1

1. **VS Code `--extensionTestsPath` Workspace Trust Harness Limitation:** VS Code's built-in `--extensionTestsPath` runner automatically treats the launched test workspace as trusted (`isTrusted === true`) using an in-memory shared storage DB. Consequently, automated Restricted Mode (`isTrusted === false`) denial and trust-grant transitions are rigorously verified in `TrustGuard.test.ts` (unit tests) and documented for manual verification in `apps/vscode/README.md`, while never passing `--disable-workspace-trust`.
2. **`ELECTRON_RUN_AS_NODE` Inheritance:** When invoked from an Electron-based IDE terminal, `ELECTRON_RUN_AS_NODE=1` caused `Code` to launch as Node instead of Electron GUI. Fixed in `runTest.mjs` by deleting `process.env.ELECTRON_RUN_AS_NODE` before `runTests()`.
3. **Loopback `HTTP_PROXY` Isolation:** Using `@effect/platform-node/NodeHttpClient.layerNodeHttp` and `node:http` ensures loopback `127.0.0.1` traffic bypasses sandbox/corporate `HTTP_PROXY` settings.
4. **Replay Fixture Selection:** The `"showcase"` replay transcript pauses for interactive user approval; `"multi-turn"` executes deterministically to `completed` without manual intervention.
