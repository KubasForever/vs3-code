# VS3 Code — Architecture Audit

**Audited Commit:** `886f8e20d2c706867ec29f0a7a21ccdd1f0765f8` (`feat/vscode-foundation`, branched from `origin/main`)  
**Upstream Remote:** `https://github.com/pingdotgg/t3code.git`

Every finding below is grounded in inspected repository files and concrete symbols.

---

## 1. Monorepo Structure

Defined in `package.json` (`@t3tools/monorepo`) and `pnpm-workspace.yaml` (**55 workspace projects** across `apps/*`, `apps/mobile-nitro/Modules/*`, `evals`, `infra/*`, `oxlint-plugin-t3code`, `packages/*`, `scripts`):

| Area                                | Path                                                                                               | Role                                                                                              |
| ----------------------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Server / CLI                        | `apps/server` (`t3`)                                                                               | Node WebSocket/HTTP server, event-sourced orchestration, providers, VCS/worktrees, PTY terminals  |
| Web UI                              | `apps/web` (`@t3tools/web`)                                                                        | React 19 + Vite+ web client (also bundled inside desktop)                                         |
| Desktop                             | `apps/desktop` (`@t3tools/desktop`)                                                                | Electron 44 wrapper spawning `apps/server` and hosting `apps/web`                                 |
| Mobile                              | `apps/mobile`, `apps/mobile-nitro`                                                                 | React Native / Expo and Nitro UI mobile clients                                                   |
| Marketing / Docs                    | `apps/marketing`, `apps/docs`                                                                      | Astro marketing site and documentation                                                            |
| Wire Contracts                      | `packages/contracts` (`@t3tools/contracts`)                                                        | Pure Effect Schema RPC, HTTP API, event, auth, and IPC contracts                                  |
| Client Runtime                      | `packages/client-runtime` (`@t3tools/client-runtime`)                                              | Shared connection supervisor, RPC client, auth, and reactive state sync                           |
| Shared Utils                        | `packages/shared` (`@t3tools/shared`)                                                              | ~150 subpath-exported utilities (no barrel export)                                                |
| Providers                           | `packages/provider-*` (10 packages), `packages/effect-acp`, `packages/effect-codex-app-server`     | Provider adapter boundary (`provider-core`), ACP runtime, Cursor/OpenCode/Kiro/Pi/Muse/fx drivers |
| Source Control / Trackers / Secrets | `packages/source-control-*` (11), `packages/issue-tracker-*` (2), `packages/secret-provider-*` (3) | GitHub/GitLab/Bitbucket/Azure DevOps/Forgejo, Linear/Jira, 1Password adapters                     |
| Networking & Native                 | `packages/ssh`, `packages/tailscale`, `packages/audio-cpp`, `native/resource-monitor`              | SSH/Tailscale helpers and Rust process/CPU/memory monitor (`t3-resource-monitor`)                 |
| Infra & Tooling                     | `infra/relay`, `infra/task-cache`, `oxlint-plugin-t3code`, `evals`, `scripts`                      | T3 Connect relay, remote task cache, custom lint plugin, model evals, Effect CLI scripts          |

---

## 2. Build System & Package Management

- **Toolchain (`package.json`, `pnpm-workspace.yaml`):**
  - Pinned Node `26.13.1` (`engines.node`) and `pnpm@12.14.0` (`packageManager`), orchestrated by **Vite+** (`vite-plus@1.8.0`, CLI `vp`).
  - `vp` wraps Vite (`8.3.8` / Rolldown `1.2.19`), Vitest (`5.1.1`), `oxfmt` (`0.79.0`), `oxlint` (`1.94.0`), `tsrs` (`7.1.0-beta.tsrs4`), and `tsdown` (`0.23.4`).
  - `pnpm-workspace.yaml` enforces `strictPeerDependencies: true`, centralized `catalog:`, 39 `patchedDependencies` (`patches/*.patch`), and `allowBuilds` for native addons (`esbuild`, `node-pty`, `sharp`).
