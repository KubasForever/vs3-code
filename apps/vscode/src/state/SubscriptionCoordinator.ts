import type { EnvironmentId, ThreadId } from "@t3tools/contracts";

import type { OutputLogger } from "../diagnostics/OutputLogger.ts";
import type { VsCodeClientRuntime } from "../runtime/VsCodeClientRuntime.ts";
import type { WorkspaceSync } from "../workspace/WorkspaceSync.ts";
import type { ViewStateStore } from "./ViewStateStore.ts";

export class SubscriptionCoordinator {
  readonly #runtime: VsCodeClientRuntime;
  readonly #store: ViewStateStore;
  readonly #workspaceSync: WorkspaceSync;
  readonly #logger: OutputLogger;
  readonly #runtimeSub: { dispose(): void };
  readonly #workspaceSub: { dispose(): void };

  #activeShellSub: { dispose(): Promise<void> } | null = null;
  #activeEnvId: EnvironmentId | null = null;
  #disposed = false;
  #shellGeneration = 0;
  #checkpointRefreshInFlight = new Set<string>();
  #hasInitialSnapshot = new Set<EnvironmentId>();
  #attemptedRegistrationRoots = new Set<string>();

  constructor(
    runtime: VsCodeClientRuntime,
    store: ViewStateStore,
    workspaceSync: WorkspaceSync,
    logger: OutputLogger,
  ) {
    this.#runtime = runtime;
    this.#store = store;
    this.#workspaceSync = workspaceSync;
    this.#logger = logger;

    this.#runtimeSub = runtime.onDidChangeState((state) => {
      const envId = runtime.activeEnvironmentId ?? this.#activeEnvId;
      if (!envId) {
        return;
      }
      if (state === "ready") {
        const wasStale =
          this.#store.getEnvironments().find((e) => e.environmentId === envId)?.stale ?? false;
        this.#activeEnvId = envId;
        this.#store.upsertEnvironment({
          environmentId: envId,
          label: "VS3 Code Local Server",
          kind: "local-managed",
          connectionStatus: "ready",
        });
        void this.startOrRecoverShellSubscription(envId, { forceFullSnapshot: wasStale });
      } else if (state === "disconnected" || state === "reconnecting" || state === "error") {
        void this.stopShellSubscription();
        this.#store.markEnvironmentDisconnected(envId, state);
      } else {
        this.#store.upsertEnvironment({
          environmentId: envId,
          label: "VS3 Code Local Server",
          kind: "local-managed",
          connectionStatus: state,
        });
      }
    });

    this.#workspaceSub = workspaceSync.onDidChange((snapshot) => {
      const currentKeys = new Set(
        snapshot.localFolders.map((f) => `${this.#activeEnvId ?? ""}:${f.canonicalPath}`),
      );
      for (const key of this.#attemptedRegistrationRoots) {
        if (!currentKeys.has(key)) {
          this.#attemptedRegistrationRoots.delete(key);
        }
      }
      if (this.#activeEnvId) {
        void this.ensureWorkspaceProjectsRegistered(this.#activeEnvId);
      }
    });
  }

  async startOrRecoverShellSubscription(
    environmentId: EnvironmentId,
    options?: { readonly forceFullSnapshot?: boolean },
  ): Promise<void> {
    if (this.#disposed) {
      return;
    }
    const stopped = this.stopShellSubscription();
    const generation = this.#shellGeneration;
    await stopped;
    if (
      this.#disposed ||
      generation !== this.#shellGeneration ||
      this.#runtime.activeEnvironmentId !== environmentId ||
      this.#runtime.state !== "ready"
    ) {
      return;
    }

    const afterSequence = options?.forceFullSnapshot
      ? 0
      : this.#store.getLastSequence(environmentId);

    this.#logger.info(
      "SubscriptionCoordinator",
      `Starting subscribeShell for env=${environmentId} (afterSequence=${afterSequence})`,
    );

    const sub = this.#runtime.startShellSubscription({
      ...(afterSequence > 0 ? { afterSequence } : {}),
      onItem: (item) => {
        if (generation !== this.#shellGeneration) return;
        const { needsResnapshot } = this.#store.applyShellStreamItem(environmentId, item);
        if (item.kind === "snapshot") {
          this.#logger.info(
            "SubscriptionCoordinator",
            `Applied shell snapshot seq=${item.snapshot.snapshotSequence} projects=${item.snapshot.projects.length} threads=${item.snapshot.threads.length} archived=${item.snapshot.archivedThreads.length}`,
          );
        }
        if (
          item.kind === "snapshot" ||
          item.kind === "project.updated" ||
          item.kind === "project.removed"
        ) {
          if (item.kind === "snapshot") {
            this.#hasInitialSnapshot.add(environmentId);
          }
          this.#workspaceSync.updateEnvironmentProjects(
            environmentId,
            this.#store.getProjects(environmentId),
          );
          void this.ensureWorkspaceProjectsRegistered(environmentId);
        }
        if (item.kind === "thread.updated" && item.location === "active") {
          void this.refreshCheckpointsForThread(environmentId, item.thread.id);
        }
        if (needsResnapshot && !this.#disposed) {
          this.#logger.warn(
            "SubscriptionCoordinator",
            `Shell stream requested resnapshot for env=${environmentId}`,
          );
          void this.startOrRecoverShellSubscription(environmentId, { forceFullSnapshot: true });
        }
      },
      onError: (err) => {
        if (
          !this.#disposed &&
          generation === this.#shellGeneration &&
          this.#runtime.state === "ready"
        ) {
          this.#logger.warn("SubscriptionCoordinator", `Shell stream ended: ${String(err)}`);
        }
      },
    });
    this.#activeShellSub = sub;
  }

  async ensureWorkspaceProjectsRegistered(environmentId: EnvironmentId): Promise<void> {
    if (
      this.#disposed ||
      !this.#hasInitialSnapshot.has(environmentId) ||
      this.#runtime.state !== "ready" ||
      this.#runtime.activeEnvironmentId !== environmentId
    ) {
      return;
    }
    const snap = this.#workspaceSync.snapshot;
    if (!snap.trusted || snap.unsupportedSchemes.length > 0) {
      return;
    }
    const unregistered = snap.associationsByEnv.get(environmentId)?.unregisteredFolders ?? [];
    for (const folder of unregistered) {
      const dedupeKey = `${environmentId}:${folder.canonicalPath}`;
      if (this.#attemptedRegistrationRoots.has(dedupeKey)) {
        continue;
      }
      this.#attemptedRegistrationRoots.add(dedupeKey);
      try {
        await this.#workspaceSync.registerExplicitFolder(environmentId, folder, (root, title) =>
          this.#runtime.createProject(root, title),
        );
      } catch (err) {
        this.#attemptedRegistrationRoots.delete(dedupeKey);
        this.#logger.warn(
          "SubscriptionCoordinator",
          `Auto-registration failed for '${folder.canonicalPath}': ${String(err)}`,
        );
      }
    }
  }

  async refreshAllCheckpoints(environmentId: EnvironmentId, maxThreads = 20): Promise<void> {
    if (this.#runtime.state !== "ready") {
      return;
    }
    const threads = this.#store
      .getThreads({ environmentId, includeArchived: false })
      .slice(0, maxThreads);
    await Promise.all(
      threads.map((thread) => this.refreshCheckpointsForThread(environmentId, thread.id)),
    );
  }

  async refreshCheckpointsForThread(
    environmentId: EnvironmentId,
    threadId: ThreadId,
  ): Promise<void> {
    if (this.#runtime.state !== "ready" || this.#disposed) {
      return;
    }
    if (this.#runtime.activeEnvironmentId !== environmentId) return;
    const generation = this.#shellGeneration;
    const key = `${environmentId}:${threadId}`;
    if (this.#checkpointRefreshInFlight.has(key)) {
      return;
    }
    this.#checkpointRefreshInFlight.add(key);
    try {
      const projection = await this.#runtime.getThreadProjection(threadId);
      if (this.#disposed || generation !== this.#shellGeneration) return;
      this.#store.setThreadCheckpoints({
        environmentId,
        threadId,
        scopes: projection.checkpointScopes,
        checkpoints: projection.checkpoints,
      });
    } catch (err) {
      this.#logger.debug(
        "SubscriptionCoordinator",
        `Skipped checkpoint refresh for thread=${threadId}: ${String(err)}`,
      );
    } finally {
      this.#checkpointRefreshInFlight.delete(key);
    }
  }

  async stopShellSubscription(): Promise<void> {
    this.#shellGeneration += 1;
    if (this.#activeShellSub) {
      const sub = this.#activeShellSub;
      this.#activeShellSub = null;
      await sub.dispose();
    }
  }

  async dispose(): Promise<void> {
    this.#disposed = true;
    this.#runtimeSub.dispose();
    this.#workspaceSub.dispose();
    await this.stopShellSubscription();
  }
}
