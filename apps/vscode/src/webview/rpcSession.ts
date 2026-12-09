import {
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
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
  type ServerSettingsPatch,
  type ServerConfigStreamEvent,
  type ThreadId,
  type ProviderInstanceId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Result from "effect/Result";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Rpc, RpcClientError, RpcGroup, RpcServer } from "effect/rpc";
import type * as RpcMessage from "effect/rpc/RpcMessage";
import { json } from "effect/rpc/RpcSerialization";

import { resolveAuthorizedWorkspacePath } from "../ide/WorkspacePathGuard.ts";
import type { VsCodeClientRuntime } from "../runtime/VsCodeClientRuntime.ts";
import type { TrustGuard } from "../security/TrustGuard.ts";
import {
  PANEL_RPC_METHODS,
  PROVIDER_SETUP_RPC_METHODS,
  SETTINGS_RPC_METHODS,
  isSupportedProviderMutation,
  panelScopes,
  panelSettingsScopes,
  projectMutationScopes,
  isConversationCommand,
  panelDescriptor,
  publicSettings,
  reviewedProjectOverrides,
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

function publicConfig(
  config: ServerConfig,
  policy: PanelPolicy,
  settingsEditor: boolean,
): ServerConfig {
  return {
    ...config,
    environment: panelDescriptor(config.environment),
    settings: publicSettings(config.settings, policy.permitsProject, settingsEditor),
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
  readonly associatedProjectIds: () => ReadonlySet<ProjectId>;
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

  const settingsConnection = () =>
    policy.allowSettingsWrite === true && policy.trust.classify().kind === "trusted-local";
  const scopes = () =>
    panelScopes(runtime.managedSession(policy.environmentId), settingsConnection());
  const permitsModelPreferences = (patch: ServerSettingsPatch) => {
    const keys = Object.keys(patch);
    const auth = runtime.managedSession(policy.environmentId);
    return (
      auth?.auth.policy === "desktop-managed-local" &&
      policy.trust.classify().kind === "trusted-local" &&
      (auth.permissions ?? auth.scopes)?.includes(AuthSettingsWriteScope) === true &&
      keys.length > 0 &&
      keys.every((key) => key === "setModelFavorites" || key === "migrateModelPreferences")
    );
  };
  const canManageProviders = () => scopes().includes(AuthProvidersManageScope);
  const readSettings = () => client[WS.serverGetSettings]({}).pipe(Effect.catch(() => denied()));
  const verifyProviderInstance = (instanceId: ProviderInstanceId | undefined, driver?: string) =>
    hostEffect(client[WS.serverGetConfig]({})).pipe(
      Effect.catch(() => denied()),
      Effect.filterOrElse(
        (config) =>
          config.providers.some(
            (provider) =>
              (instanceId === undefined || provider.instanceId === instanceId) &&
              (driver === undefined || provider.driver === driver),
          ),
        denied,
      ),
    );

  const authorization = Layer.succeed(RpcScopeAuthorization)((effect, { rpc, payload }) =>
    Effect.suspend(() => {
      try {
        policy.trust.assertCanStartManagedServer();
        policy.trust.assertCanInvokeRpc(rpc._tag, payload);
        if (runtime.activeEnvironmentId !== policy.environmentId) return denied();
        if (
          rpc._tag !== WS.serverUpdateSettings &&
          !PANEL_RPC_METHODS.some((tag) => tag === rpc._tag) &&
          !settingsConnection()
        )
          return denied();
        const allowed = scopes();
        const required = PROVIDER_SETUP_RPC_METHODS.some((tag) => tag === rpc._tag)
          ? [AuthProvidersManageScope]
          : clientRpcRequiredScopes(rpc._tag, payload);
        return required.every((scope) => allowed.includes(scope)) ? effect : denied();
      } catch {
        return denied();
      }
    }),
  );

  const services = settingsRpcs.toLayer({
    [WS.serverProbe]: (query) => hostEffect(client[WS.serverProbe](query)),
    [WS.serverGetConfig]: (query) =>
      hostEffect(client[WS.serverGetConfig](query)).pipe(
        Effect.map((config) => publicConfig(config, policy, canManageProviders())),
      ),
    [WS.subscribeServerConfig]: () =>
      hostStream(session.subscribeServerConfig({})).pipe(
        Stream.filterMap((event): Result.Result<ServerConfigStreamEvent, void> => {
          switch (event.type) {
            case "snapshot":
              return Result.succeed({
                ...event,
                config: publicConfig(event.config, policy, canManageProviders()),
              });
            case "settingsUpdated":
              return event.payload.settings === undefined
                ? Result.failVoid
                : Result.succeed({
                    ...event,
                    payload: {
                      ...event.payload,
                      settings: publicSettings(
                        event.payload.settings,
                        policy.permitsProject,
                        canManageProviders(),
                      ),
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
    [WS.subscribeVcsBranch]: (input) =>
      policy.permitsWorkspacePath(input.cwd)
        ? hostStream(client[WS.subscribeVcsBranch](input))
        : Stream.fromEffect(denied()),
    [WS.vcsRefreshBranch]: (input) =>
      policy.permitsWorkspacePath(input.cwd)
        ? hostEffect(client[WS.vcsRefreshBranch](input))
        : denied(),
    [WS.subscribeVcsStatus]: (input) =>
      policy.permitsWorkspacePath(input.cwd)
        ? hostStream(client[WS.subscribeVcsStatus](input))
        : Stream.fromEffect(denied()),
    [WS.vcsRefreshStatus]: (input) =>
      policy.permitsWorkspacePath(input.cwd)
        ? hostEffect(client[WS.vcsRefreshStatus](input))
        : denied(),
    [WS.vcsListRefs]: (input) =>
      policy.permitsWorkspacePath(input.cwd) ? hostEffect(client[WS.vcsListRefs](input)) : denied(),
    [WS.vcsSwitchRef]: (input) =>
      policy.permitsWorkspacePath(input.cwd)
        ? hostEffect(client[WS.vcsSwitchRef](input))
        : denied(),
    [WS.subscribeWorktreeSetup]: (input) =>
      Stream.fromEffect(verifyThread(input.threadId)).pipe(
        Stream.flatMap(() => hostStream(client[WS.subscribeWorktreeSetup](input))),
      ),
    [WS.projectsSearchEntries]: (query) =>
      policy.threadId === undefined && policy.permitsWorkspacePath(query.cwd)
        ? hostEffect(client[WS.projectsSearchEntries](query)).pipe(
            Effect.map(({ entries, truncated }) => ({
              entries: entries.filter(
                (entry) => resolveAuthorizedWorkspacePath(entry.path, [query.cwd])?.exists === true,
              ),
              truncated,
            })),
          )
        : denied(),
    [WS.attachmentsCreateUploadUrl]: (input) =>
      hostEffect(client[WS.attachmentsCreateUploadUrl](input)),
    [WS.attachmentsDelete]: (input) => hostEffect(client[WS.attachmentsDelete](input)),
    [WS.assetsPersistChatAttachments]: (input) =>
      verifyThread(input.threadId).pipe(
        Effect.andThen(hostEffect(client[WS.assetsPersistChatAttachments](input))),
      ),
    [WS.assetsCreateUrl]: (input) => {
      const resource = input.resource;
      if (resource._tag === "attachment" || resource._tag === "tool-output-image") {
        return hostEffect(client[WS.assetsCreateUrl](input));
      }
      if (
        (resource._tag === "draft-workspace-file" || resource._tag === "project-favicon") &&
        policy.permitsWorkspacePath(resource.cwd)
      ) {
        return hostEffect(client[WS.assetsCreateUrl](input));
      }
      return denied();
    },
    [WS.serverRefreshProviders]: ({
      instanceId,
      cwd,
      fresh,
      limitsOnly,
      machineCatalog,
      refreshModels,
      modelCatalogOnly,
      workspaceSnapshotsOnDemand,
      providerCatalogsOnDemand,
      usageLimitsCommand,
    }) =>
      cwd !== undefined && !policy.permitsWorkspacePath(cwd)
        ? denied()
        : hostEffect(
            client[WS.serverRefreshProviders]({
              instanceId,
              cwd,
              fresh,
              limitsOnly,
              machineCatalog,
              ...(canManageProviders() ? { refreshModels } : {}),
              modelCatalogOnly,
              workspaceSnapshotsOnDemand,
              providerCatalogsOnDemand,
              usageLimitsCommand,
            }),
          ),
    [WS.serverGetUsageSummary]: (input) =>
      canManageProviders() ? hostEffect(client[WS.serverGetUsageSummary](input)) : denied(),
    [WS.serverRefreshUsageRates]: (input) =>
      canManageProviders() ? hostEffect(client[WS.serverRefreshUsageRates](input)) : denied(),
    [ORCH.subscribeShell]: ({ requestCompletionMarker }) =>
      hostStream(
        client[ORCH.subscribeShell](
          requestCompletionMarker === undefined ? {} : { requestCompletionMarker },
        ),
      ).pipe(
        Stream.map(
          scopeShellStream(policy.permitsProject, policy.threadId, policy.permitsWorkspacePath),
        ),
      ),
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
    [ORCH.searchThread]: (query) =>
      verifyThread(query.threadId).pipe(
        Effect.andThen(hostEffect(client[ORCH.searchThread](query))),
      ),
    [ORCH.searchThreadStream]: (query) =>
      Stream.unwrap(
        verifyThread(query.threadId).pipe(
          Effect.as(hostStream(client[ORCH.searchThreadStream](query))),
        ),
      ),
    [ORCH.searchThreads]: (query) => {
      if (policy.threadId !== undefined) return denied();
      const projectIds = [...(query.projectIds ?? policy.associatedProjectIds())].filter(
        policy.permitsProject,
      );
      if (projectIds.length === 0) return Effect.succeed({ matches: [] });
      return hostEffect(client[ORCH.searchThreads]({ ...query, projectIds })).pipe(
        Effect.map(({ matches, threads, snapshotSequence }) => ({
          matches: matches.filter((match) => policy.permitsProject(match.projectId)),
          ...(threads === undefined
            ? {}
            : { threads: threads.filter((thread) => policy.permitsProject(thread.projectId)) }),
          ...(snapshotSequence === undefined ? {} : { snapshotSequence }),
        })),
      );
    },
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
        (query.workspaceStrategy.type !== "root" && query.workspaceStrategy.type !== "worktree")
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
    [WS.serverUpdateSettings]: Effect.fn("VS3Code.updateSettings")(function* ({
      patch,
      providerInstanceMutation: mutation,
    }: Rpc.Payload<Extract<SettingsRpc, { _tag: typeof WS.serverUpdateSettings }>>) {
      const required = panelSettingsScopes(patch, mutation);
      const allowed = scopes();
      if (
        required === null ||
        (!required.every((scope) => allowed.includes(scope)) &&
          !(mutation === undefined && permitsModelPreferences(patch))) ||
        (mutation !== undefined && !isSupportedProviderMutation(mutation))
      )
        return yield* denied();

      const settings =
        mutation?.operation === "upsert" || patch.projectSettingsOverrides !== undefined
          ? yield* readSettings()
          : undefined;
      let nextPatch = patch;
      if (patch.projectSettingsOverrides !== undefined) {
        const reviewed = reviewedProjectOverrides(
          patch.projectSettingsOverrides,
          settings!,
          policy.permitsProject,
        );
        if (reviewed === null) return yield* denied();
        nextPatch = { ...patch, projectSettingsOverrides: reviewed };
        const reviewedScopes = panelSettingsScopes(nextPatch, mutation);
        if (reviewedScopes === null || !reviewedScopes.every((scope) => allowed.includes(scope))) {
          return yield* denied();
        }
      }

      let next = mutation;
      if (mutation?.operation === "upsert") {
        const current = settings!.providerInstances[mutation.instanceId];
        if (current !== undefined && current.driver !== mutation.instance.driver)
          return yield* denied();
        // These values are deliberately absent from the Settings webview's projection.
        const environment = current?.environment;
        // The server preserves redacted secret fields, but references in the environment cannot
        // safely be round-tripped through the VS3 bridge. Require use of the original host here.
        if (environment?.length) return yield* denied();
        if (mutation.instance.driver !== "antigravity" && current?.config !== undefined) {
          next = { ...mutation, instance: { ...mutation.instance, config: current.config } };
        }
      }
      const updated = yield* hostEffect(
        client[WS.serverUpdateSettings]({
          patch: nextPatch,
          ...(next === undefined ? {} : { providerInstanceMutation: next }),
        }),
      );
      return publicSettings(updated, policy.permitsProject, canManageProviders());
    }),
    [WS.projectsEnsureScratch]: () => denied(),
    [WS.projectsMutate]: (mutation) => {
      const required = projectMutationScopes(
        mutation,
        policy.permitsProject,
        policy.permitsWorkspacePath,
      );
      const allowed = scopes();
      if (required === null || !required.every((scope) => allowed.includes(scope))) return denied();
      return hostEffect(client[WS.projectsMutate](mutation));
    },
    [WS.providerAuthSubscribe]: (query) =>
      Stream.unwrap(
        verifyProviderInstance(query.instanceId).pipe(
          Effect.as(hostStream(client[WS.providerAuthSubscribe](query))),
        ),
      ),
    [WS.providerAuthStart]: ({ instanceId, methodId }) =>
      verifyProviderInstance(instanceId).pipe(
        Effect.andThen(
          hostEffect(
            client[WS.providerAuthStart]({
              instanceId,
              ...(methodId === undefined ? {} : { methodId }),
              callbackMode: "server",
            }),
          ),
        ),
      ),
    [WS.providerAuthRespond]: (query) =>
      query.response.type === "terminal"
        ? denied()
        : verifyProviderInstance(query.instanceId).pipe(
            Effect.andThen(hostEffect(client[WS.providerAuthRespond](query))),
          ),
    [WS.providerAuthComplete]: (query) =>
      verifyProviderInstance(query.instanceId).pipe(
        Effect.andThen(hostEffect(client[WS.providerAuthComplete](query))),
      ),
    [WS.providerAuthCancel]: (query) =>
      verifyProviderInstance(query.instanceId).pipe(
        Effect.andThen(hostEffect(client[WS.providerAuthCancel](query))),
      ),
    [WS.providerAuthLogout]: (query) =>
      verifyProviderInstance(query.instanceId).pipe(
        Effect.andThen(hostEffect(client[WS.providerAuthLogout](query))),
      ),
    [WS.providerAuthRemoveMethod]: (query) =>
      verifyProviderInstance(query.instanceId).pipe(
        Effect.andThen(hostEffect(client[WS.providerAuthRemoveMethod](query))),
      ),
    [WS.providerInstallSubscribe]: (query) =>
      Stream.unwrap(
        verifyProviderInstance(query.instanceId).pipe(
          Effect.as(hostStream(client[WS.providerInstallSubscribe](query))),
        ),
      ),
    [WS.providerInstallStart]: (query) =>
      verifyProviderInstance(query.instanceId).pipe(
        Effect.andThen(hostEffect(client[WS.providerInstallStart](query))),
      ),
    [WS.providerInstallCancel]: (query) =>
      verifyProviderInstance(query.instanceId).pipe(
        Effect.andThen(hostEffect(client[WS.providerInstallCancel](query))),
      ),
    [WS.providerInstallRemove]: (query) =>
      verifyProviderInstance(query.instanceId).pipe(
        Effect.andThen(hostEffect(client[WS.providerInstallRemove](query))),
      ),
    [WS.chatGptReconnectProfile]: (query) =>
      verifyProviderInstance(query.instanceId, "codex").pipe(
        Effect.andThen(hostEffect(client[WS.chatGptReconnectProfile](query))),
      ),
    [WS.chatGptImportProfile]: (query) =>
      verifyProviderInstance(query.instanceId, "codex").pipe(
        Effect.andThen(hostEffect(client[WS.chatGptImportProfile](query))),
      ),
    [WS.chatGptHandoffSubscribe]: (query) => hostStream(client[WS.chatGptHandoffSubscribe](query)),
    [WS.serverCheckSecretSource]: (query) => hostEffect(client[WS.serverCheckSecretSource](query)),
    [WS.serverSearchAcpRegistry]: (query) => hostEffect(client[WS.serverSearchAcpRegistry](query)),
    [WS.serverPrepareAcpRegistryAgent]: (query) =>
      hostEffect(client[WS.serverPrepareAcpRegistryAgent](query)),
    [WS.serverUninstallAcpRegistryManagedBinary]: (query) =>
      hostEffect(client[WS.serverUninstallAcpRegistryManagedBinary](query)),
    [WS.serverAcceptAcpRegistryUrlAuth]: (query) =>
      verifyProviderInstance(query.instanceId).pipe(
        Effect.andThen(hostEffect(client[WS.serverAcceptAcpRegistryUrlAuth](query))),
      ),
    [WS.serverListAcpRegistrySessions]: (query) =>
      policy.permitsProject(query.projectId)
        ? verifyProviderInstance(query.instanceId).pipe(
            Effect.andThen(hostEffect(client[WS.serverListAcpRegistrySessions](query))),
          )
        : denied(),
    [WS.serverImportAcpRegistrySession]: (query) =>
      policy.permitsProject(query.projectId)
        ? verifyProviderInstance(query.instanceId).pipe(
            Effect.andThen(hostEffect(client[WS.serverImportAcpRegistrySession](query))),
          )
        : denied(),
    [WS.serverDeleteAcpRegistrySession]: (query) =>
      policy.permitsProject(query.projectId)
        ? verifyProviderInstance(query.instanceId).pipe(
            Effect.andThen(hostEffect(client[WS.serverDeleteAcpRegistrySession](query))),
          )
        : denied(),
    [WS.serverListAcpRegistryProviders]: (query) =>
      policy.permitsProject(query.projectId)
        ? verifyProviderInstance(query.instanceId).pipe(
            Effect.andThen(hostEffect(client[WS.serverListAcpRegistryProviders](query))),
          )
        : denied(),
    [WS.serverSetAcpRegistryProvider]: (query) =>
      verifyProviderInstance(query.instanceId).pipe(
        Effect.andThen(hostEffect(client[WS.serverSetAcpRegistryProvider](query))),
      ),
    [WS.serverDisableAcpRegistryProvider]: (query) =>
      verifyProviderInstance(query.instanceId).pipe(
        Effect.andThen(hostEffect(client[WS.serverDisableAcpRegistryProvider](query))),
      ),
    [WS.serverLogoutAcpRegistry]: (query) =>
      verifyProviderInstance(query.instanceId).pipe(
        Effect.andThen(hostEffect(client[WS.serverLogoutAcpRegistry](query))),
      ),
    [WS.serverUpdateProvider]: (input) =>
      verifyProviderInstance(input.instanceId, input.provider).pipe(
        Effect.andThen(hostEffect(client[WS.serverUpdateProvider](input))),
      ),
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
