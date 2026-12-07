import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import {
  CheckpointId,
  CheckpointRef,
  CheckpointScopeId,
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  type OrchestrationProjectShell,
  type OrchestrationV2ThreadShell,
} from "@t3tools/contracts";
import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  InMemorySecretStorage,
  SecretStorageAdapter,
} from "../../src/auth/SecretStorageAdapter.ts";
import { OutputLogger } from "../../src/diagnostics/OutputLogger.ts";
import { SecretRedactor } from "../../src/diagnostics/Redactor.ts";
import { resolveAuthorizedWorkspacePath } from "../../src/ide/WorkspacePathGuard.ts";
import { WorktreeResolver } from "../../src/ide/WorktreeResolver.ts";
import { VsCodeClientRuntime } from "../../src/runtime/VsCodeClientRuntime.ts";
import { TrustGuard } from "../../src/security/TrustGuard.ts";
import { ServerManager } from "../../src/server/ServerManager.ts";
import { ViewStateStore } from "../../src/state/ViewStateStore.ts";
import { WorkspaceSync } from "../../src/workspace/WorkspaceSync.ts";

const REPO_ROOT = NodePath.resolve(import.meta.dirname, "../../../..");
const SERVER_ENTRY = NodePath.join(REPO_ROOT, "apps/server/dist/bin.mjs");

const tempDirs: Array<string> = [];

