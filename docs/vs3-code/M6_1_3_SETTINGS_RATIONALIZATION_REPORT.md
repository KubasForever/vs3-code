# VS3 Code — M6.1.3 Native Settings Rationalization Report (`0.1.0-alpha.6`)

**Branch:** `feat/vscode-foundation` · **Upstream baseline:** `886f8e20d2c706867ec29f0a7a21ccdd1f0765f8`  
**Artifact:** `release/vs3-code-0.1.0-alpha.6-darwin-arm64.vsix` (SHA-256 and commit recorded in the final section)

## 1. What changed

A single capability policy, [vs3ExtensionCapabilities.ts](../../apps/web/src/vs3ExtensionCapabilities.ts), is active only when `import.meta.env.VS3CODE_WEBVIEW` is set. It drives the Settings navigation, route redirects, Settings search, and the command palette/shortcut registry. Standalone T3 Code web/desktop behavior is unchanged (guarded branches only; unit-tested).

Final navigation (8 categories): **General, Chat** · **Providers, Threads** · **Projects, Git & pull requests, Worktrees** · **Runtime**.

| Disposition                         | Items                                                                                                                                                                                                                                                                                                                                |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Removed from extension UI           | Appearance (color scheme, themes, theme editor/import, contrast, glass opacity, environment identification, fonts, panel animations), General → Navigation entries and Quit shortcut, Threads → Add project starts in / Clone into host folders, Issue trackers, About extras (update track, `t3` command, mobile app, welcome page) |
| Relocated                           | Composer context, Render math, Word wrap, Effort display, Chat width, HTML preview width → **Chat**; Thread details, Sidebar thread rows → **Threads**; Diffs settings → **Git & pull requests**; Maintenance + version → **Runtime**                                                                                                |
| Replaced by native VS Code          | Theme (host theme only), Keybindings page → `contributes.commands` + `contributes.keybindings` (10 scoped shortcuts, 4 new commands: history, search, focus composer, model picker)                                                                                                                                                  |
| Hidden (source preserved, deferred) | SnapShots, Browser, Tools/MCP, Devices, Scheduled tasks, Voice (+ composer mic), Sharing & access, Secrets, Labs, Archive page, remote Environments/load balancing                                                                                                                                                                   |
| Preserved                           | Providers (incl. Codex, Antigravity), Threads defaults/usage limits/auto-settle/text generation, Projects, Git/PR writing, Worktrees, Runtime/background activity/storage cleanup                                                                                                                                                    |

Full per-setting inventory: [SETTINGS_CAPABILITY_MATRIX.md](SETTINGS_CAPABILITY_MATRIX.md). IA: [SETTINGS_INFORMATION_ARCHITECTURE.md](SETTINGS_INFORMATION_ARCHITECTURE.md).

## 2. Host-owned theme

`useTheme.ts` locks appearance to the VS Code body class in the webview; `main.ts` clears stale `t3code:theme-appearance-mode` / `theme-halves`. Theme commands (`theme.select`, `appearance.cycle`, `themeEditor.toggle`) and their palette entries are not registered in the extension. Verified across six VS Code themes plus stale-storage reload (WCAG contrast ≥ 4.5 asserted by `settingsVisualRegression.mjs`).

## 3. Server-side allowlist

`rpcPolicy.ts` `SETTINGS_KEYS` / `publicSettings` were extended only for the retained categories (threads, worktrees, source-control writing, runtime maintenance keys). No new RPC methods were added; `access:*`, `relay:*`, `environment:maintain` scopes are still never granted to panels.

## 4. Known limitations / honesty notes

- Keybinding migration: previously customized upstream keybindings are **not** auto-migrated; users bind the new `vs3code.*` commands in VS Code Keyboard Shortcuts. `keybindings.json` is never edited.
- The Settings search/relocation policy is exercised by unit tests and one installed-VSIX run; not every relocated setting's persistence was click-tested end-to-end.
- Scheduled tasks/Voice/Browser/Devices were classified from source and RPC/CSP constraints (blocked by `connect-src 'none'`, missing `desktopBridge`, missing RPCs), not by live execution.
- Cross-platform and remote certification gates (M5 G16–G20) and VS Code `1.106.0` minimum-engine testing remain outstanding.
