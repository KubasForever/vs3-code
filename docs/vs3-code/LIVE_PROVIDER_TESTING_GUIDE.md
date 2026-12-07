# VS3 Code — Live Provider Testing Guide

Automated CI and M6.0 E2E suites use the deterministic `devReplay` provider so no paid API quotas are consumed. Use this guide to manually verify real providers (`codex`, `claudeAgent`, `cursor`, `opencode`, `pi`, etc.) after installing `vs3-code-0.1.0-alpha.1-darwin-arm64.vsix`.

## Steps

1. Ensure the provider CLI/auth is configured on your macOS host (VS3 Code never extracts or stores provider credentials; the managed server delegates to the host provider adapter).
2. Open a **disposable** Git repository in VS Code and grant Workspace Trust.
3. Run **VS3 Code: Start Server** and **VS3 Code: Open Agent**.
4. Select your configured provider/model in the model picker, send a prompt, and verify:
   - Streaming assistant output and tool calls render inside the webview.
   - Approval requests pause and resume on Accept/Decline.
   - Native file links open in VS Code editors, checkpoints appear in the **Checkpoints** view, and `vs3-checkpoint:` diffs open cleanly.
   - Checkpoint restore (`Restore Checkpoint`) works on an isolated worktree thread when the working tree is clean.
