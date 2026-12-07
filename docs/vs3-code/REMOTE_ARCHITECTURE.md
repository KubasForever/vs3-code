# Remote Architecture

VS3 Code declares `"extensionKind": ["workspace"]` in `apps/vscode/package.json`:

- **Workspace Host (Local or Remote SSH / Dev Container / WSL):**
  - Runs the VS Code Extension Host, `ServerManager`, `serverSupervisor`, `apps/server` (Node >= 26, `node:sqlite`, `node-pty`), `VsCodeClientRuntime`, `WorkspaceSync`, `WorktreeResolver`, `FileNavigationService`, `EditorContextService`, `CheckpointContentProvider`, `CheckpointRestoreService`, `TerminalBridge`, and `GitIntegration`.
  - `apps/server` binds strictly to loopback (`127.0.0.1`) on the workspace host; no ports are auto-forwarded and no public relay is introduced.
- **Local UI Workbench:**
  - Renders the upstream T3 Code React webview (`webview-dist/`) inside VS Code's `WebviewPanel`, communicating exclusively with the Extension Host over `postMessage` (`connect-src 'none'`).
- **Identity & Trust:**
  - `buildHostWorkspaceIdentity` hashes `(remoteName, authority, platform, arch, hostname, canonicalPath)` so identical paths across local and remote hosts never collide.
  - `TrustGuard` classifies `trusted-remote` when `vscode.env.remoteName` is set and `vscode.workspace.isTrusted` is true, and blocks `untrusted` (Restricted Mode) and `unsupported-virtual` (`vscode-vfs`, `memfs`) workspaces.
