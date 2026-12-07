# VS3 Code — Packaging & Release Architecture

## VSIX Layout (`vs3-code-0.1.0-alpha.1-darwin-arm64.vsix`)

- `extension/dist/extension.cjs` — Bundled VS Code Extension Host entry (`vp pack`).
- `extension/dist/server-supervisor.cjs` — Lease-supervised multi-window server watchdog.
- `extension/webview-dist/` — Built upstream `apps/web` React SPA + `third-party-licenses.json`.
- `extension/server/dist/bin.mjs` — Bundled `apps/server` ESM entry + chunks (no `.map` sourcemaps).
- `extension/server/node_modules/` — Dereferenced recursive runtime externals staged by `apps/vscode/scripts/stage-server.mjs` (stripped of `win32-*`, `linux-*`, and `darwin-x64` native prebuilds).
- `extension/media/` — `vs3code-icon.png` (128x128 PNG) and `vs3code-activitybar.svg`.
- `extension/LICENSE.txt`, `extension/readme.md`, `extension/package.json`.

## Managed Server Runtime Strategy

VS3 Code requires an external **Node.js >= 26** binary on the host machine (`vs3code.nodePath` setting or `PATH` / nvm / fnm / Homebrew / Vite+ runtime discovery in `NodeRuntimeDiscovery.ts`). This avoids bundling a ~100 MB Node binary inside the VSIX while keeping native `node:sqlite`, `node-pty`, and worker threads compatible with the host macOS ARM64 architecture.

## Build Pipeline

```sh
vp run --filter t3 build:bundle
vp run --filter vs3-code package:vsix
```

Outputs are placed in gitignored `release/`:

- `release/vs3-code-0.1.0-alpha.1-darwin-arm64.vsix`
- `release/vs3-code-0.1.0-alpha.1-darwin-arm64.vsix.sha256`
- `release/vs3-code-0.1.0-alpha.1-darwin-arm64.vsix.manifest.json`
- `release/vs3-code-0.1.0-alpha.1-darwin-arm64.sbom.json`
