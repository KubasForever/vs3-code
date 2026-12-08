import type { ProjectId, ThreadId } from "@t3tools/contracts";
import * as vscode from "vscode";

import type { OutputLogger } from "../diagnostics/OutputLogger.ts";
import type {
  ExtensionStatusState,
  StatusBarController,
} from "../lifecycle/StatusBarController.ts";
import type { VsCodeClientRuntime } from "../runtime/VsCodeClientRuntime.ts";
import type { TrustGuard } from "../security/TrustGuard.ts";
import type { RunningServerInfo, ServerManager } from "../server/ServerManager.ts";
import type { SubscriptionCoordinator } from "../state/SubscriptionCoordinator.ts";
import type { ViewStateStore } from "../state/ViewStateStore.ts";
import type {
  CheckpointTreeNode,
  CheckpointsTreeProvider,
} from "../views/checkpoints/CheckpointsTreeProvider.ts";
import type {
  EnvironmentTreeNode,
  EnvironmentsTreeProvider,
} from "../views/environments/EnvironmentsTreeProvider.ts";
import type { ThreadTreeNode, ThreadsTreeProvider } from "../views/threads/ThreadsTreeProvider.ts";
import type { WorkspaceSync } from "../workspace/WorkspaceSync.ts";

export interface CommandDependencies {
  readonly startAll: () => Promise<RunningServerInfo>;
  readonly stopAll: () => Promise<void>;
  readonly restartAll: () => Promise<RunningServerInfo>;
  readonly serverManager: () => ServerManager | null;
  readonly clientRuntime: VsCodeClientRuntime;
  readonly trustGuard: TrustGuard;
  readonly statusBar: StatusBarController;
  readonly logger: OutputLogger;
  readonly viewStore: ViewStateStore;
  readonly workspaceSync: WorkspaceSync;
  readonly subscriptions: SubscriptionCoordinator;
  readonly environmentsView: EnvironmentsTreeProvider;
  readonly threadsView: ThreadsTreeProvider;
  readonly checkpointsView: CheckpointsTreeProvider;
  readonly threadsTreeView: vscode.TreeView<ThreadTreeNode>;
}

export interface ConnectionTestSummary {
  readonly ok: boolean;
  readonly status: ExtensionStatusState;
  readonly environmentId: string | null;
  readonly serverVersion: string | null;
  readonly probeTime: string | null;
  readonly error?: string;
}

