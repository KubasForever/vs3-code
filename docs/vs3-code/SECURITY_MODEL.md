# VS3 Code — Security Model

## 1. Security Invariants (Non-Negotiable)

VS3 Code inherits and strictly preserves T3 Code's security boundaries (`SECURITY.md`, `docs/internals/04_environment-auth.md`):

1. **No Weakening of Server Auth Policies:** `EnvironmentAuthPolicy` (`apps/server/src/auth/EnvironmentAuthPolicy.ts`) remains authoritative. Local managed servers bind strictly to loopback (`127.0.0.1` / `::1`) and require authenticated bootstrap (`desktop-bootstrap` or `one-time-token`); `unsafe-no-auth` is never used in production.
2. **Server-Authoritative Scope Enforcement:** All 18 `AuthEnvironmentScope` permissions (`packages/contracts/src/auth.ts`, `packages/contracts/src/clientRpcPermissions.ts`, `apps/server/src/auth/RpcAuthorization.ts`) remain enforced server-side on every WS RPC and HTTP route, mirrored client-side via `createEnvironmentRpcCommand` + `permissionAtom`.
3. **Zero Credential Extraction & Zero Provider Impersonation:** VS3 Code never extracts third-party IDE/CLI tokens, never bypasses provider subscription or rate limits, and never impersonates official T3 Code or provider clients.
4. **Fail-Closed DPoP & Token Hygiene:** DPoP-bound tokens (`dpop-access-token`) never downgrade to bearer tokens; MCP OAuth (`mcp-client` audience) remains blocked from non-`/mcp` routes; `T3CODE_DEV_AUTH_TOKEN` remains disabled outside web dev mode (`apps/server/src/auth/ReusableDevAuth.ts`).
5. **Preserved Repository & Execution Approvals:**
   - `GitVcsDriver.RepositoryHooks` (`apps/server/src/vcs/GitVcsDriver.ts`) continues disabling Git hooks (`core.hooksPath=/dev/null`) for non-Full-access agents unless explicitly approved.
   - `workspace/TaskFolders.ts` (`LayoutCommandApprovals`) continues gating `t3.json` worktree layout commands behind explicit human `terminal:operate` approval.

---

## 2. VS Code Trust Boundaries

```text
┌─────────────────────────────────────────────────────────────────────────┐
│ Untrusted / Restricted Surface: VS Code Webview (React UI)              │
│ - Strict CSP (default-src 'none', nonce scripts, connect-src 'none')    │
│ - ZERO access to bearer/DPoP tokens, SecretStorage, or Node APIs        │
│ - Communicates ONLY via typed postMessage protocol (bridge/protocol.ts) │
└───────────────────────────────┬─────────────────────────────────────────┘
                                │ Typed postMessage (Effect Schema validated)
┌───────────────────────────────▼─────────────────────────────────────────┐
│ Trusted Control Plane: VS Code Extension Host (Node.js)                 │
│ - Enforces vscode.workspace.isTrusted (TrustGuard.ts)                   │
│ - Stores bearer/DPoP credentials in vscode.SecretStorage (OS Keychain)  │
│ - Runs @t3tools/client-runtime over loopback/TLS WS + Authorization hdr │
│ - Spawns local apps/server with isolated --base-dir + --bootstrap-fd 3  │
└───────────────────────────────┬─────────────────────────────────────────┘
                                │ Loopback WS/HTTP (Bearer/DPoP) or fd 3
┌───────────────────────────────▼─────────────────────────────────────────┐
│ Authoritative Execution Plane: apps/server (Child Process, Node 26+)    │
│ - Owns SQLite statev2.sqlite in isolated VS3 Code data dir              │
│ - Enforces RpcAuthorization, WorkspaceLease, ProviderHost, Git hooks    │
│ - Never touches live ~/.t3/userdata                                     │
└─────────────────────────────────────────────────────────────────────────┘
```

### 2.1 Extension Host vs. Webview Isolation

