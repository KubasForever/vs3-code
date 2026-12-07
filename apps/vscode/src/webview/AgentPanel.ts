import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import type { AuthSessionState, CheckpointId, EnvironmentId, ThreadId } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as vscode from "vscode";

import type { OutputLogger } from "../diagnostics/OutputLogger.ts";
import type { SecretRedactor } from "../diagnostics/Redactor.ts";
import type { VsCodeClientRuntime } from "../runtime/VsCodeClientRuntime.ts";
import type { TrustGuard } from "../security/TrustGuard.ts";
import type { ViewStateStore } from "../state/ViewStateStore.ts";
import { canonicalizeLocalPath } from "../workspace/WorkspaceIdentity.ts";
import type { WorkspaceSync } from "../workspace/WorkspaceSync.ts";
import { decodePanelMessage, externalHttpUrl } from "./protocol.ts";
import { PANEL_SCOPES, panelDescriptor } from "./rpcPolicy.ts";
import { openPanelRpcSession } from "./rpcSession.ts";

const viewType = "vs3code.agent";

interface ThreadLocation {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}

interface PanelDependencies {
  readonly context: vscode.ExtensionContext;
  readonly runtime: VsCodeClientRuntime;
  readonly trust: TrustGuard;
  readonly store: ViewStateStore;
  readonly workspace: WorkspaceSync;
  readonly logger: OutputLogger;
  readonly redactor: SecretRedactor;
  ensureConnected(): Promise<void>;
  selectThread(location: ThreadLocation): void;
  openFile?(request: {
    readonly path: string;
    readonly environmentId: EnvironmentId;
    readonly threadId?: ThreadId;
    readonly line?: number;
    readonly column?: number;
  }): Promise<unknown>;
  openDiff?(request: {
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
    readonly checkpointId: CheckpointId;
    readonly relativePath: string;
    readonly mode: "checkpoint-change" | "checkpoint-to-working-tree";
  }): Promise<void>;
  openTerminal?(request: {
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
    readonly terminalId?: string;
  }): Promise<unknown>;
}

function threadRoute({ environmentId, threadId }: ThreadLocation): string {
  return `/${encodeURIComponent(environmentId)}/${encodeURIComponent(threadId)}`;
}

export class AgentPanels implements vscode.Disposable {
  readonly #deps: PanelDependencies;
  readonly #dispose = new Set<vscode.Disposable>();
  readonly #threads = new Map<string, vscode.WebviewPanel>();
  #main:
    | {
        readonly panel: vscode.WebviewPanel;
        navigate(route: string): void;
        attachContext(items: ReadonlyArray<unknown>, focusComposer?: boolean): void;
        getRoute(): string;
      }
    | undefined;

