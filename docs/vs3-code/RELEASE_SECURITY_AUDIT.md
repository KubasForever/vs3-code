# VS3 Code — Release Security Audit (M6.0)

**Artifact:** `release/vs3-code-0.1.0-alpha.1-darwin-arm64.vsix`
**SHA-256:** `c02070cd552b4c25574934c2b29e1fb1e6a3f3b26a8c8625bcaed9e0f3f6b018`

## Supply-Chain & Packaging Controls

- **Excluded Dev/Test Artifacts:** `.vscodeignore` excludes `src/**`, `test/**`, `scripts/**`, `webview/**`, `dist/test/**`, `**/*.map`, `tsconfig.json`, and `vite.config.ts` from the `.vsix`.
- **No Secrets / Credentials:** Verified no API keys, tokens, `.env`, or `~/.t3/userdata` fixtures are packaged; runtime credentials stay in VS Code `SecretStorage` keyed by `stateDirHash`.
- **Inherited GitHub Actions Audit:** All 31 inherited upstream workflows under `.github/workflows/` remain untouched and unpushed; fork validation uses dedicated read-only `.github/workflows/vs3code-validate.yml` (`permissions: contents: read`, zero publishing or secrets).

## Runtime Security Boundaries

- **Webview CSP:** `connect-src 'none'`, nonce-gated scripts, `enableCommandUris: false`, typed Effect Schema `postMessage` bridge (`protocol.ts`).
- **Scoped Webview RPC Allowlist:** `PANEL_RPC_METHODS` (`12` methods) + `isConversationCommand` block `checkpoint.rollback`, `thread.delete`, `terminal.*`, `git.*`, and `server.updateSettings` from untrusted webview frames.
- **Workspace Trust & Remote Fail-Closed:** Untrusted workspaces enter Restricted Mode (no server start, no webview). Unverified `trusted-remote` hosts fail closed by default (`vs3code.experimental.allowRemoteHost: false`).
- **Checkpoint Data Integrity:** `CheckpointRestoreService` + `CheckpointSafety.ts` fail closed on uncommitted tracked changes, untracked non-ignored files, dirty VS Code buffers, active runs, and worktree `index.lock`.
