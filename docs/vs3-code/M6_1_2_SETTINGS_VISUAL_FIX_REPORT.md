# VS3 Code — M6.1.2 Settings Visual Regression Fix Report (`0.1.0-alpha.5`)

**Repository:** `https://github.com/KubasForever/vs3-code`  
**Branch:** `feat/vscode-foundation`  
**Previous Checkpoint:** `8fb2e97134` (`0.1.0-alpha.4`)  
**Release Artifact:** `release/vs3-code-0.1.0-alpha.5-darwin-arm64.vsix`  
**SHA-256:** `48a7f4a4446ae98d2892d7c8a50d979109d0c1dc64eff0178022855005d6dcf9`  
**Verdict:** `M6_1_2_VISUAL_REGRESSION_RESOLVED`

---

## 1. Exact Root Cause of the Regression

1. **Incomplete VS Code → Webview Theme Synchronization (`apps/vscode/webview/main.ts`, `apps/web/src/hooks/useTheme.ts`):**
   - `syncVsCodeTheme()` only wrote `t3code:theme` and `t3code:theme-follow-system`, leaving stale `t3code:theme-appearance-mode` (`"light"`) and `t3code:theme-halves` intact in `localStorage`.
   - When `useTheme.ts` (`applyTheme()`) initialized or reacted to storage/media events, `resolveThemeAppearance()` honored stale `t3code:theme-appearance-mode: "light"` and executed `document.documentElement.classList.toggle("dark", false)`, stripping `.dark` from `<html>` even when VS Code was running a dark theme.
   - Live VS Code theme switches via `MutationObserver(syncVsCodeTheme)` did not notify `useTheme` in the same window.
2. **CSS Token Scope Mismatch (`apps/vscode/webview/sidebar.css` vs `apps/web/src/index.css`):**
   - `apps/web/src/index.css` computes all semantic `--contrast-*` variables (`--contrast-foreground`, `--contrast-muted-foreground`, `--contrast-border`, `--contrast-input`, `--contrast-sidebar-foreground`) on `:root` (`html`).
   - `apps/vscode/webview/sidebar.css` previously defined VS Code theme overrides (`--background`, `--foreground`, `--border`, etc.) only on `body`, so `:root` computed `--contrast-*` from `:root`'s own light-mode tokens whenever `.dark` was absent—producing **dark foreground text (`oklab(0.21 ...)`) on dark `#1f1f1f` backgrounds** (`1.05:1` contrast) and **bright light-mode borders (`oklab(0.92 ... / 0.5)`)** on dark surfaces.
3. **Oversized Toggles at Narrow Editor Widths (`apps/vscode/webview/sidebar.css`):**
   - `Switch` (`apps/web/src/components/ui/switch.tsx`) enlarges `--thumb-size` below Tailwind's `sm:` (`640px`) breakpoint, causing oversized switches when the center Settings editor tab is `< 640px` wide.

---

## 2. Relevant Source Files and Changes

- `apps/vscode/webview/main.ts`: `syncVsCodeTheme()` now writes `t3code:theme-appearance-mode = mode`, removes `t3code:theme-halves`, and dispatches `new StorageEvent("storage", { key: "t3code:theme" })`.
- `apps/web/src/hooks/useTheme.ts`: Added `readVsCodeHostAppearance()` and cached `VSCODE_DARK_SNAPSHOT` / `VSCODE_LIGHT_SNAPSHOT` so `VS3CODE_WEBVIEW` always locks `.dark`/`.light` and `applyThemePalette` to VS Code's `body.vscode-*` classification.
- `apps/vscode/webview/sidebar.css`: Moved VS Code semantic variable definitions to `html:is([data-vs3-presentation="sidebar"], [data-vs3-presentation="settings"])` (specificity `(0, 1, 1)`), scoped `--vscode-contrastBorder` strictly to `html.vs3-hc`, kept subtle `--vscode-panel-border` / `12%` foreground borders on ordinary themes, and locked `[data-vs3-settings-editor] [data-slot="switch"]` to compact desktop sizing (`1rem` / `0.875rem`).
- `apps/vscode/package.json`: Bumped version to `0.1.0-alpha.5` and updated `package:vsix` output path.
- `apps/vscode/test/unit/SettingsThemeSync.test.ts`: Unit tests for theme sync, host lock, token root scope, HC border isolation, and sidebar/settings presentation boundaries.
- `apps/vscode/test/extension-host/settingsVisualRegression.mjs`: Real VS Code installed-VSIX visual & computed-style WCAG AA regression suite.
- `apps/vscode/test/extension-host/cleanInstallTest.mjs` & `docs/vs3-code/INSTALLATION_GUIDE.md`: Updated for `0.1.0-alpha.4` → `0.1.0-alpha.5` upgrade.

