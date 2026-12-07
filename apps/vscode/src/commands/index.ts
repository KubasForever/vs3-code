import * as vscode from "vscode";

import type { OutputLogger } from "../diagnostics/OutputLogger.ts";
import type {
  ExtensionStatusState,
  StatusBarController,
} from "../lifecycle/StatusBarController.ts";
import type { VsCodeClientRuntime } from "../runtime/VsCodeClientRuntime.ts";
import type { TrustGuard } from "../security/TrustGuard.ts";
import type { RunningServerInfo, ServerManager } from "../server/ServerManager.ts";

export interface CommandDependencies {
  readonly startAll: () => Promise<RunningServerInfo>;
  readonly stopAll: () => Promise<void>;
  readonly restartAll: () => Promise<RunningServerInfo>;
  readonly serverManager: () => ServerManager | null;
  readonly clientRuntime: VsCodeClientRuntime;
  readonly trustGuard: TrustGuard;
  readonly statusBar: StatusBarController;
  readonly logger: OutputLogger;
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
  ];
}
