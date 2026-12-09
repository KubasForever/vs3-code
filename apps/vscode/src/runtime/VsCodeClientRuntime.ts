import * as NodeCrypto from "node:crypto";

import * as NodeHttpClient from "@effect/platform-node/NodeHttpClient";
import {
  BearerConnectionCredential,
  BearerConnectionProfile,
  BearerConnectionRegistration,
  BearerConnectionTarget,
  Connection,
  EnvironmentRegistry,
  EnvironmentSupervisor,
  type NetworkStatus,
  type PlatformConnectionRegistration,
} from "@t3tools/client-runtime/connection";
import type { WsRpcProtocolClient } from "@t3tools/client-runtime/rpc";
import {
  type AttachmentCreateUploadUrlInput,
  type AuthSessionState,
  type CheckpointId,
  type CheckpointScopeId,
  CommandId,
  MessageId,
  type OrchestrationV2Command,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
  WS_METHODS,
  isProviderAvailable,
  resolveProjectProviderInstanceEnabled,
  type EnvironmentId,
  type OrchestrationV2ShellStreamItem,
  type OrchestrationV2ThreadLaunchWorkspaceStrategy,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2ThreadStreamItem,
  type RunId,
  type RuntimeRequestId,
  type ServerConfig,
  type TerminalAttachStreamEvent,
  type TerminalSessionSnapshot,
  type VcsRefreshStatusResponse,
} from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import type { SecretStorageAdapter } from "../auth/SecretStorageAdapter.ts";
import { exchangeBootstrapTokenForBearer, readManagedSession } from "../auth/ServerAuthClient.ts";
import type { OutputLogger } from "../diagnostics/OutputLogger.ts";
import type { SecretRedactor } from "../diagnostics/Redactor.ts";
import type { TrustGuard } from "../security/TrustGuard.ts";
import type { RunningServerInfo } from "../server/ServerManager.ts";
import { layerNodeWebSocketConstructor } from "./NodeWebSocketLayer.ts";
import { makeInMemoryPlatformLayers } from "./PlatformAdapters.ts";

export type RuntimeConnectionState =
  | "disconnected"
  | "connecting"
  | "authenticated"
  | "ready"
  | "reconnecting"
  | "error";

export interface ReplaySessionProofResult {
  readonly projectId: ProjectId;
  readonly threadId: ThreadId;
  readonly streamedItemCount: number;
  readonly streamedEventTypes: ReadonlyArray<string>;
  readonly terminalRunStatus: string;
  readonly messageCount: number;
  readonly assistantTextPreview: string;
}

type RuntimeServices = EnvironmentRegistry.EnvironmentRegistry;

export class VsCodeClientRuntime {
  readonly #secrets: SecretStorageAdapter;
  readonly #redactor: SecretRedactor;
  readonly #trustGuard: TrustGuard;
  readonly #logger: OutputLogger;
  readonly #listeners = new Set<(state: RuntimeConnectionState, detail?: string) => void>();

  #managedRuntime: ManagedRuntime.ManagedRuntime<RuntimeServices, unknown> | null = null;
  #registrationsRef: SubscriptionRef.SubscriptionRef<
    ReadonlyArray<PlatformConnectionRegistration>
  > | null = null;
  #activeEnvironmentId: EnvironmentId | null = null;
  #activeServer: RunningServerInfo | null = null;
  #activeBearerToken: string | null = null;
  #authSession: AuthSessionState | null = null;
  #connectionState: RuntimeConnectionState = "disconnected";
  #lastError: string | undefined;

  constructor(
    secrets: SecretStorageAdapter,
    redactor: SecretRedactor,
    trustGuard: TrustGuard,
    logger: OutputLogger,
  ) {
    this.#secrets = secrets;
    this.#redactor = redactor;
    this.#trustGuard = trustGuard;
    this.#logger = logger;
  }

  get state(): RuntimeConnectionState {
    return this.#connectionState;
  }

  get activeEnvironmentId(): EnvironmentId | null {
    return this.#activeEnvironmentId;
  }

  get lastError(): string | undefined {
    return this.#lastError;
  }

  onDidChangeState(listener: (state: RuntimeConnectionState, detail?: string) => void): {
    dispose(): void;
  } {
    this.#listeners.add(listener);
    return {
      dispose: () => {
        this.#listeners.delete(listener);
      },
    };
  }

