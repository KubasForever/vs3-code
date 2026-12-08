# VS3 Code — Upstream Compatibility & CI Audit

## 1. Repository & Upstream Topology

| Remote     | URL                                            | Purpose                              |
| ---------- | ---------------------------------------------- | ------------------------------------ |
| `origin`   | `https://github.com/KubasForever/vs3-code.git` | VS3 Code fork repository             |
| `upstream` | `https://github.com/pingdotgg/t3code.git`      | Official T3 Code upstream repository |

- **Active Foundation Branch:** `feat/vscode-foundation`
- **Baseline Upstream Commit:** `886f8e20d2c706867ec29f0a7a21ccdd1f0765f8`
- **M1 Checkpoint Commit:** `3fa15d2be428de484b009c9dd98e718fe890614f`
- **M1 / M1.1 / M2 Upstream Source Modifications:** **Zero** upstream source files under `apps/server`, `apps/web`, `apps/desktop`, `packages/*`, or `.github/workflows` were modified. Only `pnpm-lock.yaml` was updated for `apps/vscode` devDependencies (`@types/vscode@1.96.0`, `@vscode/test-electron@2.5.2`).

### Verified `ClientSurface` Wire Compatibility (M1 Evidence)

Exhaustive source audit of `ClientSurface` (`packages/contracts/src/baseSchemas.ts:346`, `packages/client-runtime/src/authorization/remote.ts:71-97`, `apps/server/src/ws.ts:1250-1324, 2022-4789`) proves that `surface` is used **exclusively** for product analytics (`feature.used`, `client.turn.requested`) and grants zero privileges, bypasses zero auth/policy checks, and has zero impact on provider entitlements. VS3 Code M1 passes `surface: "cli"` with telemetry disabled (`T3CODE_TELEMETRY_ENABLED=0`), avoiding both desktop misattribution and any upstream contract diff.

---

## 2. Merge-Preservation Strategy

To keep `git fetch upstream && git merge upstream/main` low-friction over time:

1. **Additive-First Architecture:** All VS Code extension code lives exclusively under `apps/vscode/` and VS3 Code documentation under `docs/vs3-code/`.
2. **Zero Unnecessary Edits to Upstream Core:** Avoid modifying `apps/server`, `packages/contracts`, `packages/client-runtime`, `packages/provider-*`, or `apps/web` unless strictly required by a verified blocker.
3. **No Bulk Package Renames (`@t3tools/*`):** Keep internal workspace package scopes (`@t3tools/contracts`, `@t3tools/client-runtime`, `@t3tools/shared`, etc.) unchanged so upstream imports merge cleanly without thousands of conflict hunks. Apply VS3 Code branding at user-facing boundaries (`apps/vscode/`, VSIX manifest, UI strings, icons, README, docs).
4. **Adapter Isolation:** When VS3 Code needs custom behavior (e.g., `SecretStorage` credential persistence, VS Code `ws` constructor, isolated `--base-dir`), implement it as an Effect `Layer` inside `apps/vscode/src/host/` rather than patching `packages/client-runtime` or `apps/server`.
5. **Tracked Upstream Patches:** If any upstream file must be touched (e.g., adding `apps/vscode` to `vite.config.ts` `TEST_CONFIG_PACKAGES` or adding a `"vscode"` `ClientSurface`), keep each touchpoint tiny, isolated, and documented in `docs/vs3-code/UPSTREAM_COMPATIBILITY.md`.

---

## 3. GitHub Actions Workflow Audit (`.github/workflows/` — 30 Workflows)

Upstream contains **30 workflows** under `.github/workflows/`. Many assume `pingdotgg/t3code` repository ownership, paid `blacksmith-*` runners, T3 Tools cloud infrastructure, Apple/Azure code-signing certificates, or mobile store accounts.

> **M0 Policy:** Do not delete or trigger remote workflows during M0. Before enabling GitHub Actions on `KubasForever/vs3-code`, disable/remove upstream-specific publishing workflows and adapt CI to standard GitHub-hosted runners (`ubuntu-latest`, `macos-latest`, `windows-latest`).

### A. General CI & Quality Workflows (Adapt for Fork)

