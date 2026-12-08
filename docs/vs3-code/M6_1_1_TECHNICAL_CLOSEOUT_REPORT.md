# VS3 Code — M6.1.1 Final Technical Closeout Report (`0.1.0-alpha.4`)

**Repository:** `https://github.com/KubasForever/vs3-code`  
**Branch:** `feat/vscode-foundation`  
**Upstream Baseline:** `886f8e20d2c706867ec29f0a7a21ccdd1f0765f8`  
**Previous Checkpoint:** `854d5487b8` (`0.1.0-alpha.3`, prior verdict `M6_1_1_PARTIALLY_READY`)  
**Release Artifact:** `release/vs3-code-0.1.0-alpha.4-darwin-arm64.vsix`  
**Verdict:** `M6_1_1_TECHNICAL_READY` (for macOS ARM64 Private Alpha & M6.2 Parity Progression; cross-platform M5 gates G16–G20 and VS Code `1.106.0` minimum-engine download remain deferred due to offline sandbox TLS / single-OS environment).

---

## 1. Product-Owner Live Verification vs. Automated Fixture Verification

The two evidence classes below are strictly separated:

### 1.1 Product-Owner Live Verification (`0.1.0-alpha.3`, daily-use VS Code)

Recorded directly from product-owner installation and manual usage of Alpha 3:

- Native Secondary Side Bar placement and compact sidebar interface.
- Bottom-anchored composer and native VS Code theme integration.
- Functional model picker, central Settings editor, and functional provider management.
- Successful Codex authentication and Antigravity Google account authentication.
- Antigravity model catalog displayed in Settings and composer.
- Successful live Antigravity response and live Codex response.
- Switching providers within the same conversation with visible Antigravity-to-Codex Context Handoff and continued conversation after switching.
- **Explicit boundary:** Live verification does not claim coverage of every available model, entitlement tier, or long-context handoff scenario.

### 1.2 Automated Fixture & Extension Host Verification (`0.1.0-alpha.4`)

- Verified via deterministic ACP recording fixtures (`acpRegistry` / `Replay (dev)`), real `ServerManager`, real `VsCodeClientRuntime`, real Git repositories/worktrees, and real VS Code `1.149.0` Extension Host + installed VSIX upgrade (`0.1.0-alpha.3` → `0.1.0-alpha.4`).

---

## 2. Antigravity Upstream Regression Investigation

### 2.1 Reproduction & Clean Upstream Comparison

Both failures reported in Alpha 3 were reproduced locally on the fork and investigated against a clean isolated checkout (`git worktree`) of upstream baseline `886f8e20d2c706867ec29f0a7a21ccdd1f0765f8`:

| Test in `apps/server/src/provider/Drivers/AntigravityDriver.test.ts`                        | Fork (`HOME=/Users/kubasforever`)                              | Clean Upstream `886f8e20d2` (`HOME=/Users/kubasforever`) | Fork (`HOME=$(mktemp -d)`) | Clean Upstream `886f8e20d2` (`HOME=$(mktemp -d)`) |
| ------------------------------------------------------------------------------------------- | -------------------------------------------------------------- | -------------------------------------------------------- | -------------------------- | ------------------------------------------------- |
| `refreshes the selected executable and limits form capabilities to chat` (`:437`)           | FAIL (`expected false to be true` on `supportsTextGeneration`) | FAIL (`expected false to be true` at `:437`)             | PASS                       | PASS                                              |
| `keeps catalog default thinking levels when a chat session selects another level` (`:1185`) | FAIL (`TestTimeoutError: 120000ms`)                            | N/A (not re-run unisolated; same root cause)             | PASS                       | PASS                                              |
| Full `AntigravityDriver.test.ts` suite (21 tests)                                           | 19/21 passed, 2 failed                                         | N/A                                                      | **21/21 passed (13.43s)**  | **21/21 passed (14.56s)**                         |

### 2.2 Exact Root Cause (Upstream Test-Isolation / Host-Env Leakage Defect)

