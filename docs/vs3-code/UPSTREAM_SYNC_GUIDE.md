# VS3 Code — Upstream Sync Guide

**Upstream:** `https://github.com/pingdotgg/t3code` (`upstream` remote)
**Current Pinned Baseline:** `886f8e20d2c706867ec29f0a7a21ccdd1f0765f8`

## Upstream Delta Footprint

All VS3 Code extension code lives in `apps/vscode/`, `docs/vs3-code/`, and `.github/workflows/vs3code-validate.yml`. Only **7** upstream files in `apps/web/src/` carry minimal `VS3CODE_WEBVIEW` / `VS3CODE_BRIDGE_ORIGIN` guards (`appInit.tsx`, `branding.ts`, `TimelineAssistantRows.tsx`, `environments/primary/target.ts`, `main.tsx`, `routes/__root.tsx`, `editorPreferences.ts`). Zero upstream changes exist in `apps/server/`, `packages/contracts/`, or `packages/client-runtime/`.

## Merging Future Upstream Releases

1. `git fetch upstream`
2. Merge or rebase onto the target upstream tag/commit in a dedicated sync branch.
3. Inspect conflicts in the 7 guarded `apps/web/src/` files.
4. Check `scripts/lib/cli-external-packages.ts` against `apps/vscode/scripts/stage-server.mjs` `RUNTIME_EXTERNAL_PACKAGES`.
5. Run validation:
   - `vp run --filter t3 build:bundle`
   - `vp lint apps/vscode`
   - `vp run --filter vs3-code typecheck`
   - `vp run --filter vs3-code test`
   - `vp run --filter vs3-code package:vsix`
   - `node apps/vscode/test/extension-host/cleanInstallTest.mjs`