---

## 3. Computed-Style & Theme Compatibility Results (`release/evidence/m612/`)

| Case                                     | `htmlClass`      | `headingContrast` | `providerContrast` | `rowBorderLuminance` | `navWidth` | `switchSize` |
| ---------------------------------------- | ---------------- | ----------------- | ------------------ | -------------------- | ---------- | ------------ |
| Alpha 3 (with stale `mode: "light"`)     | `""`             | `1.07` (FAIL)     | `1.05` (FAIL)      | `0.22`               | `184px`    | `30x18`      |
| Alpha 5 — `Default Dark Modern`          | `"dark"`         | `19.26`           | `17.32`            | `0.003`              | `184px`    | `30x18`      |
| Alpha 5 — Stale `mode: "light"` + Reload | `"dark"`         | `19.26`           | `17.32`            | `0.003`              | `184px`    | `30x18`      |
| Alpha 5 — `Default Dark+`                | `"dark"`         | `19.26`           | `17.32`            | `0.003`              | `184px`    | `30x18`      |
| Alpha 5 — `Default Light Modern`         | `"light"`        | `11.2`            | `10.27`            | `0.888`              | `184px`    | `30x18`      |
| Alpha 5 — `Default Light+`               | `"light"`        | `6.19`            | `5.68`             | `0.815`              | `184px`    | `30x18`      |
| Alpha 5 — `Default High Contrast`        | `"dark vs3-hc"`  | `19.26`           | `17.32`            | `0.107`              | `184px`    | `30x18`      |
| Alpha 5 — `Default High Contrast Light`  | `"light vs3-hc"` | `14.55`           | `14.55`            | `0.356`              | `184px`    | `30x18`      |

All required Settings pages (`general`, `appearance`, `chat`, `providers`, `codex-config`, `antigravity-config`, `keybindings`, `projects`, `worktrees`, `environments`) and responsive workbench widths (`600px`–`1400px` target range, `scrollWidth === innerWidth`, `switchWidth <= 36`) passed and are captured in `release/evidence/m612/`.

---

## 4. Acceptance Gates

- **G01:** Exact visual regression root cause identified — **PASS** (`syncVsCodeTheme` + `useTheme` + `sidebar.css` `:root` vs `body` token scope).
- **G02:** Alpha 3 visual baseline reproduced — **PASS** (`release/evidence/m612/alpha3-baseline-dark-modern.png` + repro comparison).
- **G03:** Settings foreground colors corrected — **PASS** (`17.32:1`–`19.26:1` dark, `5.68:1`–`11.2:1` light).
- **G04:** Borders and background colors corrected — **PASS** (`0.003` subtle dark border luminance vs `0.22` bright border regression).
- **G05:** Typography and density restored — **PASS** (Alpha 3 scale + compact `30x18` `Switch`).
- **G06:** Responsive Settings navigation verified — **PASS** (`184px` full labels at `>= 768px`, `48px` icon-only with `sr-only` labels at `< 768px`, zero horizontal overflow).
- **G07:** Sidebar and Settings style boundaries verified — **PASS** (`SettingsThemeSync.test.ts` + `sidebar.css` scoping).
- **G08:** Dark and light themes verified — **PASS** (`Dark Modern`, `Dark+`, `Light Modern`, `Light+`).
- **G09:** High-contrast accessibility preserved — **PASS** (`Default High Contrast`, `Default High Contrast Light`, `.vs3-hc`).
- **G10:** Provider management functionality preserved — **PASS** (Codex, Antigravity, `Add provider`, `providers:manage`).
- **G11:** All Alpha 4 technical improvements preserved — **PASS** (Worktree launch, `Current checkout`, `Select ref`, Context Handoff, checkpoint rollback).
- **G12:** Actual installed VSIX screenshots captured — **PASS** (`release/evidence/m612/*.png`).
- **G13:** Visual regression tests implemented — **PASS** (`SettingsThemeSync.test.ts`, `settingsVisualRegression.mjs`).
- **G14:** Relevant technical regression tests passed — **PASS** (`70/70` `vs3-code`, `39/39` web theme, `test:extension-host`).
- **G15:** Upgrade and persistence verified — **PASS** (`cleanInstallTest.mjs` `alpha.4` → `alpha.5`).

---

## 5. Remaining Limitations & Packaging

- M5 cross-platform/remote gates (G16–G20) and VS Code `1.106.0` minimum-engine download remain deferred in this offline macOS ARM64 environment (`1.149.0` verified).
- **Install command:**
  `"/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code" --install-extension release/vs3-code-0.1.0-alpha.5-darwin-arm64.vsix --force`
