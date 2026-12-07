# Native Diff and Checkpoints

- **Immutable Virtual Documents (`vs3-checkpoint:`):** `CheckpointContentProvider` reads historical blobs via `git show <ref>^:<path>` (`side=before`) and `git show <ref>:<path>` (`side=after`) within the thread's authorized `activeRoot`, capping previews at 2 MiB and guarding binary files.
- **Native Diff (`NativeDiffService`):** `vs3code.compareCheckpointFile` and `vs3code.compareCheckpointWithWorkingTree` invoke `vscode.diff` without writing historical content to disk.
- **Safe Restoration (`CheckpointRestoreService`):** `vs3code.restoreCheckpoint` blocks when an agent run is active/awaiting approval, when another thread is running in the same checkout, when `.git/index.lock` exists, or when unsaved editor buffers exist in the target checkout. After modal confirmation and immediate revalidation, it dispatches `orchestration.dispatchCommand` (`checkpoint.rollback`).
