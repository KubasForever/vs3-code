# VS3 Code — M0 Foundation & Architecture Discovery Report

**Date:** 2026-12-07  
**Repository:** `https://github.com/KubasForever/vs3-code`  
**Upstream:** `https://github.com/pingdotgg/t3code`  
**Branch:** `feat/vscode-foundation`  
**Baseline Commit SHA:** `886f8e20d2c706867ec29f0a7a21ccdd1f0765f8`  
**Readiness Verdict:** **`FOUNDATION_READY`**

---

## 1. Executive Summary

The M0 audit and baseline validation confirm that T3 Code's architecture is **exceptionally well-suited** for adaptation into **VS3 Code**, a native Visual Studio Code extension. The repository cleanly separates wire contracts (`packages/contracts`), platform-agnostic reactive client runtime (`packages/client-runtime`), event-sourced backend orchestration (`apps/server`), and provider adapters (`packages/provider-*`).

Most importantly, `packages/client-runtime` already abstracts HTTP, WebSocket, storage, credentials, connectivity, and lifecycle behind Effect `Context.Service` interfaces and supports Node.js direct WebSocket auth headers (`directWebSocketHeaders: true`). This allows the VS Code Extension Host to run `@t3tools/client-runtime` natively, keep all credentials in `vscode.SecretStorage`, expose native VS Code UI surfaces (`TreeDataProvider`, `vscode.diff`, `showTextDocument`, `Pseudoterminal`), and serve strictly sandboxed React webviews (`connect-src 'none'`) over a typed `postMessage` bridge.

Baseline tooling (`vp` v1.9.0, Node v26.13.1, pnpm v12.14.0), dependency installation, core typechecks, 2,027 executed unit tests across `contracts`, `client-runtime`, and `server` (`auth`/`git`), i18n catalog checks, and isolated dev server startup all succeeded with **zero baseline failures**.

---

## 2. Actual Repository Architecture

Full evidence with file paths and symbols is documented in [`ARCHITECTURE_AUDIT.md`](./ARCHITECTURE_AUDIT.md). Summary:

- **Monorepo:** 55 pnpm workspace projects managed by Vite+ (`vite-plus@1.8.0`), `@effect/tsgo` (`tsrs`), `oxlint` (with custom `oxlint-plugin-t3code` & `@shadcn/lint`), `oxfmt`, Vitest, and `knip`.
- **Server (`apps/server`):** Node 26 Effect-TS HTTP/WS server with event-sourced `Orchestrator` → `EventSink` → `EffectWorker` over `node:sqlite` (`statev2.sqlite` with reader/writer worker threads), `WsRpcGroup` over `/ws`, `EnvironmentAuthPolicy` / `RpcAuthorization`, `ProviderAdapterV2` drivers (Codex, Claude, Antigravity, ACP/ACP Registry, Cursor, OpenCode, Pi, Kiro, Muse, fx), `GitVcsDriver`/`GitManager` + hidden turn checkpoints (`refs/t3/orchestration-v2/checkpoints`), `NodePtyAdapter`/`TerminalManager`, and optional Rust `native/resource-monitor`.
- **Client Runtime (`packages/client-runtime`) & Contracts (`packages/contracts`):** Pure Effect Schema contracts (`WsRpcGroup`, `EnvironmentHttpApi`, `CLIENT_GUARDED_RPC_SCOPES`) + `EnvironmentRegistry`/`EnvironmentSupervisor`/`RpcSessionFactory` + `effect/reactivity` atoms (`createEnvironmentRpcCommand`, `permissionAtom`).
- **Web & Desktop (`apps/web`, `apps/desktop`):** React 19.3 + React Compiler + TanStack Router + Tailwind v4 + Base UI + Zustand + `@pierre/diffs` + `libghostty-vt` WASM terminal. Electron 44 (`apps/desktop`) spawns `apps/server` via `--bootstrap-fd 3` and exposes `window.desktopBridge` (referenced in 77 `apps/web` files, but only 4 files in `components/chat/` and 0 in `components/diffs/` or `components/ui/`).

---

## 3. Baseline Validation Results

All commands were executed directly on commit `886f8e20d2c706867ec29f0a7a21ccdd1f0765f8` (`feat/vscode-foundation`) without modifying `~/.t3/userdata` or production credentials:

