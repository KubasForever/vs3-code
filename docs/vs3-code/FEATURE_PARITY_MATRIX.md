# VS3 Code — Feature Parity Matrix (M6.0 macOS Private Alpha)

| Capability                                              | T3 Code Desktop/Web     | VS3 Code (`0.1.0-alpha.1-darwin-arm64`)                          | Status              |
| ------------------------------------------------------- | ----------------------- | ---------------------------------------------------------------- | ------------------- |
| Multi-agent React UI & timeline                         | Yes                     | Yes (direct `apps/web` bundle in CSP-hardened webview)           | Parity              |
| Native Environments / Threads / Checkpoints sidebar     | N/A                     | Yes (3 native `TreeDataProvider` views + 34 commands)            | VS Code Native      |
| Authenticated WebSocket RPC (`@t3tools/client-runtime`) | Yes                     | Yes (bearer token via `SecretStorage`, `--bootstrap-fd 3`)       | Parity              |
| Isolated state database (`statev2.sqlite`)              | `~/.t3/userdata`        | `globalStorage` or `vs3code.stateDir` (refuses `~/.t3/userdata`) | Hardened            |
| Multi-window coordination                               | Desktop single-instance | Lease-supervised `shared` or `isolated` mode                     | Parity              |
| File links, editor context, `vs3-checkpoint:` diffs     | Web/Desktop diffs       | Native VS Code editor, diff viewer, selection attach             | VS Code Native      |
| Checkpoint rollback (`restoreFiles: true`)              | Web/Desktop modal       | Native modal + untracked/worktree/lock fail-closed guard         | Hardened            |
| Managed terminal (`node-pty`)                           | Integrated terminal     | Native VS Code `Pseudoterminal` bridge                           | VS Code Native      |
| Passive Git branch/dirty sync                           | Built-in                | Native `GitIntegration`                                          | Parity              |
| Remote-SSH / Dev Containers / WSL / Linux / Windows     | Desktop/Web             | Fail-closed (`allowRemoteHost: false`), `G16–G20` deferred       | Deferred (M6.1)     |
| Live paid providers (`codex`, `claudeAgent`, etc.)      | Yes                     | Supported via host auth; unexecuted in CI (manual guide)         | Manual Verification |