- **No Tokens in Webviews:** Bearer tokens, pairing codes, and DPoP signing keys never cross into webview memory, `localStorage`, or DOM attributes.
- **Schema-Validated Bridge:** Every `WebviewToHost` message is decoded with Effect Schema (`apps/vscode/src/bridge/protocol.ts`) and authorized against `TrustGuard` + `CLIENT_GUARDED_RPC_SCOPES` before forwarding to `@t3tools/client-runtime`.
- **Strict Content Security Policy (CSP):**
  ```http
  default-src 'none';
  style-src ${webview.cspSource} 'unsafe-inline';
  script-src 'nonce-${nonce}';
  img-src ${webview.cspSource} https: data:;
  font-src ${webview.cspSource};
  connect-src 'none';
  frame-src 'none';
  ```
  Each webview render generates a fresh cryptographic nonce via `crypto.randomBytes(16).toString("base64")`.

### 2.2 Workspace Trust (`vscode.workspace.isTrusted`)

Declare `"capabilities": { "untrustedWorkspaces": { "supported": "limited" } }` in `apps/vscode/package.json`:

- **When untrusted:**
  - Do NOT auto-start a local managed server for the workspace.
  - Do NOT execute `t3.json` project setup scripts, layout commands, or agent turns.
  - Block write-scoped RPCs (`orchestration:operate`, `terminal:operate`, `filesystem:write`, `source-control:write`, `providers:manage`) in `TrustGuard.ts`.
  - Allow read-only inspection of already-connected remote environments only if explicitly initiated by the user.
- **On `vscode.workspace.onDidGrantWorkspaceTrust`:** Unlock managed server startup and interactive orchestration seamlessly.

### 2.3 Credential & State Isolation

- **Credentials (`SecretCredentialStore.ts`):** Uses `ExtensionContext.secrets` (`vscode.SecretStorage`), never plaintext JSON in `globalState` or workspace `.vscode/` files.
- **Bootstrap Handshake:** When spawning a managed local server, pass the ephemeral bootstrap secret over an inherited file descriptor (`--bootstrap-fd 3`, mirroring `DesktopBackendConfiguration.ts`) or stdin pipe — **never** on `argv` (which is visible via `ps`).
- **State Directory Isolation:** Managed servers default to VS3 Code's isolated directory (`ExtensionContext.globalStorageUri` or `~/.vs3-code`), preventing accidental contention or corruption of an official T3 Code Desktop database at `~/.t3/userdata/statev2.sqlite`.
- **Telemetry Off by Default:** Spawn managed servers with `T3CODE_TELEMETRY_ENABLED=0` and `T3CODE_OTEL_SDK_DISABLED=1` so no telemetry is sent to `https://ingest.t3.codes`.

- **Local vs. Remote Extension Hosts (SSH / WSL / Dev Containers):**
  - Setting `"extensionKind": ["workspace"]` ensures the Extension Host executes on the remote machine where the repository and local loopback server live.
  - Loopback traffic stays on the remote host's `127.0.0.1` without opening LAN ports; VS Code's own encrypted remote channel carries webview `postMessage` frames to the local UI.
  - Connecting to an external remote server requires TLS (`https://` / `wss://`) or an encrypted tunnel (SSH / Tailscale), preserving `EnvironmentRegistry`'s HTTPS/loopback checks (`packages/client-runtime/src/connection/registry.ts:993`).

---

## 3. M1 Implemented Security Controls & Verification Summary