| Workflow File                | Upstream Role                                                                                 | Fork Action (M1+)                                                                                                                                           |
| ---------------------------- | --------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ci.yml`                     | Main PR/push CI (`lint`, `build`, `test`, `test_web`, `test_server`, `rust`, `release_smoke`) | **Adapt:** Switch `blacksmith-*` runners to GitHub-hosted runners, drop `T3_TASK_CACHE_READ_TOKEN`, add `apps/vscode` typecheck/lint/test/VSIX-package job. |
| `windows-tests.yml`          | Manual Windows test lane (`blacksmith-8vcpu-windows-2025`)                                    | **Adapt:** Switch to `windows-latest` for VS3 Code Windows validation.                                                                                      |
| `agent-context-budget.yml`   | Guards `apps/server/src/provider/agentContextBudget.json`                                     | **Keep (optional):** Harmless safeguard if server prompts are touched.                                                                                      |
| `thread-transfer-report.yml` | Posts PR wire-budget comments from `CI`                                                       | **Disable/Optional:** Only useful if maintaining `apps/web` wire benchmarks.                                                                                |

### B. Upstream Governance & PR Hygiene (Disable / Remove on Fork)

| Workflow File               | Upstream Assumption                     | Fork Action          |
| --------------------------- | --------------------------------------- | -------------------- |
| `issue-labels.yml`          | Syncs T3 Tools issue label taxonomy     | **Disable**          |
| `issue-vouch.yml`           | Upstream contributor vouching on issues | **Disable**          |
| `pr-vouch.yml`              | Upstream contributor vouching on PRs    | **Disable**          |
| `pr-size.yml`               | Labels PRs by upstream size policy      | **Disable/Optional** |
| `pr-limits.yml`             | Limits open PRs per contributor         | **Disable**          |
| `stale-needs-more-info.yml` | Auto-closes stale upstream issues       | **Disable**          |

### C. Upstream Release, Signing & Web Preview (Disable / Do Not Run on Fork)

| Workflow File                       | Upstream Infrastructure / Secrets                                                                            | Fork Action                                                     |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------- |
| `release.yml`                       | `pingdotgg/t3code` guard; Cloudflare, Google Play, OpenAI, AUR, Vercel, Discord, Release App                 | **Disable** (replace with VS3 Code VSIX release workflow in M6) |
| `release-desktop.yml`               | Apple Developer ID (`CSC_*`, `APPLE_API_*`, `MACOS_PROVISIONING_PROFILE`), Azure Trusted Signing (`AZURE_*`) | **Disable**                                                     |
| `desktop-macos-preview.yml`         | macOS PR preview bundle                                                                                      | **Disable**                                                     |
| `desktop-macos-preview-publish.yml` | Signs/notarizes macOS PR preview with T3 Tools Apple certs                                                   | **Disable**                                                     |
| `publish-aur.yml`                   | Publishes `t3code-bin` to Arch AUR (`AUR_SSH_PRIVATE_KEY`)                                                   | **Disable**                                                     |
| `web-preview.yml`                   | Deploys to T3 Tools Vercel (`VERCEL_*`)                                                                      | **Disable**                                                     |
| `mobile-showcase-screenshots.yml`   | Generates iOS/Android App Store screenshots                                                                  | **Disable**                                                     |

### D. Upstream T3 Connect Relay Infrastructure (Disable)

| Workflow File               | Upstream Infrastructure / Secrets                                                                    | Fork Action |
| --------------------------- | ---------------------------------------------------------------------------------------------------- | ----------- |
| `deploy-relay.yml`          | Production T3 Connect relay (Cloudflare, PlanetScale, Axiom, Clerk, APNS, FCM, `T3CHAT_LINK_SECRET`) | **Disable** |
| `relay-preview.yml`         | Per-PR relay preview deployment                                                                      | **Disable** |
| `relay-preview-cleanup.yml` | Per-PR relay preview teardown                                                                        | **Disable** |

### E. Upstream Mobile EAS / Native Distribution (Disable)

| Workflow File                     | Upstream Infrastructure / Secrets                                           | Fork Action |
| --------------------------------- | --------------------------------------------------------------------------- | ----------- |
| `mobile-eas-preview.yml`          | Expo EAS preview (`EXPO_PREVIEW_TOKEN`)                                     | **Disable** |
| `mobile-eas-preview-build.yml`    | Reusable EAS preview builder                                                | **Disable** |
| `mobile-eas-preview-fork.yml`     | Fork PR EAS preview (`pull_request_target`)                                 | **Disable** |
| `mobile-eas-production.yml`       | Production mobile release (`EXPO_PRODUCTION_TOKEN`, `MOBILE_SOURCEMAPS_R2`) | **Disable** |
| `mobile-eas-production-build.yml` | Reusable EAS production builder                                             | **Disable** |
| `mobile-android-apk.yml`          | Mirrors signed Play Store APK (`GOOGLE_PLAY_SERVICE_ACCOUNT_JSON`)          | **Disable** |
| `mobile-dev-client.yml`           | Builds/caches native dev clients (`T3_NATIVE_CLIENT_WRITE_TOKEN`)           | **Disable** |
| `mobile-nitro-cd.yml`             | Builds/publishes `apps/mobile-nitro` (`APPLE_API_*`)                        | **Disable** |
| `mobile-fingerprint-check.yml`    | PR Expo native fingerprint check                                            | **Disable** |
| `mobile-fingerprint-label.yml`    | Applies Expo fingerprint labels                                             | **Disable** |

---

## 4. Upstream Runtime External Endpoints to Audit/Neutralize

When running `apps/server` under VS3 Code, note these upstream-default external URLs found in the audit:

- `apps/server/src/telemetry/AnalyticsService.ts:75`: defaults to `https://ingest.t3.codes` → VS3 Code managed server MUST launch with `T3CODE_TELEMETRY_ENABLED=0` and `T3CODE_OTEL_SDK_DISABLED=1` by default unless explicitly configured by the user.
- `apps/server/src/provider/ModelManifest.ts:29`: fetches `https://raw.githubusercontent.com/pingdotgg/t3code/main/apps/server/src/provider/model-manifest.json` → review whether to keep read-only fallback or point to fork/bundled manifest.
- `apps/server/src/cloud/publicConfig.ts`: build-time defines (`__T3CODE_BUILD_RELAY_URL__`, `__T3CODE_BUILD_CLERK_PUBLISHABLE_KEY__`, etc.) → leave unset in VS3 Code builds so T3 Connect cloud linking stays inactive unless self-hosted.