| Check                                | Command                                                                                                                                     | Result   | Details                                                                                                                                                                                                                                                                                                    |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Git & Remotes**                    | `git rev-parse HEAD && git remote -v`                                                                                                       | **PASS** | `886f8e20d2c706867ec29f0a7a21ccdd1f0765f8`; `origin` (`KubasForever/vs3-code`) + `upstream` (`pingdotgg/t3code`, fetched).                                                                                                                                                                                 |
| **Toolchain**                        | `vp --version && node --version`                                                                                                            | **PASS** | `vp v1.9.0` (local `vite-plus v1.8.0`), Node `v26.13.1`, pnpm `v12.14.0`, `cargo` present.                                                                                                                                                                                                                 |
| **Dependency Install**               | `vp i`                                                                                                                                      | **PASS** | Exit 0 in 2.3s; 55 workspace projects; lockfile passed supply-chain policies.                                                                                                                                                                                                                              |
| **Core Typechecks**                  | `vp run --filter @t3tools/contracts --filter @t3tools/client-runtime --filter t3 --filter @t3tools/web --filter @t3tools/desktop typecheck` | **PASS** | Exit 0; 5/5 packages succeeded via `effect-tsgo tsrs --noEmit`.                                                                                                                                                                                                                                            |
| **Contracts & Client Runtime Tests** | `vp test run packages/contracts/src/ packages/client-runtime/src/`                                                                          | **PASS** | Exit 0; **221/221 test files, 1,817/1,817 tests passed** (39.30s).                                                                                                                                                                                                                                         |
| **Server Auth & Git Tests**          | `vp test run apps/server/src/auth/ apps/server/src/git/`                                                                                    | **PASS** | Exit 0; **15/15 test files, 210/210 tests passed** (93.38s).                                                                                                                                                                                                                                               |
| **i18n Catalog Check**               | `vp run i18n:check`                                                                                                                         | **PASS** | Exit 0; catalogs match `apps/web`, `apps/mobile`, `apps/desktop`.                                                                                                                                                                                                                                          |
| **Isolated Dev App Startup**         | `vp run dev --home-dir /tmp/vs3code-m0-dev --no-seed`                                                                                       | **PASS** | Server booted on `http://127.0.0.1:13773`, Vite on `http://127.0.0.1:5733/`, 133+ SQLite migrations applied to `/tmp/vs3code-m0-dev/userdata/statev2.sqlite`, V2 orchestration recovery completed, pairing URL emitted. Stopped cleanly; `/tmp/vs3code-m0-dev` deleted; ports confirmed closed via `lsof`. |

**Baseline Environment Observation:** The local sandbox environment sets `HTTP_PROXY=http://127.0.0.1:64446`, which caused `curl` against `127.0.0.1:5733` to return `400 Direct IP access is not allowed` unless `--noproxy 127.0.0.1` is passed. This is an environment proxy artifact, not a repository defect.

---

## 4. Proposed VS Code Extension Architecture

Detailed in [`EXTENSION_ARCHITECTURE.md`](./EXTENSION_ARCHITECTURE.md):

- New additive workspace package: `apps/vscode/` (dual Vite+ build for Node Extension Host + React 19 Webview).
- **Extension Host (`apps/vscode/src/`):** Manages out-of-process `apps/server` lifecycle (isolated storage dir + `--bootstrap-fd 3`), runs `@t3tools/client-runtime` with `vscode.SecretStorage` and `ws`, enforces `vscode.workspace.isTrusted`, powers native `TreeDataProvider`s (`Environments`, `Threads`, `Checkpoints`), `vs3-checkpoint://` native diff provider, file navigation, `Pseudoterminal` bridge, and passive `vscode.git` sync.
- **Webviews (`apps/vscode/webview/`):** `WebviewViewProvider` (sidebar quick chat) and `WebviewPanel` (main thread tabs) communicating exclusively via Effect Schema–validated `postMessage` under strict `connect-src 'none'` CSP.

---

## 5. Recommended Integration Strategy

- **Selective UI Extraction + Extension Host Runtime (Option B):** Do **not** iframe-wrap or bundle the full `apps/web` Electron/TanStack-Router application. Reuse `@t3tools/contracts`, `@t3tools/client-runtime`, and `@t3tools/shared` directly in the Extension Host, and compose a focused VS Code–themed React webview reusing decoupled chat/timeline/UI primitives.
- **Upstream Merge Hygiene:** Keep internal `@t3tools/*` package scopes and `T3CODE_*` env vars untouched; isolate all VS3 Code code under `apps/vscode/` and `docs/vs3-code/` ([`UPSTREAM_COMPATIBILITY.md`](./UPSTREAM_COMPATIBILITY.md)).

---

## 6. Security & Licensing Considerations

