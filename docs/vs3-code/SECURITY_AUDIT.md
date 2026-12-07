# Security Audit (M5)

Audited modules: `AgentPanel.ts`, `protocol.ts`, `rpcPolicy.ts`, `rpcSession.ts`, `webview/main.ts`, `WorkspacePathGuard.ts`, `WorktreeResolver.ts`, `CheckpointContentProvider.ts`, `CheckpointRestoreService.ts`, `TerminalBridge.ts`, `SecretStorageAdapter.ts`, `TrustGuard.ts`, `ServerManager.ts`, `MultiWindowCoordinator.ts`.

Verified controls:

1. **CSP & Origin Isolation:** `connect-src 'none'`, nonce-gated module script, `enableCommandUris: false`, `localResourceRoots` restricted to `webview-dist/`.
2. **Input & Frame Validation:** `PanelMessage` bounds socket IDs (`1..1e9`), frame payloads (`<= 24 MiB`), paths (`<= 4096`), and terminal IDs (`<= 128`). `decodeRpcFrame` strips client-supplied `headers` and caps `tag` (`128`) and `id` (`64`).
3. **Filesystem & Git Safety:** `CheckpointContentProvider` validates `ref` and path containment, uses `execFile("git", ...)` without shell interpolation, and caps previews at 2 MiB + binary detection.
4. **Adversarial Tests:** `WebviewProtocol.test.ts` (14 tests), `IdeCapabilities.test.ts` (4 tests), `M5PlatformAndSecurity.test.ts` (5 tests), `M4Hardening.integration.test.ts` (2 tests), `TrustGuard.test.ts` (4 tests), `RedactorAndSecrets.test.ts` (2 tests), and live workbench Restricted Mode + XSS probes.
