# VS3 Code — License, Trademark & Branding Migration Inventory

## 1. License & Third-Party Obligations

- **MIT License (`LICENSE`):**
  - Copyright notice `Copyright (c) 2026 T3 Tools Inc.` MUST be preserved in `LICENSE` and all copied/modified source distributions.
  - VS3 Code may add its own copyright notice for new original files under `apps/vscode/` and `docs/vs3-code/` while retaining the upstream MIT license.
- **Third-Party Licenses (`third-party-licenses/`, `third-party-licenses.config.json`):**
  - Upstream maintains SPDX v3.28.0 templates and 20 custom third-party notices synced via `vp run licenses:sync` (`scripts/sync-third-party-license-notices.ts`).
  - Any VS3 Code VSIX distribution MUST include `LICENSE` and a generated `THIRD_PARTY_NOTICES.txt` covering all bundled npm dependencies.

---

## 2. Trademark Compliance (`TRADEMARK.md`)

Per `TRADEMARK.md`, the MIT license covers **source code only** and does **not** grant rights to:

- Names: **T3 Code**, **T3 Connect**, **T3 Tools**
- Marks/Assets: `T3Wordmark`, `assets/` icons/logos, visual trade dress
- Official domains & store listings: `t3.codes`, `app.t3.codes`, `github.com/pingdotgg/t3code`, `t3` on npm, `com.t3tools.t3code`

**Mandatory Fork Compliance Rules:**

1. **Independent Branding:** Use **VS3 Code** name, custom VS3 Code icons (`apps/vscode/media/`), and independent Marketplace publisher ID (never `t3tools` or `pingdotgg`).
2. **Prominent Unofficial Disclosure:** Display clearly in `README.md`, VSIX `README.md`, Marketplace listing, and extension welcome/about views:
   > _"VS3 Code is an unofficial, independent open-source fork based on the MIT-licensed T3 Code source code. It is not affiliated with, endorsed by, or maintained by T3 Tools, Inc."_
3. **Factual Attribution Only:** Plain-text attribution to `pingdotgg/t3code` is permitted; never reuse `T3Wordmark` or `assets/` icons in distributed packages.

---

## 3. Concrete Branding Migration Inventory

To balance strict trademark compliance with low-conflict upstream merging, branding items are categorized into **3 tiers**:

### Tier 1 — MUST Be Independent in VS3 Code Extension (M1–M6, User-Facing)

| Surface / Artifact                   | Upstream Source / Pattern                                                                                                                                                                        | VS3 Code Action                                                                                                                                                                             |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| VS Code Extension Manifest           | N/A (new `apps/vscode/package.json`)                                                                                                                                                             | Use `displayName: "VS3 Code"`, independent publisher/name (`vs3-code`), custom command prefix (`vs3code.*`), custom view container ID (`vs3code`), custom URI scheme (`vs3-checkpoint://`). |
| Extension & Activity Bar Icons       | `assets/{dev,nightly,prod}/`, `apps/web/src/components/T3Wordmark.tsx`                                                                                                                           | **Do NOT reuse.** Create original SVG/PNG assets under `apps/vscode/media/`.                                                                                                                |
| Webview Titles, Welcome & About Copy | `apps/web/src/branding.ts` (`APP_BASE_NAME = "T3 Code"`), `T3Wordmark` (used in `SidebarChrome.tsx:192`, `standalone-page.tsx:27`, `TimelineToolActivityIcon.tsx:249`, `V2LifecycleRow.tsx:160`) | Use `"VS3 Code"` + unofficial fork notice in `apps/vscode/webview/`. Replace `T3Wordmark` if any shared timeline row component is reused.                                                   |
| Default Local State Directory        | `apps/server/src/config.ts` (`~/.t3`), `apps/desktop/src/app/DesktopUserData.ts`                                                                                                                 | Launch managed server with `--base-dir` pointing to VS Code `globalStorageUri` or `~/.vs3-code`.                                                                                            |
| Telemetry & External Links           | `apps/server/src/telemetry/AnalyticsService.ts:75` (`https://ingest.t3.codes`), `apps/web/src/legalLinks.ts`, `apps/web/src/branding.ts` (`t3.codes/download`, `t3.codes/mobile`)                | Disable upstream telemetry (`T3CODE_TELEMETRY_ENABLED=0`); link help/issues/docs strictly to `https://github.com/KubasForever/vs3-code`.                                                    |
| Fork Root Documentation              | `README.md` (currently references `t3.codes`, `app.t3.codes`, `com.t3tools.t3code`, `T3Tools.T3Code`, `t3` CLI, App Store ID `6787819824`)                                                       | Update fork `README.md` before public release (M6) with VS3 Code identity, installation instructions, and prominent unofficial fork disclosure.                                             |