## M3 & M4 source divergence

The M3/M4 reference is `886f8e20d2c706867ec29f0a7a21ccdd1f0765f8`. Shared UI is imported and rebuilt in place. The extension adds a Vite configuration and entry under `apps/vscode/webview/`. The upstream-facing changes are confined to hash history, the primary environment adapter, first-run gating, the exported router, branding, and the `VS3CODE_WEBVIEW` `useOpenInPreferredEditor` hook in `apps/web/src/editorPreferences.ts` (+11/-0 lines). No provider adapter, server implementation, or wire contract was edited.

Before updating the base, inspect changes to `apps/web/vite.config.ts`, `apps/web/src/main.tsx`, `apps/web/src/appInit.tsx`, `apps/web/src/environments/primary/target.ts`, `apps/web/src/routes/__root.tsx`, `WsRpcGroup`, and Effect's RPC frame protocol. Build the original Web app and the extension from that checkout. Check each reused surface against [the provenance table](UI_COMPONENT_PROVENANCE.md). The single-chunk acknowledgement setting belongs to the message bridge. The Extension Host negotiates its independent acknowledgement window with the server.

```sh
git diff --stat 886f8e20d2c706867ec29f0a7a21ccdd1f0765f8 -- apps/web apps/server packages
git diff --check
```

## M6.1.3 Native Settings Rationalization Divergence

In `0.1.0-alpha.6`, VS3 Code adds a guarded `VS3CODE_WEBVIEW` presentation layer without modifying standalone desktop/web behavior:

- `apps/web/src/vs3ExtensionCapabilities.ts`: centralized capability policy (8-category IA, route redirects, search filtering/relocation, excluded theme shortcuts).
- `apps/web/src/components/settings/Vs3RelocatedSettings.tsx`: non-theme presentation controls relocated to Chat and Threads.
- Guarded `isVs3ExtensionWebview()` / `import.meta.env.VS3CODE_WEBVIEW` branches in `settingsSearch.ts`, `SettingsPanels.tsx`, `SourceControlSettings.tsx`, `ConnectionsSettings.tsx`, `CommandPalette.tsx`, `commandPaletteCommands.ts`, `ChatComposer.tsx`, and `useTheme.ts`.
- Native `contributes.commands` (38 total) and `contributes.keybindings` (10 scoped shortcuts) in `apps/vscode/package.json`.

The Alpha 6 closeout tightens the search classification to reviewed IDs. The webview leaves actionable diagnostics and pull-request navigation to VS Code and hides immediate artifact cleanup. Theme editor hosting and the old server keybinding write route are absent from the extension. These adaptations leave standalone routes, settings schemas, persisted fields, provider drivers, scheduler, and capture infrastructure in place. The extension host retains the existing workspace, environment and authorization gates. See the [milestone report](M6_1_3_SETTINGS_RATIONALIZATION_REPORT.md) for proof and remaining limitations.

## Alpha 7 local settings and feature parity

Phase A scopes the existing Settings adapter and puts the provider test environment in the VS3 Code validation path. The guarded project edits use the original server settings and project mutation contracts. The `apps/web` changes are scoped to VS3 Code. `ChatView` raises the draft project control above the loading overlay. `ProjectSettingsPanel` hides cross-checkout splitting, arbitrary icon files and destructive project removal. Phase B adds extension-host adapters for scoped history search, thread find, workspace entries and thread operations. It uses the original command, provider and project default contracts without changing their server implementations. See the [technical closeout](M6_1_3_TECHNICAL_CLOSEOUT_REPORT.md) and [parity report](M6_2_FEATURE_PARITY_REPORT.md).

## Alpha 8 bridge divergence

Alpha 8 adds exactly one bridge capability on top of the Alpha 7 surface: `vcs.switchRef`, forwarded
only for a `cwd` inside an associated workspace folder and only when the session already holds
`source-control:write`. The upstream `BranchToolbar` and thread branch switch call the same RPC, so no
component had to change. `vcs.createRef`, `vcs.createWorktree`, terminal and preview calls remain
outside the panel. Settings, project overrides, provider projection and trust checks are unchanged
from Alpha 7. The [ledger](M6_2_1_COMPLETION_LEDGER.md) records the remaining divergences per feature.
