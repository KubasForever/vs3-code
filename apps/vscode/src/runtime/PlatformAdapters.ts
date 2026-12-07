import {
  ConnectionTransientError,
  Connectivity,
  ProfileStore,
  Wakeups,
  type ConnectionProfile,
  type ConnectionRegistration,
  type ConnectionTarget,
  type NetworkStatus,
  type PersistedConnectionTarget,
  type PlatformConnectionRegistration,
} from "@t3tools/client-runtime/connection";
import {
  ClientCapabilities,
  Persistence,
  PlatformConnectionSource,
} from "@t3tools/client-runtime/platform";
import { ManagedRelay } from "@t3tools/client-runtime/relay";
import {
  type EnvironmentId,
  type OrchestrationV2ShellSnapshot,
  type OrchestrationV2ThreadDetailSnapshot,
  type ServerConfig,
  type ThreadId,
  type VcsListRefsResult,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

export interface PlatformAdapterHandles {
  readonly registrationsRef: SubscriptionRef.SubscriptionRef<
    ReadonlyArray<PlatformConnectionRegistration>
  >;
  readonly networkStatusRef: SubscriptionRef.SubscriptionRef<NetworkStatus>;
}

export function makeInMemoryPlatformLayers(handles: PlatformAdapterHandles) {
  const registrations = new Map<EnvironmentId, ConnectionRegistration>();
  const routes = new Map<EnvironmentId, ReadonlyArray<PersistedConnectionTarget>>();
  const disabled = new Set<EnvironmentId>();
  const removed = new Set<EnvironmentId>();
  const pinned = new Set<EnvironmentId>();
  const profiles = new Map<string, ConnectionProfile>();
  const serverConfigs = new Map<EnvironmentId, ServerConfig>();
  const shells = new Map<EnvironmentId, OrchestrationV2ShellSnapshot>();
  const threads = new Map<string, OrchestrationV2ThreadDetailSnapshot>();
  const vcsRefs = new Map<string, VcsListRefsResult>();

  const targetStoreLayer = Layer.succeed(Persistence.ConnectionTargetStore, {
    list: Effect.sync((): ReadonlyArray<ConnectionTarget> =>
      Array.from(registrations.values()).map((r) => r.target),
    ),
    listDisabled: Effect.sync(() => Array.from(disabled)),
    listRemoved: Effect.sync(() => Array.from(removed)),
    listPinned: Effect.sync(() => Array.from(pinned)),
  });

  const registrationStoreLayer = Layer.succeed(Persistence.ConnectionRegistrationStore, {
    register: (registration, nextRoutes) =>
      Effect.sync(() => {
        const envId = registration.target.environmentId;
        registrations.set(envId, registration);
        routes.set(envId, nextRoutes);
        removed.delete(envId);
      }),
    setRoutes: (environmentId, nextRoutes) =>
      Effect.sync(() => {
        routes.set(environmentId, nextRoutes);
      }),
    remove: (environmentId, options) =>
      Effect.sync(() => {
        registrations.delete(environmentId);
        routes.delete(environmentId);
        disabled.delete(environmentId);
        if (!options?.preservePin) {
          pinned.delete(environmentId);
        }
        removed.add(environmentId);
      }),
    setEnabled: (environmentId, enabled) =>
      Effect.sync(() => {
        if (enabled) {
          disabled.delete(environmentId);
        } else {
          disabled.add(environmentId);
        }
      }),
    forgetRemoved: Effect.sync(() => {
      removed.clear();
    }),
    setPinned: (environmentId, isPinned) =>
      Effect.sync(() => {
        if (isPinned) {
          pinned.add(environmentId);
        } else {
          pinned.delete(environmentId);
        }
      }),
  });

  const cacheStoreLayer = Layer.succeed(Persistence.EnvironmentCacheStore, {
    loadShell: (environmentId) =>
      Effect.sync(() => Option.fromNullishOr(shells.get(environmentId))),
    saveShell: (environmentId, snapshot) =>
      Effect.sync(() => {
        shells.set(environmentId, snapshot);
      }),
    loadThread: (environmentId, threadId) =>
      Effect.sync(() => Option.fromNullishOr(threads.get(`${environmentId}:${threadId}`))),
    saveThread: (environmentId, snapshot) =>
      Effect.sync(() => {
        threads.set(`${environmentId}:${snapshot.projection.thread.id}`, snapshot);
      }),
    removeThread: (environmentId: EnvironmentId, threadId: ThreadId) =>
      Effect.sync(() => {
        threads.delete(`${environmentId}:${threadId}`);
      }),
    loadServerConfig: (environmentId) =>
      Effect.sync(() => Option.fromNullishOr(serverConfigs.get(environmentId))),
    saveServerConfig: (environmentId, config) =>
      Effect.sync(() => {
        serverConfigs.set(environmentId, config);
      }),
    loadVcsRefs: (environmentId, cwd) =>
      Effect.sync(() => Option.fromNullishOr(vcsRefs.get(`${environmentId}:${cwd}`))),
    saveVcsRefs: (environmentId, cwd, refs) =>
      Effect.sync(() => {
        vcsRefs.set(`${environmentId}:${cwd}`, refs);
      }),
    removeVcsRefs: (environmentId, cwd) =>
      Effect.sync(() => {
        vcsRefs.delete(`${environmentId}:${cwd}`);
      }),
    clearVcsRefs: (environmentId) =>
      Effect.sync(() => {
        for (const key of vcsRefs.keys()) {
          if (key.startsWith(`${environmentId}:`)) {
            vcsRefs.delete(key);
          }
        }
      }),
    clear: (environmentId) =>
      Effect.sync(() => {
        shells.delete(environmentId);
        serverConfigs.delete(environmentId);
        for (const key of threads.keys()) {
          if (key.startsWith(`${environmentId}:`)) {
            threads.delete(key);
          }
        }
        for (const key of vcsRefs.keys()) {
          if (key.startsWith(`${environmentId}:`)) {
            vcsRefs.delete(key);
          }
        }
      }),
  });

  const profileStoreLayer = Layer.succeed(ProfileStore.ConnectionProfileStore, {
    get: (connectionId) => Effect.sync(() => Option.fromNullishOr(profiles.get(connectionId))),
    put: (profile) =>
      Effect.sync(() => {
        profiles.set(profile.connectionId, profile);
      }),
    remove: (connectionId) =>
      Effect.sync(() => {
        profiles.delete(connectionId);
      }),
  });

  const connectivityLayer = Connectivity.layer({
    status: SubscriptionRef.get(handles.networkStatusRef),
    changes: SubscriptionRef.changes(handles.networkStatusRef),
  });

  const wakeupsLayer = Wakeups.layer({
    changes: Stream.empty,
  });

  const platformSourceLayer = Layer.succeed(PlatformConnectionSource.PlatformConnectionSource, {
    registrations: SubscriptionRef.changes(handles.registrationsRef),
  });

  // Proven in M1 discovery: ClientSurface is analytics-only (zero privilege or entitlement impact).
  // Using "cli" avoids misattributing VS Code sessions to T3 Code Desktop while keeping zero upstream diffs.
  const clientPresentationLayer = Layer.succeed(ClientCapabilities.ClientPresentation, {
    metadata: {
      surface: "cli",
      deviceType: "desktop",
      label: "VS3 Code",
    },
  });

  const primaryAuthLayer = Layer.succeed(ClientCapabilities.PrimaryEnvironmentAuth, {
    bearerToken: Effect.succeedNone,
  });

  const cloudSessionLayer = Layer.succeed(ClientCapabilities.CloudSession, {
    identity: Effect.succeedNone,
    clerkToken: Effect.fail(
      new ConnectionTransientError({
        reason: "relay-unavailable",
        detail: "Cloud session is not enabled in VS3 Code M1.",
      }),
    ),
  });

  const relayDeviceIdentityLayer = Layer.succeed(ClientCapabilities.RelayDeviceIdentity, {
    deviceId: Effect.succeedNone,
  });

  const sshGatewayLayer = Layer.succeed(ClientCapabilities.SshEnvironmentGateway, {
    provision: () =>
      Effect.fail(
        new ConnectionTransientError({
          reason: "endpoint-unavailable",
          detail: "SSH gateway is outside VS3 Code M1 scope.",
        }),
      ),
    prepare: () =>
      Effect.fail(
        new ConnectionTransientError({
          reason: "endpoint-unavailable",
          detail: "SSH gateway is outside VS3 Code M1 scope.",
        }),
      ),
    disconnect: () => Effect.void,
  });

  const disabledRelayDpopLayer = Layer.succeed(ManagedRelay.ManagedRelayDpopSigner, {
    thumbprint: Effect.fail(
      new ManagedRelay.ManagedRelayDpopKeyLoadError({
        keyStore: "indexed-db",
        cause: new Error("Managed relay DPoP is disabled in VS3 Code M1."),
      }),
    ),
    createProof: (input) =>
      Effect.fail(
        new ManagedRelay.ManagedRelayDpopProofCreationError({
          method: input.method,
          url: input.url,
          cause: new Error("Managed relay DPoP is disabled in VS3 Code M1."),
        }),
      ),
  });

  const disabledRelayClientLayer = ManagedRelay.layer({
    relayUrl: "http://relay.invalid",
    clientId: "t3-web",
  }).pipe(Layer.provideMerge(disabledRelayDpopLayer));

  return Layer.mergeAll(
    targetStoreLayer,
    registrationStoreLayer,
    cacheStoreLayer,
    profileStoreLayer,
    connectivityLayer,
    wakeupsLayer,
    platformSourceLayer,
    clientPresentationLayer,
    primaryAuthLayer,
    cloudSessionLayer,
    relayDeviceIdentityLayer,
    sshGatewayLayer,
    disabledRelayClientLayer,
  );
}