- **`ServerPathGuard.ts`:** Canonicalizes (`realpathSync`) configured `stateDir` and throws `UnsafeStateDirectoryError` if it overlaps `~/.t3` or `~/.t3/userdata` (including via symlinks).
- **`ServerManager.ts` + `MultiWindowCoordinator.ts`:** Passes `DesktopBackendBootstrap` over inherited `--bootstrap-fd 3` (never `argv` or `env`), strips `T3CODE_DEV_AUTH_TOKEN`/`T3CODE_TOKEN`/`T3CODE_SECRET`, forces `T3CODE_TELEMETRY_ENABLED=0` and `T3CODE_OTEL_SDK_DISABLED=1`, and requires cryptographic HMAC-SHA256 readiness proof (`/.well-known/t3/desktop-readiness`) before attaching to any shared server PID.
- **`SecretStorageAdapter.ts` + `Redactor.ts`:** Stores all server secrets and bearer/DPoP credentials solely in `vscode.SecretStorage`; registers every secret in `SecretRedactor` so `OutputLogger` redacts them before writing to the `VS3 Code` OutputChannel.
- **`TrustGuard.ts`:** Blocks managed server startup, workspace writes, and privileged RPCs (`clientRpcRequiredScopes`) in Restricted Mode, virtual workspaces, and empty windows; handles `onDidGrantWorkspaceTrust` transitions safely.
- **Verified Rejections (Integration Tests):** Missing credentials (`401` on WS, `authenticated: false` on `/api/auth/session`), invalid bootstrap/bearer tokens (`401`), narrowed read-only scope (`["orchestration:read"]`) attempting `server.updateSettings`, and protocol mismatch (`426` on `?orchestrationProtocol=999`).

---

## 4. M1.1 & M2 Security Controls Added

- **Lease-Supervised Shared Server (`server-supervisor.cjs`):** Zero network shutdown RPC; supervisor only terminates its own direct child `apps/server` when all verified client leases expire/exit. Corrupted/forged PID or lock files fail HMAC readiness proof and never grant ownership or signal unrelated processes.
- **M2 Native Command Guards (`commands/index.ts`):** All 21 commands validate arguments, verify ready/non-stale state, enforce `TrustGuard` at the execution boundary (not just via `when` context keys), serialize concurrent mutations (`runExclusive`), require modal confirmation for `cancelActiveTurn` and `archiveThread`, and never expose secrets in tree labels, tooltips, or read-only detail documents.
- **Workspace Sync Boundaries (`WorkspaceSync.ts`):** Untrusted and virtual workspaces never associate or register projects; removing a workspace folder never deletes server projects.

## M3 agent panel

The VS Code panel runs the upstream client over a local message transport. `AgentPanel.ts` controls resource roots and CSP. `protocol.ts` validates the envelope. `rpcPolicy.ts` and `rpcSession.ts` restrict the upstream contracts and scope projects, threads, and mutation types. Conversation panels receive the granted orchestration read and operate scopes. The trusted local Settings editor can also use its granted settings and provider scopes, through a method-specific allowlist. The managed server independently authorizes the authenticated RPC session. The renderer receives provider display metadata and enablement for the model picker. Provider environment values, credentials, server credential stores, and endpoint secrets stay in the host. The owner-facing provider route exposes the non-secret Antigravity setup fields needed by its editor.

The [bridge architecture](WEBVIEW_BRIDGE_ARCHITECTURE.md) documents per-panel lifecycle and scope. The [test evidence](M3_TEST_EVIDENCE.md) distinguishes exercised checks from gates that require further proof.

Project settings writes are restricted to the active managed environment and to projects associated with the current workspace. The host checks both the incoming and forwarded mutation scopes. It preserves withheld override fields when saving or resetting a project and projects only reviewed fields and provider enablement metadata. Project creation remains a native host action. The Settings bridge excludes project deletion, workspace root changes, and writes of arbitrary favicon paths.

## Alpha 7 discovery and native thread defaults

The extension intersects server-side history searches with associated project IDs and filters returned matches and thread summaries. An editor panel pinned to a single thread can search only that thread. Workspace file suggestions require a canonical associated root, and the response is filtered through the same path guard. Thread lifecycle commands remain scoped by target and the original server permission checks. The native thread command selects from the managed server's provider catalog and applies scoped project defaults after checking Workspace Trust and association.

## Alpha 8 scoped checkout

The panel may call `vcs.switchRef` only for a `cwd` that resolves inside a workspace folder associated with the window, and only when the authenticated session was already granted `source-control:write` by the managed server. `panelScopes` offers that scope from the session's own permission list, so a narrower session is still denied; no scope is synthesised and no other VCS mutation was opened. The checks run on the forwarded call, not in the renderer.
