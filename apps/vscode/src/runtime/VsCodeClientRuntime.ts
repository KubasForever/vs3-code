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
  CommandId,
  MessageId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
  WS_METHODS,
  type EnvironmentId,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2ThreadStreamItem,
  type ServerConfig,
} from "@t3tools/contracts";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import type { SecretStorageAdapter } from "../auth/SecretStorageAdapter.ts";
import { exchangeBootstrapTokenForBearer } from "../auth/ServerAuthClient.ts";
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

  async runReplaySessionProof(options: {
    readonly workspaceRoot: string;
    readonly nodePath: string;
    readonly replayAgentScriptPath: string;
    readonly scenarioModel?: string;
    readonly timeoutMs?: number;
  }): Promise<ReplaySessionProofResult> {
    this.#trustGuard.assertCanRunWorkspaceWrite("runReplaySessionProof");
    this.#trustGuard.assertCanInvokeRpc(WS_METHODS.projectsMutate);
    this.#trustGuard.assertCanInvokeRpc("orchestration.launchThread");

    await this.registerReplayProvider(options.nodePath, options.replayAgentScriptPath);

    const projectId = ProjectId.make(`vs3-proj-${NodeCrypto.randomUUID().slice(0, 8)}`);
    const threadId = ThreadId.make(`vs3-thread-${NodeCrypto.randomUUID().slice(0, 8)}`);
    const model = options.scenarioModel ?? "multi-turn";
    const timeoutMs = options.timeoutMs ?? 30_000;

    return this.#withActiveSession((client) =>
      Effect.gen(function* () {
        yield* client[WS_METHODS.projectsMutate]({
          type: "project.create",
          commandId: CommandId.make(`cmd-proj-${NodeCrypto.randomUUID().slice(0, 8)}`),
          projectId,
          title: "VS3 Code M1 Proof Workspace",
          workspaceRoot: options.workspaceRoot,
          createWorkspaceRootIfMissing: false,
        });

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
