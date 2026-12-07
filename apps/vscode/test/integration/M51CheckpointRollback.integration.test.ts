import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  InMemorySecretStorage,
  SecretStorageAdapter,
} from "../../src/auth/SecretStorageAdapter.ts";
import { OutputLogger } from "../../src/diagnostics/OutputLogger.ts";
import { SecretRedactor } from "../../src/diagnostics/Redactor.ts";
import {
  listDirtyWorkingTreeFiles,
  resolveGitIndexLockPath,
} from "../../src/ide/CheckpointSafety.ts";
import { VsCodeClientRuntime } from "../../src/runtime/VsCodeClientRuntime.ts";
import { TrustGuard } from "../../src/security/TrustGuard.ts";
import { ServerManager } from "../../src/server/ServerManager.ts";
import { isConversationCommand } from "../../src/webview/rpcPolicy.ts";

const REPO_ROOT = NodePath.resolve(import.meta.dirname, "../../../..");
const SERVER_ENTRY = NodePath.join(REPO_ROOT, "apps/server/dist/bin.mjs");
const REPLAY_AGENT_SCRIPT = NodePath.join(REPO_ROOT, "apps/server/scripts/dev-replay-agent.ts");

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
  git(dir, ["config", "user.name", "VS3 M5.1 Hardening"]);
  git(dir, ["config", "user.email", "m51@example.invalid"]);
}