  async initialize(): Promise<void> {
    if (this.#managedRuntime) {
      return;
    }

    const registrationsRef = Effect.runSync(
      SubscriptionRef.make<ReadonlyArray<PlatformConnectionRegistration>>([]),
    );
    const networkStatusRef = Effect.runSync(SubscriptionRef.make<NetworkStatus>("online"));
    this.#registrationsRef = registrationsRef;

    const platformLayers = makeInMemoryPlatformLayers({
      registrationsRef,
      networkStatusRef,
    });

    const baseLayer = Layer.mergeAll(
      layerNodeWebSocketConstructor,
      this.#secrets.makeCredentialStoreLayer(),
      this.#secrets.makeDpopTokenStoreLayer(),
      platformLayers,
    ).pipe(Layer.provideMerge(NodeHttpClient.layerNodeHttp));

    const connectionLayer = Connection.layerWithOptions({
      directWebSocketHeaders: true,
    }).pipe(Layer.provide(baseLayer));

    const runtime = ManagedRuntime.make(connectionLayer);
    await runtime.runPromise(
      Effect.gen(function* () {
        const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
        yield* registry.start;
      }),
    );

    this.#managedRuntime = runtime;
    this.#logger.info("ClientRuntime", "Initialized @t3tools/client-runtime in Extension Host.");
  }

