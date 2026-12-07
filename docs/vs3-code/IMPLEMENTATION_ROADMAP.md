# VS3 Code — Implementation Roadmap

## Overview

Milestones are sequential, incremental, and designed to validate architectural assumptions early with real VS Code extension host + `apps/server` integration while keeping upstream merges clean.

---

## M0 — Foundation & Architecture Discovery _(Current — Complete)_

- **Goal:** Audit upstream architecture, validate baseline build/test/dev health, analyze VS Code feasibility, define extension architecture, security model, branding inventory, and roadmap.
- **Deliverables:** 8 documents under `docs/vs3-code/`.
- **Acceptance Criteria:**
  - Upstream remote (`pingdotgg/t3code`) configured and fetched.
  - Baseline `vp i`, core typechecks, unit tests, `i18n:check`, and isolated dev server startup verified with zero fabricated results.
  - All blockers documented with evidence-backed solutions.

---

## M1 — Extension Skeleton, Managed Server & Authenticated RPC Bridge _(Complete)_

- **Goal:** Create `apps/vscode/` workspace package, spawn/attach to an isolated `apps/server` process, and connect `@t3tools/client-runtime` from the VS Code Extension Host.
- **Delivered in M1:**
  - `apps/vscode/` (`vs3-code`) workspace with `package.json`, `tsconfig.json`, `vite.config.ts` (`vp pack` CJS build), `.vscode/launch.json`, and `apps/vscode/README.md`.
  - `ServerManager`, `NodeRuntimeDiscovery`, `ServerPathGuard`, `PortAllocator`, and `MultiWindowCoordinator` (`shared` HMAC-verified + `isolated` modes) spawning `apps/server/dist/bin.mjs` via `--bootstrap-fd 3` with isolated state dir and `T3CODE_TELEMETRY_ENABLED=0`.
  - `SecretStorageAdapter` (`vscode.SecretStorage` → `ConnectionCredentialStore` / `RemoteDpopAccessTokenStore`), `ServerAuthClient` (`bootstrapRemoteBearerSession` + HMAC readiness proof), `SecretRedactor`, `OutputLogger`, and `TrustGuard`.
  - `VsCodeClientRuntime` composing `@t3tools/client-runtime` (`Connection.layerWithOptions({ directWebSocketHeaders: true })`) with `ws` and `@effect/platform-node/NodeHttpClient`.
  - 6 Command Palette commands (`startServer`, `stopServer`, `restartServer`, `showServerStatus`, `showDiagnostics`, `runConnectionTest`) + 10-state `StatusBarController`.
- **Verified Acceptance Criteria:**
  - Activated inside real VS Code `1.148.0` Extension Host (macOS ARM64, Electron Node `24.22.1`) spawning out-of-process `apps/server` on Node `26.13.1`.
  - Executed real deterministic `devReplay` (`multi-turn`) session with 21 streamed orchestration events, terminal `completed` status, disconnect/reconnect persistence readback, zero leaked secrets, and clean PID teardown.
  - Zero upstream source modifications; all unit, integration, Extension Host, lint, typecheck, and upstream regression checks passed. See [`M1_IMPLEMENTATION_REPORT.md`](./M1_IMPLEMENTATION_REPORT.md) and [`M1_TEST_EVIDENCE.md`](./M1_TEST_EVIDENCE.md).

---

## M2 — Native Sidebar Views & Workspace Synchronization

- **Goal:** Provide native VS Code navigation over environments, projects, worktrees, and threads without requiring a webview.
- **Key Deliverables:**
  - Activity Bar container (`vs3code`) with original VS3 Code SVG icon (`apps/vscode/media/`).
  - `EnvironmentsTree.ts`, `ThreadsTree.ts`, and `CheckpointsTree.ts` (`TreeDataProvider`s backed by `@t3tools/client-runtime` shell atoms).
  - `WorkspaceSync.ts` mapping `vscode.workspace.workspaceFolders` to server `ProjectId`s and offering worktree open actions.
  - Command Palette actions: Create Thread, Interrupt Active Run, Open Thread Worktree, Pair Remote Environment.
- **Acceptance Criteria:**
  - Opening a workspace folder automatically resolves/displays its threads in the VS Code Activity Bar.
  - Creating or updating a thread on the server updates `ThreadsTree` in real time (< 500 ms) via `subscribeShell`.
  - Pairing a remote server stores credentials in `vscode.SecretStorage` and displays it in `EnvironmentsTree`.

---

## M3 — Agent Chat Webview & Streaming Orchestration