- **TypeScript (`tsconfig.base.json`, `tsconfig.effect.json`):**
  - Typechecking uses `@effect/tsgo` (`effect-tsgo tsrs --noEmit`) rather than standard `tsc`.
  - Strict compiler flags: `target: ESNext`, `moduleResolution: NodeNext`, `erasableSyntaxOnly`, `verbatimModuleSyntax`, `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`.
  - `tsconfig.effect.json` enables ~85 `@effect/language-service` rules at `"error"` (including `processEnvInEffect`, `globalDate/Console/Random/Timers/Fetch`, `preferSchemaTaggedError`, `missingEffectServiceDependency`).
- **Linting & Dead Code (`vite.config.ts`, `oxlint-plugin-t3code/index.ts`, `knip.jsonc`):**
  - Custom `t3code/*` rules enforce Effect/testing/UI discipline (`no-rpc-permission-bypass`, `no-untranslated-copy`, `no-manual-memo`, `no-unreasoned-state-sync`, `no-polling-loop-in-tests`, `no-real-time-wait-in-tests`, `require-disposable-render`).
  - `@shadcn/lint` enforces UI primitive ownership (`shadcn/no-restyle`, `shadcn/no-raw-colors`).
  - `knip` (`vp run knip:check`) verifies dead exports/dependencies.

---

## 3. Server Lifecycle & Startup

- **Entrypoint chain:**
  - `apps/server/src/bin.ts` → checks `isEntrypoint`, dispatches internal helper modes (`__service-launcher`, `__process-launcher`), loads `apps/server/src/binMain.ts`.
  - `apps/server/src/binMain.ts` (`runCliCommand`) → fast-paths worker modes (`--version`, `acp-mcp-bridge`, `__cursor-sdk-worker`, `__speech-worker`, etc.), installs outbound HTTP guards (`outboundHttp.ts`), and runs `apps/server/src/binCli.ts` (`makeCli` / `runCli`).
- **Configuration (`apps/server/src/cli/config.ts`, `apps/server/src/config.ts`):**
  - `resolveServerConfig` / `EnvServerConfig`: `--mode` / `T3CODE_MODE` (`"web" | "desktop"`), `--port` / `T3CODE_PORT` (default `3773`, auto-selected in web mode), `--host` / `T3CODE_HOST`, `--lan` / `T3CODE_LAN`, `--base-dir` / `T3CODE_HOME` (default `~/.t3`), `--bootstrap-fd` / `T3CODE_BOOTSTRAP_FD` (reads `DesktopBackendBootstrap` JSON via `readBootstrapEnvelope` in `apps/server/src/bootstrap.ts`), `--dev-url`, `--no-browser`.
  - `deriveServerPaths`: `stateDir` is `<baseDir>/userdata` (or `<baseDir>/dev` when `devUrl` is set without explicit `baseDir`). Primary database is `<stateDir>/statev2.sqlite`; runtime metadata is written to `<stateDir>/server-runtime.json`.
- **Startup (`apps/server/src/cli/server.ts`, `apps/server/src/server.ts`, `apps/server/src/serverRuntimeStartup.ts`):**
  - Acquires single-owner SQLite lock (`ServerOwnership.acquireServerOwnership`), hydrates shell `PATH` (`fixPath` in `os-jank.ts`), checks `ManagedPolicy`, starts Node HTTP/WebSocket server (`NodeHttpServer.layer`), gates readiness via `makeCommandGate` / `ServerActivation`, then publishes `server-runtime.json`.
  - In `desktop` mode, races against `stopOnLauncherLoss` (`apps/server/src/launcherWatch.ts`) so the server exits if its parent launcher dies.

---

## 4. Event-Sourced Orchestration & Persistence

