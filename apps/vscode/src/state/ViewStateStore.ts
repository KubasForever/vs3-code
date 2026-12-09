import type {
  EnvironmentId,
  OrchestrationProjectShell,
  OrchestrationV2Checkpoint,
  OrchestrationV2CheckpointScope,
  OrchestrationV2ShellSnapshot,
  OrchestrationV2ShellStreamItem,
  OrchestrationV2ThreadShell,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts";

import {
  toCheckpointViewModels,
  toThreadViewModel,
  type CheckpointViewModel,
  type ThreadViewModel,
} from "./OrchestrationProjection.ts";

export type EnvironmentConnectionStatus =
  | "disconnected"
  | "connecting"
  | "authenticated"
  | "ready"
  | "reconnecting"
  | "error";

export interface EnvironmentSummary {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly kind: "local-managed" | "remote";
  readonly connectionStatus: EnvironmentConnectionStatus;
  readonly stale: boolean;
  readonly lastSequence: number;
  readonly serverVersion: string | null;
  readonly projectCount: number;
  readonly threadCount: number;
}

interface InternalEnvironmentState {
  environmentId: EnvironmentId;
  label: string;
  kind: "local-managed" | "remote";
  connectionStatus: EnvironmentConnectionStatus;
  stale: boolean;
  lastSequence: number;
  serverVersion: string | null;
  projects: Map<ProjectId, OrchestrationProjectShell>;
  activeThreads: Map<ThreadId, OrchestrationV2ThreadShell>;
  archivedThreads: Map<ThreadId, OrchestrationV2ThreadShell>;
  checkpointsByThread: Map<ThreadId, ReadonlyArray<CheckpointViewModel>>;
}

export type ViewChangeDomain = "environments" | "threads" | "checkpoints";

export interface ViewStateMetrics {
  readonly totalRefreshEmissions: number;
  readonly totalShellItemsProcessed: number;
  readonly deduplicatedItems: number;
}

const DEFAULT_COALESCE_MS = 32;

export class ViewStateStore {
  readonly #environments = new Map<EnvironmentId, InternalEnvironmentState>();
  readonly #listeners = new Set<(domains: ReadonlySet<ViewChangeDomain>) => void>();
  readonly #coalesceMs: number;

  #pendingDomains = new Set<ViewChangeDomain>();
  #flushTimer: ReturnType<typeof setTimeout> | null = null;
  #totalRefreshEmissions = 0;
  #totalShellItemsProcessed = 0;
  #deduplicatedItems = 0;

  constructor(options?: { readonly coalesceMs?: number }) {
    this.#coalesceMs = options?.coalesceMs ?? DEFAULT_COALESCE_MS;
  }

  onDidChange(listener: (domains: ReadonlySet<ViewChangeDomain>) => void): { dispose(): void } {
    this.#listeners.add(listener);
    return {
      dispose: () => {
        this.#listeners.delete(listener);
      },
    };
  }

  getMetrics(): ViewStateMetrics {
    return {
      totalRefreshEmissions: this.#totalRefreshEmissions,
      totalShellItemsProcessed: this.#totalShellItemsProcessed,
      deduplicatedItems: this.#deduplicatedItems,
    };
  }

  upsertEnvironment(params: {
    readonly environmentId: EnvironmentId;
    readonly label: string;
    readonly kind: "local-managed" | "remote";
    readonly connectionStatus: EnvironmentConnectionStatus;
    readonly serverVersion?: string | null;
  }): void {
    const existing = this.#environments.get(params.environmentId);
    const stale = params.connectionStatus !== "ready";
    if (existing) {
      existing.label = params.label;
      existing.kind = params.kind;
      existing.connectionStatus = params.connectionStatus;
      existing.stale = stale;
      if (params.serverVersion !== undefined) {
        existing.serverVersion = params.serverVersion;
      }
    } else {
      this.#environments.set(params.environmentId, {
        environmentId: params.environmentId,
        label: params.label,
        kind: params.kind,
        connectionStatus: params.connectionStatus,
        stale,
        lastSequence: 0,
        serverVersion: params.serverVersion ?? null,
        projects: new Map(),
        activeThreads: new Map(),
        archivedThreads: new Map(),
        checkpointsByThread: new Map(),
      });
    }
    this.#scheduleNotify(["environments", "threads", "checkpoints"]);
  }

  markEnvironmentDisconnected(
    environmentId: EnvironmentId,
    status: "disconnected" | "reconnecting" | "error" = "disconnected",
  ): void {
    const env = this.#environments.get(environmentId);
    if (!env) {
      return;
    }
    env.connectionStatus = status;
    env.stale = true;
    this.#scheduleNotify(["environments", "threads", "checkpoints"]);
  }

  removeEnvironment(environmentId: EnvironmentId): void {
    if (this.#environments.delete(environmentId)) {
      this.#scheduleNotify(["environments", "threads", "checkpoints"]);
    }
  }

  applyShellSnapshot(
    environmentId: EnvironmentId,
    snapshot: OrchestrationV2ShellSnapshot,
    options?: { readonly enrichmentOnly?: boolean },
  ): void {
    const env = this.#ensureEnvironment(environmentId);
    if (!options?.enrichmentOnly) {
      env.projects.clear();
    }
    for (const project of snapshot.projects) {
      env.projects.set(project.id, project);
    }
    // Upstream project-enrichment resyncs can emit a metadata-only snapshot at the same
    // sequence with empty thread arrays; preserve already-hydrated threads in that case.
    const isMetadataOnlyResync =
      options?.enrichmentOnly === true ||
      (snapshot.snapshotSequence === env.lastSequence &&
        snapshot.threads.length === 0 &&
        snapshot.archivedThreads.length === 0 &&
        (env.activeThreads.size > 0 || env.archivedThreads.size > 0));
    if (!isMetadataOnlyResync) {
      env.activeThreads.clear();
      for (const thread of snapshot.threads) {
        env.activeThreads.set(thread.id, thread);
      }
      env.archivedThreads.clear();
      for (const thread of snapshot.archivedThreads) {
        env.archivedThreads.set(thread.id, thread);
      }
    }
    env.lastSequence = snapshot.snapshotSequence;
    env.stale = env.connectionStatus !== "ready";
    this.#scheduleNotify(["environments", "threads", "checkpoints"]);
  }

  applyShellStreamItem(
    environmentId: EnvironmentId,
    item: OrchestrationV2ShellStreamItem,
  ): { readonly needsResnapshot: boolean } {
    this.#totalShellItemsProcessed += 1;
    const env = this.#ensureEnvironment(environmentId);

    switch (item.kind) {
      case "snapshot-required":
        return { needsResnapshot: true };

      case "snapshot":
        this.applyShellSnapshot(environmentId, item.snapshot, {
          enrichmentOnly: item.resolvedRepositoryIdentityRoots !== undefined,
        });
        return { needsResnapshot: false };

      case "synchronized":
        if (item.throughSequence !== undefined && item.throughSequence > env.lastSequence) {
          env.lastSequence = item.throughSequence;
        }
        return { needsResnapshot: false };

      case "cursor":
        if (item.sequence > env.lastSequence) {
          env.lastSequence = item.sequence;
        }
        return { needsResnapshot: false };

      case "project.updated":
        if (item.sequence < env.lastSequence) {
          this.#deduplicatedItems += 1;
          return { needsResnapshot: false };
        }
        env.lastSequence = item.sequence;
        env.projects.set(item.project.id, item.project);
        this.#scheduleNotify(["environments"]);
        return { needsResnapshot: false };

      case "project.removed":
        if (item.sequence < env.lastSequence) {
          this.#deduplicatedItems += 1;
          return { needsResnapshot: false };
        }
        env.lastSequence = item.sequence;
        env.projects.delete(item.projectId);
        this.#scheduleNotify(["environments"]);
        return { needsResnapshot: false };

      case "thread.updated":
        if (item.sequence < env.lastSequence) {
          this.#deduplicatedItems += 1;
          return { needsResnapshot: false };
        }
        env.lastSequence = item.sequence;
        if (item.location === "archive") {
          env.activeThreads.delete(item.thread.id);
          env.archivedThreads.set(item.thread.id, item.thread);
        } else {
          env.archivedThreads.delete(item.thread.id);
          env.activeThreads.set(item.thread.id, item.thread);
        }
        this.#scheduleNotify(["threads", "environments"]);
        return { needsResnapshot: false };

      case "thread.patched": {
        if (item.sequence < env.lastSequence) {
          this.#deduplicatedItems += 1;
          return { needsResnapshot: false };
        }
        env.lastSequence = item.sequence;
        const targetMap = item.location === "archive" ? env.archivedThreads : env.activeThreads;
        const prev = targetMap.get(item.threadId);
        if (!prev) {
          return { needsResnapshot: true };
        }
        targetMap.set(item.threadId, { ...prev, ...item.patch } as OrchestrationV2ThreadShell);
        this.#scheduleNotify(["threads"]);
        return { needsResnapshot: false };
      }

      case "thread.removed":
        if (item.sequence < env.lastSequence) {
          this.#deduplicatedItems += 1;
          return { needsResnapshot: false };
        }
        env.lastSequence = item.sequence;
        if (item.location === "archive") {
          env.archivedThreads.delete(item.threadId);
        } else {
          env.activeThreads.delete(item.threadId);
        }
        env.checkpointsByThread.delete(item.threadId);
        this.#scheduleNotify(["threads", "checkpoints", "environments"]);
        return { needsResnapshot: false };
    }
  }

  setThreadCheckpoints(params: {
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
    readonly scopes: ReadonlyArray<OrchestrationV2CheckpointScope>;
    readonly checkpoints: ReadonlyArray<OrchestrationV2Checkpoint>;
  }): void {
    const env = this.#ensureEnvironment(params.environmentId);
    const thread =
      env.activeThreads.get(params.threadId) ?? env.archivedThreads.get(params.threadId);
    const threadTitle = thread?.title ?? String(params.threadId);
    const models = toCheckpointViewModels({
      environmentId: params.environmentId,
      threadId: params.threadId,
      threadTitle,
      scopes: params.scopes,
      checkpoints: params.checkpoints,
    });
    env.checkpointsByThread.set(params.threadId, models);
    this.#scheduleNotify(["checkpoints"]);
  }

  getEnvironments(): ReadonlyArray<EnvironmentSummary> {
    return Array.from(this.#environments.values()).map((env) => ({
      environmentId: env.environmentId,
      label: env.label,
      kind: env.kind,
      connectionStatus: env.connectionStatus,
      stale: env.stale,
      lastSequence: env.lastSequence,
      serverVersion: env.serverVersion,
      projectCount: env.projects.size,
      threadCount: env.activeThreads.size + env.archivedThreads.size,
    }));
  }

  getLastSequence(environmentId: EnvironmentId): number {
    return this.#environments.get(environmentId)?.lastSequence ?? 0;
  }

  getProjects(environmentId: EnvironmentId): ReadonlyArray<OrchestrationProjectShell> {
    const env = this.#environments.get(environmentId);
    if (!env) {
      return [];
    }
    return Array.from(env.projects.values()).sort((a, b) => a.title.localeCompare(b.title));
  }

  getThreads(options?: {
    readonly environmentId?: EnvironmentId;
    readonly projectId?: ProjectId;
    readonly includeArchived?: boolean;
  }): ReadonlyArray<ThreadViewModel> {
    const out: ThreadViewModel[] = [];
    const includeArchived = options?.includeArchived ?? true;

    for (const env of this.#environments.values()) {
      if (options?.environmentId && env.environmentId !== options.environmentId) {
        continue;
      }
      for (const t of env.activeThreads.values()) {
        if (options?.projectId && t.projectId !== options.projectId) {
          continue;
        }
        out.push(toThreadViewModel(env.environmentId, t, false, env.stale));
      }
      if (includeArchived) {
        for (const t of env.archivedThreads.values()) {
          if (options?.projectId && t.projectId !== options.projectId) {
            continue;
          }
          out.push(toThreadViewModel(env.environmentId, t, true, env.stale));
        }
      }
    }

    return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));
  }

  getThread(environmentId: EnvironmentId, threadId: ThreadId): ThreadViewModel | null {
    const env = this.#environments.get(environmentId);
    if (!env) {
      return null;
    }
    const active = env.activeThreads.get(threadId);
    if (active) {
      return toThreadViewModel(environmentId, active, false, env.stale);
    }
    const archived = env.archivedThreads.get(threadId);
    if (archived) {
      return toThreadViewModel(environmentId, archived, true, env.stale);
    }
    return null;
  }

  getCheckpoints(options?: {
    readonly environmentId?: EnvironmentId;
    readonly threadId?: ThreadId;
  }): ReadonlyArray<CheckpointViewModel> {
    const out: CheckpointViewModel[] = [];
    for (const env of this.#environments.values()) {
      if (options?.environmentId && env.environmentId !== options.environmentId) {
        continue;
      }
      if (options?.threadId) {
        const list = env.checkpointsByThread.get(options.threadId);
        if (list) {
          out.push(...list);
        }
        continue;
      }
      for (const list of env.checkpointsByThread.values()) {
        out.push(...list);
      }
    }
    return out.sort(
      (a, b) =>
        b.capturedAt.localeCompare(a.capturedAt) ||
        b.ordinalWithinScope - a.ordinalWithinScope ||
        a.id.localeCompare(b.id),
    );
  }

  flushNow(): void {
    if (this.#flushTimer !== null) {
      clearTimeout(this.#flushTimer);
      this.#flushTimer = null;
    }
    if (this.#pendingDomains.size === 0) {
      return;
    }
    const batch = new Set(this.#pendingDomains);
    this.#pendingDomains.clear();
    this.#totalRefreshEmissions += 1;
    for (const listener of this.#listeners) {
      listener(batch);
    }
  }

  dispose(): void {
    if (this.#flushTimer !== null) {
      clearTimeout(this.#flushTimer);
      this.#flushTimer = null;
    }
    this.#pendingDomains.clear();
    this.#listeners.clear();
    this.#environments.clear();
  }

  #ensureEnvironment(environmentId: EnvironmentId): InternalEnvironmentState {
    let env = this.#environments.get(environmentId);
    if (!env) {
      env = {
        environmentId,
        label: String(environmentId),
        kind: "local-managed",
        connectionStatus: "ready",
        stale: false,
        lastSequence: 0,
        serverVersion: null,
        projects: new Map(),
        activeThreads: new Map(),
        archivedThreads: new Map(),
        checkpointsByThread: new Map(),
      };
      this.#environments.set(environmentId, env);
    }
    return env;
  }

  #scheduleNotify(domains: ReadonlyArray<ViewChangeDomain>): void {
    for (const domain of domains) {
      this.#pendingDomains.add(domain);
    }
    if (this.#coalesceMs <= 0) {
      this.flushNow();
      return;
    }
    if (this.#flushTimer !== null) {
      return;
    }
    this.#flushTimer = setTimeout(() => {
      this.#flushTimer = null;
      this.flushNow();
    }, this.#coalesceMs);
  }
}