  async connect(
    server: RunningServerInfo,
    options?: { readonly explicitBearerToken?: string; readonly timeoutMs?: number },
  ): Promise<ServerConfig> {
    await this.initialize();
    const runtime = this.#managedRuntime;
    const registrationsRef = this.#registrationsRef;
    if (!runtime || !registrationsRef) {
      throw new Error("ClientRuntime failed to initialize.");
    }

    this.#transition("connecting");
    try {
      const bearerToken =
        options?.explicitBearerToken ??
        (
          await exchangeBootstrapTokenForBearer({
            host: server.host,
            port: server.port,
            bootstrapSecret: server.bootstrapSecret,
            clientLabel: "VS3 Code",
          })
        ).access_token;

      this.#redactor.registerSecret(bearerToken);
      const authSession = await readManagedSession(server.httpBaseUrl, bearerToken);
      if (!authSession.authenticated)
        throw new Error("The managed bearer session is unauthenticated.");
      this.#authSession = authSession;
      this.#transition("authenticated");

      const environmentId = server.descriptor.environmentId;
      const connectionId = `vs3-managed-${environmentId}`;
      const registration = new BearerConnectionRegistration({
        target: new BearerConnectionTarget({
          environmentId,
          label: "VS3 Code Local Server",
          connectionId,
        }),
        profile: new BearerConnectionProfile({
          connectionId,
          environmentId,
          label: "VS3 Code Local Server",
          httpBaseUrl: server.httpBaseUrl,
          wsBaseUrl: server.wsBaseUrl,
        }),
        credential: new BearerConnectionCredential({
          token: bearerToken,
        }),
      });

      this.#activeEnvironmentId = environmentId;
      this.#activeServer = server;
      this.#activeBearerToken = bearerToken;

      const timeoutMs = options?.timeoutMs ?? 15_000;
      const config = await runtime.runPromise(
        Effect.gen(function* () {
          yield* SubscriptionRef.set(registrationsRef, [registration]);
          const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
          yield* registry.reconcilePlatform([registration]);

          return yield* registry.run(
            environmentId,
            Effect.gen(function* () {
              const supervisor = yield* EnvironmentSupervisor.EnvironmentSupervisor;
              const session = yield* SubscriptionRef.changes(supervisor.session).pipe(
                Stream.filter(Option.isSome),
                Stream.map((opt) => opt.value),
                Stream.runHead,
                Effect.timeout(Duration.millis(timeoutMs)),
                Effect.flatMap((head) =>
                  Effect.fromOption(head).pipe(
                    Effect.mapError(
                      () => new Error("Timed out waiting for authenticated RPC session."),
                    ),
                  ),
                ),
              );
              yield* session.ready;
              return yield* session.client[WS_METHODS.serverGetConfig]({});
            }),
          );
        }),
      );

      this.#lastError = undefined;
      this.#transition("ready");
      this.#logger.info(
        "ClientRuntime",
        `RPC session ready for environment=${environmentId} (serverVersion=${config.environment.serverVersion ?? "unknown"})`,
      );
      return config;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.#lastError = msg;
      this.#transition("error", msg);
      throw error;
    }
  }

  async reconnect(timeoutMs = 15_000): Promise<ServerConfig> {
    if (!this.#activeServer) {
      throw new Error("Cannot reconnect: no server has been connected.");
    }
    const server = this.#activeServer;
    this.#transition("reconnecting");
    await this.disconnect();
    return this.connect(server, { timeoutMs });
  }

  async disconnect(): Promise<void> {
    if (this.#managedRuntime && this.#registrationsRef) {
      const registrationsRef = this.#registrationsRef;
      try {
        await this.#managedRuntime.runPromise(
          Effect.gen(function* () {
            yield* SubscriptionRef.set(registrationsRef, []);
            const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
            yield* registry.reconcilePlatform([]);
          }),
        );
      } catch (error) {
        this.#logger.warn("ClientRuntime", `Error during disconnect: ${String(error)}`);
      }
    }
    this.#activeEnvironmentId = null;
    this.#authSession = null;
    if (this.#connectionState !== "reconnecting") {
      this.#transition("disconnected");
    }
  }

  async getServerConfig(): Promise<ServerConfig> {
    return this.#withActiveSession((client) => client[WS_METHODS.serverGetConfig]({}));
  }

  async probe(): Promise<{ readonly serverTime?: string | undefined }> {
    return this.#withActiveSession((client) => client[WS_METHODS.serverProbe]({}));
  }

  async registerReplayProvider(nodePath: string, replayAgentScriptPath: string): Promise<void> {
    this.#trustGuard.assertCanInvokeRpc(WS_METHODS.serverUpdateSettings);
    await this.#withActiveSession((client) =>
      client[WS_METHODS.serverUpdateSettings]({
        patch: {},
        providerInstanceMutation: {
          operation: "upsert",
          instanceId: ProviderInstanceId.make("devReplay"),
          instance: {
            displayName: "Replay (dev)",
            driver: ProviderDriverKind.make("acpRegistry"),
            config: {
              source: "local",
              commandPath: nodePath,
              commandArgs: [replayAgentScriptPath],
            },
          },
        },
      }),
    );
  }

  async getThreadProjection(threadId: ThreadId): Promise<OrchestrationV2ThreadProjection> {
    return this.#withActiveSession((client) =>
      client["orchestration.getThreadProjection"]({ threadId }),
    );
  }

  async createProject(workspaceRoot: string, title: string): Promise<ProjectId> {
    this.#trustGuard.assertCanRunWorkspaceWrite("createProject");
    this.#trustGuard.assertCanInvokeRpc(WS_METHODS.projectsMutate);
    const projectId = ProjectId.make(`vs3-proj-${NodeCrypto.randomUUID().slice(0, 8)}`);
    const created = await this.#withActiveSession((client) =>
      client[WS_METHODS.projectsMutate]({
        type: "project.create",
        commandId: CommandId.make(`cmd-proj-${NodeCrypto.randomUUID().slice(0, 8)}`),
        projectId,
        title,
        workspaceRoot,
        createWorkspaceRootIfMissing: false,
      }),
    );
    return created.id;
  }

  async createThread(params: {
    readonly projectId: ProjectId;
    readonly title: string;
    readonly instanceId?: ProviderInstanceId;
    readonly model?: string;
  }): Promise<ThreadId> {
    this.#trustGuard.assertCanRunWorkspaceWrite("createThread");
    this.#trustGuard.assertCanInvokeRpc("orchestration.dispatchCommand");
    const threadId = ThreadId.make(`vs3-thread-${NodeCrypto.randomUUID().slice(0, 8)}`);
    await this.#withActiveSession((client) =>
      Effect.gen(function* () {
        const { providers, settings } = yield* client[WS_METHODS.serverGetConfig]({});
        const effective = resolveProjectSettings(settings, params.projectId).settings;
        const preferred = effective.defaultModelSelection;
        const selectable = providers.filter(
          (provider) =>
            provider.status !== "disabled" &&
            isProviderAvailable(provider) &&
            resolveProjectProviderInstanceEnabled(
              settings,
              params.projectId,
              provider.instanceId,
            ) &&
            provider.models.length > 0,
        );
        const requestedInstance = params.instanceId ?? preferred?.instanceId;
        const provider =
          selectable.find((entry) => entry.instanceId === requestedInstance) ??
          (params.instanceId === undefined ? selectable[0] : undefined);
        const model =
          params.model === undefined
            ? (provider?.models.find((entry) => entry.isDefault) ?? provider?.models[0])?.slug
            : provider?.models.find((entry) => entry.slug === params.model)?.slug;
        const modelSelection =
          params.model === undefined && preferred?.instanceId === provider?.instanceId
            ? preferred
            : provider && model
              ? { instanceId: provider.instanceId, model }
              : null;
        if (!modelSelection) {
          return yield* Effect.fail(
            new Error("Enable a provider with an available model in VS3 Code Settings."),
          );
        }
        yield* client["orchestration.dispatchCommand"]({
          type: "thread.create",
          createdBy: "user",
          creationSource: "web",
          commandId: CommandId.make(`cmd-thread-${NodeCrypto.randomUUID().slice(0, 8)}`),
          threadId,
          projectId: params.projectId,
          title: params.title,
          modelSelection,
          runtimeMode: effective.defaultRuntimeMode,
          interactionMode: "default",
          branch: null,
          worktreePath: null,
        });
      }),
    );
    return threadId;
  }

  async renameThread(threadId: ThreadId, title: string): Promise<void> {
    this.#trustGuard.assertCanRunWorkspaceWrite("renameThread");
    this.#trustGuard.assertCanInvokeRpc("orchestration.dispatchCommand");
    const trimmed = title.trim();
    if (!trimmed) {
      throw new Error("Thread title must be non-empty.");
    }
    await this.#withActiveSession((client) =>
      client["orchestration.dispatchCommand"]({
        type: "thread.metadata.update",
        commandId: CommandId.make(`cmd-rename-${NodeCrypto.randomUUID().slice(0, 8)}`),
        threadId,
        title: trimmed,
      }),
    );
  }

  async archiveThread(threadId: ThreadId): Promise<void> {
    this.#trustGuard.assertCanRunWorkspaceWrite("archiveThread");
    this.#trustGuard.assertCanInvokeRpc("orchestration.dispatchCommand");
    await this.#withActiveSession((client) =>
      client["orchestration.dispatchCommand"]({
        type: "thread.archive",
        commandId: CommandId.make(`cmd-archive-${NodeCrypto.randomUUID().slice(0, 8)}`),
        threadId,
      }),
    );
  }

  async unarchiveThread(threadId: ThreadId): Promise<void> {
    this.#trustGuard.assertCanRunWorkspaceWrite("unarchiveThread");
    this.#trustGuard.assertCanInvokeRpc("orchestration.dispatchCommand");
    await this.#withActiveSession((client) =>
      client["orchestration.dispatchCommand"]({
        type: "thread.unarchive",
        commandId: CommandId.make(`cmd-unarchive-${NodeCrypto.randomUUID().slice(0, 8)}`),
        threadId,
      }),
    );
  }

  async cancelActiveTurn(threadId: ThreadId, runId?: RunId | null): Promise<void> {
    this.#trustGuard.assertCanRunWorkspaceWrite("cancelActiveTurn");
    this.#trustGuard.assertCanInvokeRpc("orchestration.dispatchCommand");
    await this.#withActiveSession((client) =>
      runId
        ? client["orchestration.dispatchCommand"]({
            type: "run.interrupt",
            commandId: CommandId.make(`cmd-interrupt-${NodeCrypto.randomUUID().slice(0, 8)}`),
            threadId,
            runId,
            reason: "Cancelled by user from VS3 Code",
          })
        : client["orchestration.dispatchCommand"]({
            type: "thread.stop",
            commandId: CommandId.make(`cmd-stop-${NodeCrypto.randomUUID().slice(0, 8)}`),
            threadId,
            reason: "Stopped by user from VS3 Code",
          }),
    );
  }

  async launchThreadTurn(params: {
    readonly projectId: ProjectId;
    readonly title: string;
    readonly instanceId?: ProviderInstanceId;
    readonly model?: string;
    readonly prompt: string;
    readonly runtimeMode?: "approval-required" | "full-access";
    readonly workspaceStrategy?: OrchestrationV2ThreadLaunchWorkspaceStrategy;
  }): Promise<ThreadId> {
    this.#trustGuard.assertCanRunWorkspaceWrite("launchThreadTurn");
    this.#trustGuard.assertCanInvokeRpc("orchestration.launchThread");
    const threadId = ThreadId.make(`vs3-thread-${NodeCrypto.randomUUID().slice(0, 8)}`);
    const launched = await this.#withActiveSession((client) =>
      client["orchestration.launchThread"]({
        commandId: CommandId.make(`cmd-launch-${NodeCrypto.randomUUID().slice(0, 8)}`),
        creationSource: "web",
        threadId,
        projectId: params.projectId,
        title: params.title,
        modelSelection: {
          instanceId: params.instanceId ?? ProviderInstanceId.make("devReplay"),
          model: params.model ?? "multi-turn",
        },
        runtimeMode: params.runtimeMode ?? "approval-required",
        interactionMode: "default",
        workspaceStrategy: params.workspaceStrategy ?? { type: "root" },
        initialMessage: {
          messageId: MessageId.make(`msg-${NodeCrypto.randomUUID().slice(0, 8)}`),
          text: params.prompt,
          attachments: [],
        },
      }),
    );
    return launched.threadId;
  }

  async ensureThread(params: {
    readonly threadId: ThreadId;
    readonly projectId: ProjectId;
    readonly title: string;
    readonly instanceId?: ProviderInstanceId | undefined;
    readonly model?: string | undefined;
  }): Promise<ThreadId> {
    this.#trustGuard.assertCanRunWorkspaceWrite("ensureThread");
    this.#trustGuard.assertCanInvokeRpc("orchestration.dispatchCommand");
    const config = await this.getServerConfig();
    const defaultProvider =
      config.providers.find((p) => p.enabled && p.status === "ready") ?? config.providers[0];
    const instanceId =
      params.instanceId ?? defaultProvider?.instanceId ?? ProviderInstanceId.make("devReplay");
    const model = params.model ?? defaultProvider?.models[0]?.slug ?? "showcase";
    try {
      await this.#withActiveSession((client) =>
        client["orchestration.dispatchCommand"]({
          type: "thread.create",
          createdBy: "user",
          creationSource: "web",
          commandId: CommandId.make(`cmd-thread-${NodeCrypto.randomUUID().slice(0, 8)}`),
          threadId: params.threadId,
          projectId: params.projectId,
          title: (params.title.trim().slice(0, 80) || "Orchestration") as never,
          modelSelection: { instanceId, model },
          runtimeMode: "approval-required",
          interactionMode: "default",
          branch: null,
          worktreePath: null,
        }),
      );
    } catch {
      // Thread may already exist on the server.
    }
    return params.threadId;
  }

  async dispatchCommand(command: OrchestrationV2Command): Promise<void> {
    this.#trustGuard.assertCanInvokeRpc("orchestration.dispatchCommand");
    await this.#withActiveSession((client) => client["orchestration.dispatchCommand"](command));
  }

  async switchVcsRef(cwd: string, refName: string): Promise<{ readonly refName: string | null }> {
    this.#trustGuard.assertCanRunWorkspaceWrite("switchVcsRef");
    this.#trustGuard.assertCanInvokeRpc("vcs.switchRef");
    return this.#withActiveSession((client) => client["vcs.switchRef"]({ cwd, refName }));
  }

  async createAttachmentUploadUrl(
    input: AttachmentCreateUploadUrlInput,
  ): Promise<{ readonly attachmentId: string; readonly relativeUrl: string }> {
    this.#trustGuard.assertCanInvokeRpc("attachments.createUploadUrl");
    return this.#withActiveSession((client) => client["attachments.createUploadUrl"](input));
  }

  async createAttachmentAssetUrl(attachmentId: string): Promise<{ readonly relativeUrl: string }> {
    this.#trustGuard.assertCanInvokeRpc("assets.createUrl");
    return this.#withActiveSession((client) =>
      client["assets.createUrl"]({
        resource: { _tag: "attachment", attachmentId: attachmentId as never },
      }),
    );
  }

  async respondToRuntimeRequest(params: {
    readonly threadId: ThreadId;
    readonly requestId: RuntimeRequestId;
    readonly decision: "accept" | "decline" | "cancel";
  }): Promise<void> {
    this.#trustGuard.assertCanRunWorkspaceWrite("respondToRuntimeRequest");
    this.#trustGuard.assertCanInvokeRpc("orchestration.dispatchCommand");
    await this.#withActiveSession((client) =>
      client["orchestration.dispatchCommand"]({
        type: "runtime-request.respond",
        commandId: CommandId.make(`cmd-req-${NodeCrypto.randomUUID().slice(0, 8)}`),
        threadId: params.threadId,
        requestId: params.requestId,
        decision: params.decision,
      }),
    );
  }

  async rollbackCheckpoint(params: {
    readonly threadId: ThreadId;
    readonly scopeId: CheckpointScopeId;
    readonly checkpointId: CheckpointId;
    readonly restoreFiles?: boolean;
  }): Promise<void> {
    this.#trustGuard.assertCanRunWorkspaceWrite("rollbackCheckpoint");
    this.#trustGuard.assertCanInvokeRpc("orchestration.dispatchCommand");
    await this.#withActiveSession((client) =>
      client["orchestration.dispatchCommand"]({
        type: "checkpoint.rollback",
        commandId: CommandId.make(`cmd-rollback-${NodeCrypto.randomUUID().slice(0, 8)}`),
        threadId: params.threadId,
        scopeId: params.scopeId,
        checkpointId: params.checkpointId,
        restoreFiles: params.restoreFiles ?? true,
      }),
    );
  }

  async refreshVcsStatus(cwd: string): Promise<VcsRefreshStatusResponse> {
    this.#trustGuard.assertCanInvokeRpc(WS_METHODS.vcsRefreshStatus);
    return this.#withActiveSession((client) =>
      client[WS_METHODS.vcsRefreshStatus]({ cwd, localOnly: true }),
    );
  }

  async openTerminal(params: {
    readonly threadId: string;
    readonly terminalId: string;
    readonly cwd: string;
    readonly worktreePath?: string | null;
    readonly cols?: number;
    readonly rows?: number;
  }): Promise<TerminalSessionSnapshot> {
    this.#trustGuard.assertCanInvokeRpc(WS_METHODS.terminalOpen);
    return this.#withActiveSession((client) =>
      client[WS_METHODS.terminalOpen]({
        threadId: params.threadId,
        terminalId: params.terminalId,
        cwd: params.cwd,
        ...(params.worktreePath !== undefined ? { worktreePath: params.worktreePath } : {}),
        ...(params.cols !== undefined ? { cols: params.cols } : {}),
        ...(params.rows !== undefined ? { rows: params.rows } : {}),
      }),
    );
  }

  attachTerminal(options: {
    readonly threadId: string;
    readonly terminalId: string;
    readonly cwd?: string;
    readonly worktreePath?: string | null;
    readonly cols?: number;
    readonly rows?: number;
    readonly onEvent: (event: TerminalAttachStreamEvent) => void;
    readonly onError?: (error: unknown) => void;
  }): { dispose(): Promise<void> } {
    this.#trustGuard.assertCanInvokeRpc(WS_METHODS.terminalAttach);
    const runtime = this.#managedRuntime;
    const envId = this.#activeEnvironmentId;
    if (!runtime || !envId) {
      throw new Error("Cannot attach terminal: ClientRuntime is not connected.");
    }
    const fiber = runtime.runFork(
      Effect.gen(function* () {
        const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
        yield* registry.run(
          envId,
          Effect.gen(function* () {
            const supervisor = yield* EnvironmentSupervisor.EnvironmentSupervisor;
            const current = yield* SubscriptionRef.get(supervisor.session);
            if (Option.isNone(current)) {
              return yield* Effect.fail(new Error("No active RPC session for terminal attach."));
            }
            yield* current.value.ready;
            yield* current.value.client[WS_METHODS.terminalAttach]({
              threadId: options.threadId,
              terminalId: options.terminalId,
              ...(options.cwd !== undefined ? { cwd: options.cwd } : {}),
              ...(options.worktreePath !== undefined ? { worktreePath: options.worktreePath } : {}),
              ...(options.cols !== undefined ? { cols: options.cols } : {}),
              ...(options.rows !== undefined ? { rows: options.rows } : {}),
            }).pipe(
              Stream.runForEach((event: TerminalAttachStreamEvent) =>
                Effect.sync(() => options.onEvent(event)),
              ),
            );
          }),
        );
      }).pipe(Effect.catchCause((cause) => Effect.sync(() => options.onError?.(cause)))),
    );
    return {
      dispose: async () => {
        await runtime.runPromise(Fiber.interrupt(fiber).pipe(Effect.ignore));
      },
    };
  }

  async writeTerminal(params: {
    readonly threadId: string;
    readonly terminalId: string;
    readonly data: string;
  }): Promise<void> {
    this.#trustGuard.assertCanInvokeRpc(WS_METHODS.terminalWrite);
    await this.#withActiveSession((client) =>
      client[WS_METHODS.terminalWrite]({
        threadId: params.threadId,
        terminalId: params.terminalId,
        data: params.data,
      }),
    );
  }

  async resizeTerminal(params: {
    readonly threadId: string;
    readonly terminalId: string;
    readonly cols: number;
    readonly rows: number;
  }): Promise<void> {
    this.#trustGuard.assertCanInvokeRpc(WS_METHODS.terminalResize);
    await this.#withActiveSession((client) =>
      client[WS_METHODS.terminalResize]({
        threadId: params.threadId,
        terminalId: params.terminalId,
        cols: params.cols,
        rows: params.rows,
      }),
    );
  }

  async closeTerminal(params: {
    readonly threadId: string;
    readonly terminalId: string;
  }): Promise<void> {
    this.#trustGuard.assertCanInvokeRpc(WS_METHODS.terminalClose);
    await this.#withActiveSession((client) =>
      client[WS_METHODS.terminalClose]({
        threadId: params.threadId,
        terminalId: params.terminalId,
      }),
    );
  }

  startShellSubscription(options: {
    readonly afterSequence?: number;
    readonly onItem: (item: OrchestrationV2ShellStreamItem) => void;
    readonly onError?: (error: unknown) => void;
  }): { dispose(): Promise<void> } {
    const runtime = this.#managedRuntime;
    const envId = this.#activeEnvironmentId;
    if (!runtime || !envId) {
      throw new Error("Cannot subscribe to shell: ClientRuntime is not connected.");
    }

    const fiber = runtime.runFork(
      Effect.gen(function* () {
        const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
        yield* registry.run(
          envId,
          Effect.gen(function* () {
            const supervisor = yield* EnvironmentSupervisor.EnvironmentSupervisor;
            const current = yield* SubscriptionRef.get(supervisor.session);
            if (Option.isNone(current)) {
              return yield* Effect.fail(new Error("No active RPC session for shell subscription."));
            }
            yield* current.value.ready;
            yield* current.value.client["orchestration.subscribeShell"](
              options.afterSequence !== undefined && options.afterSequence > 0
                ? { afterSequence: options.afterSequence }
                : {},
            ).pipe(
              Stream.runForEach((item: OrchestrationV2ShellStreamItem) =>
                Effect.sync(() => options.onItem(item)),
              ),
            );
          }),
        );
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.sync(() => {
            options.onError?.(cause);
          }),
        ),
      ),
    );

    return {
      dispose: async () => {
        await runtime.runPromise(Fiber.interrupt(fiber)).catch(() => undefined);
      },
    };
  }

  startThreadSubscription(options: {
    readonly threadId: ThreadId;
    readonly onItem: (item: OrchestrationV2ThreadStreamItem) => void;
    readonly onError?: (error: unknown) => void;
  }): { dispose(): Promise<void> } {
    const runtime = this.#managedRuntime;
    const envId = this.#activeEnvironmentId;
    if (!runtime || !envId) {
      throw new Error("Cannot subscribe to thread: ClientRuntime is not connected.");
    }

    const fiber = runtime.runFork(
      Effect.gen(function* () {
        const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
        yield* registry.run(
          envId,
          Effect.gen(function* () {
            const supervisor = yield* EnvironmentSupervisor.EnvironmentSupervisor;
            const current = yield* SubscriptionRef.get(supervisor.session);
            if (Option.isNone(current)) {
              return yield* Effect.fail(
                new Error("No active RPC session for thread subscription."),
              );
            }
            yield* current.value.ready;
            yield* current.value.client["orchestration.subscribeThread"]({
              threadId: options.threadId,
              acceptTextDeltas: false,
            }).pipe(
              Stream.runForEach((item: OrchestrationV2ThreadStreamItem) =>
                Effect.sync(() => options.onItem(item)),
              ),
            );
          }),
        );
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.sync(() => {
            options.onError?.(cause);
          }),
        ),
      ),
    );

    return {
      dispose: async () => {
        await runtime.runPromise(Fiber.interrupt(fiber)).catch(() => undefined);
      },
    };
  }

  async runReplaySessionProof(options: {
    readonly workspaceRoot: string;
    readonly existingProjectId?: ProjectId;
    readonly nodePath: string;
    readonly replayAgentScriptPath: string;
    readonly scenarioModel?: string;
    readonly timeoutMs?: number;
  }): Promise<ReplaySessionProofResult> {
    this.#trustGuard.assertCanRunWorkspaceWrite("runReplaySessionProof");
    this.#trustGuard.assertCanInvokeRpc(WS_METHODS.projectsMutate);
    this.#trustGuard.assertCanInvokeRpc("orchestration.launchThread");

    await this.registerReplayProvider(options.nodePath, options.replayAgentScriptPath);

    const projectId =
      options.existingProjectId ??
      ProjectId.make(`vs3-proj-${NodeCrypto.randomUUID().slice(0, 8)}`);
    const threadId = ThreadId.make(`vs3-thread-${NodeCrypto.randomUUID().slice(0, 8)}`);
    const model = options.scenarioModel ?? "multi-turn";
    const timeoutMs = options.timeoutMs ?? 30_000;

    return this.#withActiveSession((client) =>
      Effect.gen(function* () {
        if (!options.existingProjectId) {
          yield* client[WS_METHODS.projectsMutate]({
            type: "project.create",
            commandId: CommandId.make(`cmd-proj-${NodeCrypto.randomUUID().slice(0, 8)}`),
            projectId,
            title: "VS3 Code M1 Proof Workspace",
            workspaceRoot: options.workspaceRoot,
            createWorkspaceRootIfMissing: false,
          });
        }

        const launched = yield* client["orchestration.launchThread"]({
          commandId: CommandId.make(`cmd-launch-${NodeCrypto.randomUUID().slice(0, 8)}`),
          creationSource: "web",
          threadId,
          projectId,
          title: "VS3 Code M1 Replay Proof",
          modelSelection: {
            instanceId: ProviderInstanceId.make("devReplay"),
            model,
          },
          runtimeMode: "approval-required",
          interactionMode: "default",
          workspaceStrategy: { type: "root" },
          initialMessage: {
            messageId: MessageId.make(`msg-${NodeCrypto.randomUUID().slice(0, 8)}`),
            text: "Run deterministic replay proof for VS3 Code M1.",
            attachments: [],
          },
        });

        const streamedEventTypes: string[] = [];
        let streamedItemCount = 0;

        yield* client["orchestration.subscribeThread"]({
          threadId: launched.threadId,
          acceptTextDeltas: true,
        }).pipe(
          Stream.tap((item: OrchestrationV2ThreadStreamItem) =>
            Effect.sync(() => {
              streamedItemCount += 1;
              if (item.kind === "event") {
                streamedEventTypes.push(item.event.type);
              } else {
                streamedEventTypes.push(item.kind);
              }
            }),
          ),
          Stream.takeUntil((item: OrchestrationV2ThreadStreamItem) => {
            if (item.kind === "snapshot") {
              return item.projection.runs.some(
                (run) =>
                  run.status === "completed" ||
                  run.status === "failed" ||
                  run.status === "cancelled",
              );
            }
            if (item.kind === "event" && item.event.type === "run.updated") {
              return (
                item.event.payload.status === "completed" ||
                item.event.payload.status === "failed" ||
                item.event.payload.status === "cancelled"
              );
            }
            return false;
          }),
          Stream.runDrain,
          Effect.timeout(Duration.millis(timeoutMs)),
        );

        const projection = yield* client["orchestration.getThreadProjection"]({
          threadId: launched.threadId,
        });

        const latestRun = projection.runs.at(-1);
        const assistantMessages = projection.messages.filter((m) => m.role === "assistant");
        const assistantTextPreview = (assistantMessages.at(-1)?.text ?? "").slice(0, 160);

        return {
          projectId,
          threadId: launched.threadId,
          streamedItemCount,
          streamedEventTypes,
          terminalRunStatus: latestRun?.status ?? "unknown",
          messageCount: projection.messages.length,
          assistantTextPreview,
        };
      }),
    );
  }

  async dispose(): Promise<void> {
    await this.disconnect();
    if (this.#managedRuntime) {
      const runtime = this.#managedRuntime;
      this.#managedRuntime = null;
      await runtime.dispose();
    }
    this.#registrationsRef = null;
    this.#activeServer = null;
    this.#listeners.clear();
  }

  managedSession(environmentId: EnvironmentId): AuthSessionState | null {
    return this.state === "ready" && this.#activeEnvironmentId === environmentId
      ? this.#authSession
      : null;
  }

  webviewSession(environmentId: EnvironmentId) {
    return Effect.suspend(() => {
      const runtime = this.#managedRuntime;
      if (!runtime || environmentId !== this.#activeEnvironmentId) {
        return Effect.die(new Error("The agent environment is unavailable."));
      }
      return Effect.gen(function* () {
        // @effect-diagnostics-next-line anyUnknownInErrorContext:off
        const context = yield* runtime.contextEffect.pipe(
          Effect.catch(() => Effect.die(new Error("The agent runtime is unavailable."))),
        );
        const registry = yield* Effect.service(EnvironmentRegistry.EnvironmentRegistry).pipe(
          Effect.provide(context),
        );
        return yield* registry
          .run(
            environmentId,
            Effect.gen(function* () {
              const supervisor = yield* EnvironmentSupervisor.EnvironmentSupervisor;
              const session = Option.getOrUndefined(yield* SubscriptionRef.get(supervisor.session));
              if (!session)
                return yield* Effect.die(new Error("The agent environment is disconnected."));
              yield* session.ready.pipe(Effect.orDie);
              return session;
            }),
          )
          .pipe(Effect.orDie);
      });
    });
  }

  async fetchAttachmentAsset(
    environmentId: EnvironmentId,
    input: {
      readonly method: "GET" | "HEAD" | "POST";
      readonly path: string;
      readonly contentType?: string;
      readonly body?: Uint8Array;
    },
  ): Promise<{
    readonly status: number;
    readonly contentType: string | null;
    readonly body: Uint8Array;
  }> {
    this.#trustGuard.assertCanStartManagedServer();
    if (
      !this.#activeServer ||
      !this.#activeBearerToken ||
      this.#activeEnvironmentId !== environmentId
    ) {
      return { status: 503, contentType: null, body: new Uint8Array() };
    }
    const cleanPath = input.path;
    if (
      !cleanPath.startsWith("/") ||
      cleanPath.includes("..") ||
      cleanPath.includes("\\") ||
      /[\r\n\0]/.test(cleanPath)
    ) {
      return { status: 400, contentType: null, body: new Uint8Array() };
    }
    const pathname = cleanPath.split("?")[0] ?? "";
    const isUpload = input.method === "POST" && pathname.startsWith("/api/attachments/upload/");
    const isRead =
      (input.method === "GET" || input.method === "HEAD") &&
      (pathname.startsWith("/attachments/") ||
        pathname.startsWith("/api/attachments/") ||
        pathname.startsWith("/api/assets/"));
    if (!isUpload && !isRead) {
      return { status: 403, contentType: null, body: new Uint8Array() };
    }
    const targetUrl = new URL(cleanPath, this.#activeServer.httpBaseUrl);
    if (targetUrl.origin !== new URL(this.#activeServer.httpBaseUrl).origin) {
      return { status: 403, contentType: null, body: new Uint8Array() };
    }
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.#activeBearerToken}`,
    };
    if (input.contentType) {
      headers["Content-Type"] = input.contentType;
    }
    const res = await fetch(targetUrl, {
      method: input.method,
      headers,
      ...(input.method === "POST" && input.body ? { body: Buffer.from(input.body) } : {}),
    });
    const body =
      input.method === "HEAD" ? new Uint8Array() : new Uint8Array(await res.arrayBuffer());
    return {
      status: res.status,
      contentType: res.headers.get("content-type"),
      body,
    };
  }

  async #withActiveSession<A, E>(
    fn: (client: WsRpcProtocolClient) => Effect.Effect<A, E>,
  ): Promise<A> {
    const runtime = this.#managedRuntime;
    const envId = this.#activeEnvironmentId;
    if (!runtime || !envId) {
      throw new Error("ClientRuntime is not connected to an active environment.");
    }
    return runtime.runPromise(
      Effect.gen(function* () {
        const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
        return yield* registry.run(
          envId,
          Effect.gen(function* () {
            const supervisor = yield* EnvironmentSupervisor.EnvironmentSupervisor;
            const current = yield* SubscriptionRef.get(supervisor.session);
            if (Option.isNone(current)) {
              return yield* Effect.fail(new Error("No active RPC session for environment."));
            }
            yield* current.value.ready;
            return yield* fn(current.value.client);
          }),
        );
      }),
    );
  }

  #transition(state: RuntimeConnectionState, detail?: string): void {
    this.#connectionState = state;
    for (const listener of this.#listeners) {
      listener(state, detail);
    }
  }
}
