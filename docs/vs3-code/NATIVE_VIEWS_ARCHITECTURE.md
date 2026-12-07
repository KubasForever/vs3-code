# VS3 Code — Native Views Architecture (M2)

## 1. Activity Bar & View Container

Registered in `apps/vscode/package.json` under `contributes.viewsContainers.activitybar`:

- **Container ID:** `vs3code` (`title: "VS3 Code"`)
- **Icon:** `apps/vscode/media/vs3code-activitybar.svg` — original monochrome SVG using `stroke="currentColor"` for native Light, Dark, and High Contrast theme compatibility (zero T3 Code proprietary assets).
- **Views (`contributes.views.vs3code`):**
  1. `vs3code.environments` — **Environments** (`EnvironmentsTreeProvider`)
  2. `vs3code.threads` — **Threads** (`ThreadsTreeProvider`)
  3. `vs3code.checkpoints` — **Checkpoints** (`CheckpointsTreeProvider`)
- **Context Keys:** `vs3code.restricted`, `vs3code.connected`, `vs3code.hasWorkspace` drive `viewsWelcome` empty/restricted/disconnected prompts and `view/title` + `view/item/context` menus.

---

## 2. Reactive State & Single-Socket Architecture

All three `TreeDataProvider`s share **one** Extension Host `@t3tools/client-runtime` WebSocket connection (`VsCodeClientRuntime`) — never spawning per-view sockets:

```text
apps/server (/ws)
   │  orchestration.subscribeShell (single shared stream)
   ▼
VsCodeClientRuntime ──► SubscriptionCoordinator ──► ViewStateStore (coalesced ~32ms)
                                                        ├──► EnvironmentsTreeProvider
                                                        ├──► ThreadsTreeProvider
                                                        └──► CheckpointsTreeProvider
```

- **`ViewStateStore` (`src/state/ViewStateStore.ts`):**
  - Isolates state per `EnvironmentId` (`Map<EnvironmentId, InternalEnvironmentState>`).
  - Hydrates from `OrchestrationV2ShellSnapshot`, applies incremental `OrchestrationV2ShellStreamItem` updates (`project.updated`, `project.removed`, `thread.updated`, `thread.patched`, `thread.removed`, `cursor`, `snapshot-required`).
  - Deduplicates strictly older replayed sequences (`item.sequence < env.lastSequence`) while allowing multi-item updates sharing the same domain event sequence (e.g., archive/restore transitions).
  - Marks environments & threads `stale` on disconnect/reconnect and requests a clean full snapshot (`forceFullSnapshot: true`) on recovery.
  - Coalesces burst updates via a bounded 32ms flush timer so 1,000+ streamed events collapse into minimal tree redraws.

---

## 3. Native Views & Contracts

### Environments View (`src/views/environments/EnvironmentsTreeProvider.ts`)

- Displays environments (`env:<environmentId>`) and child projects (`proj:<environmentId>:<projectId>`).
- Shows connection status, environment kind (`local-managed` | `remote`), canonical `workspaceRoot`, and active workspace association badge. Never exposes tokens, secrets, or bootstrap material.
- Actions: Refresh, Connect/Reconnect, Disconnect, Register Current Workspace as Project, Open Project in VS Code.

### Threads View (`src/views/threads/ThreadsTreeProvider.ts`)

- Groups threads into `Active Threads` and `Archived Threads` with stable IDs (`thread:<environmentId>:<threadId>`) and bounded rendering (`250` per group).
- Status mapping (`deriveThreadDisplayStatus` in `src/state/OrchestrationProjection.ts`) derived strictly from `OrchestrationV2ThreadShell.status`, `pendingRuntimeRequest`, and `stale`:
  - `stale` → `Disconnected / Stale`
  - `pendingRuntimeRequest !== null` → `Awaiting approval`
  - `preparing | queued | starting | running | waiting` → `Running`
  - `completed` → `Completed`, `failed` → `Failed`, `cancelled | interrupted` → `Cancelled`, `idle | rolled_back` → `Idle`
- Actions: Create Thread, Rename Thread (`thread.metadata.update`), Refresh, Cancel Active Turn (`run.interrupt` / `thread.stop`, modal confirmation), Archive (`thread.archive`, modal confirmation) / Restore (`thread.unarchive`), Reveal Active Workspace Thread, Open Thread Details (read-only markdown preview; M3 webview integration boundary).

### Checkpoints View (`src/views/checkpoints/CheckpointsTreeProvider.ts`)

- Read-only discovery backed by `OrchestrationV2ThreadProjection.checkpoints` & `checkpointScopes` (`toCheckpointViewModels`).
- Displays label/turn ordinal, thread title, `capturedAt`, status, changed file count & `+/-` totals.
- Actions: Refresh Checkpoints, Open Checkpoint Details (read-only markdown). Restore and native diff review are explicitly deferred to M4.