export function registerVs3Commands(deps: CommandDependencies): vscode.Disposable[] {
  const inFlightMutations = new Set<string>();

  const runExclusive = async <T>(key: string, fn: () => Promise<T>): Promise<T> => {
    if (inFlightMutations.has(key)) {
      throw new Error(`Operation '${key}' is already in progress.`);
    }
    inFlightMutations.add(key);
    try {
      return await fn();
    } finally {
      inFlightMutations.delete(key);
    }
  };

  const requireReadyEnvironment = () => {
    const envId = deps.clientRuntime.activeEnvironmentId;
    if (!envId || deps.clientRuntime.state !== "ready") {
      throw new Error("VS3 Code is not connected to a ready environment.");
    }
    return envId;
  };

  const extractThreadNode = (
    arg: unknown,
  ): {
    readonly threadId: ThreadId;
    readonly title: string;
    readonly activeRunId: ThreadTreeNode extends never
      ? never
      : ReturnType<ViewStateStore["getThread"]>;
  } => {
    if (
      typeof arg === "object" &&
      arg !== null &&
      "kind" in arg &&
      (arg as ThreadTreeNode).kind === "thread"
    ) {
      const node = arg as Extract<ThreadTreeNode, { kind: "thread" }>;
      return {
        threadId: node.thread.id,
        title: node.thread.title,
        activeRunId: deps.viewStore.getThread(node.thread.environmentId, node.thread.id),
      };
    }
    throw new Error(
      "Invalid thread command argument: select a thread in the VS3 Code Threads view.",
    );
  };

  return [
    vscode.commands.registerCommand("vs3code.startServer", async () => {
      try {
        const info = await deps.startAll();
        return { ok: true, port: info.port, environmentId: info.descriptor.environmentId };
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        deps.logger.error("Command:startServer", "Failed to start VS3 Code server", error);
        void vscode.window.showErrorMessage(`VS3 Code: ${msg}`);
        return { ok: false, error: msg };
      }
    }),

    vscode.commands.registerCommand("vs3code.stopServer", async () => {
      try {
        await deps.stopAll();
        return { ok: true };
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        deps.logger.error("Command:stopServer", "Failed to stop VS3 Code server", error);
        void vscode.window.showErrorMessage(`VS3 Code: ${msg}`);
        return { ok: false, error: msg };
      }
    }),

    vscode.commands.registerCommand("vs3code.restartServer", async () => {
      try {
        const info = await deps.restartAll();
        return { ok: true, port: info.port, environmentId: info.descriptor.environmentId };
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        deps.logger.error("Command:restartServer", "Failed to restart VS3 Code server", error);
        void vscode.window.showErrorMessage(`VS3 Code: ${msg}`);
        return { ok: false, error: msg };
      }
    }),

    vscode.commands.registerCommand("vs3code.showServerStatus", async () => {
      const server = deps.serverManager();
      const info = server?.info ?? null;
      const classification = deps.trustGuard.classify();
      const summary = [
        `Status: ${deps.statusBar.state}`,
        `Workspace: ${classification.kind}`,
        `Server: ${info ? `127.0.0.1:${info.port} (pid=${info.pid}, owned=${info.ownedByThisWindow})` : "not running"}`,
        `Environment: ${info?.descriptor.environmentId ?? "none"}`,
        `Runtime: ${deps.clientRuntime.state}`,
      ].join(" | ");
      deps.logger.info("Command:showServerStatus", summary);
      void vscode.window.showInformationMessage(`VS3 Code: ${summary}`);
      return {
        status: deps.statusBar.state,
        workspace: classification.kind,
        serverRunning: info !== null,
        port: info?.port ?? null,
        environmentId: info?.descriptor.environmentId ?? null,
        runtimeState: deps.clientRuntime.state,
      };
    }),

    vscode.commands.registerCommand("vs3code.showDiagnostics", async () => {
      const server = deps.serverManager();
      const classification = deps.trustGuard.classify();
      deps.logger.info(
        "Diagnostics",
        JSON.stringify({
          status: deps.statusBar.state,
          statusHistory: deps.statusBar.history,
          workspace: classification,
          serverState: server?.state ?? "not_initialized",
          serverPort: server?.info?.port ?? null,
          stateDir: server?.effectiveStateDir ?? null,
          runtimeState: deps.clientRuntime.state,
          activeEnvironmentId: deps.clientRuntime.activeEnvironmentId,
          viewMetrics: deps.viewStore.getMetrics(),
        }),
      );
      deps.logger.show(true);
      return {
        status: deps.statusBar.state,
        recentLogCount: deps.logger.getRecentEntries().length,
      };
    }),

    vscode.commands.registerCommand(
      "vs3code.runConnectionTest",
      async (): Promise<ConnectionTestSummary> => {
        try {
          deps.trustGuard.assertCanStartManagedServer();
          const info = deps.serverManager()?.info ?? (await deps.startAll());
          const config = await deps.clientRuntime.getServerConfig();
          const probe = await deps.clientRuntime.probe();
          const result: ConnectionTestSummary = {
            ok: true,
            status: deps.statusBar.state,
            environmentId: info.descriptor.environmentId,
            serverVersion: config.environment.serverVersion ?? null,
            probeTime: probe.serverTime ?? null,
          };
          deps.logger.info(
            "Command:runConnectionTest",
            `Connection test passed: ${JSON.stringify(result)}`,
          );
          void vscode.window.showInformationMessage(
            `VS3 Code: Connection test passed (env=${result.environmentId}).`,
          );
          return result;
        } catch (error) {
          const msg = error instanceof Error ? error.message : String(error);
          deps.logger.error("Command:runConnectionTest", "Connection test failed", error);
          void vscode.window.showErrorMessage(`VS3 Code connection test failed: ${msg}`);
          return {
            ok: false,
            status: deps.statusBar.state,
            environmentId: deps.clientRuntime.activeEnvironmentId,
            serverVersion: null,
            probeTime: null,
            error: msg,
          };
        }
      },
    ),

    vscode.commands.registerCommand("vs3code.refreshEnvironments", async () => {
      const envId = deps.clientRuntime.activeEnvironmentId;
      if (envId && deps.clientRuntime.state === "ready") {
        await deps.subscriptions.startOrRecoverShellSubscription(envId, {
          forceFullSnapshot: true,
        });
      }
      deps.environmentsView.refresh();
      return { ok: true };
    }),

    vscode.commands.registerCommand("vs3code.connectEnvironment", async () => {
      try {
        deps.trustGuard.assertCanStartManagedServer();
        const info = await deps.startAll();
        return { ok: true, environmentId: info.descriptor.environmentId };
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        deps.logger.error("Command:connectEnvironment", "Connect failed", error);
        void vscode.window.showErrorMessage(`VS3 Code: ${msg}`);
        return { ok: false, error: msg };
      }
    }),

    vscode.commands.registerCommand("vs3code.disconnectEnvironment", async () => {
      await deps.clientRuntime.disconnect();
      return { ok: true };
    }),

    vscode.commands.registerCommand("vs3code.registerCurrentWorkspace", async () => {
      try {
        deps.trustGuard.assertCanRunWorkspaceWrite("registerCurrentWorkspace");
        const envId = requireReadyEnvironment();
        const folder = deps.workspaceSync.snapshot.localFolders[0];
        if (!folder) {
          throw new Error("No local workspace folder is open to register.");
        }
        const projectId = await runExclusive(`register:${folder.canonicalPath}`, () =>
          deps.workspaceSync.registerExplicitFolder(envId, folder, (root, title) =>
            deps.clientRuntime.createProject(root, title),
          ),
        );
        return { ok: true, projectId };
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        deps.logger.error("Command:registerCurrentWorkspace", "Registration failed", error);
        void vscode.window.showErrorMessage(`VS3 Code: ${msg}`);
        return { ok: false, error: msg };
      }
    }),

    vscode.commands.registerCommand("vs3code.openProject", async (node?: EnvironmentTreeNode) => {
      if (!node || node.kind !== "project") {
        return { ok: false, error: "Invalid project node." };
      }
      const uri = vscode.Uri.file(node.project.workspaceRoot);
      await vscode.commands.executeCommand("vscode.openFolder", uri, { forceNewWindow: true });
      return { ok: true };
    }),

    vscode.commands.registerCommand("vs3code.refreshThreads", async () => {
      const envId = deps.clientRuntime.activeEnvironmentId;
      if (envId && deps.clientRuntime.state === "ready") {
        await deps.subscriptions.startOrRecoverShellSubscription(envId, {
          forceFullSnapshot: true,
        });
      }
      deps.threadsView.refresh();
      return { ok: true };
    }),

    vscode.commands.registerCommand(
      "vs3code.createThread",
      async (input?: { readonly title?: string; readonly projectId?: ProjectId }) => {
        try {
          deps.trustGuard.assertCanRunWorkspaceWrite("createThread");
          const envId = requireReadyEnvironment();
          const projectId =
            input?.projectId ?? deps.workspaceSync.getPrimaryAssociation(envId)?.projectId;
          if (!projectId || !deps.workspaceSync.getAssociatedProjectIds(envId).has(projectId)) {
            throw new Error(
              "No associated project found. Run 'VS3 Code: Register Current Workspace as Project' first.",
            );
          }

          const title =
            input?.title?.trim() ??
            (
              await vscode.window.showInputBox({
                prompt: "Enter new thread title",
                placeHolder: "e.g., Investigate build failure",
              })
            )?.trim();
          if (!title) {
            return { ok: false, cancelled: true };
          }

          const threadId = await runExclusive(`createThread:${projectId}`, () =>
            deps.clientRuntime.createThread({ projectId, title }),
          );
          return { ok: true, threadId, projectId };
        } catch (error) {
          const msg = error instanceof Error ? error.message : String(error);
          deps.logger.error("Command:createThread", "Create thread failed", error);
          void vscode.window.showErrorMessage(`VS3 Code: ${msg}`);
          return { ok: false, error: msg };
        }
      },
    ),

    vscode.commands.registerCommand(
      "vs3code.renameThread",
      async (node?: ThreadTreeNode, explicitTitle?: string) => {
        try {
          deps.trustGuard.assertCanRunWorkspaceWrite("renameThread");
          requireReadyEnvironment();
          const { threadId, title: currentTitle } = extractThreadNode(node);

          const nextTitle =
            explicitTitle?.trim() ??
            (
              await vscode.window.showInputBox({
                prompt: "Rename thread",
                value: currentTitle,
              })
            )?.trim();
          if (!nextTitle || nextTitle === currentTitle) {
            return { ok: false, cancelled: true };
          }

          await runExclusive(`rename:${threadId}`, () =>
            deps.clientRuntime.renameThread(threadId, nextTitle),
          );
          return { ok: true, threadId, title: nextTitle };
        } catch (error) {
          const msg = error instanceof Error ? error.message : String(error);
          deps.logger.error("Command:renameThread", "Rename thread failed", error);
          void vscode.window.showErrorMessage(`VS3 Code: ${msg}`);
          return { ok: false, error: msg };
        }
      },
    ),

    vscode.commands.registerCommand(
      "vs3code.cancelActiveTurn",
      async (node?: ThreadTreeNode, skipConfirm = false) => {
        try {
          deps.trustGuard.assertCanRunWorkspaceWrite("cancelActiveTurn");
          requireReadyEnvironment();
          const { threadId, title, activeRunId } = extractThreadNode(node);
          if (!skipConfirm) {
            const choice = await vscode.window.showWarningMessage(
              `Cancel active turn on thread "${title}"?`,
              { modal: true },
              "Cancel Turn",
            );
            if (choice !== "Cancel Turn") {
              return { ok: false, cancelled: true };
            }
          }
          await runExclusive(`cancel:${threadId}`, () =>
            deps.clientRuntime.cancelActiveTurn(threadId, activeRunId?.activeRunId ?? null),
          );
          return { ok: true, threadId };
        } catch (error) {
          const msg = error instanceof Error ? error.message : String(error);
          deps.logger.error("Command:cancelActiveTurn", "Cancel turn failed", error);
          void vscode.window.showErrorMessage(`VS3 Code: ${msg}`);
          return { ok: false, error: msg };
        }
      },
    ),

    vscode.commands.registerCommand(
      "vs3code.archiveThread",
      async (node?: ThreadTreeNode, skipConfirm = false) => {
        try {
          deps.trustGuard.assertCanRunWorkspaceWrite("archiveThread");
          requireReadyEnvironment();
          const { threadId, title } = extractThreadNode(node);
          if (!skipConfirm) {
            const choice = await vscode.window.showWarningMessage(
              `Archive thread "${title}"?`,
              { modal: true },
              "Archive",
            );
            if (choice !== "Archive") {
              return { ok: false, cancelled: true };
            }
          }
          await runExclusive(`archive:${threadId}`, () =>
            deps.clientRuntime.archiveThread(threadId),
          );
          return { ok: true, threadId };
        } catch (error) {
          const msg = error instanceof Error ? error.message : String(error);
          deps.logger.error("Command:archiveThread", "Archive thread failed", error);
          void vscode.window.showErrorMessage(`VS3 Code: ${msg}`);
          return { ok: false, error: msg };
        }
      },
    ),

    vscode.commands.registerCommand("vs3code.restoreThread", async (node?: ThreadTreeNode) => {
      try {
        deps.trustGuard.assertCanRunWorkspaceWrite("restoreThread");
        requireReadyEnvironment();
        const { threadId } = extractThreadNode(node);
        await runExclusive(`restore:${threadId}`, () =>
          deps.clientRuntime.unarchiveThread(threadId),
        );
        return { ok: true, threadId };
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        deps.logger.error("Command:restoreThread", "Restore thread failed", error);
        void vscode.window.showErrorMessage(`VS3 Code: ${msg}`);
        return { ok: false, error: msg };
      }
    }),

    vscode.commands.registerCommand("vs3code.revealWorkspaceThread", async () => {
      const envId = deps.clientRuntime.activeEnvironmentId;
      if (!envId) {
        return { ok: false, error: "Not connected." };
      }
      const primary = deps.workspaceSync.getPrimaryAssociation(envId);
      if (!primary) {
        return { ok: false, error: "Active workspace is not associated with a server project." };
      }
      const thread = deps.viewStore.getThreads({
        environmentId: envId,
        projectId: primary.projectId,
        includeArchived: false,
      })[0];
      if (!thread) {
        return { ok: false, error: "No active threads found for current workspace." };
      }
      await deps.threadsTreeView.reveal({ kind: "thread", thread }, { select: true, focus: true });
      return { ok: true, threadId: thread.id };
    }),

    vscode.commands.registerCommand("vs3code.openThreadDetails", async (node?: ThreadTreeNode) => {
      try {
        const { threadId } = extractThreadNode(node);
        const envId = deps.clientRuntime.activeEnvironmentId;
        const thread = envId ? deps.viewStore.getThread(envId, threadId) : null;
        if (!thread) {
          throw new Error(`Thread '${threadId}' is not available.`);
        }
        const content = [
          `# ${thread.title}`,
          "",
          `> Read-only M2 thread details view (interactive chat webview arrives in M3).`,
          "",
          `- **Thread ID:** \`${thread.id}\``,
          `- **Environment ID:** \`${thread.environmentId}\``,
          `- **Project ID:** \`${thread.projectId}\``,
          `- **Status:** \`${thread.displayStatus}\` (raw: \`${thread.rawStatus}\`)`,
          `- **Provider / Model:** \`${thread.providerInstanceId}\` / \`${thread.model}\``,
          `- **Archived:** ${thread.archived}`,
          `- **Updated At:** ${thread.updatedAt}`,
          ...(thread.activeRunId ? [`- **Active Run:** \`${thread.activeRunId}\``] : []),
        ].join("\n");
        const doc = await vscode.workspace.openTextDocument({
          language: "markdown",
          content,
        });
        await vscode.window.showTextDocument(doc, { preview: true });
        return { ok: true, threadId };
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        deps.logger.error("Command:openThreadDetails", "Open thread details failed", error);
        return { ok: false, error: msg };
      }
    }),

    vscode.commands.registerCommand("vs3code.refreshCheckpoints", async () => {
      const envId = deps.clientRuntime.activeEnvironmentId;
      if (envId && deps.clientRuntime.state === "ready") {
        await deps.subscriptions.refreshAllCheckpoints(envId);
      }
      deps.checkpointsView.refresh();
      return { ok: true };
    }),

    vscode.commands.registerCommand(
      "vs3code.openCheckpointDetails",
      async (node?: CheckpointTreeNode) => {
        if (!node || node.kind !== "checkpoint") {
          return { ok: false, error: "Invalid checkpoint node." };
        }
        const cp = node.checkpoint;
        const lines = [
          `# Checkpoint: ${cp.label}`,
          "",
          `> Read-only M2 checkpoint details (native diff review and restore arrive in M4).`,
          "",
          `- **Checkpoint ID:** \`${cp.id}\``,
          `- **Thread:** ${cp.threadTitle} (\`${cp.threadId}\`)`,
          `- **Status:** \`${cp.status}\``,
          `- **Captured At:** ${cp.capturedAt}`,
          `- **Ref:** \`${cp.ref}\``,
          `- **Changed Files:** ${cp.changedFileCount} (+${cp.additions} / -${cp.deletions})`,
          ...(cp.runId ? [`- **Run ID:** \`${cp.runId}\``] : []),
          "",
          "## Files",
          ...(cp.files.length > 0
            ? cp.files.map((f) => `- \`${f.path}\` (${f.kind}, +${f.additions}/-${f.deletions})`)
            : ["- (No file list recorded for this checkpoint)"]),
        ];
        const doc = await vscode.workspace.openTextDocument({
          language: "markdown",
          content: lines.join("\n"),
        });
        await vscode.window.showTextDocument(doc, { preview: true });
        return { ok: true, checkpointId: cp.id };
      },
    ),
  ];
}