- **Security ([`SECURITY_MODEL.md`](./SECURITY_MODEL.md)):** Tokens remain strictly inside the Extension Host (`vscode.SecretStorage`); webviews have zero credential access and `connect-src 'none'` CSP; `vscode.workspace.isTrusted` gates local server startup and write RPCs; `apps/server` retains authoritative `RpcAuthorization`, Git hook protections, and `t3.json` layout approvals; telemetry defaults to disabled (`T3CODE_TELEMETRY_ENABLED=0`).
- **Licensing & Branding ([`LICENSE_AND_BRANDING.md`](./LICENSE_AND_BRANDING.md)):** Retain MIT copyright (`Copyright (c) 2026 T3 Tools Inc.`) and third-party notices. Create independent VS3 Code icons/branding, never distribute `assets/` or `T3Wordmark`, and prominently disclose unofficial fork status per `TRADEMARK.md`. Disable 26+ upstream-specific GitHub Actions workflows (release, signing, relay, mobile EAS, AUR) before running CI on the fork.

---

## 7. Identified Blockers & Risks

| Severity   | Blocker / Risk                                                                       | Mitigation                                                                                                                                                                           |
| ---------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **High**   | **Node 26 (`node:sqlite`) vs. VS Code Electron Node mismatch**                       | Spawn `apps/server` out-of-process (never in Extension Host) via resolved Node 26+ or platform-specific SEA binary.                                                                  |
| **High**   | **Native `node-pty` & Rust `t3-resource-monitor` VSIX packaging**                    | Keep native binaries inside platform-specific server runtime payloads (`darwin-arm64`, `darwin-x64`, `linux-x64`, `win32-x64`); `t3-resource-monitor` degrades gracefully if absent. |
| **Medium** | **State contention with official T3 Code (`~/.t3/userdata`)**                        | Force isolated `--base-dir` (`ExtensionContext.globalStorageUri` or `~/.vs3-code`) on all VS3 Code managed servers.                                                                  |
| **Medium** | **`apps/web` shell coupling (77 `desktopBridge`, 33 `window.location`, `gt-react`)** | Selective extraction into `apps/vscode/webview/` rather than direct full-app reuse.                                                                                                  |
| **Low**    | **`ClientSurface` enum lacks `"vscode"`**                                            | Use `"desktop"`/`"cli"` wire value in M1 for zero upstream diff; add `"vscode"` only if needed.                                                                                      |
| **Low**    | **Concurrent `git` index locks between `vscode.git` and `GitManager`**               | Rely on server `withWorkspaceLease` and trigger passive `vscode.git` refresh post-operation.                                                                                         |

---

## 8. Implementation Milestones & Acceptance Criteria

Full roadmap in [`IMPLEMENTATION_ROADMAP.md`](./IMPLEMENTATION_ROADMAP.md):

- **M0:** Foundation & Architecture Discovery _(Complete)_
- **M1:** Extension Skeleton, Managed Server & Authenticated RPC Bridge
- **M2:** Native Sidebar Views (`TreeDataProvider`) & Workspace Synchronization
- **M3:** Agent Chat Webview (`WebviewViewProvider` / `WebviewPanel`) & Streaming Orchestration
- **M4:** Native Diff Editor (`vs3-checkpoint://`), File Navigation, Checkpoints & `Pseudoterminal`
- **M5:** Remote/WSL/SSH (`extensionKind: ["workspace"]`), DPoP Renewal & Security Hardening
- **M6:** Branding Finalization, Platform VSIX Packaging & Fork CI/Release Pipeline

---

## 9. Files Created or Modified

Created 8 M0 documentation files under `docs/vs3-code/` (zero upstream source files modified):

- `docs/vs3-code/PRODUCT_VISION.md`
- `docs/vs3-code/ARCHITECTURE_AUDIT.md`
- `docs/vs3-code/EXTENSION_ARCHITECTURE.md`
- `docs/vs3-code/UPSTREAM_COMPATIBILITY.md`
- `docs/vs3-code/SECURITY_MODEL.md`
- `docs/vs3-code/LICENSE_AND_BRANDING.md`
- `docs/vs3-code/IMPLEMENTATION_ROADMAP.md`
- `docs/vs3-code/M0_FOUNDATION_REPORT.md`

---

## 10. Final Readiness Verdict

**`FOUNDATION_READY`**

The upstream repository builds, typechecks, tests, and boots cleanly in isolation; `@t3tools/client-runtime` and `apps/server` expose clean architectural boundaries compatible with VS Code's Extension Host + Webview model; all technical blockers have concrete, evidence-backed mitigations; and licensing, trademark, security, and CI boundaries are fully mapped. Ready to proceed to **M1** upon review.
