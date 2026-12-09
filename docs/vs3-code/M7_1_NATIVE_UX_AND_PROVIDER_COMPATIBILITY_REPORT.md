# VS3 Code — M7.1: Native UX Polish, Attachment Repair & Live Provider Compatibility Report

## Verdict

**`M7_1_NATIVE_UX_AND_PROVIDER_READY`**

## 1. Task A — Image Attachment Upload Repair (`B09`)

- **Root Cause:** `assets.createUrl` returns `/api/assets/...` URLs, which `VsCodeClientRuntime.fetchAttachmentAsset` rejected with HTTP `403` and `apps/vscode/webview/main.ts` rejected with `501` in both `window.fetch` and `rewriteAttachmentImage`.
- **Fix:**
  - `apps/vscode/src/runtime/VsCodeClientRuntime.ts`: Allowed `pathname.startsWith("/api/assets/")` for `GET`/`HEAD` in `fetchAttachmentAsset`, and added `createAttachmentUploadUrl` and `createAttachmentAssetUrl`.
  - `apps/vscode/webview/main.ts`: Allowed `/api/assets/` in `window.fetch` and `rewriteAttachmentImage`.
- **Verification:**
  - `apps/vscode/test/integration/M62ParityCluster1.integration.test.ts` (`B09`): `POST` upload (`204`), `GET /api/assets/...` (`200`), byte-equal PNG round-trip.
  - Installed Alpha 11 (`apps/vscode/test/extension-host/cleanInstallTest.mjs`): PNG attachment upload in draft, preview rendering (`attachment-uploaded.png`), zero `'upload failed'` errors, and attachment removal with confirmation dialog.
  - Promoted `B09` in `docs/vs3-code/FEATURE_PARITY_MATRIX.md` to `VERIFIED_SUPPORTED` (`50/70 = 71.4%`).

## 2. Task B — Model Picker Thinking Level Layout

- **Fix (`apps/vscode/webview/sidebar.css`):**
  - Widened `[data-model-picker-effort]` to `clamp(128px, 34%, 156px)` with `1px solid var(--border)` separator.
  - Set `[data-effort-row]` to `min-height: 32px`, `padding: 5px 8px`, `gap: 6px`, `font-size: 12.5px`.
  - Added `@media (max-width: 339px)` stacked layout (`flex-direction: column`, `max-height: min(380px, 64dvh)`, `min-height: 120px` on `[data-model-picker-content]`).
- **Verification:** Installed `cleanInstallTest.mjs` verified 12 workbench combinations (`280px`, `300px`, `320px`, `400px`, `480px`, `600px` × `900px` and `590px` heights) with zero clipping (`release/evidence/m71/picker-{280,320,400,600}px.png`).

## 3. Task C — History & Search Navigation Cleanup

- **Fix (`apps/web/src/components/sidebar/SidebarChrome.tsx`):** `SidebarChromeFooter` returns `null` when `vs3PresentationMode() !== null`, removing `[data-sidebar="footer"]` and `SidebarUtilityMenu` from VS3 Code History and Search DOM while leaving standalone T3 Code unchanged.
- **Verification:** Installed `cleanInstallTest.mjs` asserted `[data-sidebar="footer"]` count === 0 in History (`release/evidence/m71/04-history-drawer.png`). `"No threads yet"` in empty workspaces is expected `Sidebar.tsx` behavior when no threads exist for the workspace. Settings and Provider Usage remain accessible via the conversation overflow menu and `VS3 Code: Show Provider Usage`.

## 4. Task D — Antigravity Runtime Update & Live Usage

- **Runtime Update:** `/Users/kubasforever/.local/bin/agy` updated from `1.5.12` to `1.5.27` via official `agy update`, preserving Google authentication.
- **Live Read-Only Verification (`agy usage --json`):** Returned `status: SUCCESS` with two separate quota pools:
  - `Gemini Models`: `gemini-weekly` (`22.6%` left, resets `2026-12-14T11:43:49Z`), `gemini-5h` (`67.9%` left, resets `2026-12-09T15:03:18Z`).
  - `Claude and GPT models`: `3p-weekly` (`16.3%` left, resets `2026-12-14T16:00:31Z`), `3p-5h` (`100%` left).
- **Pool Isolation (`apps/web/src/components/chat/modelQuotaIndicator.ts`):** Isolated `gemini-*` windows to Gemini models and `3p-*` windows to Claude/GPT models so shared pools never cross-contaminate badges.

## 5. Acceptance Gates

| Gate                                                                 | Status | Evidence                                                                         |
| -------------------------------------------------------------------- | ------ | -------------------------------------------------------------------------------- |
| G01–G04 (Attachment repair & security)                               | PASS   | `M62ParityCluster1.integration.test.ts` + `attachment-uploaded.png`              |
| G05–G07 (Model picker layout & features)                             | PASS   | `picker-{280,320,400,600}px.png` + 12 viewport checks                            |
| G08–G09 (History/Search footer & access)                             | PASS   | `04-history-drawer.png` (`[data-sidebar="footer"]` = 0), `14-provider-usage.png` |
| G10–G14 (Antigravity update, usage, pools, privacy)                  | PASS   | `agy 1.5.27`, live `agy usage --json`, `modelQuotaIndicator.test.ts`             |
| G15–G18 (Themes, regression, Alpha 10→11 upgrade, reproducible VSIX) | PASS   | `vp run check:changed`, `cleanInstallTest.mjs`, 2 byte-identical VSIX builds     |
