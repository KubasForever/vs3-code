import {
  CheckpointId,
  CheckpointRef,
  CheckpointScopeId,
  EnvironmentId,
  NodeId,
  ProjectId,
  ProviderInstanceId,
  RunId,
  ThreadId,
  type OrchestrationProjectShell,
  type OrchestrationV2Checkpoint,
  type OrchestrationV2CheckpointScope,
  type OrchestrationV2ShellSnapshot,
  type OrchestrationV2ThreadShell,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { deriveThreadDisplayStatus } from "../../src/state/OrchestrationProjection.ts";
import { ViewStateStore } from "../../src/state/ViewStateStore.ts";

function makeProject(id: string, root: string): OrchestrationProjectShell {
  return {
    id: ProjectId.make(id),
    title: `Project ${id}`,
    workspaceRoot: root,
    defaultModelSelection: null,
    scripts: [],
    createdAt: "2026-12-07T00:00:00.000Z" as OrchestrationProjectShell["createdAt"],
    updatedAt: "2026-12-07T00:00:00.000Z" as OrchestrationProjectShell["updatedAt"],
  };
}

function makeThread(
  id: string,
  projectId: string,
  overrides?: Partial<OrchestrationV2ThreadShell>,
): OrchestrationV2ThreadShell {
  return {
    id: ThreadId.make(id),
    projectId: ProjectId.make(projectId),
    title: `Thread ${id}`,
    createdBy: "user",
    creationSource: "web",
    providerInstanceId: ProviderInstanceId.make("devReplay"),
    modelSelection: {
      instanceId: ProviderInstanceId.make("devReplay"),
      model: "multi-turn",
    },
    runtimeMode: "approval-required",
    interactionMode: "default",
    status: "idle",
    activeRunId: null,
    latestRunId: null,
    pendingRuntimeRequest: null,
    latestVisibleMessage: null,
    latestUserMessageAt: null,
    hasActionableProposedPlan: false,
    itemCount: 0,
    visibleItemCount: 0,
    createdAt: "2026-12-07T00:00:00.000Z" as unknown as OrchestrationV2ThreadShell["createdAt"],
    updatedAt: "2026-12-07T00:00:00.000Z" as unknown as OrchestrationV2ThreadShell["updatedAt"],
    archivedAt: null,
    deletedAt: null,
    settledOverride: null,
    settledAt: null,
    branch: null,
    worktreePath: null,
    lineage: {
      parentThreadId: null,
      relationshipToParent: null,
      rootThreadId: ThreadId.make(id),
    },
    forkedFrom: null,
    activeProviderThreadId: null,
    ...overrides,
  } as OrchestrationV2ThreadShell;
}

function makeCheckpoint(
  id: string,
  threadId: string,
  scopeId: string,
  ordinal: number,
): OrchestrationV2Checkpoint {
  return {
    id: CheckpointId.make(id),
    threadId: ThreadId.make(threadId),
    scopeId: CheckpointScopeId.make(scopeId),
    runId: RunId.make(`run-${ordinal}`),
    nodeId: NodeId.make(`node-${ordinal}`),
    parentCheckpointId: null,
    ordinalWithinScope: ordinal,
    appRunOrdinal: ordinal + 1,
    ref: CheckpointRef.make(`refs/t3/orchestration-v2/checkpoints/${id}`),
    status: "ready",
    files: [{ path: "src/index.ts", kind: "modified", additions: 5, deletions: 2 }],
    capturedAt: "2026-12-07T00:01:00.000Z" as unknown as OrchestrationV2Checkpoint["capturedAt"],
  };
}

describe("ViewStateStore, OrchestrationProjection, and Scalability", () => {
  it("derives all required thread display statuses accurately from upstream fields", () => {
    expect(deriveThreadDisplayStatus(makeThread("t1", "p1", { status: "idle" }), false)).toBe(
      "idle",
    );
    expect(deriveThreadDisplayStatus(makeThread("t1", "p1", { status: "running" }), false)).toBe(
      "running",
    );
    expect(
      deriveThreadDisplayStatus(
        makeThread("t1", "p1", {
          status: "waiting",
          pendingRuntimeRequest: {
            id: "req-1" as never,
            kind: "command_approval" as never,
            createdAt: "2026-12-07T00:00:00.000Z" as never,
          },
        }),
        false,
      ),
    ).toBe("awaiting_approval");
    expect(deriveThreadDisplayStatus(makeThread("t1", "p1", { status: "completed" }), false)).toBe(
      "completed",
    );
    expect(deriveThreadDisplayStatus(makeThread("t1", "p1", { status: "failed" }), false)).toBe(
      "failed",
    );
    expect(
      deriveThreadDisplayStatus(makeThread("t1", "p1", { status: "interrupted" }), false),
    ).toBe("cancelled");
    expect(deriveThreadDisplayStatus(makeThread("t1", "p1", { status: "running" }), true)).toBe(
      "stale",
    );
  });

  it("handles snapshot hydration, incremental updates, deduplication, cross-env isolation, and stale reconnect", () => {
    const store = new ViewStateStore({ coalesceMs: 0 });
    const envA = EnvironmentId.make("env-a");
    const envB = EnvironmentId.make("env-b");

    store.upsertEnvironment({
      environmentId: envA,
      label: "Env A",
      kind: "local-managed",
      connectionStatus: "ready",
    });
    store.upsertEnvironment({
      environmentId: envB,
      label: "Env B",
      kind: "remote",
      connectionStatus: "ready",
    });

    const snapA: OrchestrationV2ShellSnapshot = {
      schemaVersion: 1,
      snapshotSequence: 10,
      projects: [makeProject("pA", "/tmp/a")],
      threads: [makeThread("tA", "pA", { title: "Initial A" })],
      archivedThreads: [],
    };
    store.applyShellSnapshot(envA, snapA);
    store.applyShellSnapshot(envB, {
      schemaVersion: 1,
      snapshotSequence: 5,
      projects: [makeProject("pB", "/tmp/b")],
      threads: [makeThread("tB", "pB", { title: "Initial B" })],
      archivedThreads: [],
    });

    // A replay older than the snapshot is deduplicated.
    store.applyShellStreamItem(envA, {
      kind: "thread.updated",
      sequence: 9,
      location: "active",
      thread: makeThread("tA", "pA", { title: "Stale Replay" }),
    });
    expect(store.getThread(envA, ThreadId.make("tA"))?.title).toBe("Initial A");
    expect(store.getMetrics().deduplicatedItems).toBe(1);

    // Newer sequence updates Env A without touching Env B
    store.applyShellStreamItem(envA, {
      kind: "thread.updated",
      sequence: 11,
      location: "active",
      thread: makeThread("tA", "pA", { title: "Renamed A", status: "running" }),
    });
    expect(store.getThread(envA, ThreadId.make("tA"))?.title).toBe("Renamed A");
    expect(store.getThread(envB, ThreadId.make("tB"))?.title).toBe("Initial B");

    const sameSequence = {
      kind: "thread.updated",
      sequence: 11,
      location: "active",
      thread: makeThread("tA-sibling", "pA", { title: "Same sequence" }),
    } as const;
    store.applyShellStreamItem(envA, sameSequence);
    store.applyShellStreamItem(envA, sameSequence);
    expect(
      store
        .getThreads({ environmentId: envA })
        .map((thread) => thread.title)
        .sort(),
    ).toEqual(["Renamed A", "Same sequence"]);

    // Disconnect marks Env A stale while Env B stays ready
    store.markEnvironmentDisconnected(envA, "disconnected");
    expect(store.getThread(envA, ThreadId.make("tA"))?.displayStatus).toBe("stale");
    expect(store.getThread(envB, ThreadId.make("tB"))?.displayStatus).toBe("idle");

    // snapshot-required triggers resnapshot signal
    expect(store.applyShellStreamItem(envA, { kind: "snapshot-required" }).needsResnapshot).toBe(
      true,
    );

    store.dispose();
  });

  it("handles 10 environments, 50 projects, 1,000 threads, and 5,000 checkpoints with bounded coalesced refreshes", () => {
    const store = new ViewStateStore({ coalesceMs: 50 });
    let refreshCount = 0;
    store.onDidChange(() => {
      refreshCount += 1;
    });

    const heapBefore = process.memoryUsage().heapUsed;
    // oxlint-disable-next-line t3code/no-wall-clock-in-tests -- M2 scalability benchmark records hydration latency.
    const startNs = process.hrtime.bigint();

    for (let e = 0; e < 10; e += 1) {
      const envId = EnvironmentId.make(`scale-env-${e}`);
      store.upsertEnvironment({
        environmentId: envId,
        label: `Env ${e}`,
        kind: e === 0 ? "local-managed" : "remote",
        connectionStatus: "ready",
      });

      const projects: OrchestrationProjectShell[] = [];
      for (let p = 0; p < 5; p += 1) {
        projects.push(makeProject(`p-${e}-${p}`, `/tmp/scale/${e}/${p}`));
      }
      const threads: OrchestrationV2ThreadShell[] = [];
      for (let t = 0; t < 100; t += 1) {
        threads.push(makeThread(`t-${e}-${t}`, `p-${e}-${t % 5}`));
      }

      store.applyShellSnapshot(envId, {
        schemaVersion: 1,
        snapshotSequence: 100,
        projects,
        threads,
        archivedThreads: [],
      });

      // 500 checkpoints per environment -> 5,000 total
      for (let t = 0; t < 100; t += 1) {
        const threadId = ThreadId.make(`t-${e}-${t}`);
        const scopeId = CheckpointScopeId.make(`scope-${e}-${t}`);
        const scopes: OrchestrationV2CheckpointScope[] = [
          {
            id: scopeId,
            threadId,
            runId: RunId.make(`run-${e}-${t}`),
            nodeId: NodeId.make(`node-${e}-${t}`),
            parentScopeId: null,
            providerThreadId: null,
            kind: "root_run",
            ordinalWithinParent: 0,
            advancesAppRunCount: true,
            cwd: `/tmp/scale/${e}/${t % 5}`,
            label: `Turn Scope ${t}`,
            createdAt:
              "2026-12-07T00:00:00.000Z" as unknown as OrchestrationV2CheckpointScope["createdAt"],
          },
        ];
        const checkpoints: OrchestrationV2Checkpoint[] = [];
        for (let c = 0; c < 5; c += 1) {
          checkpoints.push(
            makeCheckpoint(`cp-${e}-${t}-${c}`, `t-${e}-${t}`, `scope-${e}-${t}`, c),
          );
        }
        store.setThreadCheckpoints({ environmentId: envId, threadId, scopes, checkpoints });
      }
    }

    store.flushNow();
    // oxlint-disable-next-line t3code/no-wall-clock-in-tests -- M2 scalability benchmark records hydration latency.
    const hydrationMs = Number(process.hrtime.bigint() - startNs) / 1_000_000;
    const heapDeltaMb = (process.memoryUsage().heapUsed - heapBefore) / (1024 * 1024);

    expect(store.getEnvironments().length).toBe(10);
    expect(store.getThreads().length).toBe(1_000);
    expect(store.getCheckpoints().length).toBe(5_000);
    // Coalescing collapses thousands of mutations into a single tree refresh flush
    expect(refreshCount).toBe(1);
    expect(hydrationMs).toBeLessThan(2_000);

    // Stream 200 incremental thread updates and measure coalesced propagation
    // oxlint-disable-next-line t3code/no-wall-clock-in-tests -- M2 scalability benchmark records burst propagation latency.
    const burstStartNs = process.hrtime.bigint();
    const env0 = EnvironmentId.make("scale-env-0");
    for (let i = 0; i < 200; i += 1) {
      store.applyShellStreamItem(env0, {
        kind: "thread.updated",
        sequence: 101 + i,
        location: "active",
        thread: makeThread(`t-0-${i % 100}`, `p-0-${i % 5}`, { status: "running" }),
      });
    }
    store.flushNow();
    // oxlint-disable-next-line t3code/no-wall-clock-in-tests -- M2 scalability benchmark records burst propagation latency.
    const burstMs = Number(process.hrtime.bigint() - burstStartNs) / 1_000_000;
    expect(refreshCount).toBe(2);
    expect(burstMs).toBeLessThan(500);

    // Emit measured stats for M2 performance documentation
    console.log(
      `[M2-PERF] envs=10 projects=50 threads=1000 checkpoints=5000 hydrationMs=${hydrationMs.toFixed(1)} burst200Ms=${burstMs.toFixed(1)} refreshes=${refreshCount} heapDeltaMB=${heapDeltaMb.toFixed(1)}`,
    );

    store.dispose();
  });

  it("preserves hydrated threads when upstream emits a metadata-only snapshot at the same sequence", () => {
    const store = new ViewStateStore();
    const envId = EnvironmentId.make("env-resync");
    store.upsertEnvironment({
      environmentId: envId,
      label: "Local",
      kind: "local-managed",
      connectionStatus: "ready",
    });

    store.applyShellSnapshot(envId, {
      schemaVersion: 2,
      snapshotSequence: 40,
      projects: [makeProject("p-1", "/tmp/p1")],
      threads: [makeThread("t-1", "p-1", { title: "Keep Me" })],
      archivedThreads: [],
    });
    expect(store.getThreads({ environmentId: envId }).map((t) => t.id)).toEqual(["t-1"]);

    store.applyShellSnapshot(envId, {
      schemaVersion: 2,
      snapshotSequence: 40,
      projects: [makeProject("p-1", "/tmp/p1")],
      threads: [],
      archivedThreads: [],
    });
    expect(store.getThreads({ environmentId: envId }).map((t) => t.id)).toEqual(["t-1"]);
    store.dispose();
  });
});
