import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import {
  authScopeResponse,
  type AuthSessionState,
  type CheckpointId,
  type EnvironmentId,
  type ThreadId,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as vscode from "vscode";

import type { OutputLogger } from "../diagnostics/OutputLogger.ts";
import type { SecretRedactor } from "../diagnostics/Redactor.ts";
import type { OrchestrationCoordinator } from "../orchestration/OrchestrationCoordinator.ts";
import type { VsCodeClientRuntime } from "../runtime/VsCodeClientRuntime.ts";
import type { TrustGuard } from "../security/TrustGuard.ts";
import type { ViewStateStore } from "../state/ViewStateStore.ts";
import { canonicalizeLocalPath } from "../workspace/WorkspaceIdentity.ts";
import type { WorkspaceSync } from "../workspace/WorkspaceSync.ts";
import { decodePanelMessage, externalHttpUrl, type PresentationMode } from "./protocol.ts";
import { panelDescriptor, panelScopes } from "./rpcPolicy.ts";
import { openPanelRpcSession } from "./rpcSession.ts";

const viewType = "vs3code.agent";
const settingsViewType = "vs3code.settings";
export const AGENT_SIDEBAR_VIEW_ID = "vs3code.agentSidebar";
const SIDEBAR_ROUTE_STATE_KEY = "vs3code.sidebarRoute";

interface ThreadLocation {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}

export type SidebarHostAction = "history" | "search" | "focus-composer" | "model-picker";

interface MountedSurface {
  navigate(route: string): void;
  attachContext(items: ReadonlyArray<unknown>, focusComposer?: boolean): void;
  triggerAction(action: SidebarHostAction): void;
  getRoute(): string;
}

interface PanelDependencies {
  readonly context: vscode.ExtensionContext;
  readonly runtime: VsCodeClientRuntime;
  readonly trust: TrustGuard;
  readonly store: ViewStateStore;
  readonly workspace: WorkspaceSync;
  readonly logger: OutputLogger;
  readonly redactor: SecretRedactor;
  readonly orchestration?: OrchestrationCoordinator;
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

function sanitizeSettingsSection(section?: string): string {
  const cleaned = (section ?? "general").trim().replace(/^\/+/, "");
  return /^[a-z0-9-]+$/i.test(cleaned) ? cleaned : "general";
}

export class AgentPanels implements vscode.WebviewViewProvider, vscode.Disposable {
  readonly #deps: PanelDependencies;
  readonly #dispose = new Set<vscode.Disposable>();
  readonly #threads = new Map<string, vscode.WebviewPanel>();
  #sidebar: (MountedSurface & { readonly view: vscode.WebviewView }) | undefined;
  #main: (MountedSurface & { readonly panel: vscode.WebviewPanel }) | undefined;
  #settings: (MountedSurface & { readonly panel: vscode.WebviewPanel }) | undefined;
  #usage: (MountedSurface & { readonly panel: vscode.WebviewPanel }) | undefined;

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
            this.#mountPanel(panel, restored ? threadRoute(restored) : "", "panel", restored);
          } catch (error) {
            deps.logger.error("AgentPanel", "Could not restore agent panel", error);
            panel.dispose();
            void vscode.window.showErrorMessage("VS3 Code could not restore the agent workspace.");
          }
        },
      }),
    );
    this.#dispose.add(
      vscode.window.registerWebviewPanelSerializer(settingsViewType, {
        deserializeWebviewPanel: async (panel, state: unknown) => {
          if (!deps.trust.isTrusted) {
            panel.dispose();
            return;
          }
          try {
            await deps.ensureConnected();
            const savedRoute =
              state &&
              typeof state === "object" &&
              "route" in state &&
              typeof state.route === "string" &&
              state.route.startsWith("/settings/")
                ? state.route
                : "/settings/general";
            this.#mountPanel(panel, savedRoute, "settings", undefined, true);
          } catch (error) {
            deps.logger.error("AgentPanel", "Could not restore VS3 Code Settings panel", error);
            panel.dispose();
          }
        },
      }),
    );
  }

  resolveWebviewView(webviewView: vscode.WebviewView): void {
    const { trust, logger } = this.#deps;
    if (!trust.isTrusted) {
      webviewView.webview.options = { enableScripts: false, enableCommandUris: false };
      webviewView.webview.html = restrictedHtml();
      const sub = trust.onDidChangeTrust((next) => {
        if (next.kind === "trusted-local" || next.kind === "trusted-remote") {
          sub.dispose();
          this.resolveWebviewView(webviewView);
        }
      });
      webviewView.onDidDispose(() => sub.dispose());
      return;
    }

    const savedRoute = this.#deps.context.workspaceState.get<string>(SIDEBAR_ROUTE_STATE_KEY, "");
    const restored = savedRoute
      ? this.#restoredThread({ route: savedRoute, pinned: true })
      : undefined;
    const initialRoute = restored ? threadRoute(restored) : "";

    const surface = this.#mountWebview({
      webview: webviewView.webview,
      initialRoute,
      presentationMode: "sidebar",
      allowSettingsWrite: false,
      isActive: () => webviewView.visible,
      setTitle: () => undefined,
      onRouteChanged: (nextRoute) => {
        void this.#deps.context.workspaceState.update(SIDEBAR_ROUTE_STATE_KEY, nextRoute);
      },
      registerVisibilityListener: (cb) => webviewView.onDidChangeVisibility(cb),
      registerDisposeListener: (cb) =>
        webviewView.onDidDispose(() => {
          if (this.#sidebar?.view === webviewView) this.#sidebar = undefined;
          cb();
        }),
      onHtmlError: () => {
        logger.error("AgentPanel", "Could not load packaged webview into Secondary Side Bar");
      },
    });
    this.#sidebar = { view: webviewView, ...surface };

    void this.#deps.ensureConnected().catch((error: unknown) => {
      logger.warn("AgentPanel", `Sidebar auto-connect skipped/failed: ${String(error)}`);
    });
  }

  async openSidebar(location?: ThreadLocation): Promise<void> {
    this.#deps.trust.assertCanStartManagedServer();
    await this.#deps.ensureConnected();
    if (location) {
      await this.#verifyLocationAllowed(location);
    }
    if (this.#sidebar) {
      this.#sidebar.view.show?.(false);
      if (location) this.#sidebar.navigate(threadRoute(location));
      return;
    }
    if (location) {
      await this.#deps.context.workspaceState.update(
        SIDEBAR_ROUTE_STATE_KEY,
        threadRoute(location),
      );
    }
    await vscode.commands.executeCommand(`${AGENT_SIDEBAR_VIEW_ID}.focus`);
  }

  async triggerSidebarAction(action: SidebarHostAction): Promise<void> {
    await this.openSidebar();
    this.#sidebar?.triggerAction(action);
  }

  async openSettings(section?: string): Promise<void> {
    this.#deps.trust.assertCanStartManagedServer();
    await this.#deps.ensureConnected();
    const route = `/settings/${sanitizeSettingsSection(section)}`;
    if (this.#settings) {
      this.#settings.panel.reveal(vscode.ViewColumn.Active);
      this.#settings.navigate(route);
      return;
    }
    const panel = vscode.window.createWebviewPanel(
      settingsViewType,
      "VS3 Code Settings",
      vscode.ViewColumn.Active,
      { retainContextWhenHidden: true },
    );
    this.#mountPanel(panel, route, "settings", undefined, true);
  }

  async openUsage(): Promise<void> {
    this.#deps.trust.assertCanStartManagedServer();
    await this.#deps.ensureConnected();
    const route = "/usage";
    if (this.#usage) {
      this.#usage.panel.reveal(vscode.ViewColumn.Active);
      this.#usage.navigate(route);
      return;
    }
    const panel = vscode.window.createWebviewPanel(
      settingsViewType,
      "VS3 Code Provider Usage",
      vscode.ViewColumn.Active,
      { retainContextWhenHidden: true },
    );
    const surface = this.#mountWebview({
      webview: panel.webview,
      initialRoute: route,
      presentationMode: "settings",
      allowSettingsWrite: true,
      isActive: () => panel.active,
      setTitle: () => undefined,
      registerVisibilityListener: (cb) => panel.onDidChangeViewState(cb),
      registerDisposeListener: (cb) =>
        panel.onDidDispose(() => {
          if (this.#usage?.panel === panel) this.#usage = undefined;
          cb();
        }),
      onHtmlError: () => {
        void vscode.window.showErrorMessage("VS3 Code could not load Provider Usage.");
      },
    });
    this.#usage = { panel, ...surface };
  }

  async open(location?: ThreadLocation, beside = false): Promise<void> {
    this.#deps.trust.assertCanStartManagedServer();
    await this.#deps.ensureConnected();
    if (location) {
      await this.#verifyLocationAllowed(location);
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
    this.#mountPanel(panel, route, "panel", beside ? location : undefined, false);
  }

  getActiveLocation(): ThreadLocation | undefined {
    const activeRoute = this.#sidebar?.getRoute() || this.#main?.getRoute();
    if (!activeRoute) return undefined;
    return this.#restoredThread({ route: activeRoute, pinned: true });
  }

  async attachContext(items: ReadonlyArray<unknown>, focusComposer = false): Promise<void> {
    this.#deps.trust.assertCanStartManagedServer();
    if (this.#sidebar) {
      this.#sidebar.view.show?.(!focusComposer);
      this.#sidebar.attachContext(items, focusComposer);
      return;
    }
    if (!this.#main) {
      await this.openSidebar();
      const sidebar = this.#sidebar as
        | (MountedSurface & { readonly view: vscode.WebviewView })
        | undefined;
      if (sidebar) {
        sidebar.attachContext(items, focusComposer);
        return;
      }
      await this.open();
    } else {
      this.#main.panel.reveal(undefined, !focusComposer);
    }
    this.#main?.attachContext(items, focusComposer);
  }

  async #verifyLocationAllowed(location: ThreadLocation): Promise<void> {
    if (this.#threadAllowed(location)) return;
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
    if (extra || !environment || !thread || environment === "draft") return;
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

  #mountPanel(
    panel: vscode.WebviewPanel,
    initialRoute: string,
    presentationMode: PresentationMode,
    pinned?: ThreadLocation,
    allowSettingsWrite = false,
  ): void {
    const surface = this.#mountWebview({
      webview: panel.webview,
      initialRoute,
      presentationMode,
      pinned,
      allowSettingsWrite,
      isActive: () => panel.active,
      setTitle: (title) => {
        if (presentationMode === "settings") {
          panel.title = "VS3 Code Settings";
        } else {
          panel.title = title;
        }
      },
      registerVisibilityListener: (cb) => panel.onDidChangeViewState(cb),
      registerDisposeListener: (cb) =>
        panel.onDidDispose(() => {
          this.#dispose.delete(panel);
          if (pinned) this.#threads.delete(threadRoute(pinned));
          else if (presentationMode === "settings" && this.#settings?.panel === panel)
            this.#settings = undefined;
          else if (this.#main?.panel === panel) this.#main = undefined;
          cb();
        }),
      onHtmlError: () => {
        panel.dispose();
        void vscode.window.showErrorMessage(
          "VS3 Code webview assets are missing. Run the webview build.",
        );
      },
    });
    if (pinned) this.#threads.set(threadRoute(pinned), panel);
    else if (presentationMode === "settings") {
      this.#settings = { panel, ...surface };
    } else {
      this.#main = { panel, ...surface };
    }
    this.#dispose.add(panel);
  }

  #mountWebview(options: {
    readonly webview: vscode.Webview;
    readonly initialRoute: string;
    readonly presentationMode: PresentationMode;
    readonly pinned?: ThreadLocation | undefined;
    readonly allowSettingsWrite: boolean;
    readonly isActive: () => boolean;
    readonly setTitle: (title: string) => void;
    readonly onRouteChanged?: (route: string) => void;
    readonly registerVisibilityListener: (cb: () => void) => vscode.Disposable;
    readonly registerDisposeListener: (cb: () => void) => vscode.Disposable;
    readonly onHtmlError: () => void;
  }): MountedSurface {
    const { context, runtime, store, workspace, trust, logger, redactor } = this.#deps;
    const { webview, presentationMode, pinned, allowSettingsWrite } = options;
    const assets = vscode.Uri.joinPath(context.extensionUri, "webview-dist");
    webview.options = {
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
    let route = options.initialRoute;
    let initializedEnvironment: EnvironmentId | undefined;
    const setSidebarFocus = (focused: boolean) => {
      if (presentationMode === "sidebar") {
        void vscode.commands.executeCommand("setContext", "vs3code.agentSidebarFocused", focused);
      }
    };
    const post = webview.postMessage.bind(webview);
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
      options.onRouteChanged?.(next);
      send({ type: "navigate", route });
    };
    const sendInitialize = async () => {
      closeAll();
      if (runtime.state !== "ready") {
        await this.#deps.ensureConnected().catch(() => undefined);
      }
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
      const authenticated = runtime.managedSession(config.environment.environmentId);
      if (!authenticated?.authenticated) return;
      initializedEnvironment = config.environment.environmentId;
      const session: AuthSessionState = {
        authenticated: true,
        auth: config.auth,
        ...authScopeResponse(
          panelScopes(
            authenticated,
            allowSettingsWrite && trust.classify().kind === "trusted-local",
          ),
        ),
      };
      send({
        type: "initialize",
        descriptor: panelDescriptor(config.environment),
        session,
        route,
        pinned: pinned !== undefined,
        presentationMode,
      });
    };
    const updateSelection = (select = false) => {
      if (!initializedEnvironment || !route.startsWith("/") || presentationMode === "settings")
        return;
      const selected = this.#restoredThread({ route, pinned: true });
      if (!selected) return;
      const current = store.getThread(selected.environmentId, selected.threadId);
      if (current) options.setTitle(current.title);
      if (select && options.isActive()) this.#deps.selectThread(selected);
    };
    const titleSubscription = store.onDidChange((domains) => {
      if (domains.has("threads")) updateSelection();
    });
    const viewSubscription = options.registerVisibilityListener(() => {
      if (!options.isActive()) setSidebarFocus(false);
      updateSelection(true);
    });
    const subscription = runtime.onDidChangeState((state) => {
      if (state === "ready" && !initializedEnvironment) {
        void sendInitialize();
      } else if (state !== "ready") {
        closeAll();
      }
    });
    const folders = vscode.workspace.onDidChangeWorkspaceFolders(closeAll);
    const receiver = webview.onDidReceiveMessage(async (value: unknown) => {
      const decoded = decodePanelMessage(value);
      if (Option.isNone(decoded) || disposed || !trust.isTrusted) return;
      const message = decoded.value;
      switch (message.type) {
        case "sidebarFocus": {
          setSidebarFocus(
            message.focused &&
              options.isActive() &&
              initializedEnvironment !== undefined &&
              initializedEnvironment === runtime.activeEnvironmentId,
          );
          return;
        }
        case "ready": {
          setSidebarFocus(false);
          await sendInitialize();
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
                    allowSettingsWrite,
                    trust,
                    associatedProjectIds: () => workspace.getAssociatedProjectIds(environmentId),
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
          if (presentationMode === "settings") return;
          if (pinned && message.threadId !== pinned.threadId) return;
          if (!this.#threadAllowed(message)) return;
          route = threadRoute(message);
          options.onRouteChanged?.(route);
          options.setTitle(
            store.getThread(message.environmentId, message.threadId)?.title ?? "VS3 Code",
          );
          if (options.isActive()) this.#deps.selectThread(message);
          return;
        }
        case "openSettings": {
          await this.openSettings(message.section).catch((error: unknown) => {
            logger.warn("AgentPanel", `openSettings failed: ${redactor.redactUnknown(error)}`);
          });
          return;
        }
        case "openUsage": {
          await this.openUsage().catch((error: unknown) => {
            logger.warn("AgentPanel", `openUsage failed: ${redactor.redactUnknown(error)}`);
          });
          return;
        }
        case "openFolder": {
          void vscode.commands.executeCommand("workbench.action.files.openFolder");
          return;
        }
        case "openSplit": {
          if (!initializedEnvironment || initializedEnvironment !== runtime.activeEnvironmentId)
            return;
          if (!this.#threadAllowed(message)) return;
          await this.open(
            { environmentId: message.environmentId, threadId: message.threadId },
            true,
          ).catch((error: unknown) => {
            logger.warn("AgentPanel", `openSplit failed: ${redactor.redactUnknown(error)}`);
          });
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
        case "copyText": {
          if (!initializedEnvironment || initializedEnvironment !== runtime.activeEnvironmentId)
            return;
          await vscode.env.clipboard.writeText(message.text);
          return;
        }
        case "assetHttpRequest": {
          if (!initializedEnvironment || initializedEnvironment !== runtime.activeEnvironmentId) {
            send({
              type: "assetHttpResponse",
              requestId: message.requestId,
              status: 503,
              contentType: null,
              bodyBase64: "",
            });
            return;
          }
          try {
            const result = await runtime.fetchAttachmentAsset(initializedEnvironment, {
              method: message.method,
              path: message.path,
              ...(message.contentType ? { contentType: message.contentType } : {}),
              ...(message.bodyBase64 ? { body: Buffer.from(message.bodyBase64, "base64") } : {}),
            });
            send({
              type: "assetHttpResponse",
              requestId: message.requestId,
              status: result.status,
              contentType: result.contentType,
              bodyBase64: Buffer.from(result.body).toString("base64"),
            });
          } catch (error) {
            logger.warn("AgentPanel", `assetHttpRequest failed: ${redactor.redactUnknown(error)}`);
            send({
              type: "assetHttpResponse",
              requestId: message.requestId,
              status: 502,
              contentType: null,
              bodyBase64: "",
            });
          }
          return;
        }
        case "orchestrationGetState": {
          if (this.#deps.orchestration) {
            send({ type: "orchestrationState", snapshot: this.#deps.orchestration.getSnapshot() });
          }
          return;
        }
        case "orchestrationSetMode": {
          if (this.#deps.orchestration) {
            const snapshot = this.#deps.orchestration.setMode(message.mode, message.policy);
            send({ type: "orchestrationState", snapshot });
          }
          return;
        }
        case "orchestrationSetActiveThread": {
          if (this.#deps.orchestration) {
            const snapshot = this.#deps.orchestration.setActiveThread(message.threadId);
            send({ type: "orchestrationState", snapshot });
          }
          return;
        }
        case "orchestrationCreatePlan": {
          if (this.#deps.orchestration) {
            try {
              await this.#deps.orchestration.createPlan({
                task: message.task,
                threadId: message.threadId,
                projectId: message.projectId,
                policy: message.policy,
                permissionPolicy: message.permissionPolicy,
                verificationCommand: message.verificationCommand,
              });
              send({
                type: "orchestrationState",
                snapshot: this.#deps.orchestration.getSnapshot(),
              });
            } catch (error) {
              send({
                type: "orchestrationError",
                message: redactor.redactUnknown(error),
              });
            }
          }
          return;
        }
        case "orchestrationApproveAndRun": {
          if (this.#deps.orchestration) {
            void this.#deps.orchestration
              .approveAndRun(message.workflowId)
              .catch((error: unknown) => {
                send({ type: "orchestrationError", message: redactor.redactUnknown(error) });
              });
          }
          return;
        }
        case "orchestrationPause": {
          if (this.#deps.orchestration) {
            this.#deps.orchestration.pause(message.workflowId);
            send({ type: "orchestrationState", snapshot: this.#deps.orchestration.getSnapshot() });
          }
          return;
        }
        case "orchestrationResume": {
          if (this.#deps.orchestration) {
            void this.#deps.orchestration.resume(message.workflowId).catch((error: unknown) => {
              send({ type: "orchestrationError", message: redactor.redactUnknown(error) });
            });
          }
          return;
        }
        case "orchestrationCancel": {
          if (this.#deps.orchestration) {
            void this.#deps.orchestration.cancel(message.workflowId).catch((error: unknown) => {
              send({ type: "orchestrationError", message: redactor.redactUnknown(error) });
            });
          }
          return;
        }
        case "orchestrationUpdatePlan": {
          if (this.#deps.orchestration) {
            try {
              this.#deps.orchestration.updatePlan(
                message.workflowId,
                message.patch as Parameters<OrchestrationCoordinator["updatePlan"]>[1],
              );
              send({
                type: "orchestrationState",
                snapshot: this.#deps.orchestration.getSnapshot(),
              });
            } catch (error) {
              send({ type: "orchestrationError", message: redactor.redactUnknown(error) });
            }
          }
          return;
        }
        case "orchestrationUpdatePreferences": {
          if (this.#deps.orchestration) {
            try {
              const snapshot = this.#deps.orchestration.updatePreferences(
                message.preferences as Parameters<OrchestrationCoordinator["updatePreferences"]>[0],
              );
              send({ type: "orchestrationState", snapshot });
            } catch (error) {
              send({ type: "orchestrationError", message: redactor.redactUnknown(error) });
            }
          }
          return;
        }
      }
    });
    const orchestrationUnsub = this.#deps.orchestration?.onDidChange((snapshot) => {
      send({ type: "orchestrationState", snapshot });
    });
    const stop = options.registerDisposeListener(() => {
      setSidebarFocus(false);
      disposed = true;
      closeAll();
      orchestrationUnsub?.();
      subscription.dispose();
      folders.dispose();
      titleSubscription.dispose();
      viewSubscription.dispose();
      receiver.dispose();
      stop.dispose();
    });
    void panelHtml(webview, assets)
      .then((html) => {
        if (!disposed) webview.html = html;
      })
      .catch((error: unknown) => {
        logger.error("AgentPanel", "Could not load packaged webview", error);
        if (!disposed) {
          options.onHtmlError();
        }
      });

    return {
      navigate,
      attachContext: (items, focusComposer = false) => {
        send({ type: "attachContext", items, focusComposer });
      },
      triggerAction: (action) => {
        send({ type: "vs3Action", action });
      },
      getRoute: () => route,
    };
  }

  dispose(): void {
    for (const item of this.#dispose) item.dispose();
    this.#dispose.clear();
  }
}