function makeTempDir(prefix: string): string {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function git(cwd: string, args: ReadonlyArray<string>): string {
  return NodeChildProcess.execFileSync("git", ["-C", cwd, ...args], {
    encoding: "utf8",
  }).trim();
}

function initDisposableRepo(dir: string): void {
  NodeChildProcess.execFileSync("git", ["init", "-q", dir]);
  git(dir, ["config", "user.name", "VS3 Hardening"]);
  git(dir, ["config", "user.email", "hardening@example.invalid"]);
}

function createNoopOutputChannel() {
  return {
    appendLine: () => undefined,
    show: () => undefined,
    dispose: () => undefined,
  };
}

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
  branch: string,
  worktreePath: string,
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
    status: "completed",
    activeRunId: null,
    latestRunId: null,
    pendingRuntimeRequest: null,
    pendingUserInput: null,
    branch,
    worktreePath,
    createdAt: "2026-12-07T00:00:00.000Z" as unknown as OrchestrationV2ThreadShell["createdAt"],
    updatedAt: "2026-12-07T00:00:00.000Z" as unknown as OrchestrationV2ThreadShell["updatedAt"],
    archivedAt: null,
    latestTurn: null,
    lastVisitedAt: null,
    parentThreadId: null,
    linkOrigin: null,
    workflowRun: null,
  } as unknown as OrchestrationV2ThreadShell;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      NodeFS.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("M4.1 Hardening — Real Git worktrees, diff bytes, and managed terminal lifecycle", () => {
  it("isolates two real Git worktrees and resolves exact historical diff bytes", () => {
    const primary = makeTempDir("vs3-m41-repo-");
    initDisposableRepo(primary);

    NodeFS.writeFileSync(NodePath.join(primary, "base.txt"), "v1\n");
    NodeFS.writeFileSync(NodePath.join(primary, "unrelated.txt"), "keep-me\n");
    NodeFS.writeFileSync(NodePath.join(primary, "český.txt"), "ahoj\n");
    git(primary, ["add", "."]);
    git(primary, ["commit", "-qm", "initial"]);

    const wtA = NodePath.join(makeTempDir("vs3-m41-wt-a-"), "wtA");
    const wtB = NodePath.join(makeTempDir("vs3-m41-wt-b-"), "wtB");
    git(primary, ["worktree", "add", "-q", "-b", "agent-a", wtA]);
    git(primary, ["worktree", "add", "-q", "-b", "agent-b", wtB]);

    NodeFS.writeFileSync(NodePath.join(wtA, "base.txt"), "v2-from-A\n");
    NodeFS.writeFileSync(NodePath.join(wtA, "added.txt"), "new-in-A\n");
    NodeFS.writeFileSync(NodePath.join(wtA, "empty.txt"), "");
    git(wtA, ["add", "."]);
    git(wtA, ["commit", "-qm", "agent-a-step"]);
    const refA = "refs/t3/orchestration-v2/checkpoints/scopeA/ordinal/1";
    git(wtA, ["update-ref", refA, "HEAD"]);

    NodeFS.writeFileSync(NodePath.join(wtB, "base.txt"), "v2-from-B\n");
    git(wtB, ["add", "."]);
    git(wtB, ["commit", "-qm", "agent-b-step"]);

    expect(git(wtA, ["show", `${refA}^:base.txt`])).toBe("v1");
    expect(git(wtA, ["show", `${refA}:base.txt`])).toBe("v2-from-A");
    expect(git(wtA, ["show", `${refA}:added.txt`])).toBe("new-in-A");
    expect(git(wtA, ["show", `${refA}:český.txt`])).toBe("ahoj");
    expect(git(wtA, ["show", `${refA}:empty.txt`])).toBe("");

    const envId = EnvironmentId.make("env-m41");
    const projId = ProjectId.make("proj-m41");
    const threadA = ThreadId.make("thread-a");
    const threadB = ThreadId.make("thread-b");
    const project = makeProject(projId, primary);

    const store = new ViewStateStore();
    store.applyShellSnapshot(envId, {
      schemaVersion: 2,
      snapshotSequence: 1,
      projects: [project],
      threads: [
        makeThread(threadA, projId, "agent-a", wtA),
        makeThread(threadB, projId, "agent-b", wtB),
      ],
      archivedThreads: [],
    });

    const folder = { name: "primary", scheme: "file", fsPath: primary };
    const trust = new TrustGuard({
      isTrusted: true,
      workspaceFolders: [folder],
      onDidGrantWorkspaceTrust: () => ({ dispose: () => undefined }),
    });
    const logger = new OutputLogger(createNoopOutputChannel(), new SecretRedactor());
    const sync = new WorkspaceSync(
      {
        getWorkspaceFolders: () => [folder],
        onDidChangeWorkspaceFolders: () => ({ dispose: () => undefined }),
      },
      trust,
      logger,
    );
    sync.updateEnvironmentProjects(envId, [project]);

    const fakeRuntime = { activeEnvironmentId: envId } as unknown as VsCodeClientRuntime;
    const resolver = new WorktreeResolver(store, sync, fakeRuntime);

    const rootsA = resolver.getAuthorizedRoots(envId, threadA);
    const rootsB = resolver.getAuthorizedRoots(envId, threadB);
    expect(rootsA).toEqual([NodeFS.realpathSync.native(wtA)]);
    expect(rootsB).toEqual([NodeFS.realpathSync.native(wtB)]);

    expect(resolveAuthorizedWorkspacePath(NodePath.join(wtB, "base.txt"), rootsA)).toBeNull();
    expect(resolveAuthorizedWorkspacePath(NodePath.join(primary, "base.txt"), rootsA)).toBeNull();
    expect(resolveAuthorizedWorkspacePath("base.txt", rootsA)?.canonicalPath).toBe(
      NodePath.join(NodeFS.realpathSync.native(wtA), "base.txt"),
    );

    expect(resolver.getAuthorizedRoots(envId, ThreadId.make("thread-forged"))).toEqual([]);
    expect(resolver.getAuthorizedRoots(EnvironmentId.make("env-other"), threadA)).toEqual([]);

    store.setThreadCheckpoints({
      environmentId: envId,
      threadId: threadA,
      scopes: [{ id: CheckpointScopeId.make("scopeA"), label: "Turn #1" } as never],
      checkpoints: [
        {
          id: CheckpointId.make("cp-1"),
          scopeId: CheckpointScopeId.make("scopeA"),
          runId: null,
          appRunOrdinal: 1,
          ordinalWithinScope: 1,
          status: "ready",
          capturedAt: "2026-12-07T16:00:00.000Z",
          files: [{ path: "base.txt", kind: "modified", additions: 1, deletions: 1 }],
          filesTotal: { count: 1, additions: 1, deletions: 1 },
          ref: CheckpointRef.make(refA),
        } as never,
      ],
    });
    expect(store.getCheckpoints()[0]?.scopeId).toBe("scopeA");

    sync.dispose();
    store.dispose();
    trust.dispose();
    git(primary, ["worktree", "remove", "--force", wtA]);
    git(primary, ["worktree", "remove", "--force", wtB]);
  });

  it("detaches and reattaches to a real managed server terminal without killing the process, then terminates explicitly", async () => {
    const stateDir = makeTempDir("vs3-m41-term-state-");
    const repoDir = makeTempDir("vs3-m41-term-repo-");
    initDisposableRepo(repoDir);
    NodeFS.writeFileSync(NodePath.join(repoDir, "README.md"), "term test\n");
    git(repoDir, ["add", "."]);
    git(repoDir, ["commit", "-qm", "init"]);

    const redactor = new SecretRedactor();
    const logger = new OutputLogger(createNoopOutputChannel(), redactor);
    const secrets = new SecretStorageAdapter(new InMemorySecretStorage(), redactor);
    const trust = new TrustGuard({
      isTrusted: true,
      workspaceFolders: [{ name: "repo", scheme: "file", fsPath: repoDir }],
      onDidGrantWorkspaceTrust: () => ({ dispose: () => undefined }),
    });

    const serverManager = new ServerManager(
      {
        stateDir,
        serverEntryPath: SERVER_ENTRY,
        multiWindowMode: "isolated",
        nodeDiscovery: { configuredPath: process.execPath },
      },
      secrets,
      logger,
    );

    const runtime = new VsCodeClientRuntime(secrets, redactor, trust, logger);
    await runtime.initialize();

    try {
      const info = await serverManager.start();
      await runtime.connect(info);

      const threadId = "m41-term-thread";
      const terminalId = "m41-term-1";
      const snapshot = await runtime.openTerminal({
        threadId,
        terminalId,
        cwd: repoDir,
        cols: 80,
        rows: 24,
      });
      expect(snapshot.terminalId).toBe(terminalId);

      let output1 = "";
      let resolveOutput1!: () => void;
      const gotOutput1 = new Promise<void>((resolve) => {
        resolveOutput1 = resolve;
      });
      const attach1 = runtime.attachTerminal({
        threadId,
        terminalId,
        cwd: repoDir,
        cols: 80,
        rows: 24,
        onEvent: (event) => {
          if (event.type === "snapshot" && event.snapshot.history)
            output1 += event.snapshot.history;
          if (event.type === "output") output1 += event.data;
          if (output1.includes("VS3_M41_TERM_ALIVE")) resolveOutput1();
        },
      });
      await runtime.resizeTerminal({ threadId, terminalId, cols: 100, rows: 30 });
      await runtime.writeTerminal({ threadId, terminalId, data: "echo VS3_M41_TERM_ALIVE\r" });

      await gotOutput1;
      expect(output1).toContain("VS3_M41_TERM_ALIVE");
      await attach1.dispose();

      let output2 = "";
      let resolveOutput2!: () => void;
      const gotOutput2 = new Promise<void>((resolve) => {
        resolveOutput2 = resolve;
      });
      const attach2 = runtime.attachTerminal({
        threadId,
        terminalId,
        cwd: repoDir,
        onEvent: (event) => {
          if (event.type === "snapshot" && event.snapshot.history)
            output2 += event.snapshot.history;
          if (event.type === "output") output2 += event.data;
          if (output2.includes("VS3_M41_TERM_ALIVE")) resolveOutput2();
        },
      });
      await gotOutput2;
      expect(output2).toContain("VS3_M41_TERM_ALIVE");
      await attach2.dispose();

      await runtime.closeTerminal({ threadId, terminalId });
    } finally {
      await runtime.dispose();
      await serverManager.dispose();
      trust.dispose();
    }
  });
});
