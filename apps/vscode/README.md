# VS3 Code

> **Unofficial Fork Notice:** VS3 Code is an unofficial, independent open-source Visual Studio Code extension fork based on the MIT-licensed source code of **T3 Code** (`pingdotgg/t3code`). It is not affiliated with, endorsed by, sponsored by, or maintained by T3 Tools, Inc.

## Overview

`apps/vscode` implements **M1 Core Runtime + M1.1 Hardening + M2 Native Sidebar & Workspace Synchronization** for local desktop VS Code (verified on macOS ARM64 with both **VS Code `1.96.0`** and **VS Code `1.148.0`**):

- **Lease-Supervised Multi-Window Server (`ServerManager` + `server-supervisor.cjs`):** Out-of-process `apps/server` on Node.js `>=26`, loopback-only `127.0.0.1`, `--bootstrap-fd 3`, HMAC-SHA256 readiness proof, isolated state directory (never `~/.t3/userdata`), `T3CODE_TELEMETRY_ENABLED=0`, safe owner-window handoff, and automatic final-client shutdown.
- **Native VS Code Activity Bar & Views:** Original monochrome VS3 Code Activity Bar icon (`media/vs3code-activitybar.svg`) with **Environments**, **Threads**, and **Checkpoints** `TreeDataProvider`s backed by a single shared `@t3tools/client-runtime` WebSocket subscription (`SubscriptionCoordinator` + coalesced `ViewStateStore`).
- **Deterministic Workspace Synchronization (`WorkspaceSync`):** Canonical `realpathSync` association for single-folder, multi-root, and symlinked workspaces without silent server project deletion.
- **Workspace Trust & Secret Hygiene (`TrustGuard` + `SecretStorageAdapter` + `SecretRedactor`):** All 21 commands enforce Restricted Mode, virtual workspace denial, and secret redaction.

## Prerequisites (macOS ARM64)

- **Visual Studio Code** `>= 1.96.0` (verified on `1.96.0` and `1.148.0` ARM64).
- **Vite+ (`vp`)** with Node.js `26.13.1`.
- Built T3 Code server bundle (`apps/server/dist/bin.mjs`).

## Development & Test Commands

```sh
# 1. Install workspace dependencies
vp i

# 2. Build upstream server entrypoint
vp run --filter t3 build:bundle

# 3. Typecheck, build, and lint VS3 Code extension
vp run --filter vs3-code typecheck
vp run --filter vs3-code build
vp lint apps/vscode/src apps/vscode/test

# 4. Run unit, M1.1 hardening, scalability, and real-process integration tests
vp test run apps/vscode/test/unit/ apps/vscode/test/integration/

# 5. Run real VS Code Extension Host E2E (local VS Code 1.148.0)
vp run --filter vs3-code test:extension-host

# 6. Run real VS Code Extension Host E2E on declared minimum (VS Code 1.96.0)
VS3CODE_VSCODE_EXECUTABLE="$PWD/apps/vscode/.vscode-test/vscode-darwin-arm64-1.96.0/Visual Studio Code.app/Contents/MacOS/Electron" \
  vp run --filter vs3-code test:extension-host
```

## Manual Launch & Testing Instructions (macOS ARM64)

1. Build `t3` and `vs3-code`: `vp run --filter t3 build && vp run --filter vs3-code build`.
2. Open the repository in VS Code → **Run and Debug** (`Cmd+Shift+D`) → **`VS3 Code: Launch Extension Development Host`** (`.vscode/launch.json`).
3. Click the **VS3 Code** icon in the Activity Bar to open the **Environments**, **Threads**, and **Checkpoints** views.
4. **Trusted workspace workflow:**
   - Click **Start Managed Server** (or run `VS3 Code: Start Server`) → watch status transition `Starting` → `Connecting` → `Authenticated` → `Ready`.
   - Click **Register Current Workspace as Project** in the Environments view title bar → verify `Active Workspace` badge appears on the project.
   - Click **Create Thread** (`+`) in Threads → verify thread appears reactively without manual refresh.
   - Use inline context actions to **Rename**, **Archive**, **Restore**, or **Open Thread Details (Read-Only)**.
   - Disconnect (`VS3 Code: Disconnect Environment`) → verify views show stale/disconnected state; reconnect → verify snapshot reconciliation restores live state.
   - Stop (`VS3 Code: Stop Server`) → verify clean shutdown.
5. **Restricted Mode workflow:** Open a new folder in Restricted Mode → verify Activity Bar welcome view shows Restricted Mode notice, status bar shows `Restricted`, and `Start Server` / write commands are denied.

## License

MIT License. Preserves original `Copyright (c) 2026 T3 Tools Inc.` notice in repository root `LICENSE` and third-party notices in `third-party-licenses/`.

## M3 agent workspace preview

Build the managed server and the extension from the repository root using the existing Node 26 Vite+ toolchain.

```sh
vp run --filter t3 build:bundle
cd apps/vscode
vp run build
```

Open a trusted local folder in the Extension Development Host. In the **VS3 Code** Activity Bar, select **Open Agent Workspace**. On a new state directory, use **Register Current Workspace as Project** in **Environments**. Open an existing thread from **Threads**, or use the upstream sidebar and composer in the editor tab. The **Open Agent Thread to the Side** action opens a panel pinned to one thread.

The extension loads its own assets from `webview-dist/`. The managed server runs independently of the editor. Its isolated state and credentials are owned by the Extension Host. For Replay-based verification with a temporary VS Code profile, local Git repository and managed server state:

```sh
vp exec node test/extension-host/workbench.mjs
VS3CODE_E2E_NEW_THREAD=1 vp exec node test/extension-host/workbench.mjs
VS3CODE_E2E_MODE=restricted vp exec node test/extension-host/workbench.mjs
```

Set `VS3CODE_VSCODE_EXECUTABLE` to an alternate local VS Code executable. Set `VS3CODE_EVIDENCE_DIR` to retain screenshots in a specific directory. The trusted fixture disables the two upstream default providers and verifies the visible Replay model before sending. The Restricted Mode fixture leaves Workspace Trust enabled.

The M3 preview scopes server conversations to registered projects of the current local workspace. M4 adds deep native IDE integration:

- **File Navigation:** Upstream file links and changed-file actions route to `FileNavigationService` (`WorkspacePathGuard` + `WorktreeResolver`) to open files and line/column ranges in VS Code.
- **Editor Context:** `Add Current File to Context`, `Add Selection to Context`, `Add Selected Files to Context`, and `Ask Agent About Selection` attach bounded context to the upstream composer without auto-sending.
- **Native Diff & Checkpoints:** `Compare Checkpoint Changes`, `Compare Checkpoint with Working Tree` (`vs3-checkpoint:` read-only provider + `vscode.diff`), and `Restore Checkpoint...` (modal preview + precondition checks + authoritative `checkpoint.rollback`).
- **Terminal & Git/Worktrees:** `Open Agent Terminal` (`vscode.Pseudoterminal` over `terminalOpen`/`terminalAttach`), `Terminate Agent Terminal`, passive `vscode.git` status refresh, and `Open Thread Worktree in New Window`.

See [M4 Implementation Report](../../docs/vs3-code/M4_IMPLEMENTATION_REPORT.md) and [M4 Test Evidence](../../docs/vs3-code/M4_TEST_EVIDENCE.md).