- **Pipeline (`apps/server/src/orchestration-v2/runtimeLayer.ts`, `docs/internals/01_architecture.md`):**
  - `Orchestrator` (`orchestration-v2/Orchestrator.ts`): serializes commands per thread/project via `KeyedLock`; pure domain decision logic with zero external I/O.
  - `EventSink` (`orchestration-v2/EventSink.ts`): atomically commits domain events (`EventStoreV2` → `persistence/OrchestrationEventStore.ts`), persisted projections (`ProjectionStoreV2`), command receipts (`CommandReceiptStoreV2`), and outbox rows (`EffectOutbox`) in one SQLite transaction, then broadcasts coalesced updates.
  - `EffectWorker` (`orchestration-v2/EffectWorker.ts`, `OrchestrationEffectExecutorV2`): claims post-commit outbox effects (`provider-turn.start`, `provider-turn.interrupt`, `provider-turn.steer`, `checkpoint.capture`, `provider-thread.rollback`, etc.) and feeds outcomes back as commands.
- **SQLite (`apps/server/src/persistence/Sqlite.ts`):**
  - Uses Node 26 built-in `node:sqlite` via `@t3tools/shared/nodeSqliteClient` with dedicated `readerWorker: true` and `writerWorker: true` worker threads.
  - Configured with `WAL`, `busy_timeout = 5000`, `foreign_keys = ON`, `auto_vacuum = INCREMENTAL`, and `checkpoint_fullfsync = ON`. Migrations run via `initializeV2Database` + `runMigrations` (`persistence/Migrations.ts`).

---

## 5. Client Runtime Architecture

Located in `packages/client-runtime` (`docs/internals/09_connection-runtime.md`):

- **Connection Management (`src/connection/`):**
  - `EnvironmentRegistry` (`registry.ts`): owns per-`EnvironmentId` scopes, route catalogs (`PrimaryConnectionTarget`, `BearerConnectionTarget`, `RelayConnectionTarget`, `SshConnectionTarget` in `model.ts`), and network status.
  - `EnvironmentSupervisor` (`supervisor.ts`): single retry owner per environment with jittered exponential backoff (`1s` → `300s`, resets after `30s` stable uptime), offline parking, and wakeup probing (`ConnectionWakeups`).
  - `ConnectionDriver` (`driver.ts`) & `ConnectionResolver` (`resolver.ts`): route racing (`connectOverRoutes`), preflight checks, and `PreparedConnection` resolution.
- **Reactive State & Commands (`src/state/`):**
  - Built on `effect/reactivity` (`Atom`, `AtomRegistry`, `AsyncResult`).
  - `createEnvironmentRpcCommand` (`src/state/runtime.ts:1119`) + `createCommandPermissions` (`src/state/commandPermissions.ts`) attach `requiredScopes`, expose `permissionAtom`, authorize pre-execution, and inject `RpcPermissionGuard` into fiber context.
  - Projection stores: `connections.ts` (`createEnvironmentCatalogAtoms`), `shell.ts` (cursor-based partial shell sync + 12h cache resume), `threads.ts` (live stream per mounted thread + bounded history paging), `orchestration.ts`, `auth.ts`.

---

## 6. RPC & WebSocket Communication

- **Contracts (`packages/contracts/src/rpc.ts`, `orchestrationV2.ts`, `environmentHttp.ts`):**
  - `WsRpcGroup` (`rpc.ts:2690`) defines all WebSocket RPC methods (`WS_METHODS`, `ORCHESTRATION_V2_WS_METHODS`) and streaming subscriptions (`stream: true`: `subscribeShell`, `subscribeThread`, `subscribeCommandOutput`, `subscribeServerConfig`, `subscribeTerminalMetadata`, etc.) with `RpcScopeAuthorization` middleware.
  - `EnvironmentHttpApi` (`environmentHttp.ts`) defines HTTP groups for metadata, auth, MCP OAuth, orchestration, pull requests, projects, voice, connect, webhooks, and peer links.
  - `baseSchemas.ts` provides branded IDs (`EnvironmentId`, `ProjectId`, `ThreadId`, `TurnId`, `RunId`) and forward-compatible schema combinators (`ForwardCompatibleOptional`, `ForwardCompatibleUnion`).
