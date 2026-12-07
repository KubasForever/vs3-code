import * as NodeAssert from "node:assert/strict";
import * as NodeFS from "node:fs";

import type { ThreadId } from "@t3tools/contracts";
import * as vscode from "vscode";

import type { Vs3CodeExtensionApi } from "../../src/extension.ts";

const EXPECTED_COMMANDS = [
  "vs3code.startServer",
  "vs3code.stopServer",
  "vs3code.restartServer",
  "vs3code.showServerStatus",
  "vs3code.showDiagnostics",
  "vs3code.runConnectionTest",
  "vs3code.refreshEnvironments",
  "vs3code.connectEnvironment",
  "vs3code.disconnectEnvironment",
  "vs3code.registerCurrentWorkspace",
  "vs3code.openProject",
  "vs3code.refreshThreads",
  "vs3code.createThread",
  "vs3code.renameThread",
  "vs3code.cancelActiveTurn",
  "vs3code.archiveThread",
  "vs3code.restoreThread",
  "vs3code.revealWorkspaceThread",
  "vs3code.openThreadDetails",
  "vs3code.refreshCheckpoints",
  "vs3code.openCheckpointDetails",
] as const;

function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitUntil(
  predicate: () => boolean,
  timeoutMs = 10_000,
  label = "condition",
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for ${label}.`);
}

export async function run(): Promise<void> {
  const resultsFile = process.env.VS3CODE_E2E_RESULTS_FILE;

  const extension = vscode.extensions.getExtension<Vs3CodeExtensionApi>("kubasforever.vs3-code");
  NodeAssert.ok(
    extension,
    "Expected kubasforever.vs3-code extension to be loaded in Extension Host",
  );

  const api = await extension.activate();
  NodeAssert.ok(api, "Extension activate() must return Vs3CodeExtensionApi");

  const registeredCommands = await vscode.commands.getCommands(true);
  for (const command of EXPECTED_COMMANDS) {
    NodeAssert.ok(
      registeredCommands.includes(command),
      `Expected command '${command}' to be registered`,
    );
  }

  // Open the native VS3 Code Activity Bar container inside the real VS Code workbench
  await vscode.commands.executeCommand("workbench.view.extension.vs3code");

  NodeAssert.equal(api.isTrusted(), true, "Expected trusted workspace for E2E proof");
  NodeAssert.equal(api.getStatus(), "Stopped", "Initial trusted status should be Stopped");

  const serverInfo = await api.startServerAndConnect();
  NodeAssert.ok(serverInfo.pid > 0, "Managed server must have valid PID");
  NodeAssert.equal(serverInfo.host, "127.0.0.1", "Managed server must bind loopback 127.0.0.1");
  NodeAssert.equal(api.getStatus(), "Ready", "Status must reach Ready after auth + config check");

  const history = api.getStatusHistory();
  for (const expectedState of ["Starting", "Connecting", "Authenticated", "Ready"] as const) {
    NodeAssert.ok(
      history.includes(expectedState),
      `Expected status history ${JSON.stringify(history)} to include '${expectedState}'`,
    );
  }

  // Wait for Environments view to hydrate from live server
  await waitUntil(
    () => {
      api.flushViewState();
      return api.getEnvironmentsViewItems().some((e) => e.connectionStatus === "ready");
    },
    10_000,
    "Environments view hydration",
  );

  // Associate current workspace with an actual server-backed project via native command
  const regResult = (await vscode.commands.executeCommand("vs3code.registerCurrentWorkspace")) as {
    ok: boolean;
    projectId?: string;
  };
  NodeAssert.equal(regResult.ok, true, "vs3code.registerCurrentWorkspace must succeed");
  NodeAssert.ok(regResult.projectId, "Expected server-backed projectId");

  await waitUntil(
    () => {
      api.flushViewState();
      return api.getAssociatedProjectIds().includes(regResult.projectId as never);
    },
    10_000,
    "WorkspaceSync project association",
  );

  // Create a thread through the native command and verify reactive arrival without manual refresh
  const createThreadResult = (await vscode.commands.executeCommand("vs3code.createThread", {
    title: "M2 Native Sidebar Thread",
  })) as { ok: boolean; threadId?: ThreadId };
  NodeAssert.equal(createThreadResult.ok, true, "vs3code.createThread must succeed");
  NodeAssert.ok(createThreadResult.threadId, "Expected threadId from createThread");

  await waitUntil(
    () => {
      api.flushViewState();
      return api.getThreadsViewItems().some((t) => t.id === createThreadResult.threadId);
    },
    10_000,
    "Reactive thread arrival in Threads view",
  );

  // Rename thread through native command and verify reactive update in Threads view
  const createdThread = api
    .getThreadsViewItems()
    .find((t) => t.id === createThreadResult.threadId)!;
  const renameResult = (await vscode.commands.executeCommand(
    "vs3code.renameThread",
    { kind: "thread", thread: createdThread },
    "M2 Renamed Thread",
  )) as { ok: boolean };
  NodeAssert.equal(renameResult.ok, true, "vs3code.renameThread must succeed");

  await waitUntil(
    () => {
      api.flushViewState();
      return (
        api.getThreadsViewItems().find((t) => t.id === createThreadResult.threadId)?.title ===
        "M2 Renamed Thread"
      );
    },
    10_000,
    "Reactive thread rename in Threads view",
  );

  // Archive and restore thread through native commands (ShellStream emits thread.removed on archive
  // and thread.updated on restore for location="active")
  const archiveResult = (await vscode.commands.executeCommand(
    "vs3code.archiveThread",
    { kind: "thread", thread: createdThread },
    true,
  )) as { ok: boolean };
  NodeAssert.equal(archiveResult.ok, true, "vs3code.archiveThread must succeed");
  await waitUntil(
    () => {
      api.flushViewState();
      return !api
        .getThreadsViewItems()
        .some((t) => t.id === createThreadResult.threadId && !t.archived);
    },
    10_000,
    "Reactive thread archive",
  );

  const restoreResult = (await vscode.commands.executeCommand("vs3code.restoreThread", {
    kind: "thread",
    thread: createdThread,
  })) as { ok: boolean };
  NodeAssert.equal(restoreResult.ok, true, "vs3code.restoreThread must succeed");
  await waitUntil(
    () => {
      api.flushViewState();
      return api
        .getThreadsViewItems()
        .some((t) => t.id === createThreadResult.threadId && !t.archived);
    },
    10_000,
    "Reactive thread restore",
  );

  // Open read-only native thread details view
  const detailsResult = (await vscode.commands.executeCommand("vs3code.openThreadDetails", {
    kind: "thread",
    thread: createdThread,
  })) as { ok: boolean };
  NodeAssert.equal(detailsResult.ok, true, "vs3code.openThreadDetails must succeed");

  // Run connection test + deterministic devReplay proof
  const connTest = (await vscode.commands.executeCommand("vs3code.runConnectionTest")) as {
    ok: boolean;
    environmentId: string | null;
  };
  NodeAssert.equal(connTest.ok, true, "vs3code.runConnectionTest must succeed");

  const proof = await api.runReplaySessionProof();
  NodeAssert.ok(proof.streamedItemCount > 0, "Expected live streamed orchestration items");
  NodeAssert.equal(proof.terminalRunStatus, "completed", "Expected replay run to complete");
  NodeAssert.ok(
    proof.messageCount >= 2,
    `Expected >=2 persisted messages, got ${proof.messageCount}`,
  );

  // Refresh checkpoints and record discovered count
  await api.refreshCheckpoints();
  const discoveredCheckpoints = api.getCheckpointsViewItems();

  // Disconnect -> verify stale state -> reconnect -> verify reconciliation & persistence
  await api.disconnectClient();
  api.flushViewState();
  NodeAssert.equal(
    api.getEnvironmentsViewItems().every((e) => e.stale),
    true,
    "Environments view must report stale state while disconnected",
  );

  await api.reconnectClient();
  NodeAssert.equal(api.getStatus(), "Ready", "Status must return to Ready after reconnect");
  await waitUntil(
    () => {
      api.flushViewState();
      const threads = api.getThreadsViewItems();
      const renamed = threads.find((t) => t.id === createThreadResult.threadId);
      const replay = threads.find((t) => t.id === proof.threadId);
      return (
        api.getEnvironmentsViewItems().some((e) => !e.stale && e.connectionStatus === "ready") &&
        renamed?.title === "M2 Renamed Thread" &&
        replay !== undefined
      );
    },
    10_000,
    `Snapshot reconciliation after reconnect (envs=${JSON.stringify(api.getEnvironmentsViewItems())}, threads=${JSON.stringify(api.getThreadsViewItems().map((t) => ({ id: t.id, title: t.title, archived: t.archived })))})`,
  );

  const persistedAfterReconnect = await api.getThreadProjection(proof.threadId);
  NodeAssert.equal(persistedAfterReconnect.thread.id, proof.threadId);
  NodeAssert.equal(persistedAfterReconnect.messages.length, proof.messageCount);

  // Verify zero secrets leaked in OutputChannel logs
  const logs = api.getSanitizedLogs().join("\n");
  NodeAssert.equal(logs.includes(serverInfo.bootstrapSecret), false, "bootstrapSecret leaked");
  NodeAssert.equal(logs.includes(serverInfo.readinessSecret), false, "readinessSecret leaked");

  // Stop managed server and verify process cleanup
  const ownedPid = serverInfo.pid;
  await api.stopServer();
  NodeAssert.equal(api.getStatus(), "Stopped", "Status must be Stopped after stopServer()");
  NodeAssert.equal(api.getServerInfo(), null, "ServerInfo must be null after stop");

  await waitUntil(() => !isPidAlive(ownedPid), 10_000, `server pid ${ownedPid} teardown`);

  if (resultsFile) {
    NodeFS.writeFileSync(
      resultsFile,
      JSON.stringify(
        {
          mode: "trusted-m2",
          passed: true,
          vscodeVersion: vscode.version,
          extensionHostNodeVersion: process.versions.node,
          registeredCommandCount: EXPECTED_COMMANDS.length,
          sidebarOpened: true,
          serverPid: ownedPid,
          serverPort: serverInfo.port,
          environmentId: serverInfo.descriptor.environmentId,
          associatedProjectId: regResult.projectId,
          nativeThreadId: createThreadResult.threadId,
          renamedThreadVerified: true,
          archiveRestoreVerified: true,
          threadDetailsOpened: true,
          replayProof: proof,
          discoveredCheckpointCount: discoveredCheckpoints.length,
          staleDisconnectVerified: true,
          reconciledAfterReconnect: true,
          persistedMessageCountAfterReconnect: persistedAfterReconnect.messages.length,
          cleanedUp: !isPidAlive(ownedPid),
        },
        null,
        2,
      ),
    );
  }
}
