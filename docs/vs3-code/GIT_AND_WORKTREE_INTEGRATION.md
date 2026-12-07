# Git and Worktree Integration

- **Worktree Resolution (`WorktreeResolver`):** Resolves `ThreadViewModel.worktreePath` vs `Project.workspaceRoot`. When a thread owns an isolated worktree, `getAuthorizedRoots(envId, threadId)` returns only that worktree so file navigation, context attachment, diffs, and terminals never silently fall back to the primary repository.
- **Passive `vscode.git` Sync (`GitIntegration`):** Uses `vscode.extensions.getExtension("vscode.git")` when active, schedules debounced `repo.status()` refreshes on checkpoint/thread updates, skips locked `.git/index.lock` repos, and never auto-stages, commits, resets, stashes, or pushes.
- **Open Worktree Window:** `vs3code.openWorktreeWindow` prompts with a modal confirmation before opening a thread's worktree in a new VS Code window (`vscode.openFolder`).
