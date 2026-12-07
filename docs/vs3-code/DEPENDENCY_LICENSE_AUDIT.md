# VS3 Code — Dependency & License Audit (M6.0)

**Target:** `vs3-code-0.1.0-alpha.1-darwin-arm64.vsix`
**Extension License:** MIT (`apps/vscode/LICENSE`, preserving `Copyright (c) 2026 T3 Tools Inc.`)
**SBOM:** `release/vs3-code-0.1.0-alpha.1-darwin-arm64.sbom.json`

## Summary of Bundled Dependencies

1. **Extension Host (`dist/*.cjs`):** Bundled from `@t3tools/contracts`, `@t3tools/client-runtime`, `@t3tools/shared`, `effect`, `ws`, `@noble/hashes`, `generaltranslation` (MIT / Apache-2.0 / ISC).
2. **Webview (`webview-dist/`):** Upstream `apps/web` build emits `webview-dist/third-party-licenses.json` alongside chunks (`2` top-level license entries).
3. **Staged Server Runtime (`server/node_modules/`, `22` packages):**
   - `MIT`: `15` packages
   - `ISC`: `2` packages
   - `Apache-2.0`: `2` packages
   - `LGPL-3.0`: `1` package (`@breezystack/lamejs@1.2.7`) — dynamically loaded external module in `server/node_modules/@breezystack/lamejs`, preserving LGPL-3.0 relinkability.
   - `SEE LICENSE IN LICENSE.md`: `2` packages (`@cursor/sdk@1.5.5`, `@cursor/sdk-darwin-arm64@1.5.5`) — proprietary Cursor SDK packages preserved with their `LICENSE.md` in `server/node_modules/@cursor/`.

## Compliance Notes

- Upstream MIT copyright notice (`Copyright (c) 2026 T3 Tools Inc.`) is preserved in root `LICENSE`, `apps/vscode/LICENSE`, and `apps/vscode/README.md`.
- T3 Code trademarks are excluded per `TRADEMARK.md`; extension uses independent **VS3 Code** branding (`kubasforever.vs3-code`, `media/vs3code-icon.png`, `media/vs3code-activitybar.svg`).
- No GPLv3-only dependencies are bundled.
