import * as NodePath from "node:path";

import type { OrchestrationV2ThreadProjection, ServerConfig, ThreadId } from "@t3tools/contracts";
import * as vscode from "vscode";

import { SecretStorageAdapter } from "./auth/SecretStorageAdapter.ts";
import { registerVs3Commands } from "./commands/index.ts";
import { OutputLogger } from "./diagnostics/OutputLogger.ts";
import { SecretRedactor } from "./diagnostics/Redactor.ts";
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

export interface Vs3CodeExtensionApi {
  readonly getStatus: () => ExtensionStatusState;
  readonly getStatusHistory: () => ReadonlyArray<ExtensionStatusState>;
  readonly getServerInfo: () => RunningServerInfo | null;
  readonly isTrusted: () => boolean;
  readonly startServerAndConnect: () => Promise<RunningServerInfo>;
  readonly stopServer: () => Promise<void>;
  readonly restartServer: () => Promise<RunningServerInfo>;
  readonly getServerConfig: () => Promise<ServerConfig>;
  readonly reconnectClient: () => Promise<ServerConfig>;
  readonly getThreadProjection: (threadId: ThreadId) => Promise<OrchestrationV2ThreadProjection>;
  readonly runReplaySessionProof: (workspaceRoot?: string) => Promise<ReplaySessionProofResult>;
  readonly getSanitizedLogs: () => ReadonlyArray<string>;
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
    get workspaceFolders() {
      return readWorkspaceFolders();
    },
    onDidGrantWorkspaceTrust(listener) {
      return vscode.workspace.onDidGrantWorkspaceTrust(listener);
    },
  });

  const clientRuntime = new VsCodeClientRuntime(secrets, redactor, trustGuard, logger);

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
          // Never report Ready here; Ready is set only after authenticated client-runtime check succeeds.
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
  });

  const startAll = async (): Promise<RunningServerInfo> => {
    trustGuard.assertCanStartManagedServer();
    const manager = ensureServerManager();
    const info = await manager.start();
    await clientRuntime.connect(info);
    return info;
  };

  const stopAll = async (): Promise<void> => {
    await clientRuntime.disconnect();
    if (serverManager) {
      await serverManager.stop();
    }
    statusBar.setState(trustGuard.isTrusted ? "Stopped" : "Restricted");
  };

  const restartAll = async (): Promise<RunningServerInfo> => {
    trustGuard.assertCanStartManagedServer();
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
    if (next.kind === "trusted-local" && statusBar.state === "Restricted") {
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

  const commandDisposables = registerVs3Commands({
    startAll,
    stopAll,
    restartAll,
    serverManager: () => serverManager,
    clientRuntime,
    trustGuard,
    statusBar,
    logger,
  });

  context.subscriptions.push(
    trustSub,
    ...commandDisposables,
    { dispose: () => trustGuard.dispose() },
    { dispose: () => statusBar.dispose() },
    { dispose: () => logger.dispose() },
  );

  activeController = {
    dispose: async () => {
      await clientRuntime.dispose();
      if (serverManager) {
        await serverManager.dispose();
        serverManager = null;
      }
    },
  };

  const autoStart = vscode.workspace.getConfiguration("vs3code").get<boolean>("autoStart", false);
  if (autoStart && classification.kind === "trusted-local") {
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
      return clientRuntime.runReplaySessionProof({
        workspaceRoot: root,
        nodePath,
        replayAgentScriptPath: replayScript,
      });
    },
    getSanitizedLogs: () => logger.getRecentEntries().map((e) => e.message),
  };
}

export async function deactivate(): Promise<void> {
  if (activeController) {
    const controller = activeController;
    activeController = null;
    await controller.dispose();
  }
}
