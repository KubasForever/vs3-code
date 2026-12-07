# VS3 Code (M1 — Extension Core & Server Runtime)

> **Unofficial Fork Notice:** VS3 Code is an unofficial, independent open-source Visual Studio Code extension fork based on the MIT-licensed source code of **T3 Code** (`pingdotgg/t3code`). It is not affiliated with, endorsed by, sponsored by, or maintained by T3 Tools, Inc.

## Overview

`apps/vscode` implements the **M1 Extension Core & Server Runtime** for VS3 Code on local desktop VS Code (prioritizing macOS ARM64):

- **Out-of-process managed server (`ServerManager`):** Spawns `apps/server/dist/bin.mjs` via a validated Node.js `>=26` runtime using `--mode desktop`, loopback-only `127.0.0.1`, isolated `--base-dir` (never `~/.t3/userdata`), `T3CODE_TELEMETRY_ENABLED=0`, and `--bootstrap-fd 3` JSON bootstrap with HMAC-SHA256 readiness proof.
- **Multi-window coordination (`MultiWindowCoordinator`):** Supports `"shared"` mode (atomic lock + cryptographic HMAC readiness verification before attaching; never trusts raw PID files) and `"isolated"` mode (dedicated per-window state directory).
- **Client Runtime (`VsCodeClientRuntime`):** Runs `@t3tools/client-runtime` directly inside the VS Code Extension Host (Node.js) using `ws` (`directWebSocketHeaders: true`), `@effect/platform-node/NodeHttpClient`, and `vscode.SecretStorage`.
- **Workspace Trust (`TrustGuard`):** Enforces Restricted Mode (`capabilities.untrustedWorkspaces.supported: "limited"`), virtual workspace rejection, and RPC scope gating at the execution boundary.
- **Native VS Code Surface:** 6 Command Palette commands, a sanitized `OutputChannel` (`SecretRedactor`), and a 10-state Status Bar indicator.

## Prerequisites (macOS ARM64)

- **Visual Studio Code** `>= 1.96.0` (verified on VS Code `1.148.0` ARM64).
- **Vite+ (`vp`)** with Node.js `26.13.1` (`vp --version`).
- Built T3 Code server bundle (`apps/server/dist/bin.mjs`).

## Development & Build Commands

From the repository root:

```sh
# 1. Install workspace dependencies
vp i

# 2. Build the upstream server entrypoint (required before launching extension)
vp run --filter t3 build

# 3. Typecheck and build the VS Code extension
vp run --filter vs3-code typecheck
vp run --filter vs3-code build

# 4. Run unit and real-process integration tests
vp test run apps/vscode/test/unit/ apps/vscode/test/integration/

# 5. Run real VS Code Extension Host E2E tests
vp run --filter vs3-code test:extension-host

# 6. Lint the extension workspace
vp lint apps/vscode/src apps/vscode/test
```

## Launching in Extension Development Host (Manual Testing)

1. Open the repository root in Visual Studio Code.
2. Ensure `apps/server/dist/bin.mjs` and `apps/vscode/dist/extension.cjs` are built (`vp run --filter t3 build && vp run --filter vs3-code build`).
3. Open **Run and Debug** (`Cmd+Shift+D`) and launch **`VS3 Code: Launch Extension Development Host`** (defined in `.vscode/launch.json`).
4. In the Extension Development Host window:
   - **Trusted workspace test:** Open a trusted local folder, observe `VS3 Code: Stopped` in the status bar, then run:
     - `VS3 Code: Start Server` → observe `Starting` → `Connecting` → `Authenticated` → `Ready`.
     - `VS3 Code: Show Server Status` → verify loopback `127.0.0.1:<port>` and `environmentId`.
     - `VS3 Code: Run Connection Test` → verify authenticated RPC config & probe pass.
     - `VS3 Code: Show Diagnostics` → inspect sanitized `VS3 Code` OutputChannel (zero secrets).
     - `VS3 Code: Restart Server` → verify clean restart with new PID.
     - `VS3 Code: Stop Server` → verify status returns to `Stopped` and server process terminates.
   - **Restricted Mode test:** Open a new folder in **Restricted Mode** (untrusted), observe `VS3 Code: Restricted` in the status bar, and verify `VS3 Code: Start Server` is blocked with a Restricted Mode error.

## Configuration Settings

| Setting                     | Default    | Description                                                                                           |
| --------------------------- | ---------- | ----------------------------------------------------------------------------------------------------- |
| `vs3code.nodePath`          | `""`       | Explicit Node.js `>=26` path override (auto-discovers Vite+ / `PATH` when empty).                     |
| `vs3code.serverEntryPath`   | `""`       | Explicit `apps/server/dist/bin.mjs` path override.                                                    |
| `vs3code.stateDir`          | `""`       | Isolated VS3 Code state directory (defaults to `globalStorageUri/server-home`; `~/.t3` is forbidden). |
| `vs3code.autoStart`         | `false`    | Auto-start managed server on activation in a trusted local workspace.                                 |
| `vs3code.multiWindowMode`   | `"shared"` | `"shared"` (HMAC-verified shared server) or `"isolated"` (per-window state dir).                      |
| `vs3code.startupTimeoutMs`  | `20000`    | Bounded server startup timeout (ms).                                                                  |
| `vs3code.shutdownTimeoutMs` | `5000`     | Bounded graceful shutdown timeout before `SIGKILL` (ms).                                              |
| `vs3code.maxRestarts`       | `3`        | Bounded automatic restart attempts after unexpected server exit.                                      |

## License

MIT License. Preserves original `Copyright (c) 2026 T3 Tools Inc.` notice in repository root `LICENSE` and third-party license notices in `third-party-licenses/`.
