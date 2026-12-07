import type {
  CheckpointId,
  CheckpointScopeId,
  EnvironmentId,
  OrchestrationV2Checkpoint,
  OrchestrationV2CheckpointScope,
  OrchestrationV2ThreadShell,
  ProjectId,
  RunId,
  ThreadId,
} from "@t3tools/contracts";

export type ThreadDisplayStatus =
  | "idle"
  | "running"
  | "awaiting_approval"
  | "completed"
  | "failed"
  | "cancelled"
  | "stale";

export interface ThreadViewModel {
  readonly id: ThreadId;
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly title: string;
  readonly providerInstanceId: string;
  readonly model: string;
  readonly displayStatus: ThreadDisplayStatus;
  readonly rawStatus: OrchestrationV2ThreadShell["status"];
  readonly activeRunId: RunId | null;
  readonly archived: boolean;
  readonly updatedAt: string;
  readonly branch: string | null;
  readonly worktreePath: string | null;
  readonly hasPendingApproval: boolean;
}

export interface CheckpointViewModel {
  readonly id: CheckpointId;
  readonly scopeId: CheckpointScopeId;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly threadTitle: string;
  readonly label: string;
  readonly runId: RunId | null;
  readonly ordinalWithinScope: number;
  readonly status: OrchestrationV2Checkpoint["status"];
  readonly capturedAt: string;
  readonly changedFileCount: number;
  readonly additions: number;
  readonly deletions: number;
  readonly files: ReadonlyArray<{
    readonly path: string;
    readonly kind: string;
    readonly additions: number;
    readonly deletions: number;
  }>;
  readonly ref: string;
}

export function deriveThreadDisplayStatus(
  thread: OrchestrationV2ThreadShell,
  stale: boolean,
): ThreadDisplayStatus {
  if (stale) {
    return "stale";
  }
  if (thread.pendingRuntimeRequest !== null) {
    return "awaiting_approval";
  }
  switch (thread.status) {
    case "preparing":
    case "queued":
    case "starting":
    case "running":
    case "waiting":
      return "running";
    case "completed":
      return "completed";
    case "failed":
      return "failed";
    case "cancelled":
    case "interrupted":
      return "cancelled";
    case "idle":
    case "rolled_back":
      return "idle";
  }
}

export function toThreadViewModel(
  environmentId: EnvironmentId,
  thread: OrchestrationV2ThreadShell,
  archived: boolean,
  stale: boolean,
): ThreadViewModel {
  return {
    id: thread.id,
    environmentId,
    projectId: thread.projectId,
    title: thread.title,
    providerInstanceId: thread.providerInstanceId,
    model: thread.modelSelection.model,
    displayStatus: deriveThreadDisplayStatus(thread, stale),
    rawStatus: thread.status,
    activeRunId: thread.activeRunId,
    archived,
    updatedAt: String(thread.updatedAt),
    branch: thread.branch ? String(thread.branch) : null,
    worktreePath: thread.worktreePath ? String(thread.worktreePath) : null,
    hasPendingApproval: thread.pendingRuntimeRequest !== null,
  };
}

export function toCheckpointViewModels(params: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly threadTitle: string;
  readonly scopes: ReadonlyArray<OrchestrationV2CheckpointScope>;
  readonly checkpoints: ReadonlyArray<OrchestrationV2Checkpoint>;
}): ReadonlyArray<CheckpointViewModel> {
  const scopeById = new Map<string, OrchestrationV2CheckpointScope>();
  for (const scope of params.scopes) {
    scopeById.set(scope.id, scope);
  }

  return params.checkpoints.map((cp) => {
    const scope = scopeById.get(cp.scopeId);
    const label =
      scope?.label?.trim() ||
      (cp.appRunOrdinal !== null
        ? `Turn #${cp.appRunOrdinal} (step ${cp.ordinalWithinScope})`
        : `Checkpoint #${cp.ordinalWithinScope}`);

    const changedFileCount = cp.filesTotal?.count ?? cp.files.length;
    const additions = cp.filesTotal?.additions ?? cp.files.reduce((sum, f) => sum + f.additions, 0);
    const deletions = cp.filesTotal?.deletions ?? cp.files.reduce((sum, f) => sum + f.deletions, 0);

    return {
      id: cp.id,
      scopeId: cp.scopeId,
      environmentId: params.environmentId,
      threadId: params.threadId,
      threadTitle: params.threadTitle,
      label,
      runId: cp.runId,
      ordinalWithinScope: cp.ordinalWithinScope,
      status: cp.status,
      capturedAt: String(cp.capturedAt),
      changedFileCount,
      additions,
      deletions,
      files: cp.files.map((f) => ({
        path: f.path,
        kind: f.kind,
        additions: f.additions,
        deletions: f.deletions,
      })),
      ref: String(cp.ref),
    };
  });
}
