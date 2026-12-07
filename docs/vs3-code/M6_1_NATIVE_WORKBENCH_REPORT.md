# VS3 Code — M6.1 Native Workbench Experience Report

## Verdict

**`M6_1_NATIVE_WORKBENCH_READY`**

VS3 Code `0.1.0-alpha.2` transforms the primary user experience from a standalone editor-tab web app into a persistent, compact T3 Code-powered agent sidebar hosted in Visual Studio Code's native **Secondary Side Bar** (`contributes.viewsContainers.secondarySidebar`), paired with a dedicated central **VS3 Code Settings** editor tab reusing genuine upstream T3 Code settings components.

All M6.1 local macOS ARM64 implementation, security, clean-install, `alpha.1` → `alpha.2` upgrade, visual layout, theme synchronization, Restricted Mode, and regression checks passed on VS Code `1.148.0`. Two environment-external items are transparently noted under [Known Limitations](#known-limitations): (1) VS Code `1.106.0` could not be downloaded in this offline TLS-restricted sandbox (only `1.148.0` is locally installed and verified; `1.96.0` is below the `^1.106.0` `secondarySidebar` engine floor), and (2) the previously deferred cross-platform/remote certification gates from M5 (`G16–G20`) remain preserved for later multi-OS certification.

---

## 1. Workbench & UI Architecture

### Dual Reference Alignment

- **Workbench & Navigation Architecture (Antigravity reference):**
  - Left Primary Side Bar: native VS Code Explorer / Source Control / VS3 Code Activity Bar.
  - Center Editor Area: code editors (`hello.ts`) and dedicated **VS3 Code Settings** tab (`WebviewPanel` in `ViewColumn.Active`).
  - Right Secondary Side Bar (`contributes.viewsContainers.secondarySidebar`, container `vs3code-agent`, view `vs3code.agentSidebar`): persistent, compact **VS3 Code** agent conversation view (`vscode.WebviewViewProvider` with `retainContextWhenHidden: true`).
- **Components, Semantics & Functionality (Authoritative Upstream T3 Code source):**
  - The Secondary Side Bar webview and Settings editor both bundle the real upstream `apps/web/src/main.tsx` React/Tailwind/TanStack Router application via `apps/vscode/webview/main.ts`, driven by a `PresentationMode` (`"sidebar" | "settings" | "panel"`) injected through `window.__vs3CodeBridge`.
  - No standalone UI rewrite or parallel design system was created.

### Surface Summary

| Surface                    | VS Code API                                                                       | `PresentationMode` | Behavior                                                                                                                                                                                                                                                                                            |
| -------------------------- | --------------------------------------------------------------------------------- | ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Primary Agent Conversation | `WebviewViewProvider` (`vs3code.agentSidebar` in `secondarySidebar`)              | `"sidebar"`        | Persistent right sidebar with compact single-row `Vs3SidebarHeader` (History drawer toggle, Search, middle-truncated title + inline rename, `...` overflow menu, `+` New conversation), real upstream `ChatView` timeline & bottom composer, and `workspaceState` route persistence across reloads. |
| Dedicated Settings         | `WebviewPanel` (`vs3code.openSettings`, single reused tab in `ViewColumn.Active`) | `"settings"`       | Full-bleed upstream T3 Code Settings (`_chat.settings.tsx`) rendered directly inside the editor tab without the standalone modal shell or empty sidebar rail; sidebar remains live on the right.                                                                                                    |
| Expanded / Split Agent     | `WebviewPanel` (`vs3code.openAgentExpanded` / overflow `Split`)                   | `"panel"`          | Optional full-width or beside-column thread view for wide diffs or multi-conversation comparison.                                                                                                                                                                                                   |

### Security & RPC Boundary Preservation

- **Strict CSP (`connect-src 'none'`):** Preserved across all three surfaces (`sidebar`, `settings`, `panel`). No direct browser-to-server HTTP/WebSocket access; all RPC traffic flows over the host-owned typed `postMessage` bridge (`WebviewRpcSession`).
- **Scoped Write Policy:** `SETTINGS_RPC_METHODS` (`server.updateSettings`, `server.upsertKeybinding`) are excluded from `PANEL_RPC_METHODS` and only permitted when `policy.allowSettingsWrite === true` (granted exclusively to the dedicated Settings `WebviewPanel`, never to the conversation sidebar).
- **Conversation Commands:** Added `thread.pin`, `thread.unpin`, and `thread.fork` (`createdBy !== "agent"`, source thread verified via `verifyThread`). `checkpoint.rollback`, `thread.delete`, `terminal.write`, and arbitrary worktree escapes remain blocked from webviews.
- **Restricted Mode:** Untrusted workspaces render static CSP-safe informational HTML in the Secondary Side Bar and never spawn or connect to the local server.

---

## 2. Upstream Component Provenance & Source Delta

Zero files were modified in `apps/server`, `packages/*`, or `apps/web/src/i18n/translations/*`.

Across the entire fork from upstream baseline `886f8e20d2c706867ec29f0a7a21ccdd1f0765f8`, `apps/web/src/` contains **12 modified upstream files (`+96/-32` lines)** plus **2 new VS3-only files**, with every behavioral branch strictly guarded by `import.meta.env.VS3CODE_WEBVIEW`:

| File                                                                                                                                  | Role                                                                                                                                                                            | Delta          |
| ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- |
| `apps/web/src/vs3CodeBridge.ts` _(new)_                                                                                               | Typed bridge wrapper (`presentationMode`, `openSettings`, `openSplit`)                                                                                                          | New (VS3-only) |
| `apps/web/src/components/chat/Vs3SidebarHeader.tsx` _(new)_                                                                           | Compact single-row header reusing upstream `Button`, `Menu*`, `MiddleTruncate`, `SharedTooltipTrigger`, `useSidebar`, `useThreadActions`, `useQuietThreadShell`, `toastManager` | New (VS3-only) |
| `apps/web/src/components/AppSidebarLayout.tsx`                                                                                        | Hides sidebar in `settings` mode; defaults collapsed and hides duplicate floating `SidebarControl` in `sidebar` mode                                                            | `+7/-4`        |
| `apps/web/src/routes/_chat.tsx`                                                                                                       | Renders `<Outlet />` full-bleed in `settings` mode (eliminates empty left column)                                                                                               | `+4/-0`        |
| `apps/web/src/routes/_chat.settings.tsx`                                                                                              | Renders upstream settings full-bleed inside the VS Code editor tab without `<AppRouteModal>` / modal close chrome                                                               | `+36/-20`      |
| `apps/web/src/components/chat/ChatHeader.tsx`                                                                                         | Renders `Vs3SidebarHeader` in `sidebar` mode                                                                                                                                    | `+17/-0`       |
| `apps/web/src/components/ChatView.tsx`                                                                                                | Omits standalone multi-pane `panelLayoutControls` in `sidebar` mode                                                                                                             | `+6/-1`        |
| `apps/web/src/appInit.tsx`, `branding.ts`, `editorPreferences.ts`, `TimelineAssistantRows.tsx`, `target.ts`, `main.tsx`, `__root.tsx` | Existing M3/M4 VS3 webview bridge & native file/diff hooks                                                                                                                      | `+26/-7`       |

---

## 3. Visual Verification Evidence (Real Installed `alpha.2` VSIX)

All screenshots below were captured from a real macOS ARM64 VS Code `1.148.0` instance running the packaged `release/vs3-code-0.1.0-alpha.2-darwin-arm64.vsix` after upgrading from `0.1.0-alpha.1`:

| Capture                               | Path                                                                                  | Verified Behavior                                                                                                                                                                                                                                                                                                                                                         |
| ------------------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 01 — Default Workbench                | [01-default-workbench.png](../../release/evidence/m61/01-default-workbench.png)       | Explorer (`hello.ts`) on left, code editor in center, persistent **VS3 Code** Secondary Side Bar on right, Dark Modern theme synced, single-row header (`History`, `Search`, `New thread`, `...`, `+`), bottom composer.                                                                                                                                                  |
| 02 — Overflow Menu                    | [02-overflow-menu.png](../../release/evidence/m61/02-overflow-menu.png)               | `...` overflow menu opens cleanly inside narrow sidebar bounds with `Settings` entry (plus `Rename`, `Pin`/`Unpin`, `Archive`, `Split`, `Copy`, `New Branch Thread` on active server threads).                                                                                                                                                                            |
| 03 — Settings + Live Sidebar          | [03-settings-and-sidebar.png](../../release/evidence/m61/03-settings-and-sidebar.png) | Full-bleed **VS3 Code Settings** central editor tab (zero empty left column, real upstream categories: General, Appearance, Chat, Diffs & pull requests, Keybindings, Voice, SnapShots, Providers, Threads, Browser, Devices, Scheduled tasks, Projects, Source control & issues, Worktrees, Environments, Sharing & access, Maintenance) alongside active right sidebar. |
| 04 — History Drawer                   | [04-history-drawer.png](../../release/evidence/m61/04-history-drawer.png)             | Clicking History icon reveals the slide-over conversation history & search drawer inside the Secondary Side Bar.                                                                                                                                                                                                                                                          |
| 05 — New Conversation                 | [05-new-conversation.png](../../release/evidence/m61/05-new-conversation.png)         | Clicking `+` starts a fresh draft conversation in the Secondary Side Bar without disturbing center editor tabs.                                                                                                                                                                                                                                                           |
| 06 — Light Theme + Reload Persistence | [06-light-theme.png](../../release/evidence/m61/06-light-theme.png)                   | Switching VS Code to Default Light Modern synchronizes `t3code:theme` cleanly across the Secondary Side Bar and persists across full window reload.                                                                                                                                                                                                                       |

---

## 4. Acceptance Gates (G01–G20)

| Gate | Description                                                                                                  | Status                        | Evidence                                                                                                   |
| ---- | ------------------------------------------------------------------------------------------------------------ | ----------------------------- | ---------------------------------------------------------------------------------------------------------- |
| G01  | Secondary Side Bar container (`contributes.viewsContainers.secondarySidebar`) & webview view                 | **PASS**                      | `apps/vscode/package.json` + `01-default-workbench.png`                                                    |
| G02  | Persistent `WebviewViewProvider` with `retainContextWhenHidden` and `workspaceState` route persistence       | **PASS**                      | `AgentPanel.ts` + `06-light-theme.png` reload persistence check                                            |
| G03  | `vs3code.openAgent` focuses Secondary Side Bar; `vs3code.openAgentExpanded` opens editor panel               | **PASS**                      | `extension.ts` + `cleanInstallTest.mjs`                                                                    |
| G04  | Compact single-row `Vs3SidebarHeader` (History, Search, truncated title + rename, `...`, `+`)                | **PASS**                      | `Vs3SidebarHeader.tsx` + `01-default-workbench.png`                                                        |
| G05  | Overflow menu actions (`Rename`, `Pin`/`Unpin`, `Archive`, `Split`, `Copy`, `New Branch Thread`, `Settings`) | **PASS**                      | `Vs3SidebarHeader.tsx` + `02-overflow-menu.png`                                                            |
| G06  | Dedicated central **VS3 Code Settings** `WebviewPanel` reusing upstream `_chat.settings.tsx`                 | **PASS**                      | `AgentPanel.ts` + `03-settings-and-sidebar.png`                                                            |
| G07  | Sidebar remains live and usable alongside central Settings editor tab                                        | **PASS**                      | `03-settings-and-sidebar.png`                                                                              |
| G08  | Full-bleed Settings layout (no modal backdrop, no empty sidebar rail)                                        | **PASS**                      | `_chat.tsx`, `_chat.settings.tsx` + `03-settings-and-sidebar.png`                                          |
| G09  | VS Code Dark Modern & Light Modern theme synchronization                                                     | **PASS**                      | `webview/main.ts` + `01-default-workbench.png` & `06-light-theme.png`                                      |
| G10  | Strict CSP (`connect-src 'none'`) and scoped `allowSettingsWrite` RPC separation                             | **PASS**                      | `rpcPolicy.ts`, `rpcSession.ts`, `WebviewProtocol.test.ts` (14/14)                                         |
| G11  | `checkpoint.rollback`, `thread.delete`, `terminal.write` remain blocked from webviews                        | **PASS**                      | `WebviewProtocol.test.ts`                                                                                  |
| G12  | Minimal guarded upstream diff (`apps/server`: 0, `packages/*`: 0, `i18n`: 0)                                 | **PASS**                      | `git diff --stat 886f8e20d2c706867ec29f0a7a21ccdd1f0765f8`                                                 |
| G13  | Automated unit & integration tests (`vs3-code`)                                                              | **PASS**                      | `63/63` tests across `15` files (`vp run --filter vs3-code test`)                                          |
| G14  | Lint, typecheck (`vs3-code` + `@t3tools/web`), and `i18n:check`                                              | **PASS**                      | `0 warnings, 0 errors` (74 files); `0` TS errors; `i18n:check` PASS                                        |
| G15  | Real VS Code Extension Host E2E (`1.148.0`)                                                                  | **PASS**                      | Extension host exited `code: 0` (`vp run --filter vs3-code test:extension-host`)                           |
| G16  | Clean-install & `0.1.0-alpha.1` → `0.1.0-alpha.2` upgrade + uninstall E2E                                    | **PASS**                      | `node apps/vscode/test/extension-host/cleanInstallTest.mjs` PASS                                           |
| G17  | Restricted Mode fail-closed in Secondary Side Bar                                                            | **PASS**                      | `cleanInstallTest.mjs` Restricted Mode check PASS                                                          |
| G18  | Self-contained macOS ARM64 VSIX + SHA-256 + manifest + CycloneDX SBOM                                        | **PASS**                      | `release/vs3-code-0.1.0-alpha.2-darwin-arm64.vsix` (107.95 MB, 4,261 files)                                |
| G19  | VS Code minimum engine (`^1.106.0`) live test                                                                | **PARTIAL (OFFLINE SANDBOX)** | Verified on VS Code `1.148.0`; `1.106.0` download blocked by sandbox TLS (`CertVerifyProcBuiltin failed`). |
| G20  | Cross-platform (Linux/Windows) & remote SSH/WSL/Dev Container certification (deferred from M5)               | **DEFERRED**                  | Preserved for post-alpha cross-platform milestone.                                                         |

---

## 5. Release Artifact (`0.1.0-alpha.2`)

- **VSIX:** `release/vs3-code-0.1.0-alpha.2-darwin-arm64.vsix`
- **Size:** `113,193,182` bytes (`107.95 MB`, `4,261` files)
- **SHA-256:** `8e30a9fab878d1c9c197952afc6f883d2711b4c2b4cd4e5064d410ce9ce5af3d`
- **Checksums / Metadata:**
  - `release/vs3-code-0.1.0-alpha.2-darwin-arm64.vsix.sha256`
  - `release/vs3-code-0.1.0-alpha.2-darwin-arm64.vsix.manifest.json`
  - `release/vs3-code-0.1.0-alpha.2-darwin-arm64.sbom.json` (22 staged runtime packages)

---

## 6. Known Limitations

1. **VS Code `^1.106.0` floor:** `contributes.viewsContainers.secondarySidebar` requires VS Code `1.106.0+`. Verified end-to-end on VS Code `1.148.0`; VS Code `1.106.0` could not be downloaded in this offline sandbox.
2. **Zero-provider narrow composer label:** When no provider is enabled yet at ~300px sidebar width, the `"Open provider settings"` prompt button slightly overlaps the paperclip icon; once any provider is enabled (or sidebar is widened slightly), the compact model picker renders cleanly.
3. **External Node.js 26 prerequisite:** Bundled server runs via external Node.js `>= 26.0.0` (configurable via `vs3code.nodePath` if not on macOS GUI `PATH`).
4. **Deferred M5 gates:** Linux/Windows packaging and Remote SSH/WSL/Dev Container E2E remain deferred to the cross-platform certification milestone.

---

## 7. Installation Instructions (macOS ARM64)

See [INSTALLATION_GUIDE.md](INSTALLATION_GUIDE.md) or run:

```sh
shasum -a 256 -c release/vs3-code-0.1.0-alpha.2-darwin-arm64.vsix.sha256

"/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code" \
  --install-extension release/vs3-code-0.1.0-alpha.2-darwin-arm64.vsix \
  --force
```
