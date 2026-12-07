import {
  EnvironmentAuthorizationError,
  ORCHESTRATION_V2_WS_METHODS as ORCH,
  RpcScopeAuthorization,
  WS_METHODS as WS,
  WsRpcGroup,
  authScopeRequiredResponse,
  clientRpcRequiredScopes,
  type EnvironmentId,
  type ProjectId,
  type ServerConfig,
  type ServerConfigStreamEvent,
  type ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Result from "effect/Result";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { RpcClientError, RpcGroup, RpcServer } from "effect/rpc";
import type * as RpcMessage from "effect/rpc/RpcMessage";
import { json } from "effect/rpc/RpcSerialization";

import type { VsCodeClientRuntime } from "../runtime/VsCodeClientRuntime.ts";
import type { TrustGuard } from "../security/TrustGuard.ts";
import {
  PANEL_SCOPES,
  SETTINGS_RPC_METHODS,
  SETTINGS_SCOPES,
  isConversationCommand,
  panelDescriptor,
  publicSettings,
  scopeShellStream,
} from "./rpcPolicy.ts";
import { decodeRpcFrame } from "./protocol.ts";

type SettingsTag = (typeof SETTINGS_RPC_METHODS)[number];
type SettingsRpc = Extract<RpcGroup.Rpcs<typeof WsRpcGroup>, { _tag: SettingsTag }>;
const settingsRpcs = RpcGroup.make(
  ...SETTINGS_RPC_METHODS.map((tag) => {
    const definition = WsRpcGroup.requests.get(tag);
    if (!definition) throw new Error(`Missing VS3 Code RPC contract: ${tag}`);
    return definition as SettingsRpc;
  }),
);

const isTransportError = Schema.is(RpcClientError.RpcClientError);
const disconnected = () => Effect.die(new Error("The managed server connection was interrupted."));

function hostEffect<A, E>(effect: Effect.Effect<A, E>) {
  return effect.pipe(
    Effect.catch((error) =>
      isTransportError(error)
        ? disconnected()
        : Effect.fail(error as Exclude<E, RpcClientError.RpcClientError>),
    ),
  );
}

function hostStream<A, E>(stream: Stream.Stream<A, E>) {
  return stream.pipe(
    Stream.catch((error) =>
      isTransportError(error)
        ? Stream.fromEffect(disconnected())
        : Stream.fail(error as Exclude<E, RpcClientError.RpcClientError>),
    ),
  );
}

function publicConfig(config: ServerConfig, policy: PanelPolicy): ServerConfig {
  return {
    ...config,
    environment: panelDescriptor(config.environment),
    settings: publicSettings(config.settings, policy.permitsProject),
    availableEditors: [],
    remoteOpenTargets: [],
    directEndpoints: [],
    observability: {
      logsDirectoryPath: config.observability.logsDirectoryPath,
      localTracingEnabled: false,
      otlpTracesEnabled: false,
      otlpMetricsEnabled: false,
      otlpLogsEnabled: false,
      relayTracingAllowed: false,
    },
    featureFlags: {},
    shellThreadFamilies: false,
    shellOlderSettled: false,
    shellRevealInFileManager: false,
    secretProviderSettings: false,
    secretReferences: false,
    secretRequestReferences: false,
  };
}

interface PanelPolicy {
  readonly environmentId: EnvironmentId;
  readonly threadId?: ThreadId;
  readonly allowSettingsWrite?: boolean;
  readonly permitsProject: (id: ProjectId) => boolean;
  readonly permitsWorkspacePath: (path: string) => boolean;
  readonly trust: TrustGuard;
}

const denied = () =>
  Effect.fail(
    new EnvironmentAuthorizationError({
      ...authScopeRequiredResponse("orchestration:operate"),
      message: "This operation is unavailable in this VS3 Code panel.",
    }),
  );

export const openPanelRpcSession = Effect.fn("VS3Code.openPanelRpcSession")(function* (
  runtime: VsCodeClientRuntime,
  policy: PanelPolicy,
  send: (frame: string) => void,
) {
  const session = yield* runtime.webviewSession(policy.environmentId);
  const { client } = session;
  const input = yield* Queue.bounded<RpcMessage.FromClientEncoded>(64);
  const disconnects = yield* Queue.bounded<number>(1);
  const verifyThread = (threadId: ThreadId) => {
    if (policy.threadId !== undefined && policy.threadId !== threadId) return denied();
    return client[ORCH.getThreadProjection]({ threadId }).pipe(
      Effect.catch(() => denied()),
      Effect.filterOrElse(
        (projection) => policy.permitsProject(projection.thread.projectId),
        denied,
      ),
    );
  };

  const authorization = Layer.succeed(RpcScopeAuthorization)((effect, { rpc, payload }) =>
    Effect.suspend(() => {
      try {
        policy.trust.assertCanStartManagedServer();
        policy.trust.assertCanInvokeRpc(rpc._tag, payload);
        if (runtime.activeEnvironmentId !== policy.environmentId) return denied();
        const allowedScopes: ReadonlyArray<string> = policy.allowSettingsWrite
          ? SETTINGS_SCOPES
          : PANEL_SCOPES;
        const required = clientRpcRequiredScopes(rpc._tag, payload);
        return required.every((scope) => allowedScopes.includes(scope)) ? effect : denied();
      } catch {
        const scope = clientRpcRequiredScopes(rpc._tag, payload)[0] ?? "orchestration:read";
        return Effect.fail(
          new EnvironmentAuthorizationError({
            ...authScopeRequiredResponse(scope),
            message: "The workspace is unavailable to this panel.",
          }),
        );
      }
    }),
  );

  const services = settingsRpcs.toLayer({
    [WS.serverProbe]: (query) => hostEffect(client[WS.serverProbe](query)),
    [WS.serverGetConfig]: (query) =>
      hostEffect(client[WS.serverGetConfig](query)).pipe(
        Effect.map((config) => publicConfig(config, policy)),
      ),
    [WS.subscribeServerConfig]: () =>
      hostStream(session.subscribeServerConfig({})).pipe(
        Stream.filterMap((event): Result.Result<ServerConfigStreamEvent, void> => {
          switch (event.type) {
            case "snapshot":
              return Result.succeed({ ...event, config: publicConfig(event.config, policy) });
            case "settingsUpdated":
              return event.payload.settings === undefined
                ? Result.failVoid
                : Result.succeed({
                    ...event,
                    payload: {
                      ...event.payload,
                      settings: publicSettings(event.payload.settings, policy.permitsProject),
                    },
                  });
            case "compactSnapshot":
            case "settingsPatched":
            case "discoveryUpdated":
              return Result.failVoid;
            default:
              return Result.succeed(event);
          }
        }),
      ),
    [WS.subscribeServerLifecycle]: (query) =>
      hostStream(client[WS.subscribeServerLifecycle](query)),
    [WS.serverRefreshProviders]: ({
      instanceId,
      cwd,
      machineCatalog,
      workspaceSnapshotsOnDemand,
      providerCatalogsOnDemand,
    }) =>
      cwd !== undefined && !policy.permitsWorkspacePath(cwd)
        ? denied()
        : hostEffect(
            client[WS.serverRefreshProviders]({
              instanceId,
              cwd,
              machineCatalog,
              workspaceSnapshotsOnDemand,
              providerCatalogsOnDemand,
            }),
          ),
    [ORCH.subscribeShell]: ({ requestCompletionMarker }) =>
      hostStream(
        client[ORCH.subscribeShell](
          requestCompletionMarker === undefined ? {} : { requestCompletionMarker },
        ),
      ).pipe(Stream.map(scopeShellStream(policy.permitsProject, policy.threadId))),
    [ORCH.getThreadProjection]: ({ threadId }) => verifyThread(threadId),
    [ORCH.subscribeThread]: (query) =>
      Stream.unwrap(
        verifyThread(query.threadId).pipe(
          Effect.as(
            hostStream(
              client[ORCH.subscribeThread]({
                threadId: query.threadId,
                ...(query.requestCompletionMarker ? { requestCompletionMarker: true } : {}),
                ...(query.acceptTextDeltas ? { acceptTextDeltas: true } : {}),
              }),
            ),
          ),
        ),
      ),
    [ORCH.getTurnItem]: (query) =>
      verifyThread(query.threadId).pipe(
        Effect.andThen(hostEffect(client[ORCH.getTurnItem](query))),
      ),
    [ORCH.subscribeCommandOutput]: (query) =>
      Stream.unwrap(
        verifyThread(query.threadId).pipe(
          Effect.as(hostStream(client[ORCH.subscribeCommandOutput](query))),
        ),
      ),
    [ORCH.launchThread]: (query) => {
      if (
        policy.threadId !== undefined ||
        !policy.permitsProject(query.projectId) ||
        query.workspaceStrategy.type !== "root"
      )
        return denied();
      const launch = hostEffect(client[ORCH.launchThread](query));
      if (!query.reuseExistingThread) return launch;
      if (!query.threadId) return denied();
      return verifyThread(query.threadId).pipe(
        Effect.filterOrElse(
          (projection) => projection.thread.projectId === query.projectId,
          denied,
        ),
        Effect.andThen(launch),
      );
    },
    [ORCH.dispatchCommand]: (command) => {
      if (!isConversationCommand(command)) return denied();
      if (command.type === "thread.create") {
        return policy.threadId === undefined && policy.permitsProject(command.projectId)
          ? hostEffect(client[ORCH.dispatchCommand](command))
          : denied();
      }
      if (command.type === "thread.fork") {
        return policy.threadId === undefined
          ? verifyThread(command.sourceThreadId).pipe(
              Effect.andThen(hostEffect(client[ORCH.dispatchCommand](command))),
            )
          : denied();
      }
      return "threadId" in command
        ? verifyThread(command.threadId).pipe(
            Effect.andThen(hostEffect(client[ORCH.dispatchCommand](command))),
          )
        : denied();
    },
    [WS.serverUpdateSettings]: (input) => {
      if (!policy.allowSettingsWrite) return denied();
      policy.trust.assertCanRunWorkspaceWrite("updateSettings");
      return hostEffect(client[WS.serverUpdateSettings](input));
    },
    [WS.serverUpsertKeybinding]: (input) => {
      if (!policy.allowSettingsWrite) return denied();
      policy.trust.assertCanRunWorkspaceWrite("upsertKeybinding");
      return hostEffect(client[WS.serverUpsertKeybinding](input));
    },
  });

  const protocol = RpcServer.Protocol.of({
    run: (handle) =>
      Effect.forever(Queue.take(input).pipe(Effect.flatMap((frame) => handle(0, frame)))),
    disconnects,
    send: (_id, frame) => Effect.sync(() => send(JSON.stringify(frame))),
    end: () => Effect.void,
    clientIds: Effect.succeed(new Set([0])),
    initialMessage: Effect.succeedNone,
    supportsAck: true,
    supportsTransferables: false,
    supportsSpanPropagation: false,
    supportsNotifications: false,
    codecFor: json.codecFor,
  });
  const serving = yield* RpcServer.make(settingsRpcs, { disableFatalDefects: true }).pipe(
    Effect.provide(Layer.merge(services, authorization)),
    Effect.provideService(RpcServer.Protocol, protocol),
    Effect.forkScoped,
  );

  return {
    receive(data: string): boolean {
      try {
        const frame = Option.getOrUndefined(decodeRpcFrame(JSON.parse(data)));
        if (!frame) return false;
        if (frame._tag === "Request") {
          return Queue.offerUnsafe(input, { ...frame, headers: [] });
        }
        return Queue.offerUnsafe(input, frame);
      } catch {
        return false;
      }
    },
    closed: Effect.raceFirst(session.closed, Fiber.join(serving)),
  };
});
