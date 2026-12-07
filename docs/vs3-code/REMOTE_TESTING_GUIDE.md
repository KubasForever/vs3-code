# Remote & Cross-Platform Testing Guide

## Local macOS ARM64 Verification

```sh
vp run --filter t3 build:bundle
cd apps/vscode
vp run build
vp lint src test webview
vp run typecheck
vp run test
vp run test:extension-host
```

## Reproducing Unverified Remote / OS Targets

1. **Linux x64 / Windows x64:** Clone `feat/vscode-foundation`, run `vp i`, `vp run --filter t3 build:bundle`, `cd apps/vscode && vp run build && vp run test && vp run test:extension-host` with Node >= 26.
2. **Remote SSH / Dev Containers / WSL:** Open a remote folder in VS Code, launch the Extension Development Host (or install an internal test VSIX built without secrets/dev DBs), verify `TrustGuard` classifies `trusted-remote`, run a `devReplay` turn, open a remote file, attach selection context, open `vscode.diff`, and attach an agent terminal.