- **Goal:** Deliver the full interactive multi-agent conversation, streaming tool timeline, and composer inside VS Code webviews.
- **Key Deliverables:**
  - Typed `postMessage` bridge (`src/bridge/protocol.ts`, `WebviewBridge.ts`, `webview/bridgeClient.ts`) using Effect Schema.
  - `ChatWebviewView.ts` (`WebviewViewProvider` for sidebar quick chat) and `ThreadWebviewPanel.ts` (`WebviewPanel` for full thread tabs).
  - React 19 + Tailwind v4 webview (`apps/vscode/webview/`) themed with `--vscode-*` CSS variables and strict nonce CSP (`connect-src 'none'`).
  - Provider/model selector, streaming assistant responses, tool call cards, runtime approval prompts (permission/elicitation), and `Replay (dev)` provider support for deterministic testing.
- **Acceptance Criteria:**
  - End-to-end turn execution works against `Replay (dev)` and at least one real provider CLI without exposing tokens to the webview.
  - Webview passes CSP audit with zero console CSP violations and zero direct `fetch`/`WebSocket` calls.
  - Theme switching (VS Code Light / Dark / High Contrast) updates webview styling immediately.

---

## M4 — Native Diff Editor, File Navigation, Checkpoints & Terminal Integration

- **Goal:** Make VS3 Code feel deeply native to VS Code by bridging agent outputs directly into VS Code's editor, diff, Git, and terminal subsystems.
- **Key Deliverables:**
  - `CheckpointDiffProvider.ts`: read-only `vs3-checkpoint://` `TextDocumentContentProvider` + `vscode.diff` command for any turn checkpoint or thread diff.
  - `FileNavigation.ts`: clicking any file path or line reference in chat/tool cards opens the file at the exact range via `vscode.window.showTextDocument`.
  - `TerminalBridge.ts`: `vscode.Pseudoterminal` bridging `TerminalManager` RPC streams into native VS Code Terminal tabs.
  - `GitIntegration.ts`: passive `vscode.git` status refresh after server commits, rollbacks, or worktree changes.
- **Acceptance Criteria:**
  - Selecting a turn checkpoint opens VS Code's native side-by-side diff editor cleanly.
  - Clicking a file reference in a tool call card opens the exact file and line in the active editor group.
  - Agent/thread terminal output renders in a native VS Code terminal with interactive stdin/resize support.
  - No `.git/index.lock` race failures during stacked commit / rollback workflows.

---

## M5 — Remote/WSL/SSH Parity & Security Hardening

- **Goal:** Validate VS Code Remote Development (`extensionKind: ["workspace"]`), remote server pairing, DPoP auth renewal, and security boundaries.
- **Key Deliverables:**
  - Verified operation in VS Code Remote-SSH, WSL, and Dev Containers.
  - DPoP key storage in `vscode.SecretStorage` + automatic in-place token renewal (`renewDpopBeforeExpiry`).
  - Automated security test suite verifying CSP headers, `TrustGuard` enforcement, token non-leakage to webviews, and `CLIENT_GUARDED_RPC_SCOPES` gating.
- **Acceptance Criteria:**
  - Extension operates cleanly in Remote-SSH / Dev Container with local loopback server on the remote host.
  - Security test suite passes with 0 high/critical findings.

---

## M6 — Branding Finalization, VSIX Packaging & Fork CI/Release Pipeline

- **Goal:** Package VS3 Code as reproducible, platform-specific VSIX artifacts with full license/trademark compliance and fork-specific GitHub Actions.
- **Key Deliverables:**
  - Adapted GitHub Actions CI (`ci.yml` on GitHub-hosted runners) + VSIX build workflow; upstream-specific release/relay/EAS/AUR workflows disabled on fork.
  - Platform-specific VSIX bundling (`darwin-arm64`, `darwin-x64`, `linux-x64`, `win32-x64`) with server binary / Node 26 runtime resolution strategy.
  - Complete `README.md`, `THIRD_PARTY_NOTICES.txt`, original VS3 Code icons, and prominent unofficial fork disclosures.
- **Acceptance Criteria:**
  - `vsce package` produces valid `.vsix` installing cleanly into a fresh VS Code profile (`code --install-extension`).
  - Trademark & license audit confirms zero T3 Tools marks, logos, or `t3.codes` endpoints in distributed VSIX artifacts.
  - `git fetch upstream && git merge --no-commit --no-ff upstream/main` dry-run demonstrates minimal/zero conflicts in core packages.