1. `AntigravityDriver.test.ts` resolves `HostProcess.HomeDirectory` to the real user home (`/Users/kubasforever`) instead of a test-scoped temporary home directory.
2. During provider refresh, `linkAntigravityUserConfig` (`apps/server/src/provider/antigravityAuthSupport.ts:307-335`) symlinks `~/.gemini/config/mcp_config.json` (present and non-empty at `502` bytes on this host) into `profileDirectory/config/mcp_config.json`.
3. `isAntigravityTextGenerationAvailable(profileDirectory)` (`apps/server/src/textGeneration/AntigravityTextGeneration.ts:72-105`) sees a non-empty `mcp_config.json` and returns `false` (disabling background helper text generation while keeping interactive chat enabled), causing `expect(snapshot.supportsTextGeneration).toBe(true)` at line `437` to fail.
4. `waitForAntigravityProfileMcpServers` (`apps/server/src/provider/acp/AntigravityAcpSupport.ts:586-609`) enters `Effect.repeat(Schedule.spaced("100 millis"))` with `Effect.timeoutOption("5 seconds")` inside Effect `TestClock` (`it.effect`), where `TestClock` does not advance real wall-clock time unless explicitly adjusted, deadlocking until Vitest's `120000ms` timeout.
5. **Conclusion:** Zero VS3 Code regression. Upstream source files were left untouched per product scope.

---

## 3. Context Handoff Validation

- **Upstream architecture verified:** `Orchestrator.ts:7313` (`requiresProviderThreadHandoff`), `CommandPolicy.ts:400` (`ensureContextHandoff`), `AntigravityAdapterV2.ts:74-75` (`AntigravityProviderCapabilitiesV2` spreads `AcpProviderCapabilitiesV2`), `ContextHandoffService.ts`, and `ContextHandoffDelivery.ts`.
- **Upstream test suites:**
  - `ContextHandoffBudget.test.ts` + `ContextHandoffService.test.ts`: **23/23 passed**.
  - `ProviderSwitch.integration.test.ts`: **94/94 passed**.
- **VS3 Code deterministic E2E (`apps/vscode/test/integration/ContextHandoff.integration.test.ts`):**
  - Uses real `ServerManager` + `VsCodeClientRuntime` + two recording `acpRegistry` fixture instances inside a Git worktree.
  - Verifies bidirectional switching (`A → B` and `B → A`), preservation of conversation history and user instructions (`"Instruction Alpha: preserve token X-42"` verified in target prompt log), project/worktree identity, provider/model metadata, zero duplicate messages, unavailable target provider rejection, active-turn `queue_after_active` guard, and server restart reload persistence.
  - Result: **1/1 passed** (`66/66` across 16 files in `apps/vscode`).

---

## 4. Installed-VSIX Checkpoint Rollback Validation

- **Code fixes:**
  - `apps/vscode/src/extension.ts:539-546`: `vs3code.restoreCheckpoint` now falls back to `checkpointsTreeView.selection[0]` when invoked without explicit command arguments.
  - `apps/vscode/package.json`: Added inline action `vs3code.restoreCheckpoint` to `view/item/context` (`inline@2`) for `vs3code.checkpoints`.
- **Installed-VSIX E2E (`apps/vscode/test/extension-host/cleanInstallTest.mjs`):**
  - Disposable Git repo with `.gitignore` (`ignored.log`), tracked `hello.ts`, and two-turn Git checkpoint creation.
  - Verified:
    1. Dirty editor rejection without modifying files.
    2. Untracked file collision protection.
    3. Modal cancellation without mutating tracked files.
    4. Authorized rollback restoring exact pre-turn `hello.ts` contents while preserving `ignored.log` and root `hello.ts`.

---

## 5. `providers:manage` Authorization Regression & Functional UI Audit

### 5.1 `providers:manage` Authorization

- `apps/vscode/src/webview/rpcPolicy.ts` (`SETTINGS_RPC_METHODS`, `panelSettingsScopes`) grants `providers:manage` exclusively to the central Settings panel (`kind: "settings"`), never to sidebar/conversation panels (`kind: "panel"`).
- `apps/server/src/auth/RpcAuthorization.test.ts`: **25/25 passed**.
- `apps/vscode/test/unit/WebviewProtocol.test.ts`: Verified sidebar panel rejects provider mutations while central Settings panel authorizes them.

### 5.2 Functional UI Regression Audit (`Current checkout`, `Select ref`, `New worktree`)

- **Root cause for missing controls beneath Alpha 3 composer:**
  1. `apps/web/src/components/ChatView.tsx:1915` set `isDraftHeroState = showDraftHeadline && !sidebarPresentation` to bottom-anchor draft composers in sidebar mode, which inadvertently passed `false` into `shouldShowComposerContextStrip({ isDraftHeroState, ... })` at line `2094`, hiding `BranchToolbar` on drafts.
  2. On active threads, upstream `shouldShowComposerContextStrip` intentionally hides `BranchToolbar` unless `Settings → Appearance → Keep branch/worktree strip visible in active threads` (`persistComposerContextStrip`) is enabled (default `false`).
  3. `apps/vscode/src/webview/rpcPolicy.ts` and `rpcSession.ts` omitted read-only VCS RPCs (`subscribeVcsStatus`, `vcsRefreshStatus`, `vcsListRefs`, `subscribeWorktreeSetup`) and blocked `workspaceStrategy.type === "worktree"` in `ORCH.launchThread` / `ORCH.dispatchMessage`.
