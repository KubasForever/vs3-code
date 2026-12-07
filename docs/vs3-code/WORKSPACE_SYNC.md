# VS3 Code — Workspace Synchronization Model (M2)

## 1. Canonical Workspace Identity (`src/workspace/WorkspaceIdentity.ts`)

- Every open VS Code `WorkspaceFolder` is classified by `uri.scheme`:
  - `scheme !== "file"` (virtual/unsupported schemes such as `vscode-vfs:`) is rejected and recorded in `unsupportedSchemes`; never registered as a local project.
  - Local folders are canonicalized via `NodeFS.lstatSync` + `NodeFS.realpathSync`.
  - Symlinks and aliases pointing to the same physical directory collapse deterministically to a single canonical path (`seenCanonical` deduplication).
  - Missing or deleted directories canonicalize their nearest existing ancestor and are flagged `exists: false`.

## 2. Deterministic Project Resolution (`src/workspace/ProjectResolver.ts`)

- Authoritative server projects (`OrchestrationProjectShell` from `subscribeShell`) are indexed by canonicalized `workspaceRoot` (excluding archived projects).
- Matching uses exact canonical path equality — never display names or unchecked string-prefix matching.
- Each open local folder resolves cleanly into one of three disjoint buckets:
  1. `associations`: matched to an existing server `ProjectId` (single-folder and multi-root supported).
  2. `unregisteredFolders`: existing local folder not yet registered on the server.
  3. `missingFolders`: folder path does not currently exist on disk.

## 3. Synchronization Lifecycle & Safety Rules (`src/workspace/WorkspaceSync.ts`)

- **Initial Activation & Folder Changes:** Subscribes to `vscode.workspace.onDidChangeWorkspaceFolders` and `TrustGuard.onDidChangeTrust`, recomputing associations purely in memory with zero server write side-effects (preventing feedback loops).
- **No Silent Project Deletion:** Removing a folder from a VS Code workspace removes only the local association; it **never** deletes the server-side project.
- **Explicit Registration Only:** Unknown workspaces require an explicit user action (`VS3 Code: Register Current Workspace as Project`), gated by `TrustGuard.assertCanRunWorkspaceWrite` and per-path single-flight deduplication (`#inFlightRegistrationRoots`). Re-registering an already-associated folder returns the existing `ProjectId` without creating a duplicate.
- **No Active-Editor Hijacking:** Switching editor tabs never switches, creates, or executes agent sessions.
- **Restricted Mode & Virtual Workspaces:** In untrusted or virtual workspaces, associations remain empty and registration is hard-blocked at the execution boundary.