  constructor(deps: PanelDependencies) {
    this.#deps = deps;
    this.#dispose.add(
      vscode.window.registerWebviewPanelSerializer(viewType, {
        deserializeWebviewPanel: async (panel, state: unknown) => {
          if (!deps.trust.isTrusted) {
            panel.dispose();
            return;
          }
          try {
            await deps.ensureConnected();
            const restored = this.#restoredThread(state);
            if (
              state &&
              typeof state === "object" &&
              "pinned" in state &&
              state.pinned === true &&
              !restored
            ) {
              panel.dispose();
              return;
            }
            this.#mount(panel, restored ? threadRoute(restored) : "", restored);
          } catch {
            panel.dispose();
            void vscode.window.showErrorMessage("VS3 Code could not restore the agent workspace.");
          }
        },
      }),
    );
  }

  async open(location?: ThreadLocation, beside = false): Promise<void> {
    this.#deps.trust.assertCanStartManagedServer();
    await this.#deps.ensureConnected();
    if (location && !this.#threadAllowed(location)) {
      if (location.environmentId !== this.#deps.runtime.activeEnvironmentId) {
        throw new Error("This thread is outside the current VS Code environment.");
      }
      const projection = await this.#deps.runtime.getThreadProjection(location.threadId);
      if (
        !this.#deps.workspace
          .getAssociatedProjectIds(location.environmentId)
          .has(projection.thread.projectId)
      ) {
        throw new Error("This thread is outside the current VS Code workspace.");
      }
    }
    const route = location ? threadRoute(location) : "";
    if (beside && location) {
      const existing = this.#threads.get(route);
      if (existing) {
        existing.reveal(vscode.ViewColumn.Beside);
        return;
      }
    } else if (this.#main) {
      this.#main.panel.reveal();
      if (route) this.#main.navigate(route);
      return;
    }
    const panel = vscode.window.createWebviewPanel(
      viewType,
      "VS3 Code",
      beside ? vscode.ViewColumn.Beside : vscode.ViewColumn.Active,
      { retainContextWhenHidden: true },
    );
    this.#mount(panel, route, beside ? location : undefined);
  }

  getActiveLocation(): ThreadLocation | undefined {
    const activeRoute = this.#main?.getRoute();
    if (!activeRoute) return undefined;
    return this.#restoredThread({ route: activeRoute, pinned: true });
  }

  async attachContext(items: ReadonlyArray<unknown>, focusComposer = false): Promise<void> {
    this.#deps.trust.assertCanStartManagedServer();
    if (!this.#main) {
      await this.open();
    } else {
      this.#main.panel.reveal(undefined, !focusComposer);
    }
    this.#main?.attachContext(items, focusComposer);
  }

  #restoredThread(state: unknown): ThreadLocation | undefined {
    if (
      !state ||
      typeof state !== "object" ||
      !("pinned" in state) ||
      state.pinned !== true ||
      !("route" in state) ||
      typeof state.route !== "string"
    )
      return;
    const [, environment, thread, extra] = state.route.split("/");
    if (extra || !environment || !thread) return;
    const result = decodePanelMessage({
      type: "selected",
      environmentId: decodeURIComponent(environment),
      threadId: decodeURIComponent(thread),
    });
    if (
      Option.isSome(result) &&
      result.value.type === "selected" &&
      this.#threadAllowed(result.value)
    ) {
      return result.value;
    }
  }

  #threadAllowed(location: ThreadLocation): boolean {
    const { workspace, runtime, store } = this.#deps;
    if (!this.#deps.trust.isTrusted || location.environmentId !== runtime.activeEnvironmentId)
      return false;
    const target = store.getThread(location.environmentId, location.threadId);
    return (
      target !== null &&
      workspace.getAssociatedProjectIds(location.environmentId).has(target.projectId)
    );
  }

  #mount(panel: vscode.WebviewPanel, initialRoute: string, pinned?: ThreadLocation): void {
    const { context, runtime, store, workspace, trust, logger, redactor } = this.#deps;
    const assets = vscode.Uri.joinPath(context.extensionUri, "webview-dist");
    panel.webview.options = {
      enableScripts: true,
      localResourceRoots: [assets],
      enableCommandUris: false,
    };
    const sockets = new Map<
      number,
      {
        fiber?: Fiber.Fiber<unknown, unknown>;
        receive?: (data: string) => boolean;
      }
    >();
    let disposed = false;
    let route = initialRoute;
    let initializedEnvironment: EnvironmentId | undefined;
    const post = panel.webview.postMessage.bind(panel.webview);
    const send = (message: object) => {
      if (!disposed) void post(message);
    };
    const close = (id: number) => {
      const socket = sockets.get(id);
      if (!socket) return;
      sockets.delete(id);
      if (socket.fiber) Effect.runFork(Fiber.interrupt(socket.fiber));
      send({ type: "closed", id });
    };
    const closeAll = () => {
      for (const id of sockets.keys()) close(id);
    };
    const navigate = (next: string) => {
      route = next;
      send({ type: "navigate", route });
    };
    const updateSelection = (select = false) => {
      if (!initializedEnvironment || !route.startsWith("/")) return;
      const selected = this.#restoredThread({ route, pinned: true });
      if (!selected) return;
      const current = store.getThread(selected.environmentId, selected.threadId);
      if (current) panel.title = current.title;
      if (select && panel.active) this.#deps.selectThread(selected);
    };
    const titleSubscription = store.onDidChange((domains) => {
      if (domains.has("threads")) updateSelection();
    });
    const viewSubscription = panel.onDidChangeViewState(() => updateSelection(true));
    const subscription = runtime.onDidChangeState((state) => {
      if (state !== "ready") closeAll();
    });
    const folders = vscode.workspace.onDidChangeWorkspaceFolders(closeAll);
    const receiver = panel.webview.onDidReceiveMessage(async (value: unknown) => {
      const decoded = decodePanelMessage(value);
      if (Option.isNone(decoded) || disposed || !trust.isTrusted) return;
      const message = decoded.value;
      switch (message.type) {
        case "ready": {
          closeAll();
          const config = await runtime.getServerConfig().catch((error: unknown) => {
            logger.error("AgentPanel", "Could not initialize the agent workspace", error);
            return null;
          });
          if (
            !config ||
            disposed ||
            !trust.isTrusted ||
            config.environment.environmentId !== runtime.activeEnvironmentId
          )
            return;
          initializedEnvironment = config.environment.environmentId;
          const session: AuthSessionState = {
            authenticated: true,
            auth: config.auth,
            scopes: PANEL_SCOPES,
          };
          send({
            type: "initialize",
            descriptor: panelDescriptor(config.environment),
            session,
            route,
            pinned: pinned !== undefined,
          });
          return;
        }
        case "open": {
          const environmentId = initializedEnvironment;
          if (
            !environmentId ||
            environmentId !== runtime.activeEnvironmentId ||
            sockets.size >= 4 ||
            sockets.has(message.id)
          ) {
            send({ type: "closed", id: message.id });
            return;
          }
          const { id } = message;
          const opening: typeof sockets extends Map<number, infer Socket> ? Socket : never = {};
          sockets.set(id, opening);
          opening.fiber = Effect.runFork(
            Effect.scoped(
              Effect.gen(function* () {
                const rpc = yield* openPanelRpcSession(
                  runtime,
                  {
                    environmentId,
                    ...(pinned ? { threadId: pinned.threadId } : {}),
                    trust,
                    permitsProject: (projectId) =>
                      workspace.getAssociatedProjectIds(environmentId).has(projectId),
                    permitsWorkspacePath: (path) => {
                      const { canonicalPath, exists } = canonicalizeLocalPath(path);
                      return (
                        exists &&
                        workspace.snapshot.localFolders.some(
                          (folder) => folder.canonicalPath === canonicalPath,
                        )
                      );
                    },
                  },
                  (data) => send({ type: "frame", id, data: redactor.redact(data) }),
                );
                const socket = sockets.get(id);
                if (!socket) return;
                socket.receive = rpc.receive;
                send({ type: "opened", id });
                return yield* rpc.closed;
              }),
            ).pipe(
              Effect.tapCause((cause) =>
                Effect.sync(() => {
                  if (!Cause.hasInterruptsOnly(cause))
                    logger.warn("AgentPanel", Cause.pretty(cause));
                }),
              ),
              Effect.ensuring(
                Effect.sync(() => {
                  if (sockets.get(id) !== opening) return;
                  sockets.delete(id);
                  send({ type: "closed", id });
                }),
              ),
            ),
          );
          return;
        }
        case "close":
          close(message.id);
          return;
        case "frame":
          if (sockets.get(message.id)?.receive?.(message.data) === false) close(message.id);
          return;
        case "selected": {
          if (pinned && message.threadId !== pinned.threadId) return;
          if (!this.#threadAllowed(message)) return;
          route = threadRoute(message);
          panel.title =
            store.getThread(message.environmentId, message.threadId)?.title ?? "VS3 Code";
          if (panel.active) this.#deps.selectThread(message);
          return;
        }
        case "externalLink": {
          if (!initializedEnvironment || initializedEnvironment !== runtime.activeEnvironmentId)
            return;
          const url = externalHttpUrl(message.url);
          if (url) await vscode.env.openExternal(vscode.Uri.parse(url.href));
          return;
        }
        case "openFile": {
          if (!initializedEnvironment || initializedEnvironment !== runtime.activeEnvironmentId)
            return;
          const targetThreadId = pinned?.threadId ?? message.threadId;
          if (pinned && targetThreadId !== pinned.threadId) return;
          if (
            targetThreadId &&
            !this.#threadAllowed({
              environmentId: initializedEnvironment,
              threadId: targetThreadId,
            })
          ) {
            return;
          }
          await this.#deps
            .openFile?.({
              path: message.path,
              environmentId: initializedEnvironment,
              ...(targetThreadId ? { threadId: targetThreadId } : {}),
              ...(message.line !== undefined ? { line: message.line } : {}),
              ...(message.column !== undefined ? { column: message.column } : {}),
            })
            .catch((error: unknown) => {
              logger.warn("AgentPanel", `openFile rejected: ${redactor.redactUnknown(error)}`);
            });
          return;
        }
        case "openDiff": {
          if (!initializedEnvironment || initializedEnvironment !== runtime.activeEnvironmentId)
            return;
          if (pinned && message.threadId !== pinned.threadId) return;
          if (
            !this.#threadAllowed({
              environmentId: initializedEnvironment,
              threadId: message.threadId,
            })
          ) {
            return;
          }
          await this.#deps
            .openDiff?.({
              environmentId: initializedEnvironment,
              threadId: message.threadId,
              checkpointId: message.checkpointId,
              relativePath: message.path,
              mode: message.mode ?? "checkpoint-change",
            })
            .catch((error: unknown) => {
              logger.warn("AgentPanel", `openDiff rejected: ${redactor.redactUnknown(error)}`);
            });
          return;
        }
        case "openTerminal": {
          if (!initializedEnvironment || initializedEnvironment !== runtime.activeEnvironmentId)
            return;
          if (pinned && message.threadId !== pinned.threadId) return;
          if (
            !this.#threadAllowed({
              environmentId: initializedEnvironment,
              threadId: message.threadId,
            })
          ) {
            return;
          }
          await this.#deps
            .openTerminal?.({
              environmentId: initializedEnvironment,
              threadId: message.threadId,
              ...(message.terminalId ? { terminalId: message.terminalId } : {}),
            })
            .catch((error: unknown) => {
              logger.warn("AgentPanel", `openTerminal rejected: ${redactor.redactUnknown(error)}`);
            });
          return;
        }
      }
    });
    const stop = panel.onDidDispose(() => {
      disposed = true;
      closeAll();
      subscription.dispose();
      folders.dispose();
      titleSubscription.dispose();
      viewSubscription.dispose();
      receiver.dispose();
      stop.dispose();
      this.#dispose.delete(panel);
      if (pinned) this.#threads.delete(threadRoute(pinned));
      else if (this.#main?.panel === panel) this.#main = undefined;
    });
    if (pinned) this.#threads.set(threadRoute(pinned), panel);
    else {
      this.#main = {
        panel,
        navigate,
        attachContext: (items, focusComposer = false) => {
          send({ type: "attachContext", items, focusComposer });
        },
        getRoute: () => route,
      };
    }
    this.#dispose.add(panel);
    void panelHtml(panel.webview, assets)
      .then((html) => {
        if (!disposed) panel.webview.html = html;
      })
      .catch((error: unknown) => {
        logger.error("AgentPanel", "Could not load packaged webview", error);
        if (!disposed) {
          panel.dispose();
          void vscode.window.showErrorMessage(
            "VS3 Code webview assets are missing. Run the webview build.",
          );
        }
      });
  }

  dispose(): void {
    for (const item of this.#dispose) item.dispose();
    this.#dispose.clear();
  }
}

async function panelHtml(webview: vscode.Webview, assets: vscode.Uri): Promise<string> {
  const manifest: Record<string, { readonly file: string; readonly isEntry?: boolean }> =
    JSON.parse(
      await NodeFSP.readFile(vscode.Uri.joinPath(assets, ".vite", "manifest.json").fsPath, "utf8"),
    );
  const entry = Object.values(manifest).find((item) => item.isEntry);
  if (!entry || !/^assets\/[a-zA-Z0-9_-]+\.js$/.test(entry.file)) {
    throw new Error("Invalid VS3 Code webview build manifest.");
  }
  const script = webview.asWebviewUri(vscode.Uri.joinPath(assets, entry.file));
  const nonce = NodeCrypto.randomBytes(24).toString("base64");
  const source = webview.cspSource;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}' ${source}; style-src ${source} 'unsafe-inline'; font-src ${source}; img-src ${source} data: blob:; worker-src blob:; connect-src 'none'; base-uri 'none'; form-action 'none';">
<title>VS3 Code</title>
</head>
<body><div id="root"></div><script type="module" nonce="${nonce}" src="${script}"></script></body>
</html>`;
}
