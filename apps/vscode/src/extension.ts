import * as NodePath from "node:path";

import type {
  OrchestrationV2ThreadProjection,
  ProjectId,
  ServerConfig,
  ThreadId,
} from "@t3tools/contracts";
import * as vscode from "vscode";

import { SecretStorageAdapter } from "./auth/SecretStorageAdapter.ts";
import { registerVs3Commands } from "./commands/index.ts";
import { OutputLogger } from "./diagnostics/OutputLogger.ts";
import { SecretRedactor } from "./diagnostics/Redactor.ts";
import { OrchestrationCoordinator } from "./orchestration/OrchestrationCoordinator.ts";
import {
  CHECKPOINT_URI_SCHEME,
  CheckpointContentProvider,
} from "./ide/CheckpointContentProvider.ts";
import { CheckpointRestoreService } from "./ide/CheckpointRestoreService.ts";
import { EditorContextService } from "./ide/EditorContextService.ts";
import { FileNavigationService } from "./ide/FileNavigationService.ts";
import { GitIntegration, type GitRepositorySummary } from "./ide/GitIntegration.ts";
import { NativeDiffService } from "./ide/NativeDiffService.ts";
import { TerminalBridge } from "./ide/TerminalBridge.ts";
import { WorktreeResolver } from "./ide/WorktreeResolver.ts";
import { StatusBarController, type ExtensionStatusState } from "./lifecycle/StatusBarController.ts";
import {
  resolveReplayAgentScriptPath,
  resolveServerEntryPath,
} from "./platform/ServerEntryDiscovery.ts";
import {
  VsCodeClientRuntime,
  type ReplaySessionProofResult,
} from "./runtime/VsCodeClientRuntime.ts";
import { TrustGuard, type WorkspaceFolderSnapshot } from "./security/TrustGuard.ts";
import {
  ServerManager,
  type MultiWindowMode,
  type RunningServerInfo,
} from "./server/ServerManager.ts";
import type { CheckpointViewModel, ThreadViewModel } from "./state/OrchestrationProjection.ts";
import { SubscriptionCoordinator } from "./state/SubscriptionCoordinator.ts";
import { ViewStateStore, type EnvironmentSummary } from "./state/ViewStateStore.ts";
import {
  CheckpointsTreeProvider,
  type CheckpointTreeNode,
} from "./views/checkpoints/CheckpointsTreeProvider.ts";
import { EnvironmentsTreeProvider } from "./views/environments/EnvironmentsTreeProvider.ts";
import { AGENT_SIDEBAR_VIEW_ID, AgentPanels } from "./webview/AgentPanel.ts";
import { ThreadsTreeProvider, type ThreadTreeNode } from "./views/threads/ThreadsTreeProvider.ts";
import { WorkspaceSync } from "./workspace/WorkspaceSync.ts";

export interface Vs3CodeExtensionApi {
  readonly getStatus: () => ExtensionStatusState;
  readonly getStatusHistory: () => ReadonlyArray<ExtensionStatusState>;
  readonly getServerInfo: () => RunningServerInfo | null;
  readonly isTrusted: () => boolean;
  readonly startServerAndConnect: () => Promise<RunningServerInfo>;
  readonly stopServer: () => Promise<void>;
  readonly restartServer: () => Promise<RunningServerInfo>;
  readonly getServerConfig: () => Promise<ServerConfig>;
  readonly disconnectClient: () => Promise<void>;
  readonly reconnectClient: () => Promise<ServerConfig>;
  readonly getThreadProjection: (threadId: ThreadId) => Promise<OrchestrationV2ThreadProjection>;
  readonly runReplaySessionProof: (workspaceRoot?: string) => Promise<ReplaySessionProofResult>;
  readonly getSanitizedLogs: () => ReadonlyArray<string>;
  // M2 native sidebar & workspace inspection helpers
  readonly getEnvironmentsViewItems: () => ReadonlyArray<EnvironmentSummary>;
  readonly getThreadsViewItems: () => ReadonlyArray<ThreadViewModel>;
  readonly getCheckpointsViewItems: () => ReadonlyArray<CheckpointViewModel>;
  readonly getAssociatedProjectIds: () => ReadonlyArray<ProjectId>;
  readonly refreshCheckpoints: () => Promise<void>;
  readonly flushViewState: () => void;
  readonly listGitRepositories: () => ReadonlyArray<GitRepositorySummary>;
  readonly openFile: (path: string, line?: number, column?: number) => Promise<boolean>;
  readonly restoreCheckpoint: (
    checkpoint: CheckpointViewModel,
    skipModalConfirmation?: boolean,
  ) => Promise<boolean>;
  readonly openAgentTerminal: (threadId: ThreadId, terminalId?: string) => Promise<vscode.Terminal>;
  readonly getActiveTerminals: () => ReadonlyArray<{
    readonly threadId: ThreadId;
    readonly terminalId: string;
  }>;
}

