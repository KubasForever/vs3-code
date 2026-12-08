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

## M2 — Native Sidebar Views & Workspace Synchronization _(Complete)_

- **Goal:** Provide native VS Code navigation over environments, projects, worktrees, and threads without requiring a webview.
- **Delivered in M2 (plus M1.1 Hardening):**
  - M1.1 Lease-based `ServerSupervisor` (`dist/server-supervisor.cjs`), hardened `MultiWindowCoordinator`, and dual-version VS Code verification (`1.96.0` + `1.148.0`).
  - Independent Activity Bar container (`vs3code`) with original monochrome SVG (`apps/vscode/media/vs3code-activitybar.svg`) and `viewsWelcome` states.
  - `EnvironmentsTreeProvider`, `ThreadsTreeProvider`, and `CheckpointsTreeProvider` backed by shared-socket `SubscriptionCoordinator` + coalesced `ViewStateStore`.
  - `WorkspaceSync`, `WorkspaceIdentity`, and `ProjectResolver` for deterministic single-folder, multi-root, and symlink-safe project association.
  - 15 new M2 native commands (21 total) with context keys, modal confirmations for destructive actions, and read-only thread/checkpoint detail previews.
- **Verified Acceptance Criteria:**
  - All 8 M1.1 gates (H01–H08) and all 16 M2 gates (G01–G16) passed on real VS Code `1.96.0` and `1.148.0` Extension Hosts.
  - Scalability benchmark verified 10 environments, 50 projects, 1,000 threads, and 5,000 checkpoints hydrating in 39.0ms with 200 burst events coalesced in 0.3ms. See [`M1_1_HARDENING_REPORT.md`](./M1_1_HARDENING_REPORT.md), [`M2_IMPLEMENTATION_REPORT.md`](./M2_IMPLEMENTATION_REPORT.md), and [`M2_TEST_EVIDENCE.md`](./M2_TEST_EVIDENCE.md).

---

## M3 — Upstream UI Fidelity and Agent Workspace

- **Goal:** Run the original T3 Code application shell and conversation components in a VS Code editor with independent VS3 Code branding.
- **Architecture:** A local upstream frontend bundle uses an allowlisted Effect RPC transport through the existing Extension Host runtime. Native views complement the upstream shell.
- **Acceptance:** The [M3 implementation report](M3_IMPLEMENTATION_REPORT.md) records independent acceptance gates. Live provider quotas are outside the authorized verification. The deterministic provider is Replay.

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

### M6.1.3 — Native Settings Rationalization (`0.1.0-alpha.6`)

- **Alpha 6:** Centralized `VS3CODE_WEBVIEW` capability policy (`apps/web/src/vs3ExtensionCapabilities.ts`), Appearance removed with VS Code host theme exclusivity, non-theme controls relocated to Chat/Threads, Diffs consolidated into Git & pull requests, Environments/Maintenance/About consolidated into Runtime, unsupported standalone pages (`SnapShots`, `Browser`, `Devices`, `Scheduled tasks`, `Voice`, `Sharing & access`, `Keybindings`) hidden/replaced with native VS Code Keyboard Shortcuts (`contributes.keybindings`).

- [Settings capability matrix](SETTINGS_CAPABILITY_MATRIX.md) and [verification report](M6_1_3_SETTINGS_RATIONALIZATION_REPORT.md) record the supported paths and open certification work. Minimum-engine, remote, Linux and Windows gates remain open.

### M6.2 — Relevant Feature Parity (`0.1.0-alpha.7`)

Phase A closed the assigned project settings and isolated provider validation issues. Alpha 7 adds guarded sidebar search, workspace discovery and thread operations. Installed certification remains open for parts of the approved scope. M7 remains gated by the open milestones in the [parity report](M6_2_FEATURE_PARITY_REPORT.md). Earlier M5 platform certification requirements still apply.

### M6.2.1 — Feature parity completion (`0.1.0-alpha.8`)

A [frozen completion ledger](M6_2_1_COMPLETION_LEDGER.md) assigns `A01–A13`, `B01–B26` and
`C01–C03` to the 42 outstanding rows. Provider adapters were verified with reproducible fixture
suites, which moved six rows to verified and Kiro to partial; no row was promoted on the strength of
compiling files. The bridge now admits `vcs.switchRef` for an associated workspace path when the
session already holds `source-control:write`, which unblocks the branch toolbar and thread branch
switch. The three security blockers stay blocked with written safe alternatives. Verified relevant
parity is 34/70 (48.6%). The [completion report](M6_2_1_COMPLETION_REPORT.md) records the open
gates; M7 remains gated.