- **Fixes applied:**
  - `apps/web/src/components/ChatView.tsx:2095`: Pass `isDraftHeroState: showDraftHeadline` so drafts always display `BranchToolbar` (`RunContextSelector`: `Current checkout` / `New worktree` and `Select ref`).
  - `apps/vscode/src/webview/rpcPolicy.ts` & `rpcSession.ts`: Allow read-only VCS inspection methods and `workspaceStrategy.type === "worktree"`, while keeping `vcs.switchRef`, `vcs.createRef`, `vcs.createWorktree`, and arbitrary `existing_worktree` paths blocked on the sidebar panel.
  - Verified in `apps/vscode/test/unit/WebviewProtocol.test.ts` and in the live installed-VSIX Extension Host test (`cleanInstallTest.mjs` selects `New worktree` in `RunContextSelector`).

---

## 6. Compatibility, Regression & Packaging Verification

| Check                                                | Command / Scope                                                                                                                           | Result                                                                                                   |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Lint                                                 | `vp lint apps/vscode apps/web/src/components/ChatView.tsx apps/web/src/components/chat/Vs3SidebarHeader.tsx`                              | **0 warnings, 0 errors** (71 files)                                                                      |
| Typecheck (`vs3-code`)                               | `vp run --filter vs3-code typecheck`                                                                                                      | **0 errors**                                                                                             |
| Typecheck (`@t3tools/web`)                           | `vp run --filter @t3tools/web typecheck`                                                                                                  | **0 errors**                                                                                             |
| i18n                                                 | `vp run i18n:check`                                                                                                                       | **PASS**                                                                                                 |
| VS3 Code Unit & Integration                          | `vp run --filter vs3-code test`                                                                                                           | **66/66 passed** (16 files)                                                                              |
| Client Runtime                                       | `vp run --filter @t3tools/client-runtime test`                                                                                            | **1,682/1,682 passed** (197 files)                                                                       |
| Upstream Targeted Suites (isolated `HOME`)           | `AntigravityDriver`, `AntigravityInstallation`, `AntigravityAuth`, `AntigravityProvider`, `RpcAuthorization`, `CheckpointRollbackService` | **114/114 passed** (6 files)                                                                             |
| Context Handoff Upstream Suites                      | `ContextHandoffBudget`, `ContextHandoffService`, `ProviderSwitch.integration`                                                             | **117/117 passed** (3 files)                                                                             |
| VS Code Extension Host (`1.149.0`)                   | `vp run --filter vs3-code test:extension-host`                                                                                            | **PASS** (34 commands, replay, reconnect)                                                                |
| Installed VSIX Upgrade & E2E (`alpha.3` → `alpha.4`) | `node apps/vscode/test/extension-host/cleanInstallTest.mjs`                                                                               | **PASS** (upgrade, responsive picker, `New worktree`, approvals, Settings, 4 checkpoint rollback checks) |

---

## 7. Alpha 4 Artifact & Provenance

- **Artifact:** `release/vs3-code-0.1.0-alpha.4-darwin-arm64.vsix`
- **SHA-256:** `0e87655522682a5c02076477a181211808360e7170bad6558d218a1592050fc5`
- **Size:** `107.95 MB` (`4,261` files)
- **Source Commit:** `ed6c302573`
- **Metadata & SBOM:** `release/vs3-code-0.1.0-alpha.4-darwin-arm64.vsix.manifest.json`, `release/vs3-code-0.1.0-alpha.4-darwin-arm64.vsix.sha256`

---

## 8. Remaining Blockers / Limitations & M6.2 Recommendation

- **Minimum engine (`^1.106.0`):** Local cached engine is `1.96.0` (`apps/vscode/.vscode-test/vscode-darwin-arm64-1.96.0`); downloading `1.106.0` failed in this offline sandbox (`CertVerifyProcBuiltin failed`). Live VS Code `1.149.0` is verified.
- **Deferred M5 Gates (G16–G20):** Linux/Windows x64, Remote-SSH, and WSL remain deferred per the M5.1/M6.0 macOS ARM64 Private Alpha authorization.
- **Recommendation:** **Ready to proceed to M6.2 (Full T3 Code Feature Parity)** on `0.1.0-alpha.4` (`M6_1_1_TECHNICAL_READY`).
