# VS3 Code — M6.0 Installable macOS ARM64 Private Alpha Report

**Artifact:** `release/vs3-code-0.1.0-alpha.1-darwin-arm64.vsix`
**SHA-256:** `c02070cd552b4c25574934c2b29e1fb1e6a3f3b26a8c8625bcaed9e0f3f6b018`
**Size:** `113,187,395` bytes (`107.94 MB`, `4,258` packaged files)
**Target:** `darwin-arm64` (macOS Apple Silicon)
**Branch:** `feat/vscode-foundation`
**Upstream Baseline:** `pingdotgg/t3code` (`886f8e20d2c706867ec29f0a7a21ccdd1f0765f8`)

## Verdict

`M6_0_MACOS_PRIVATE_ALPHA_READY`

## What Was Built & Verified

1. **Self-Contained VSIX Packaging (`apps/vscode/package.json`, `scripts/stage-server.mjs`, `.vscodeignore`):**
   - Extension Host bundle (`dist/extension.cjs`, `dist/server-supervisor.cjs`).
   - Upstream React Webview bundle (`webview-dist/` + `third-party-licenses.json`).
   - Self-contained managed server (`server/dist/bin.mjs` + `server/node_modules/` with recursive pnpm runtime externals including `node-pty` and `@yuuang/ffi-rs-darwin-arm64`, stripped of `win32`/`linux`/`darwin-x64` prebuilds and `.map` sourcemaps).
   - `ServerEntryDiscovery.ts` resolves `${extensionPath}/server/dist/bin.mjs` first with zero reliance on repository paths.
   - Independent VS3 Code branding (`media/vs3code-icon.png` 128x128 PNG, `media/vs3code-activitybar.svg`), MIT `LICENSE` preserving `Copyright (c) 2026 T3 Tools Inc.`, and `apps/vscode/README.md`.

2. **Clean-Install, Upgrade, Restricted Mode, & Uninstall E2E (`apps/vscode/test/extension-host/cleanInstallTest.mjs`):**
   - Installed `vs3-code-0.1.0-alpha.1-darwin-arm64.vsix` into an isolated `--user-data-dir` and `--extensions-dir` using VS Code `Contents/Resources/app/bin/code --install-extension ... --force` from an unrelated temp `cwd`.
   - Launched VS Code **without** `--extensionDevelopmentPath` and **without** `VS3CODE_SERVER_ENTRY_PATH`.
   - Verified Activity Bar `VS3 Code` container, Environments/Threads/Checkpoints views, `VS3 Code: Ready` status bar, `VS3 Code: Open Agent` command opening the upstream T3 Code React UI inside the webview iframe, and isolated `userdata/statev2.sqlite` creation.
   - Verified VSIX reinstall/upgrade + restart persistence over existing `stateDir`.
   - Verified Restricted Mode blocks server startup and webview creation in untrusted workspaces.
   - Verified clean `--uninstall-extension kubasforever.vs3-code` removal.

3. **Outstanding Non-macOS Gates Preserved:**
   - M5 `G16–G20` (Linux x64, Windows x64, Remote-SSH, Dev Containers, WSL) remain `BLOCKED` and deferred to M6.1.
   - `vs3code.experimental.allowRemoteHost` defaults to `false` (fail-closed).
