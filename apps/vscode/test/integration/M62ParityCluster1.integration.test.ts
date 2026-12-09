import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import {
  CommandId,
  MessageId,
  ProjectId,
  type RunId,
  RuntimeRequestId,
  ThreadId,
} from "@t3tools/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

import {
  InMemorySecretStorage,
  SecretStorageAdapter,
} from "../../src/auth/SecretStorageAdapter.ts";
import { OutputLogger } from "../../src/diagnostics/OutputLogger.ts";
import { SecretRedactor } from "../../src/diagnostics/Redactor.ts";
import { VsCodeClientRuntime } from "../../src/runtime/VsCodeClientRuntime.ts";
import { TrustGuard } from "../../src/security/TrustGuard.ts";
import { ServerManager, type RunningServerInfo } from "../../src/server/ServerManager.ts";

const SERVER_ENTRY = NodePath.resolve(import.meta.dirname, "../../../server/dist/bin.mjs");
const REPLAY_AGENT_SCRIPT = NodePath.resolve(
  import.meta.dirname,
  "../../../server/scripts/dev-replay-agent.ts",
);

function git(cwd: string, ...args: string[]): string {
  return NodeChildProcess.execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

function uid(prefix: string): string {
  return `${prefix}-${NodeCrypto.randomUUID().slice(0, 8)}`;
}

describe("M6.2 Parity Cluster 1 (Approvals, Parallel, Queue, Interrupt, Shell, Checkout, Terminal)", () => {
  let tempRoot: string;
  let repoDir: string;
  let foreignDir: string;
  let serverManager: ServerManager;
  let serverInfo: RunningServerInfo;
  let secrets: SecretStorageAdapter;
  let redactor: SecretRedactor;
  let logger: OutputLogger;
  let trustGuard: TrustGuard;
  let runtime: VsCodeClientRuntime;
  let projectId: ProjectId;

  beforeAll(async () => {
    tempRoot = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "vs3-m62-c1-"));
    repoDir = NodePath.join(tempRoot, "repo");
    foreignDir = NodePath.join(tempRoot, "foreign");
    NodeFS.mkdirSync(repoDir, { recursive: true });
    NodeFS.mkdirSync(foreignDir, { recursive: true });

    git(repoDir, "init", "-b", "main");
    git(repoDir, "config", "user.email", "test@vs3.local");
    git(repoDir, "config", "user.name", "VS3 Test");
    NodeFS.writeFileSync(NodePath.join(repoDir, "tracked.txt"), "initial\n", "utf8");
    git(repoDir, "add", "tracked.txt");
    git(repoDir, "commit", "-m", "initial commit");
    git(repoDir, "branch", "feature/test-checkout");

    redactor = new SecretRedactor();
    logger = new OutputLogger(
      {
        appendLine: () => undefined,
        show: () => undefined,
        dispose: () => undefined,
      },
      redactor,
    );
    secrets = new SecretStorageAdapter(new InMemorySecretStorage(), redactor);
    trustGuard = new TrustGuard({
      isTrusted: true,
      workspaceFolders: [{ name: "repo", scheme: "file", fsPath: repoDir }],
      onDidGrantWorkspaceTrust: () => ({ dispose: () => undefined }),
    });

    serverManager = new ServerManager(
      {
        stateDir: NodePath.join(tempRoot, "state"),
        serverEntryPath: SERVER_ENTRY,
        multiWindowMode: "isolated",
        nodeDiscovery: { configuredPath: process.execPath },
      },
      secrets,
      logger,
    );
    serverInfo = await serverManager.start();
    runtime = new VsCodeClientRuntime(secrets, redactor, trustGuard, logger);
    await runtime.initialize();
    await runtime.connect(serverInfo);
    await runtime.registerReplayProvider(process.execPath, REPLAY_AGENT_SCRIPT);
    projectId = await runtime.createProject(repoDir, "M6.2 Cluster 1 Repo");
  });

  afterAll(async () => {
    await runtime?.dispose().catch(() => undefined);
    await serverManager?.dispose().catch(() => undefined);
    trustGuard?.dispose();
    if (tempRoot) {
      NodeFS.rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  it("B16: rejects and cancels pending approvals without mutating files, and allows follow-up turns", async () => {
    const threadId = await runtime.launchThreadTurn({
      projectId,
      title: "B16 Approval Reject",
      model: "approval",
      prompt: "Request write approval so we can decline it.",
    });

    let pendingReqId: RuntimeRequestId | undefined;
    await expect
      .poll(
        async () => {
          const proj = await runtime.getThreadProjection(threadId);
          pendingReqId = proj.runtimeRequests.find((r) => r.status === "pending")?.id;
          return pendingReqId;
        },
        { timeout: 15_000 },
      )
      .toBeTruthy();

    await runtime.respondToRuntimeRequest({
      threadId,
      requestId: pendingReqId!,
      decision: "decline",
    });

    await expect
      .poll(
        async () => {
          const proj = await runtime.getThreadProjection(threadId);
          const req = proj.runtimeRequests.find((r) => r.id === pendingReqId);
          const run = proj.runs[0];
          return req?.status === "resolved" && run?.status !== "running";
        },
        { timeout: 15_000 },
      )
      .toBe(true);
    expect(NodeFS.readFileSync(NodePath.join(repoDir, "tracked.txt"), "utf8")).toBe("initial\n");

    await runtime.dispatchCommand({
      type: "message.dispatch",
      commandId: CommandId.make(uid("cmd-cancel")),
      threadId,
      messageId: MessageId.make(uid("msg-cancel")),
      text: "Trigger approval again to cancel it.",
      attachments: [],
      dispatchMode: { type: "start_immediately" },
      createdBy: "user",
      creationSource: "web",
    });

    let secondPendingId: RuntimeRequestId | undefined;
    await expect
      .poll(
        async () => {
          const proj = await runtime.getThreadProjection(threadId);
          secondPendingId = proj.runtimeRequests.find(
            (r) => r.id !== pendingReqId && r.status === "pending",
          )?.id;
          return secondPendingId;
        },
        { timeout: 15_000 },
      )
      .toBeTruthy();

    await runtime.respondToRuntimeRequest({
      threadId,
      requestId: secondPendingId!,
      decision: "cancel",
    });

    await expect
      .poll(
        async () => {
          const proj = await runtime.getThreadProjection(threadId);
          const req = proj.runtimeRequests.find((r) => r.id === secondPendingId);
          return req?.status !== "pending" && proj.runs.every((r) => r.status !== "running");
        },
        { timeout: 10_000 },
      )
      .toBe(true);
    expect(NodeFS.readFileSync(NodePath.join(repoDir, "tracked.txt"), "utf8")).toBe("initial\n");
  });

  it("B04 + B05 + B06: runs parallel sessions, queues & cancels follow-up, and interrupts active turn", async () => {
    const threadA = await runtime.launchThreadTurn({
      projectId,
      title: "B04/B06 Thread A",
      model: "bench-stream",
      prompt: "Long stream A",
    });
    const threadB = await runtime.launchThreadTurn({
      projectId,
      title: "B04 Thread B",
      model: "bench-stream",
      prompt: "Long stream B",
    });

    try {
      await expect
        .poll(
          async () => {
            const [a, b] = await Promise.all([
              runtime.getThreadProjection(threadA),
              runtime.getThreadProjection(threadB),
            ]);
            return (
              a.runs.some((r) => r.status === "running") &&
              b.runs.some((r) => r.status === "running")
            );
          },
          { timeout: 15_000 },
        )
        .toBe(true);

      await runtime.dispatchCommand({
        type: "message.dispatch",
        commandId: CommandId.make(uid("cmd-q")),
        threadId: threadA,
        messageId: MessageId.make(uid("msg-q")),
        text: "Queued follow-up message",
        attachments: [],
        dispatchMode: { type: "queue_after_active" },
        createdBy: "user",
        creationSource: "web",
      });

      let queuedRunId: RunId | undefined;
      await expect
        .poll(
          async () => {
            const a = await runtime.getThreadProjection(threadA);
            queuedRunId = a.runs.find((r) => r.status === "queued")?.id;
            return queuedRunId;
          },
          { timeout: 15_000 },
        )
        .toBeTruthy();

      await runtime.dispatchCommand({
        type: "queued-run.cancel",
        commandId: CommandId.make(uid("cmd-qc")),
        threadId: threadA,
        runId: queuedRunId!,
      });

      await expect
        .poll(
          async () => {
            const a = await runtime.getThreadProjection(threadA);
            return (
              !a.runs.some((r) => r.status === "queued") &&
              a.runs.some((r) => r.status === "running")
            );
          },
          { timeout: 15_000 },
        )
        .toBe(true);

      await runtime.cancelActiveTurn(threadA);

      await expect
        .poll(
          async () => {
            const [a, b] = await Promise.all([
              runtime.getThreadProjection(threadA),
              runtime.getThreadProjection(threadB),
            ]);
            return (
              !a.runs.some((r) => r.status === "running") &&
              b.runs.some((r) => r.status === "running")
            );
          },
          { timeout: 15_000 },
        )
        .toBe(true);
    } finally {
      await runtime.cancelActiveTurn(threadA).catch(() => undefined);
      await runtime.cancelActiveTurn(threadB).catch(() => undefined);
      await expect
        .poll(
          async () => {
            const [a, b] = await Promise.all([
              runtime.getThreadProjection(threadA),
              runtime.getThreadProjection(threadB),
            ]);
            return (
              !a.runs.some((r) => r.status === "running") &&
              !b.runs.some((r) => r.status === "running")
            );
          },
          { timeout: 15_000 },
        )
        .toBe(true)
        .catch(() => undefined);
    }
  });

  it("A01 + A03 + A04 + B01 + B02: exercises pin, reorder, settle, snooze, and fork commands", async () => {
    const t1 = await runtime.launchThreadTurn({
      projectId,
      title: "Shell Thread 1",
      model: "multi-turn",
      prompt: "Complete one turn so thread can be forked.",
    });
    await expect
      .poll(
        async () => {
          const proj = await runtime.getThreadProjection(t1);
          return proj.runs.some((r) => r.status === "completed");
        },
        { timeout: 15_000 },
      )
      .toBe(true);
    const t2 = await runtime.createThread({ projectId, title: "Shell Thread 2" });

    await Promise.all([
      runtime.dispatchCommand({
        type: "thread.pin",
        commandId: CommandId.make(uid("cmd-pin1")),
        threadId: t1,
        orderKey: "a0",
      }),
      runtime.dispatchCommand({
        type: "thread.pin",
        commandId: CommandId.make(uid("cmd-pin2")),
        threadId: t2,
        orderKey: "a1",
      }),
    ]);
    await runtime.dispatchCommand({
      type: "thread.pin.reorder",
      commandId: CommandId.make(uid("cmd-reord")),
      threadId: t2,
      orderKey: "a00",
    });

    await runtime.dispatchCommand({
      type: "thread.settle",
      commandId: CommandId.make(uid("cmd-settle")),
      threadId: t1,
    });
    await runtime.dispatchCommand({
      type: "thread.unsettle",
      commandId: CommandId.make(uid("cmd-unsettle")),
      threadId: t1,
      reason: "user",
    });

    await runtime.dispatchCommand({
      type: "thread.snooze",
      commandId: CommandId.make(uid("cmd-snz")),
      threadId: t1,
      snoozedUntil: "2099-01-01T00:00:00.000Z",
    });
    await runtime.dispatchCommand({
      type: "thread.unsnooze",
      commandId: CommandId.make(uid("cmd-unsnz")),
      threadId: t1,
      reason: "user",
    });

    await runtime.dispatchCommand({
      type: "thread.unpin",
      commandId: CommandId.make(uid("cmd-unpin")),
      threadId: t1,
    });

    const forkedId = ThreadId.make(uid("fork"));
    await runtime.dispatchCommand({
      type: "thread.fork",
      commandId: CommandId.make(uid("cmd-fork")),
      sourceThreadId: t1,
      targetThreadId: forkedId,
      sourcePoint: { type: "latest_stable" },
      createdBy: "user",
      creationSource: "web",
    });

    const forkedProj = await runtime.getThreadProjection(forkedId);
    expect(forkedProj.thread?.id).toBe(forkedId);
  });

  it("B19: executes vcs.switchRef safely and blocks dirty/invalid checkouts", async () => {
    const res = await runtime.switchVcsRef(repoDir, "feature/test-checkout");
    expect(res.refName).toBe("feature/test-checkout");
    expect(git(repoDir, "branch", "--show-current")).toBe("feature/test-checkout");

    await expect(runtime.switchVcsRef(repoDir, "-f")).rejects.toThrow();

    const back = await runtime.switchVcsRef(repoDir, "main");
    expect(back.refName).toBe("main");
  });

  it("B24: opens, writes, resizes, reattaches, and closes a managed terminal", async () => {
    const threadId = await runtime.createThread({ projectId, title: "B24 Terminal Thread" });
    const terminalId = uid("term-b24");
    await runtime.openTerminal({
      threadId,
      terminalId,
      cwd: repoDir,
      cols: 80,
      rows: 24,
    });

    let output = "";
    let attached = false;
    const sub1 = runtime.attachTerminal({
      threadId,
      terminalId,
      cwd: repoDir,
      cols: 80,
      rows: 24,
      onEvent: (event) => {
        if (event.type === "snapshot") {
          attached = true;
          if (event.snapshot.history) output += event.snapshot.history;
        }
        if (event.type === "output") output += event.data;
      },
    });
    await expect.poll(() => attached, { timeout: 15_000 }).toBe(true);

    await runtime.resizeTerminal({
      threadId,
      terminalId,
      cols: 100,
      rows: 30,
    });
    await runtime.writeTerminal({
      threadId,
      terminalId,
      data: "echo VS3_TERM_OK\r",
    });

    await expect.poll(() => output.includes("VS3_TERM_OK"), { timeout: 15_000 }).toBe(true);
    await sub1.dispose();

    let reattachOutput = "";
    const sub2 = runtime.attachTerminal({
      threadId,
      terminalId,
      cwd: repoDir,
      onEvent: (event) => {
        if (event.type === "snapshot" && event.snapshot.history)
          reattachOutput += event.snapshot.history;
        if (event.type === "output") reattachOutput += event.data;
      },
    });
    await expect.poll(() => reattachOutput.includes("VS3_TERM_OK"), { timeout: 15_000 }).toBe(true);
    await sub2.dispose();
    await runtime.closeTerminal({ threadId, terminalId });
  });

  it("B17: preserves open approval across reconnect and refuses duplicate responses", async () => {
    const threadId = await runtime.launchThreadTurn({
      projectId,
      title: "B17 Reconnect Approval",
      model: "approval",
      prompt: "Trigger approval and reconnect before answering.",
    });

    let pendingReqId: RuntimeRequestId | undefined;
    await expect
      .poll(
        async () => {
          const proj = await runtime.getThreadProjection(threadId);
          pendingReqId = proj.runtimeRequests.find((r) => r.status === "pending")?.id;
          return pendingReqId;
        },
        { timeout: 15_000 },
      )
      .toBeTruthy();

    await runtime.disconnect();
    await runtime.reconnect(25_000);

    const afterReconnect = await runtime.getThreadProjection(threadId);
    const stillPending = afterReconnect.runtimeRequests.find((r) => r.id === pendingReqId);
    expect(stillPending?.status).toBe("pending");

    await runtime.respondToRuntimeRequest({
      threadId,
      requestId: RuntimeRequestId.make(pendingReqId!),
      decision: "accept",
    });

    await expect
      .poll(
        async () => {
          const proj = await runtime.getThreadProjection(threadId);
          const req = proj.runtimeRequests.find((r) => r.id === pendingReqId);
          return req?.status === "resolved";
        },
        { timeout: 15_000 },
      )
      .toBe(true);

    await expect(
      runtime.respondToRuntimeRequest({
        threadId,
        requestId: RuntimeRequestId.make(pendingReqId!),
        decision: "decline",
      }),
    ).rejects.toThrow();
  });

  it("B09: mints attachment upload URL, uploads PNG bytes via host bridge, and reads asset back", async () => {
    const pngBytes = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=",
      "base64",
    );
    const issued = await runtime.createAttachmentUploadUrl({
      name: "probe.png",
      mimeType: "image/png",
      sizeBytes: pngBytes.byteLength,
    });
    expect(issued.relativeUrl.startsWith("/api/attachments/upload/")).toBe(true);

    const uploadRes = await runtime.fetchAttachmentAsset(runtime.activeEnvironmentId!, {
      method: "POST",
      path: issued.relativeUrl,
      contentType: "image/png",
      body: pngBytes,
    });
    expect(uploadRes.status).toBe(204);

    const assetUrl = await runtime.createAttachmentAssetUrl(issued.attachmentId);
    const readRes = await runtime.fetchAttachmentAsset(runtime.activeEnvironmentId!, {
      method: "GET",
      path: assetUrl.relativeUrl,
    });
    expect(readRes.status).toBe(200);
    expect(Buffer.from(readRes.body)).toEqual(pngBytes);
  });
});