function restrictedHtml(): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';">
<style>
  body { font-family: var(--vscode-font-family); color: var(--vscode-foreground); padding: 16px; margin: 0; font-size: 13px; line-height: 1.5; }
  h3 { margin: 0 0 8px 0; font-size: 13px; font-weight: 600; }
  p { margin: 0; color: var(--vscode-descriptionForeground); }
</style>
</head>
<body>
  <h3>Workspace is in Restricted Mode</h3>
  <p>Trust this folder in VS Code to enable the VS3 Code agent sidebar.</p>
</body>
</html>`;
}

async function panelHtml(webview: vscode.Webview, assets: vscode.Uri): Promise<string> {
  const manifest: Record<
    string,
    {
      readonly file: string;
      readonly css?: readonly string[];
      readonly isEntry?: boolean;
    }
  > = JSON.parse(
    await NodeFSP.readFile(vscode.Uri.joinPath(assets, ".vite", "manifest.json").fsPath, "utf8"),
  );
  const entry = Object.values(manifest).find((item) => item.isEntry);
  if (!entry || !/^assets\/[a-zA-Z0-9_-]+\.js$/.test(entry.file)) {
    throw new Error("Invalid VS3 Code webview build manifest.");
  }
  const styles = (entry.css ?? [])
    .map((file) => {
      if (!/^assets\/[a-zA-Z0-9_-]+\.css$/.test(file)) {
        throw new Error("Invalid VS3 Code webview stylesheet path.");
      }
      const uri = webview.asWebviewUri(vscode.Uri.joinPath(assets, file));
      return `<link rel="stylesheet" href="${uri}">`;
    })
    .join("\n");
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
${styles}
</head>
<body><div id="root"></div><script type="module" nonce="${nonce}" src="${script}"></script></body>
</html>`;
}