- **Server Transport (`apps/server/src/ws.ts`):**
  - Mounted at `GET /ws` with `?orchestrationProtocol=` version check (426 on mismatch), `?ackWindow=` output flow control (`withOutputWindow`), `?frameParts=` frame splitting (`splitLargeSocketFrames`), and `withSocketHeartbeat`.
  - Races live sockets against `SessionStore.awaitInvalidation` for immediate session revocation.
- **Client Transport (`packages/client-runtime/src/rpc/`):**
  - `RpcSessionFactory.make` (`session.ts`) wires `Socket.layerWebSocket`, `joinSocketFrameParts`, `withIdleOnlyClientPings` (5s interval / 15s timeout), and `RpcClient.makeProtocolSocket` (`retryTransientErrors: false` so `EnvironmentSupervisor` owns retries).

---

## 7. Authentication & Pairing Flows

- **Policies (`apps/server/src/auth/EnvironmentAuthPolicy.ts`, `packages/contracts/src/auth.ts`):**
  - `ServerAuthPolicy`: `"desktop-managed-local" | "loopback-browser" | "remote-reachable" | "unsafe-no-auth"`.
  - Loopback detection via `isRemoteReachableHost` (`auth/utils.ts`).
- **Bootstrap & Session Methods (`apps/server/src/auth/EnvironmentAuth.ts`, `SessionStore.ts`, `PairingGrantStore.ts`):**
  - Bootstrap: `desktop-bootstrap` (HMAC token via `--bootstrap-fd`), `one-time-token` (pairing grants with scope narrowing), and T3 Connect DPoP bootstrap.
  - Sessions: `browser-session-cookie` (HttpOnly, port/instance-scoped), `bearer-access-token`, and `dpop-access-token` (ES256 proof-key bound; fails closed with no bearer fallback).
  - WebSocket upgrade auth: either mints a short-lived ticket via `POST /api/auth/websocket-ticket/rpc` (browser/webview) OR sends `Authorization: Bearer ...` directly in `socketHeaders` when `RemoteEnvironmentAuthorizationOptions.directWebSocketHeaders: true` (Node.js clients).
- **CSRF, Origin & Scopes:**
  - `isBrowserOriginAllowed` (`EnvironmentAuth.ts:800`) validates `Origin` / `Sec-Fetch-Site` for cookie auth; `httpCors.ts` excludes `/mcp` from browser origins.
  - 18 `AuthEnvironmentScope` values enforced server-side by `RpcAuthorization` (`apps/server/src/auth/RpcAuthorization.ts`) and mirrored client-side by `CLIENT_GUARDED_RPC_SCOPES` (`packages/contracts/src/clientRpcPermissions.ts:21`).
  - `ReusableDevAuth` (`apps/server/src/auth/ReusableDevAuth.ts`): `T3CODE_DEV_AUTH_TOKEN` active only in web dev mode (`mode === "web" && devUrl !== undefined`).

---

## 8. Provider Adapters, Agent Lifecycle & Session Persistence

- **Adapter Contract (`packages/provider-core/src/server/ProviderAdapter.ts`):**
  - `ProviderAdapterV2` defines `openSession`, `ensureThread`, `sendTurn`, `steerTurn`, `interruptTurn`, `respondToRuntimeRequest`, `readThreadSnapshot`, `rollbackThread`, `forkThread`, emitting canonical `ProviderAdapterV2Event`.
  - Providers access host services solely through `ProviderHost` (`apps/server/src/provider/ProviderHostLive.ts`).
- **Built-in Drivers (`apps/server/src/provider/builtInDrivers.ts`):**
  - Server-hosted: `CodexDriver`, `ClaudeDriver`, `AntigravityDriver` (`apps/server/src/provider/Drivers/`).
  - Workspace packages: `provider-acp`, `provider-acp-registry` (strict ACP, also backs `Replay (dev)` via `apps/server/scripts/dev-replay-agent.ts`), `provider-cursor` (isolated `__cursor-sdk-worker`), `provider-opencode`, `provider-pi`, `provider-kiro`, `provider-muse`, `provider-fx`.