function createNoopOutputChannel() {
  return {
    appendLine: () => undefined,
    show: () => undefined,
    dispose: () => undefined,
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      NodeFS.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("M5.1 Real checkpoint.rollback & working-tree hardening", () => {
  it("executes real upstream checkpoint.rollback in a disposable Git repo worktree, restoring tracked files while preserving gitignored files and root checkout", async () => {
    const stateDir = makeTempDir("vs3-m51-state-");
    const repoDir = makeTempDir("vs3-m51-repo-");
    const wtDir = makeTempDir("vs3-m51-wt-run-");
    NodeFS.rmSync(wtDir, { recursive: true, force: true });
    initDisposableRepo(repoDir);

    NodeFS.writeFileSync(NodePath.join(repoDir, ".gitignore"), "ignored.log\n", "utf8");
    NodeFS.writeFileSync(NodePath.join(repoDir, "tracked.txt"), "v1\n", "utf8");
    git(repoDir, ["add", ".gitignore", "tracked.txt"]);
    git(repoDir, ["commit", "-q", "-m", "initial checkpoint baseline"]);
    git(repoDir, ["worktree", "add", "-q", "-b", "wt-rollback-test", wtDir]);
    NodeFS.writeFileSync(NodePath.join(wtDir, "ignored.log"), "keep-ignored\n", "utf8");
    NodeFS.writeFileSync(NodePath.join(repoDir, "tracked.txt"), "root-untouched\n", "utf8");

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

      await runtime.registerReplayProvider(process.execPath, REPLAY_AGENT_SCRIPT);
      const projectId = await runtime.createProject(repoDir, "VS3 M5.1 Rollback Repo");

      let resolveApproval!: (reqId: string) => void;
      const gotApproval = new Promise<string>((resolve) => {
        resolveApproval = resolve;
      });
      let resolveTurnDone!: () => void;
      const turnDone = new Promise<void>((resolve) => {
        resolveTurnDone = resolve;
      });

      const threadId = await runtime.launchThreadTurn({
        projectId,
        title: "M5.1 Real Rollback Thread",
        model: "approval",
        prompt: "Trigger approval gate for deterministic checkpoint rollback test.",
        workspaceStrategy: { type: "existing_worktree", worktreePath: wtDir },
      });

      const seenEvents: string[] = [];
      let approvalSeen = false;
      const threadSub = runtime.startThreadSubscription({
        threadId,
        onError: (err) => {
          seenEvents.push(`error:${String(err)}`);
        },
        onItem: (item) => {
          if (item.kind === "snapshot") {
            seenEvents.push(
              `snapshot(runs=${item.projection.runs.map((r) => r.status).join(",")},cp=${item.projection.checkpoints.length})`,
            );
            const pending = item.projection.runtimeRequests.find((req) => req.status === "pending");
            if (pending && !approvalSeen) {
              approvalSeen = true;
              resolveApproval(pending.id);
            }
            if (item.projection.checkpoints.some((cp) => cp.status === "ready")) {
              resolveTurnDone();
            }
            return;
          }
          if (item.kind !== "event") {
            return;
          }
          seenEvents.push(item.event.type);
          if (
            item.event.type === "runtime-request.updated" &&
            item.event.payload.status === "pending" &&
            !approvalSeen
          ) {
            approvalSeen = true;
            resolveApproval(item.event.payload.id);
          }
          if (item.event.type === "checkpoint.captured" && item.event.payload.status === "ready") {
            resolveTurnDone();
          }
          if (
            item.event.type === "run.updated" &&
            (item.event.payload.status === "failed" || item.event.payload.status === "cancelled")
          ) {
            resolveTurnDone();
          }
        },
      });

      try {
        const reqId = await gotApproval;
        NodeFS.writeFileSync(NodePath.join(wtDir, "tracked.txt"), "v2-during-turn\n", "utf8");
        await runtime.respondToRuntimeRequest({
          threadId,
          requestId: reqId as never,
          decision: "accept",
        });
        await turnDone;
      } finally {
        await threadSub.dispose();
      }

      const projection = await runtime.getThreadProjection(threadId);
      const scope = projection.checkpointScopes[0];
      expect(scope).toBeDefined();
      expect({ seenEvents, checkpoints: projection.checkpoints }).toSatisfy(
        (v: { checkpoints: ReadonlyArray<{ status: string }> }) =>
          v.checkpoints.some((cp) => cp.status === "ready"),
      );
      const readyCheckpoints = projection.checkpoints
        .filter((cp) => cp.status === "ready")
        .toSorted((a, b) => a.ordinalWithinScope - b.ordinalWithinScope);
      expect(readyCheckpoints.length).toBeGreaterThanOrEqual(2);
      const preTurnCheckpoint = readyCheckpoints[0];
      expect(preTurnCheckpoint).toBeDefined();
      expect(NodeFS.readFileSync(NodePath.join(wtDir, "tracked.txt"), "utf8")).toBe(
        "v2-during-turn\n",
      );

      // Update gitignored file before rollback; real git restore + git clean -fd must preserve it.
      NodeFS.writeFileSync(NodePath.join(wtDir, "ignored.log"), "keep-ignored-2\n", "utf8");

      let sawRollbackRequested = false;
      let resolveRollbackDone!: () => void;
      const rollbackDone = new Promise<void>((resolve) => {
        resolveRollbackDone = resolve;
      });
      const rollbackSub = runtime.startThreadSubscription({
        threadId,
        onItem: (item) => {
          if (item.kind !== "event") return;
          if (item.event.type === "checkpoint.rollback-requested") {
            sawRollbackRequested = true;
          } else if (
            sawRollbackRequested &&
            (item.event.type === "provider-thread.updated" ||
              item.event.type === "node.updated" ||
              item.event.type === "checkpoint.captured")
          ) {
            resolveRollbackDone();
          }
        },
      });
      try {
        await runtime.rollbackCheckpoint({
          threadId,
          scopeId: scope!.id,
          checkpointId: preTurnCheckpoint!.id,
          restoreFiles: true,
        });
        await rollbackDone;
      } finally {
        await rollbackSub.dispose();
      }

      expect(NodeFS.readFileSync(NodePath.join(wtDir, "tracked.txt"), "utf8")).toBe("v1\n");
      expect(NodeFS.readFileSync(NodePath.join(wtDir, "ignored.log"), "utf8")).toBe(
        "keep-ignored-2\n",
      );
      expect(NodeFS.readFileSync(NodePath.join(repoDir, "tracked.txt"), "utf8")).toBe(
        "root-untouched\n",
      );
    } finally {
      await runtime.dispose();
      await serverManager.dispose();
      trust.dispose();
    }
  });

  it("detects tracked, staged, untracked non-ignored files and linked worktree index.lock, while blocking checkpoint.rollback over webview RPC", async () => {
    const repoDir = makeTempDir("vs3-m51-guard-");
    const wtDir = makeTempDir("vs3-m51-wt-");
    NodeFS.rmSync(wtDir, { recursive: true, force: true });
    initDisposableRepo(repoDir);

    NodeFS.writeFileSync(NodePath.join(repoDir, ".gitignore"), "ignored.log\n", "utf8");
    NodeFS.writeFileSync(NodePath.join(repoDir, "app.ts"), "export const v = 1;\n", "utf8");
    git(repoDir, ["add", ".gitignore", "app.ts"]);
    git(repoDir, ["commit", "-q", "-m", "base"]);
    git(repoDir, ["worktree", "add", "-q", "-b", "wt-guard", wtDir]);

    // Clean except gitignored file -> allowed.
    NodeFS.writeFileSync(NodePath.join(repoDir, "ignored.log"), "ignore\n", "utf8");
    expect(await listDirtyWorkingTreeFiles(repoDir)).toEqual([]);

    // Untracked non-ignored file -> blocked (git clean -fd would delete it).
    NodeFS.writeFileSync(NodePath.join(repoDir, "scratch.txt"), "unsaved\n", "utf8");
    expect(await listDirtyWorkingTreeFiles(repoDir)).toEqual(["scratch.txt"]);
    NodeFS.rmSync(NodePath.join(repoDir, "scratch.txt"));

    // Staged & unstaged tracked edits -> blocked.
    NodeFS.writeFileSync(NodePath.join(repoDir, "app.ts"), "export const v = 2;\n", "utf8");
    expect(await listDirtyWorkingTreeFiles(repoDir)).toEqual(["app.ts"]);
    git(repoDir, ["add", "app.ts"]);
    expect(await listDirtyWorkingTreeFiles(repoDir)).toEqual(["app.ts"]);

    // Linked worktree index.lock detection via git rev-parse --git-path.
    const lockPath = await resolveGitIndexLockPath(wtDir);
    expect(lockPath).not.toBeNull();
    NodeFS.writeFileSync(lockPath!, "", "utf8");
    expect(NodeFS.existsSync(lockPath!)).toBe(true);
    NodeFS.rmSync(lockPath!);

    // Webview RPC policy must strictly reject checkpoint.rollback.
    expect(
      isConversationCommand({
        type: "checkpoint.rollback",
        commandId: "cmd-1",
        threadId: "t-1",
        scopeId: "s-1",
        checkpointId: "cp-1",
        restoreFiles: true,
      } as never),
    ).toBe(false);
  });
});
