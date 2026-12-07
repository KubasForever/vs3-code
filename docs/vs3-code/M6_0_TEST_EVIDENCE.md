# VS3 Code — M6.0 Test Evidence

## 1. Clean-Install VSIX E2E (`node apps/vscode/test/extension-host/cleanInstallTest.mjs`)

- **Command:** `node apps/vscode/test/extension-host/cleanInstallTest.mjs`
- **VSIX Installed:** `release/vs3-code-0.1.0-alpha.1-darwin-arm64.vsix` (`kubasforever.vs3-code@0.1.0-alpha.1`)
- **Result:** `EXIT 0` (`ALL CLEAN-INSTALL, UPGRADE & UNINSTALL CHECKS PASSED!`)
  - `[clean-install] Trusted launch + webview + isolated SQLite PASS`
  - `[clean-install] Upgrade + restart persistence PASS`
  - `[clean-install] Restricted Mode PASS`
  - `[clean-install] ALL CLEAN-INSTALL, UPGRADE & UNINSTALL CHECKS PASSED!`
- **Visual Capture:** `release/evidence/clean-install-workbench.png`

## 2. Packaging & Integrity Verification

- `vp run --filter vs3-code package:vsix`: PASS (`4,258` files, `107.94 MB`)
- `shasum -a 256 release/vs3-code-0.1.0-alpha.1-darwin-arm64.vsix`: `c02070cd552b4c25574934c2b29e1fb1e6a3f3b26a8c8625bcaed9e0f3f6b018`
- Manifest: `release/vs3-code-0.1.0-alpha.1-darwin-arm64.vsix.manifest.json`
- SBOM: `release/vs3-code-0.1.0-alpha.1-darwin-arm64.sbom.json`
- Standalone server smoke test (`node apps/vscode/server/dist/bin.mjs --mode desktop --port 54888 --host 127.0.0.1 --base-dir <tmp>`): stayed alive cleanly until 3s timeout (`ETIMEDOUT`, zero missing module errors).

## 3. Extension Unit, Integration, & Multi-Version Host Regression (M5.1 + M6.0)

- `vp run --filter vs3-code typecheck`: PASS (`0` errors)
- `vp lint apps/vscode`: PASS (`0` warnings, `0` errors across `65` files)
- `vp run --filter vs3-code test`: PASS (`15` test files, `63/63` tests)
- `vp run --filter vs3-code test:extension-host` (VS Code `1.148.0`): PASS
- `VS3CODE_VSCODE_EXECUTABLE=...1.96.0... node apps/vscode/test/extension-host/runTest.mjs` (VS Code `1.96.0`): PASS
- `packages/client-runtime/src/connection/supervisor.test.ts` (3 isolated runs): PASS (`59/59` each)
- `vp run --filter @t3tools/contracts typecheck`, `@t3tools/client-runtime typecheck`, `@t3tools/web typecheck`, `vp run i18n:check`: PASS