- **Lifecycle & Recovery:**
  - `ProviderSessionManager` (`orchestration-v2/ProviderSessionManager.ts`) manages session scopes, idle timeouts (`2m` default / `30m` non-resumable / `4h` max pin), and MCP session injection (`McpSessionRegistry`).
  - `ProviderSessionRuntimeRepository` (`persistence/ProviderSessionRuntime.ts`) persists `resumeCursor` and runtime state in SQLite; `ProviderRuntimeRecoveryService` reconciles orphaned runs and outbox effects on startup.

---

## 9. Git & Worktree Management

- **VCS Core (`apps/server/src/vcs/`):**
  - `VcsDriver` / `GitVcsDriver` (`GitVcsDriver.ts`, `GitVcsDriverCore.ts`) spawns `git` via `VcsProcess`.
  - Turn checkpoints are stored as hidden refs under `refs/t3/orchestration-v2/checkpoints` via `CheckpointStore` (`checkpointing/CheckpointStore.ts`).
  - `GitVcsDriver.RepositoryHooks` disables Git hooks (`core.hooksPath=/dev/null`) for non-Full-access agents unless approved via MCP elicitation.
- **High-Level Workflows (`apps/server/src/git/`, `apps/server/src/workspace/`):**
  - `GitManager` & `GitWorkflowService`: status, stacked commit/push/PR actions (`runStackedAction`), PR worktree materialization, setup script execution (`ProjectSetupScriptRunner`).
  - `worktreesDirectory.ts` enforces managed worktree bounds (`<baseDir>/worktrees`); `workspace/TaskFolders.ts` gates `t3.json` layout commands behind human `terminal:operate` approval (`LayoutCommandApprovals`).

---

## 10. Terminal Management

- **Server PTY (`apps/server/src/terminal/`):**
  - `NodePtyAdapter.ts` wraps `node-pty` (loaded via `createRequire` for SEA compatibility, repairs POSIX `spawn-helper` permissions, handles Windows `ready_datapipe` deferred PID).
  - `TerminalManager` (`Manager.ts`) tracks per-thread PTYs with workspace leases, bounded log persistence (5k lines / 8MB), `OutputProtocol.ts` streaming, and subprocess/port scanning via `NativeTelemetryClient` / `t3-resource-monitor`.
- **Web Renderer (`apps/web/src/terminal/ghostty/`):**
  - Uses `libghostty-vt` WASM + Canvas 2D (`ghostty-write-pty.wasm`), not `xterm.js`.

---

## 11. React Frontend Architecture (`apps/web`)

- **Stack:** React `19.3.0` with React Compiler (`react({ compiler: true })` in `apps/web/vite.config.ts:435`), TanStack Router (`@tanstack/react-router` with auto code-splitting; `createHashHistory()` in Electron vs `createBrowserHistory()` in browser in `apps/web/src/appInit.tsx:269`), Tailwind CSS v4 + Base UI (`apps/web/src/components/ui`, 61 primitives), `gt-react` i18n, and `@pierre/diffs` (`DiffPanel.tsx`, `components/diffs/*`).
- **State:** Effect Reactivity atoms (`@effect/atom-react` + `AtomRegistry.make()` in `apps/web/src/rpc/atomRegistry.ts`) for server/domain state, paired with Zustand (42 files) for local UI state (`uiStateStore.ts`, `composerDraftStore.ts`, `diffPanelStore.ts`, etc.).
- **Target Resolution (`apps/web/src/environments/primary/target.ts`):** Checks `window.desktopBridge?.getLocalEnvironmentBootstraps()`, then `VITE_HTTP_URL`/`VITE_WS_URL`, then `window.location.origin`.

---

## 12. Electron-Specific Dependencies & Platform Abstraction Boundaries