let activeController: { dispose(): Promise<void> } | null = null;

function readWorkspaceFolders(): ReadonlyArray<WorkspaceFolderSnapshot> {
  return (vscode.workspace.workspaceFolders ?? []).map((folder) => ({
    name: folder.name,
    scheme: folder.uri.scheme,
    fsPath: folder.uri.fsPath,
  }));
}

export async function activate(context: vscode.ExtensionContext): Promise<Vs3CodeExtensionApi> {
  const redactor = new SecretRedactor();
  const outputChannel = vscode.window.createOutputChannel("VS3 Code");
  const logger = new OutputLogger(outputChannel, redactor);
  const statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
  const statusBar = new StatusBarController(statusBarItem);
  const secrets = new SecretStorageAdapter(context.secrets, redactor);

  const trustGuard = new TrustGuard({
    get isTrusted() {
      return vscode.workspace.isTrusted;
    },
    get remoteName() {
      return vscode.env.remoteName;
    },
    get allowRemoteHost() {
      return vscode.workspace
        .getConfiguration("vs3code")
        .get<boolean>("experimental.allowRemoteHost", false);
    },
    get workspaceFolders() {
      return readWorkspaceFolders();
    },
    onDidGrantWorkspaceTrust(listener) {
      return vscode.workspace.onDidGrantWorkspaceTrust(listener);
    },
  });

  const clientRuntime = new VsCodeClientRuntime(secrets, redactor, trustGuard, logger);
  const viewStore = new ViewStateStore();
  const workspaceSync = new WorkspaceSync(
    {
      getWorkspaceFolders: readWorkspaceFolders,
      onDidChangeWorkspaceFolders: (listener) =>
        vscode.workspace.onDidChangeWorkspaceFolders(listener),
    },
    trustGuard,
    logger,
  );
  const subscriptions = new SubscriptionCoordinator(
    clientRuntime,
    viewStore,
    workspaceSync,
    logger,
  );

  const environmentsView = new EnvironmentsTreeProvider(viewStore, workspaceSync);
  const threadsView = new ThreadsTreeProvider(viewStore);
  const checkpointsView = new CheckpointsTreeProvider(viewStore);

  const environmentsTreeView = vscode.window.createTreeView("vs3code.environments", {
    treeDataProvider: environmentsView,
    showCollapseAll: true,
  });
  const threadsTreeView = vscode.window.createTreeView("vs3code.threads", {
    treeDataProvider: threadsView,
    showCollapseAll: true,
  });
  const checkpointsTreeView = vscode.window.createTreeView("vs3code.checkpoints", {
    treeDataProvider: checkpointsView,
  });

  const updateContextKeys = () => {
    void vscode.commands.executeCommand("setContext", "vs3code.restricted", !trustGuard.isTrusted);
    void vscode.commands.executeCommand(
      "setContext",
      "vs3code.connected",
      clientRuntime.state === "ready",
    );
    void vscode.commands.executeCommand(
      "setContext",
      "vs3code.hasWorkspace",
      workspaceSync.snapshot.localFolders.length > 0,
    );
  };
  updateContextKeys();

  let serverManager: ServerManager | null = null;

  const ensureServerManager = (): ServerManager => {
    if (serverManager) {
      return serverManager;
    }
    const cfg = vscode.workspace.getConfiguration("vs3code");
    const configuredStateDir =
      process.env.VS3CODE_STATE_DIR?.trim() || cfg.get<string>("stateDir", "").trim();
    const stateDir =
      configuredStateDir || NodePath.join(context.globalStorageUri.fsPath, "server-home");
    const serverEntryPath = resolveServerEntryPath({
      configuredPath: cfg.get<string>("serverEntryPath", ""),
      envPath: process.env.VS3CODE_SERVER_ENTRY_PATH,
      extensionPath: context.extensionPath,
    });
    const multiWindowMode =
      (process.env.VS3CODE_MULTI_WINDOW_MODE as MultiWindowMode | undefined) ??
      cfg.get<MultiWindowMode>("multiWindowMode", "shared");

    const manager = new ServerManager(
      {
        stateDir,
        serverEntryPath,
        supervisorEntryPath: NodePath.join(context.extensionPath, "dist", "server-supervisor.cjs"),
        multiWindowMode,
        nodeDiscovery: {
          configuredPath: cfg.get<string>("nodePath", ""),
          envPath: process.env.VS3CODE_NODE_PATH,
        },
        startupTimeoutMs: cfg.get<number>("startupTimeoutMs", 20_000),
        shutdownTimeoutMs: cfg.get<number>("shutdownTimeoutMs", 5_000),
        maxRestarts: cfg.get<number>("maxRestarts", 3),
      },
      secrets,
      logger,
    );

    manager.onDidChangeState((event) => {
      switch (event.state) {
        case "starting":
          statusBar.setState("Starting", "Starting managed VS3 Code server...");
          break;
        case "stopping":
          statusBar.setState("Stopping", "Stopping managed VS3 Code server...");
          break;
        case "stopped":
          statusBar.setState("Stopped");
          break;
        case "error":
          statusBar.setState("Error", event.error);
          break;
        case "running":
          if (statusBar.state === "Starting") {
            statusBar.setState(
              "Connecting",
              `Server listening on 127.0.0.1:${event.info?.port ?? "?"}`,
            );
          }
          break;
        case "not_initialized":
          statusBar.setState("Not initialized");
          break;
      }
    });

    serverManager = manager;
    return manager;
  };

  clientRuntime.onDidChangeState((state, detail) => {
    switch (state) {
      case "connecting":
        statusBar.setState("Connecting", detail);
        break;
      case "authenticated":
        statusBar.setState("Authenticated", detail);
        break;
      case "ready":
        statusBar.setState(
          "Ready",
          `Environment ${clientRuntime.activeEnvironmentId ?? ""}`.trim(),
        );
        break;
      case "reconnecting":
        statusBar.setState("Reconnecting", detail);
        break;
      case "error":
        statusBar.setState("Error", detail);
        break;
      case "disconnected":
        if (trustGuard.isTrusted && serverManager?.state !== "stopping") {
          statusBar.setState("Stopped");
        }
        break;
    }
    updateContextKeys();
  });

  const startAll = async (): Promise<RunningServerInfo> => {
    trustGuard.assertCanStartManagedServer();
    const manager = ensureServerManager();
    const info = await manager.start();
    const config = await clientRuntime.connect(info);
    viewStore.upsertEnvironment({
      environmentId: info.descriptor.environmentId,
      label: info.descriptor.label || "VS3 Code Local Server",
      kind: "local-managed",
      connectionStatus: "ready",
      serverVersion: config.environment.serverVersion ?? null,
    });
    return info;
  };

  const stopAll = async (): Promise<void> => {
    await subscriptions.stopShellSubscription();
    await clientRuntime.disconnect();
    if (serverManager) {
      await serverManager.stop();
    }
    statusBar.setState(trustGuard.isTrusted ? "Stopped" : "Restricted");
    updateContextKeys();
  };

  const restartAll = async (): Promise<RunningServerInfo> => {
    trustGuard.assertCanStartManagedServer();
    await subscriptions.stopShellSubscription();
    await clientRuntime.disconnect();
    const manager = ensureServerManager();
    const info = await manager.restart();
    await clientRuntime.connect(info);
    return info;
  };

  const classification = trustGuard.classify();
  if (classification.kind === "untrusted") {
    statusBar.setState("Restricted", "Workspace is in Restricted Mode.");
    logger.info("Extension", "Activated in Restricted Mode (untrusted workspace).");
  } else {
    statusBar.setState("Stopped", `Workspace mode: ${classification.kind}`);
    logger.info("Extension", `Activated in trusted mode (${classification.kind}).`);
  }

  const trustSub = trustGuard.onDidChangeTrust((next) => {
    logger.info("TrustGuard", `Workspace trust changed: ${next.kind}`);
    updateContextKeys();
    if (
      (next.kind === "trusted-local" || next.kind === "trusted-remote") &&
      statusBar.state === "Restricted"
    ) {
      statusBar.setState("Stopped", "Workspace trust granted.");
      const autoStart = vscode.workspace
        .getConfiguration("vs3code")
        .get<boolean>("autoStart", false);
      if (autoStart) {
        void startAll().catch((err) =>
          logger.error("Extension", "Auto-start after trust grant failed", err),
        );
      }
    }
  });

  const workspaceSub = workspaceSync.onDidChange(() => {
    updateContextKeys();
  });

  const worktrees = new WorktreeResolver(viewStore, workspaceSync, clientRuntime);
  const fileNavigation = new FileNavigationService(trustGuard, worktrees);
  const editorContext = new EditorContextService(trustGuard, worktrees);
  const checkpointContent = new CheckpointContentProvider(trustGuard, viewStore, worktrees);
  const nativeDiff = new NativeDiffService(trustGuard, viewStore, worktrees);
  const checkpointRestore = new CheckpointRestoreService(
    trustGuard,
    clientRuntime,
    viewStore,
    worktrees,
  );
  const terminalBridge = new TerminalBridge(trustGuard, clientRuntime, worktrees);
  const gitIntegration = new GitIntegration(viewStore);

  const orchestrationCoordinator = new OrchestrationCoordinator({
    storageDir: context.globalStorageUri.fsPath,
    runtime: clientRuntime,
    trustGuard,
    viewStore,
    workspaceRoot: vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? process.cwd(),
  });

  let startForPanel: Promise<RunningServerInfo> | undefined;
  const agentPanels = new AgentPanels({
    context,
    runtime: clientRuntime,
    trust: trustGuard,
    store: viewStore,
    workspace: workspaceSync,
    logger,
    redactor,
    orchestration: orchestrationCoordinator,
    ensureConnected: async () => {
      if (clientRuntime.state !== "ready") {
        startForPanel ??= startAll().finally(() => {
          startForPanel = undefined;
        });
        await startForPanel;
      }
      const envId = clientRuntime.activeEnvironmentId;
      const folder = workspaceSync.snapshot.localFolders[0];
      if (
        envId &&
        folder?.exists &&
        workspaceSync.getAssociatedProjectIds(envId).size === 0 &&
        !viewStore.getProjects(envId).some((p) => p.workspaceRoot === folder.canonicalPath)
      ) {
        await workspaceSync
          .registerExplicitFolder(envId, folder, (root, title) =>
            clientRuntime.createProject(root, title),
          )
          .catch(() => undefined);
      }
    },
    selectThread: ({ environmentId, threadId }) => {
      const thread = viewStore.getThread(environmentId, threadId);
      if (thread && threadsTreeView.visible) {
        void threadsTreeView
          .reveal({ kind: "thread", thread }, { select: true, focus: false })
          .then(undefined, () => undefined);
      }
    },
    openFile: (request) => fileNavigation.openFile(request),
    openDiff: (request) => nativeDiff.openDiff(request),
    openTerminal: (request) => terminalBridge.openAgentTerminal(request),
  });
  const openAgent = async (
    node?: ThreadTreeNode,
    mode: "sidebar" | "panel" | "beside" = "sidebar",
  ) => {
    const loc =
      node?.kind === "thread" && node.thread
        ? { environmentId: node.thread.environmentId, threadId: node.thread.id }
        : undefined;
    try {
      if (mode === "sidebar") {
        await agentPanels.openSidebar(loc);
      } else {
        await agentPanels.open(loc, mode === "beside");
      }
    } catch (error) {
      logger.error("AgentPanel", "Could not open agent workspace", error);
      void vscode.window.showErrorMessage(
        redactor.redact(
          error instanceof Error ? error.message : "VS3 Code could not open the agent workspace.",
        ),
      );
    }
  };

  const commandDisposables = registerVs3Commands({
    startAll,
    stopAll,
    restartAll,
    serverManager: () => serverManager,
    clientRuntime,
    trustGuard,
    statusBar,
    logger,
    viewStore,
    workspaceSync,
    subscriptions,
    environmentsView,
    threadsView,
    checkpointsView,
    threadsTreeView,
  });

  const runIdeAction = async (label: string, fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (error) {
      const message = redactor.redact(error instanceof Error ? error.message : String(error));
      logger.error(label, message, error);
      void vscode.window.showErrorMessage(message);
    }
  };

  const activeThreadLocation = () => agentPanels.getActiveLocation();

  context.subscriptions.push(
    trustSub,
    workspaceSub,
    agentPanels,
    vscode.window.registerWebviewViewProvider(AGENT_SIDEBAR_VIEW_ID, agentPanels, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
    vscode.workspace.registerTextDocumentContentProvider(CHECKPOINT_URI_SCHEME, checkpointContent),
    checkpointContent,
    terminalBridge,
    gitIntegration,
    vscode.commands.registerCommand("vs3code.openAgent", (node?: ThreadTreeNode) =>
      openAgent(node, "sidebar"),
    ),
    vscode.commands.registerCommand("vs3code.openAgentExpanded", (node?: ThreadTreeNode) =>
      openAgent(node, "panel"),
    ),
    vscode.commands.registerCommand("vs3code.openAgentBeside", (node?: ThreadTreeNode) =>
      openAgent(node, "beside"),
    ),
    vscode.commands.registerCommand("vs3code.openSettings", (section?: string) =>
      runIdeAction("openSettings", () => agentPanels.openSettings(section)),
    ),
    vscode.commands.registerCommand("vs3code.showUsage", () =>
      runIdeAction("showUsage", () => agentPanels.openUsage()),
    ),
    vscode.commands.registerCommand("vs3code.toggleOrchestratorMode", () => {
      const current = orchestrationCoordinator.getSnapshot().mode;
      orchestrationCoordinator.setMode(current === "single" ? "orchestrator" : "single");
    }),
    vscode.commands.registerCommand("vs3code.openHistory", () =>
      runIdeAction("openHistory", () => agentPanels.triggerSidebarAction("history")),
    ),
    vscode.commands.registerCommand("vs3code.searchConversations", () =>
      runIdeAction("searchConversations", () => agentPanels.triggerSidebarAction("search")),
    ),
    vscode.commands.registerCommand("vs3code.focusComposer", () =>
      runIdeAction("focusComposer", () => agentPanels.triggerSidebarAction("focus-composer")),
    ),
    vscode.commands.registerCommand("vs3code.openModelPicker", () =>
      runIdeAction("openModelPicker", () => agentPanels.triggerSidebarAction("model-picker")),
    ),
    vscode.commands.registerCommand("vs3code.openActiveThread", () =>
      runIdeAction("openActiveThread", async () => {
        const loc = activeThreadLocation();
        await agentPanels.openSidebar(loc);
      }),
    ),
    vscode.commands.registerCommand("vs3code.addCurrentFileToContext", () =>
      runIdeAction("addCurrentFileToContext", async () => {
        const loc = activeThreadLocation();
        const item = await editorContext.collectCurrentFile(loc?.environmentId, loc?.threadId);
        await agentPanels.attachContext([item], false);
      }),
    ),
    vscode.commands.registerCommand("vs3code.addSelectionToContext", () =>
      runIdeAction("addSelectionToContext", async () => {
        const loc = activeThreadLocation();
        const item = await editorContext.collectSelection(loc?.environmentId, loc?.threadId);
        await agentPanels.attachContext([item], false);
      }),
    ),
    vscode.commands.registerCommand(
      "vs3code.addSelectedFilesToContext",
      (uri?: vscode.Uri, uris?: ReadonlyArray<vscode.Uri>) =>
        runIdeAction("addSelectedFilesToContext", async () => {
          const targets = uris && uris.length > 0 ? uris : uri ? [uri] : [];
          const loc = activeThreadLocation();
          const items = await editorContext.collectUris(targets, loc?.environmentId, loc?.threadId);
          await agentPanels.attachContext(items, false);
        }),
    ),
    vscode.commands.registerCommand("vs3code.askAgentAboutSelection", () =>
      runIdeAction("askAgentAboutSelection", async () => {
        const loc = activeThreadLocation();
        const item = await editorContext.collectSelection(loc?.environmentId, loc?.threadId);
        await agentPanels.attachContext([item], true);
      }),
    ),
    vscode.commands.registerCommand("vs3code.compareCheckpointFile", (node?: CheckpointTreeNode) =>
      runIdeAction("compareCheckpointFile", async () => {
        if (!node || node.kind !== "checkpoint") {
          throw new Error("Select a checkpoint from the Checkpoints view.");
        }
        await nativeDiff.openCheckpointDiff(node.checkpoint);
      }),
    ),
    vscode.commands.registerCommand(
      "vs3code.compareCheckpointWithWorkingTree",
      (node?: CheckpointTreeNode) =>
        runIdeAction("compareCheckpointWithWorkingTree", async () => {
          if (!node || node.kind !== "checkpoint") {
            throw new Error("Select a checkpoint from the Checkpoints view.");
          }
          const targetPath = node.checkpoint.files[0]?.path;
          if (!targetPath) {
            throw new Error("This checkpoint has no changed files to compare.");
          }
          await nativeDiff.openDiff({
            environmentId: node.checkpoint.environmentId,
            threadId: node.checkpoint.threadId,
            checkpointId: node.checkpoint.id,
            relativePath: targetPath,
            mode: "checkpoint-to-working-tree",
          });
        }),
    ),
    vscode.commands.registerCommand("vs3code.restoreCheckpoint", (node?: CheckpointTreeNode) =>
      runIdeAction("restoreCheckpoint", async () => {
        const target = node?.kind === "checkpoint" ? node : checkpointsTreeView.selection[0];
        if (!target || target.kind !== "checkpoint") {
          throw new Error("Select a checkpoint from the Checkpoints view.");
        }
        await checkpointRestore.restoreWithConfirmation(target.checkpoint);
      }),
    ),
    vscode.commands.registerCommand("vs3code.openAgentTerminal", (node?: ThreadTreeNode) =>
      runIdeAction("openAgentTerminal", async () => {
        const envId = clientRuntime.activeEnvironmentId;
        const threadId =
          node?.kind === "thread" ? node.thread.id : activeThreadLocation()?.threadId;
        if (!envId || !threadId) {
          throw new Error("Select or open a thread before opening its agent terminal.");
        }
        await terminalBridge.openAgentTerminal({ environmentId: envId, threadId });
      }),
    ),
    vscode.commands.registerCommand("vs3code.terminateAgentTerminal", () =>
      runIdeAction("terminateAgentTerminal", async () => {
        const active = terminalBridge.getActiveTerminals();
        const target = active[0];
        if (!target) {
          throw new Error("No active VS3 Code agent terminal session is open.");
        }
        await terminalBridge.terminateAgentTerminal(target.threadId, target.terminalId);
      }),
    ),
    vscode.commands.registerCommand("vs3code.openWorktreeWindow", (node?: ThreadTreeNode) =>
      runIdeAction("openWorktreeWindow", async () => {
        if (!node || node.kind !== "thread") {
          throw new Error("Select a thread to open its worktree.");
        }
        const resolved = worktrees.resolveThreadWorkspace(
          node.thread.environmentId,
          node.thread.id,
        );
        if (!resolved || !resolved.isWorktree || !resolved.worktreePath) {
          throw new Error(
            "This thread is using the primary repository rather than a separate worktree.",
          );
        }
        const confirm = await vscode.window.showInformationMessage(
          `Open worktree "${resolved.worktreePath}" in a new VS Code window?`,
          { modal: true },
          "Open Window",
        );
        if (confirm === "Open Window") {
          await vscode.commands.executeCommand(
            "vscode.openFolder",
            vscode.Uri.file(resolved.worktreePath),
            { forceNewWindow: true },
          );
        }
      }),
    ),
    environmentsTreeView,
    threadsTreeView,
    checkpointsTreeView,
    ...commandDisposables,
    { dispose: () => environmentsView.dispose() },
    { dispose: () => threadsView.dispose() },
    { dispose: () => checkpointsView.dispose() },
    { dispose: () => workspaceSync.dispose() },
    { dispose: () => viewStore.dispose() },
    { dispose: () => trustGuard.dispose() },
    { dispose: () => statusBar.dispose() },
    { dispose: () => logger.dispose() },
  );

  activeController = {
    dispose: async () => {
      await subscriptions.dispose();
      await clientRuntime.dispose();
      if (serverManager) {
        await serverManager.dispose();
        serverManager = null;
      }
    },
  };

  const autoStart = vscode.workspace.getConfiguration("vs3code").get<boolean>("autoStart", false);
  if (
    autoStart &&
    (classification.kind === "trusted-local" || classification.kind === "trusted-remote")
  ) {
    void startAll().catch((err) => logger.error("Extension", "Auto-start failed", err));
  }

  return {
    getStatus: () => statusBar.state,
    getStatusHistory: () => statusBar.history,
    getServerInfo: () => serverManager?.info ?? null,
    isTrusted: () => trustGuard.isTrusted,
    startServerAndConnect: startAll,
    stopServer: stopAll,
    restartServer: restartAll,
    getServerConfig: () => clientRuntime.getServerConfig(),
    disconnectClient: () => clientRuntime.disconnect(),
    reconnectClient: () => clientRuntime.reconnect(),
    getThreadProjection: (threadId) => clientRuntime.getThreadProjection(threadId),
    runReplaySessionProof: async (workspaceRoot?: string) => {
      const root = workspaceRoot ?? readWorkspaceFolders()[0]?.fsPath;
      if (!root) {
        throw new Error("No local workspace root available for replay proof.");
      }
      const info = serverManager?.info ?? (await startAll());
      const replayScript = resolveReplayAgentScriptPath({
        envPath: process.env.VS3CODE_REPLAY_AGENT_PATH,
        extensionPath: context.extensionPath,
      });
      if (!replayScript) {
        throw new Error("Replay agent script (apps/server/scripts/dev-replay-agent.ts) not found.");
      }
      const nodePath = info.nodeRuntime?.executablePath ?? process.env.VS3CODE_NODE_PATH;
      if (!nodePath) {
        throw new Error("Node runtime executable path is unavailable for replay provider.");
      }
      const existingProjectId = clientRuntime.activeEnvironmentId
        ? workspaceSync.getPrimaryAssociation(clientRuntime.activeEnvironmentId)?.projectId
        : undefined;
      return clientRuntime.runReplaySessionProof({
        workspaceRoot: root,
        ...(existingProjectId ? { existingProjectId } : {}),
        nodePath,
        replayAgentScriptPath: replayScript,
      });
    },
    getSanitizedLogs: () => logger.getRecentEntries().map((e) => e.message),
    getEnvironmentsViewItems: () => viewStore.getEnvironments(),
    getThreadsViewItems: () => viewStore.getThreads({ includeArchived: true }),
    getCheckpointsViewItems: () => viewStore.getCheckpoints(),
    getAssociatedProjectIds: () => {
      const envId = clientRuntime.activeEnvironmentId;
      return envId ? Array.from(workspaceSync.getAssociatedProjectIds(envId)) : [];
    },
    refreshCheckpoints: async () => {
      const envId = clientRuntime.activeEnvironmentId;
      if (envId) {
        await subscriptions.refreshAllCheckpoints(envId);
        viewStore.flushNow();
      }
    },
    flushViewState: () => viewStore.flushNow(),
    listGitRepositories: () => gitIntegration.listRepositories(),
    openFile: async (path, line, column) => {
      const loc = activeThreadLocation();
      const editor = await fileNavigation.openFile({
        path,
        ...(loc ? { environmentId: loc.environmentId, threadId: loc.threadId } : {}),
        ...(line !== undefined ? { line } : {}),
        ...(column !== undefined ? { column } : {}),
      });
      return editor !== null;
    },
    restoreCheckpoint: (checkpoint, skipModalConfirmation = false) =>
      checkpointRestore.restoreWithConfirmation(checkpoint, skipModalConfirmation),
    openAgentTerminal: (threadId, terminalId) => {
      const envId = clientRuntime.activeEnvironmentId;
      if (!envId) throw new Error("ClientRuntime is not connected.");
      return terminalBridge.openAgentTerminal({
        environmentId: envId,
        threadId,
        ...(terminalId ? { terminalId } : {}),
      });
    },
    getActiveTerminals: () => terminalBridge.getActiveTerminals(),
  };
}

export async function deactivate(): Promise<void> {
  if (activeController) {
    const controller = activeController;
    activeController = null;
    await controller.dispose();
  }
}
