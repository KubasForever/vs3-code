# Terminal Integration

`TerminalBridge` implements `vscode.Pseudoterminal` over the upstream server's `terminalOpen`, `terminalAttach`, `terminalWrite`, `terminalResize`, and `terminalClose` RPCs:

- `vs3code.openAgentTerminal`: Attaches a native VS Code terminal view to the thread's managed server terminal in its authorized `activeRoot` / `worktreePath`, streaming ANSI/Unicode output and forwarding authorized keyboard input and resize dimensions.
- **Detachment vs Termination:** Closing the VS Code terminal panel detaches the `terminalAttach` stream (`dispose()`) without killing the server-owned agent process. Explicit termination is performed only via `vs3code.terminateAgentTerminal` (`terminalClose`).
