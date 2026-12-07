# Remote Authentication & Credential Isolation

- **Host-Owned SecretStorage:** `SecretStorageAdapter` stores bootstrap/readiness secrets and bearer/DPoP credentials in VS Code's `ExtensionContext.secrets` keyed by `stateDirHash(stateDir)` and environment/account IDs.
- **No Webview Credentials:** `AgentPanel.ts` passes only `ServerAuthDescriptor` metadata (`policy`, `bootstrapMethods`, `sessionMethods`, `sessionCookieName`) and `PANEL_SCOPES` (`orchestration:read`, `orchestration:operate`) to the webview. `publicSettings` strips `providerInstances[*].config`.
- **No Cross-Host Leakage:** `SecretStorageAdapter` namespaces keys per `stateDir` (`M5PlatformAndSecurity.test.ts`). Local provider credentials are never copied to remote hosts.
- **Upstream Auth Preserved:** `packages/client-runtime` (`bootstrapRemoteBearerSession`, DPoP proof, token renewal) and `apps/server` auth policies remain unmodified.