- **Electron Shell (`apps/desktop`):**
  - Electron `44.10.1` main process wired with Effect (`apps/desktop/src/main.ts`), registers `t3code://` and `t3code-dev://` schemes (`ElectronProtocol.ts`), exposes `window.desktopBridge` (`packages/contracts/src/ipc.ts:1126-1273`) via `preload.ts`.
  - Spawns `apps/server/dist/bin.mjs --bootstrap-fd 3` using `ELECTRON_RUN_AS_NODE=1` (`DesktopBackendConfiguration.ts:568-587`) and exchanges HMAC bootstrap secrets for bearer tokens (`DesktopLocalEnvironmentAuth.ts`).
- **Electron Footprint in `apps/web`:**
  - `isElectron` (`apps/web/src/env.ts`) is referenced in **50** non-test files; `window.desktopBridge` in **77** non-test files.
  - However, core orchestration UI is remarkably clean: `components/chat/*` (409 files) has only **4** Electron references; `components/diffs/*` has **0**; `components/ui/*` (61 files) has **0**.
- **Electron Footprint in `apps/server`:**
  - Localized to `AsarSafeFileSystem.ts`, `bootstrap.ts` (`--bootstrap-fd`), `DesktopTelemetryReceiver.ts`, `DesktopAppUpdate.ts`, `DesktopBrowserChannel.ts`, `launcherWatch.ts`, and `DESKTOP_RENDERER_ORIGINS`. All are optional/inactive in standard web/headless mode.
- **Platform Abstractions in `packages/client-runtime`:**
  - Core runtime is fully decoupled from browser globals via Effect `Context.Service` interfaces (`HttpClient`, `Socket.WebSocketConstructor`, `Persistence.*`, `ConnectionCredentialStore`, `Connectivity`, `ConnectionWakeups`, `PlatformConnectionSource`, `ClientCapabilities`).
  - Browser-only subpaths (`src/device/stream.ts`, `src/device/duoViewer.ts`, `src/preview/serverBrowserStream.ts`) are isolated and do not need to be imported in a Node.js Extension Host.
- **Platform Abstractions in `apps/web`:**
  - `apps/web/src/localApi.ts` abstracts dialogs, external links, context menus, and client settings persistence.
  - Remaining browser assumptions: `window.location` (33 files), `localStorage` (35 files, mostly wrapped in `useLocalStorage.ts` with fallback), `IndexedDB` (4 files: `connection/storage.ts`, `cloud/dpop.ts`, `browserHistoryStore.ts`, `assets/projectFaviconCache.ts`), and `window.open` (10 files).

---

## 13. Testing Infrastructure

- Configured in root `vite.config.ts` and documented in `docs/internals/15_testing.md`.
- Dynamic Vitest workspace scoping (`TEST_CONFIG_PACKAGES`) runs only owning package configs for passed files; global setup files (`longTempDir.ts`, `providerEnv.ts`, `gitEnv.ts`) isolate env/temp dirs.
- Uses `@effect/vitest` (`it.effect` + `TestClock`, `OrchestrationEffectWorkerV2.drain`) for deterministic server/runtime tests, `@vitest/browser` (real Chromium, `await using screen = await render(...)`) for `*.browser.test.{ts,tsx}`, and `scripts/scenarios/*.e2e.ts` with `Replay (dev)` for full-app E2E scenarios.

---

## 14. License & Trademark Obligations

- `LICENSE`: MIT License (`Copyright (c) 2026 T3 Tools Inc.`) — applies strictly to source code.
- `TRADEMARK.md`: Explicitly reserves `T3 Code`, `T3 Connect`, `T3 Tools`, `T3Wordmark`, `assets/`, `t3.codes`, `app.t3.codes`, and official store listings. Forks must use independent branding and prominently disclose unofficial status.
- `third-party-licenses/` & `third-party-licenses.config.json`: SPDX v3.28.0 templates + 20 custom notices synced via `vp run licenses:sync`.