### Tier 2 — Upstream Surfaces Not Distributed by VS3 Code (Do Not Ship; Leave Untouched for Merge Hygiene)

These upstream apps are **not** built or published by VS3 Code. Leaving them untouched avoids merge conflicts while ensuring zero trademark exposure as long as they are never published:

| Upstream Path                        | Protected Branding Found                                                                                                                     | Policy                                                                                                    |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `apps/desktop/`                      | `productName: "T3 Code (Beta)"`, `com.t3tools.t3code`, `t3code://`, DMG SVGs with T3Wordmark, GNOME/KDE `snap-shot@t3.codes`, `RELEASES_URL` | Do not build or publish from fork.                                                                        |
| `apps/mobile/`, `apps/mobile-nitro/` | `com.t3tools.t3code`, App Store / Play Store metadata                                                                                        | Do not build or publish from fork.                                                                        |
| `apps/marketing/`                    | `astro.config.mjs` (`site: "https://t3.codes"`), `src/i18n/*.ts`                                                                             | Do not deploy from fork.                                                                                  |
| `apps/web/`                          | `index.html`, `manifest.webmanifest`, `InstallT3Commands.tsx`, `MobileAppSettingsRow.tsx`, `bootError.ts`                                    | Do not deploy standalone hosted web from fork; reuse only decoupled components in `apps/vscode/webview/`. |
| `assets/`                            | Apple Icon Composer `.icon` projects and exported T3 icons                                                                                   | Never bundle into `apps/vscode` VSIX.                                                                     |

### Tier 3 — Internal Technical Identifiers (Retain for Upstream Merge Compatibility)

| Identifier Group           | Examples Found in Repo                                                                                                                                                                          | Rationale for Keeping Internal                                                                                                                                               |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Workspace Package Scopes   | 40 packages under `@t3tools/*` (`@t3tools/contracts`, `@t3tools/client-runtime`, `@t3tools/shared`, `@t3tools/provider-*`), `apps/server` (`t3`)                                                | Private monorepo internal imports only (not published to npm). Renaming breaks every `git merge upstream/main`.                                                              |
| Environment Variables      | 125+ `T3CODE_*` env vars (`T3CODE_HOME`, `T3CODE_PORT`, `T3CODE_MODE`, `T3CODE_TELEMETRY_ENABLED`, etc.)                                                                                        | Consumed directly by upstream `apps/server/src/cli/config.ts`. Expose VS3 Code settings (`vs3code.*`) to users and map internally to `T3CODE_*` when spawning `apps/server`. |
| Git Ref / Schema Constants | `refs/t3/orchestration-v2/checkpoints`, `t3.json` (`T3_PROJECT_FILE_SCHEMA_URL`), `/.well-known/t3/environment`                                                                                 | Required for wire and repository interoperability with upstream `apps/server`.                                                                                               |
| Server Hardcoded Text      | `apps/server/src/project/ManagedProjectFolders.ts:206` (`"Created in [T3 Code](https://t3.codes)."`), `apps/server/src/triage/TriageService.ts:19`, `apps/server/src/policy/policyTemplates.ts` | Low priority; audit in M6 if exposed to VS3 Code users via PR/project generation.                                                                                            |
