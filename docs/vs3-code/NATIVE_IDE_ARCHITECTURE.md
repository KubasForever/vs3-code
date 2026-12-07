# Native IDE Architecture (M4)

The `apps/vscode/src/ide/` layer exposes host-validated IDE capabilities without duplicating server orchestration:

- `WorkspacePathGuard.ts`: Parses `abs`, relative, `file://`, `#L:C`, and `:line:col` references; canonicalizes via `realpathSync.native`; rejects `..` traversal, null bytes, unsupported URI schemes, and symlink escapes.
- `WorktreeResolver.ts`: Resolves `(environmentId, threadId)` to its authoritative `activeRoot` (`thread.worktreePath ?? project.workspaceRoot`) and never substitutes the primary repository for an isolated worktree.
- `FileNavigationService.ts`: Opens validated files in `vscode.ViewColumn.One` with line/column selection.
- `EditorContextService.ts`: Collects explicit current-file, selection (capped at 64 KiB), and Explorer multi-file context with dirty-buffer metadata (`isDirty`, `documentVersion`).
- `CheckpointUri.ts` & `CheckpointContentProvider.ts`: Serves immutable read-only `vs3-checkpoint:` documents from Git checkpoint refs with 2 MiB and binary guards.
- `NativeDiffService.ts`: Opens `vscode.diff` comparisons (checkpoint before/after and checkpoint-to-working-tree with unsaved buffer awareness).
- `CheckpointRestoreService.ts`: Enforces active-run, concurrent-thread, `.git/index.lock`, and dirty-buffer prechecks, shows modal preview confirmation, revalidates, and dispatches authoritative `checkpoint.rollback`.
- `TerminalBridge.ts`: Bridges server-managed agent terminals (`terminalOpen`, `terminalAttach`, `terminalWrite`, `terminalResize`, `terminalClose`) via `vscode.Pseudoterminal`.
- `GitIntegration.ts`: Passively refreshes `vscode.git` repositories on checkpoint/thread updates while respecting `.git/index.lock` and degrading gracefully if `vscode.git` is unavailable.
