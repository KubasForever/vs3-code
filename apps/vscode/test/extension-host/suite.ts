import * as NodeAssert from "node:assert/strict";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import type { ThreadId } from "@t3tools/contracts";
import * as vscode from "vscode";

import type { Vs3CodeExtensionApi } from "../../src/extension.ts";

const EXPECTED_COMMANDS = [
  "vs3code.openAgent",
  "vs3code.openAgentBeside",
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
  "vs3code.openActiveThread",
  "vs3code.addCurrentFileToContext",
  "vs3code.addSelectionToContext",
  "vs3code.addSelectedFilesToContext",
  "vs3code.askAgentAboutSelection",
  "vs3code.compareCheckpointFile",
  "vs3code.compareCheckpointWithWorkingTree",
  "vs3code.restoreCheckpoint",
  "vs3code.openAgentTerminal",
  "vs3code.terminateAgentTerminal",
  "vs3code.openWorktreeWindow",
  "vs3code.openHistory",
  "vs3code.searchConversations",
  "vs3code.focusComposer",
  "vs3code.openModelPicker",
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

function waitForWorkbench(marker: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const watcher = NodeFS.watch(NodePath.dirname(marker), () => {
      if (NodeFS.existsSync(marker)) finish();
    });
    const timeout = setTimeout(
      () => finish(new Error("Timed out waiting for the workbench UI test.")),
      120_000,
    );
    function finish(error?: Error) {
      watcher.close();
      clearTimeout(timeout);
      if (error) reject(error);
      else resolve();
    }
    if (NodeFS.existsSync(marker)) finish();
  });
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

  if (process.env.VS3CODE_E2E_MODE === "restricted") {
    NodeAssert.equal(api.isTrusted(), false);
    await vscode.commands.executeCommand("vs3code.openAgent");
    NodeAssert.equal(api.getServerInfo(), null);
    if (resultsFile) {
      NodeFS.writeFileSync(
        resultsFile,
        JSON.stringify({
          mode: "restricted",
          vscodeVersion: vscode.version,
          agentPanelDenied: true,
        }),
      );
    }
    const done = process.env.VS3CODE_E2E_WEBVIEW_DONE;
    if (done) await waitForWorkbench(done);
    return;
  }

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

  // M4: Native file navigation & traversal guard + managed terminal lifecycle
  const workspaceFolderPath = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  let m4FileNavVerified = false;
  let m4TerminalVerified = false;
  if (workspaceFolderPath) {
    const demoFile = NodePath.join(workspaceFolderPath, "src", "m4-demo.ts");
    NodeFS.mkdirSync(NodePath.dirname(demoFile), { recursive: true });
    NodeFS.writeFileSync(demoFile, 'export const greeting = "hello vs3";\n');
    m4FileNavVerified = await api.openFile("src/m4-demo.ts", 1, 8);
    NodeAssert.equal(
      m4FileNavVerified,
      true,
      "Expected M4 native file navigation to open src/m4-demo.ts",
    );
    await NodeAssert.rejects(
      () => api.openFile("../../etc/passwd"),
      /outside the authorized workspace/i,
      "Expected path traversal outside workspace to be rejected",
    );
  }
  await waitUntil(
    () => {
      api.flushViewState();
      return api.getThreadsViewItems().some((entry) => entry.id === proof.threadId);
    },
    15_000,
    `reconnected thread ${proof.threadId} in ViewStateStore (has=${JSON.stringify(api.getThreadsViewItems().map((t) => t.id))}, logs=${JSON.stringify(api.getSanitizedLogs().slice(-10))})`,
  );
  const agentTerm = await api.openAgentTerminal(proof.threadId, "m4-e2e-term");
  NodeAssert.ok(
    api.getActiveTerminals().some((entry) => entry.terminalId === "m4-e2e-term"),
    "Expected managed agent terminal to be tracked",
  );
  agentTerm.dispose();
  await waitUntil(
    () => api.getActiveTerminals().length === 0,
    5_000,
    "managed terminal view disposal cleanup",
  );
  m4TerminalVerified = true;

  const webviewDone = process.env.VS3CODE_E2E_WEBVIEW_DONE;
  if (webviewDone) {
    await vscode.commands.executeCommand("vs3code.openAgent", {
      kind: "thread",
      thread: { id: proof.threadId, environmentId: serverInfo.descriptor.environmentId },
    });
    await Promise.resolve(vscode.commands.executeCommand("notifications.clearAll")).catch(
      () => undefined,
    );
    const reload = process.env.VS3CODE_E2E_WEBVIEW_RELOAD;
    if (reload) {
      await waitForWorkbench(reload);
      await vscode.commands.executeCommand("workbench.action.webview.reloadWebviewAction");
    }
    const contextMarker = process.env.VS3CODE_E2E_M4_CONTEXT;
    if (contextMarker && workspaceFolderPath) {
      await waitForWorkbench(contextMarker);
      const demoUri = vscode.Uri.file(NodePath.join(workspaceFolderPath, "src", "m4-demo.ts"));
      const doc = await vscode.workspace.openTextDocument(demoUri);
      const editor = await vscode.window.showTextDocument(doc, {
        viewColumn: vscode.ViewColumn.One,
      });
      editor.selection = new vscode.Selection(0, 0, 0, 23);
      await vscode.commands.executeCommand("vs3code.addSelectionToContext");
    }
    const pinnedMarker = process.env.VS3CODE_E2E_WEBVIEW_PINNED;
    if (pinnedMarker) {
      await waitForWorkbench(pinnedMarker);
      await vscode.commands.executeCommand("vs3code.openAgentBeside", {
        kind: "thread",
        thread: { id: proof.threadId, environmentId: serverInfo.descriptor.environmentId },
      });
    }
    await waitForWorkbench(webviewDone);
    const afterUi = await api.getThreadProjection(proof.threadId);
    NodeAssert.equal(
      afterUi.messages.length,
      proof.messageCount + 2,
      "Webview turn must persist exactly once.",
    );
    NodeAssert.ok(
      afterUi.messages.some(
        (message) =>
          message.role === "assistant" && message.text.includes("second fixture turn complete"),
      ),
      "Persisted reply must come from the Replay fixture.",
    );
  }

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
          mode: webviewDone ? "trusted-m4-workbench" : "trusted-m2",
          passed: true,
          m4FileNavVerified,
          m4TerminalVerified,
          gitRepositoryCount: api.listGitRepositories().length,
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
