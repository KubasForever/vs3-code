# VS3 Code — Product Vision

## 1. Mission

**VS3 Code** (`https://github.com/KubasForever/vs3-code`) is an independent, unofficial open-source fork of **T3 Code** (`https://github.com/pingdotgg/t3code`). Its mission is to bring T3 Code's multi-agent orchestration engine, event-sourced thread runtime, provider ecosystem, and worktree/checkpoint workflows directly into **Visual Studio Code** as a first-class native extension.

VS3 Code is **not** a separate IDE and **not** a thin iframe or embedded browser wrapper around the T3 Code web app. Instead, it combines:

- **T3 Code's proven backend and orchestration core**: `apps/server`, `packages/contracts`, `packages/client-runtime`, `packages/shared`, and `packages/provider-*`.
- **Visual Studio Code's native developer environment**: editor tabs, native diff viewer, file navigation, integrated terminal, Source Control / Git integration, Activity Bar tree views, Command Palette, Workspace Trust, `SecretStorage`, and Remote Development (SSH, WSL, Dev Containers).

## 2. Target User Workflows

1. **Multi-Agent Orchestration Inside the Editor**: Launch, steer, interrupt, and monitor multiple coding agents (Codex, Claude Code, Cursor, OpenCode, Antigravity, Kiro, Pi, Muse, fx, ACP registry agents) from VS Code without switching to a separate Electron window.
2. **Native Code Review & Checkpoints**: Inspect agent-generated diffs and turn checkpoints (`refs/t3/orchestration-v2/checkpoints`) directly in VS Code's native diff editor, jump to exact file/line locations from tool call timelines, and roll back or fork threads safely.
3. **Worktree-Isolated Parallel Tasks**: Create and switch between managed Git worktrees per thread while keeping VS Code's workspace, Git view, and terminals synchronized.
4. **Local & Remote Parity**: Connect to a locally managed server process or an existing remote/LAN/SSH/Tailscale server while preserving T3 Code's authentication, scope, and multi-device model.

## 3. Architectural Principles

- **Maximize Upstream Reuse**: Reuse `apps/server`, `packages/contracts`, `packages/client-runtime`, `packages/shared`, and `packages/provider-*` directly without duplicating orchestration logic.
- **Minimize Upstream Diff Surface**: Keep VS3 Code extension code isolated under `apps/vscode/` so future `git merge upstream/main` updates remain low-conflict.
- **Native VS Code First, Webviews Where Earned**: Use native VS Code APIs (`TreeDataProvider`, `vscode.diff`, `showTextDocument`, `Pseudoterminal`, Command Palette, notifications, QuickPick) for navigation, inspection, and workspace actions; reserve React webviews (`WebviewViewProvider` / `WebviewPanel`) for rich conversational orchestration, streaming tool timelines, and interactive agent composers.
- **Zero Security Regressions**: Preserve `EnvironmentAuthPolicy`, `CLIENT_GUARDED_RPC_SCOPES`, `RpcAuthorization`, DPoP/bearer token semantics, MCP OAuth boundaries, and Git hook/layout approval gates. Never bypass provider limits, extract credentials, or impersonate official clients.
- **Clean Licensing & Independent Branding**: Retain all MIT copyright notices and third-party license attributions (`LICENSE`, `third-party-licenses/`). Remove protected T3 Tools marks from user-facing VS3 Code surfaces and prominently disclose that VS3 Code is an unofficial fork (`TRADEMARK.md`).

## 4. Non-Goals (M0–M6 Scope Boundaries)

- Shipping a custom fork of VS Code itself or replacing VS Code's core editor/debugger.
- Rebuilding T3 Code's Electron desktop app, mobile apps, or hosted `app.t3.codes` / T3 Connect relay infrastructure under the VS3 Code brand.
- Embedding an unadapted copy of `apps/web` inside a VS Code webview with browser-style routing, duplicate sidebars, or Electron-only APIs.
- Weakening authentication, disabling Workspace Trust checks, or exposing raw server credentials to webview JavaScript.

## 5. Unofficial Fork Disclosure

> VS3 Code is an **unofficial, independent open-source fork** based on the MIT-licensed source code of T3 Code (`pingdotgg/t3code`). It is not affiliated with, endorsed by, sponsored by, or maintained by T3 Tools, Inc.
