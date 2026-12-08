import {
  AuthProvidersManageScope,
  type AuthSessionState,
  type AuthEnvironmentScope,
  type ProviderInstanceConfig,
  type ProviderInstanceMutation,
  ORCHESTRATION_V2_WS_METHODS as ORCH,
  WS_METHODS as WS,
  type OrchestrationV2Command,
  type OrchestrationV2ShellStreamItem,
  ProjectId,
  PROVIDER_DISPLAY_NAMES,
  type ExecutionEnvironmentDescriptor,
  type ThreadId,
} from "@t3tools/contracts";
import {
  AntigravitySettings,
  DEFAULT_SERVER_SETTINGS,
  type ServerSettingsPatch,
  requiredScopesForServerSettingsPatch,
  resolveProviderInstanceEnabled,
  type ServerSettings,
} from "@t3tools/contracts/settings";
import * as Schema from "effect/Schema";

export const PANEL_RPC_METHODS = [
  WS.serverProbe,
  WS.serverGetConfig,
  WS.subscribeServerConfig,
  WS.subscribeServerLifecycle,
  WS.serverRefreshProviders,
  WS.subscribeVcsBranch,
  WS.vcsRefreshBranch,
  WS.subscribeVcsStatus,
  WS.vcsRefreshStatus,
  WS.vcsListRefs,
  WS.subscribeWorktreeSetup,
  ORCH.subscribeShell,
  ORCH.subscribeThread,
  ORCH.getThreadProjection,
  ORCH.getTurnItem,
  ORCH.subscribeCommandOutput,
  ORCH.launchThread,
  ORCH.dispatchCommand,
] as const;

export const PANEL_SCOPES = ["orchestration:read", "orchestration:operate"] as const;

export const PROVIDER_SETUP_RPC_METHODS = [
  WS.providerAuthSubscribe,
  WS.providerAuthStart,
  WS.providerAuthCancel,
  WS.providerAuthLogout,
  WS.providerAuthRespond,
  WS.providerInstallSubscribe,
  WS.providerInstallStart,
  WS.providerInstallCancel,
  WS.providerInstallRemove,
] as const;

export const SETTINGS_RPC_METHODS = [
  ...PANEL_RPC_METHODS,
  WS.serverUpdateSettings,
  WS.serverUpsertKeybinding,
  ...PROVIDER_SETUP_RPC_METHODS,
] as const;

export function panelScopes(
  session: AuthSessionState | null,
  trustedLocalSettings: boolean,
): readonly AuthEnvironmentScope[] {
  if (!session?.authenticated) return [];
  const allowed: readonly AuthEnvironmentScope[] = [
    ...PANEL_SCOPES,
    ...(trustedLocalSettings && session.auth.policy === "desktop-managed-local"
      ? (["settings:write", AuthProvidersManageScope] as const)
      : []),
  ];
  return allowed.filter(
    (scope) => (session.permissions ?? session.scopes)?.includes(scope) === true,
  );
}

const SETTINGS_KEYS = new Set([
  "backgroundActivity",
  "defaultModelSelection",
  "fallbackModelSelection",
  "defaultRuntimeMode",
  "defaultThreadEnvMode",
  "textGenerationModelSelection",
  "threadTitleInstructions",
  "responseStreamingMode",
  "snoozePresets",
  "autoResumeLimitedThreads",
  "snoozeLimitedThreads",
  "sidebarAutoSettleOnMerge",
  "sidebarAutoSettleAfterDays",
  "sidebarAutoSettleKeepPullRequests",
  "favorites",
  "providerModelPreferences",
  "setModelFavorites",
  "setModelsHidden",
  "setProviderModelOrder",
  "migrateModelPreferences",
  "compactIdleThreads",
  "idleCompaction",
  "worktreesDirectory",
  "newWorktreesStartFromOrigin",
  "worktreeSubmodules",
  "branchNamingMode",
  "branchNamePrefix",
  "branchNameInstructions",
  "storageCleanup",
  "worktreeCleanup",
  "sourceControlWritingStyle",
  "pullRequestMergeMethod",
  "removeAgentCreditsOnMerge",
  "defaultAutoPull",
  "reviewGuidesEnabled",
  "reviewGuideModelSelection",
  "reviewGuideInstructions",
  "sourceControlWriterModelSelection",
  "enableProviderUpdateChecks",
  "continueThreadsAfterServerUpdate",
  "keepAwakeWhileAgentsWork",
]);

export function panelSettingsScopes(
  patch: ServerSettingsPatch,
  mutation: ProviderInstanceMutation | undefined,
): readonly AuthEnvironmentScope[] | null {
  const keys = Object.keys(patch);
  if (!keys.every((key) => SETTINGS_KEYS.has(key))) return null;
  if (mutation === undefined) return requiredScopesForServerSettingsPatch(patch);
  if (keys.length === 0) return [AuthProvidersManageScope];
  return [...requiredScopesForServerSettingsPatch(patch), AuthProvidersManageScope];
}

const decodeAntigravityConfig = Schema.decodeUnknownOption(AntigravitySettings);

export function isSupportedProviderMutation(mutation: ProviderInstanceMutation): boolean {
  if (mutation.operation === "remove") return true;
  const { config, driver, environment } = mutation.instance;
  return (
    Object.hasOwn(PROVIDER_DISPLAY_NAMES, driver) &&
    environment === undefined &&
    (config === undefined ||
      (driver === "antigravity" &&
        decodeAntigravityConfig(config, { onExcessProperty: "error" })._tag === "Some" &&
        (!Object.hasOwn(config as object, "apiKey") ||
          typeof (config as { apiKey?: unknown }).apiKey === "string")))
  );
}

function publicProviderInstance(instance: ProviderInstanceConfig, settingsEditor: boolean) {
  const antigravity =
    settingsEditor && instance.driver === "antigravity"
      ? decodeAntigravityConfig(instance.config ?? {})
      : null;
  return {
    driver: instance.driver,
    displayName: instance.displayName,
    enabled: resolveProviderInstanceEnabled(instance),
    ...(settingsEditor && instance.accentColor !== undefined
      ? { accentColor: instance.accentColor }
      : {}),
    ...(settingsEditor && instance.usageAccess !== undefined
      ? { usageAccess: instance.usageAccess }
      : {}),
    ...(antigravity?._tag === "Some"
      ? {
          config: {
            authMethod: antigravity.value.authMethod,
            binaryPath: antigravity.value.binaryPath,
            gcpProject: antigravity.value.gcpProject,
            gcpLocation: antigravity.value.gcpLocation,
            customModels: antigravity.value.customModels,
            ...(antigravity.value.apiKey ? { apiKey: "••••••" } : {}),
          },
        }
      : {}),
  };
}

export function isConversationCommand(command: OrchestrationV2Command): boolean {
  switch (command.type) {
    case "thread.create":
      return (
        command.worktreePath === null &&
        command.initialMessage === undefined &&
        command.linkOrigin === undefined &&
        command.delegatedFrom === undefined &&
        command.workflowRun === undefined &&
        command.importedNativeThread === undefined &&
        command.createdBy !== "agent"
      );
    case "thread.metadata.update":
      return command.worktreePath === undefined && command.branch === undefined;
    case "thread.fork":
      return command.createdBy !== "agent";
    case "message.dispatch":
      return (
        command.createdBy !== "agent" &&
        command.senderThreadId === undefined &&
        command.linkedSender === undefined &&
        command.scheduledTaskId === undefined &&
        command.delegatedCompletion === undefined &&
        command.guestMessageId === undefined &&
        command.sourcePlanRef === undefined &&
        command.notification === undefined &&
        (command.dispatchMode.type !== "defer_start" ||
          command.dispatchMode.workspaceStrategy === undefined ||
          command.dispatchMode.workspaceStrategy.type === "root" ||
          command.dispatchMode.workspaceStrategy.type === "worktree")
      );
    case "thread.archive":
    case "thread.unarchive":
    case "thread.pin":
    case "thread.unpin":
    case "thread.runtime-mode.set":
    case "thread.interaction-mode.set":
    case "thread.model-selection.set":
    case "thread.visit":
    case "thread.mark-unread":
    case "thread.stop":
    case "run.interrupt":
    case "queued-run.cancel":
    case "runtime-request.respond":
    case "thread.user-input.dismiss":
      return true;
    default:
      return false;
  }
}

export function scopeShellStream(
  permitsProject: (projectId: ProjectId) => boolean,
  pinnedThread: ThreadId | undefined,
) {
  const visibleThreads = new Set<ThreadId>();
  const visibleProjects = new Set<ProjectId>();
  const permitsThread = (thread: { readonly id: ThreadId; readonly projectId: ProjectId }) =>
    permitsProject(thread.projectId) && (pinnedThread === undefined || pinnedThread === thread.id);

  return (item: OrchestrationV2ShellStreamItem): OrchestrationV2ShellStreamItem => {
    switch (item.kind) {
      case "snapshot": {
        const threads = item.snapshot.threads.filter(permitsThread);
        const archivedThreads = item.snapshot.archivedThreads.filter(permitsThread);
        const projects = item.snapshot.projects.filter((project) => permitsProject(project.id));
        visibleThreads.clear();
        visibleProjects.clear();
        for (const thread of [...threads, ...archivedThreads]) visibleThreads.add(thread.id);
        for (const project of projects) visibleProjects.add(project.id);
        return {
          kind: "snapshot",
          snapshot: {
            schemaVersion: item.snapshot.schemaVersion,
            snapshotSequence: item.snapshot.snapshotSequence,
            projects,
            threads,
            archivedThreads,
          },
        };
      }
      case "project.updated":
        if (permitsProject(item.project.id)) {
          visibleProjects.add(item.project.id);
          return item;
        }
        break;
      case "project.removed":
        if (visibleProjects.delete(item.projectId)) return item;
        break;
      case "thread.updated":
        if (permitsThread(item.thread)) {
          visibleThreads.add(item.thread.id);
          return item;
        }
        break;
      case "thread.removed":
        if (visibleThreads.delete(item.threadId)) return item;
        break;
      case "thread.patched":
        if (visibleThreads.has(item.threadId)) return item;
        break;
      default:
        return item;
    }
    return { kind: "cursor", sequence: item.sequence };
  };
}

export function publicSettings(
  settings: ServerSettings,
  permitsProject: (id: ProjectId) => boolean,
  settingsEditor = false,
): ServerSettings {
  return {
    ...DEFAULT_SERVER_SETTINGS,
    defaultModelSelection: settings.defaultModelSelection,
    fallbackModelSelection: settings.fallbackModelSelection,
    defaultRuntimeMode: settings.defaultRuntimeMode,
    ...(settings.defaultThreadEnvMode === undefined
      ? {}
      : { defaultThreadEnvMode: settings.defaultThreadEnvMode }),
    backgroundActivity: settings.backgroundActivity,
    compactIdleThreads: settings.compactIdleThreads,
    ...(settings.idleCompaction === undefined ? {} : { idleCompaction: settings.idleCompaction }),
    favorites: settings.favorites,
    providerModelPreferences: settings.providerModelPreferences,
    textGenerationModelSelection: settings.textGenerationModelSelection,
    threadTitleInstructions: settings.threadTitleInstructions,
    responseStreamingMode: settings.responseStreamingMode,
    snoozePresets: settings.snoozePresets,
    autoResumeLimitedThreads: settings.autoResumeLimitedThreads,
    snoozeLimitedThreads: settings.snoozeLimitedThreads,
    sidebarAutoSettleOnMerge: settings.sidebarAutoSettleOnMerge,
    sidebarAutoSettleAfterDays: settings.sidebarAutoSettleAfterDays,
    sidebarAutoSettleKeepPullRequests: settings.sidebarAutoSettleKeepPullRequests,
    worktreesDirectory: settings.worktreesDirectory,
    newWorktreesStartFromOrigin: settings.newWorktreesStartFromOrigin,
    ...(settings.worktreeSubmodules === undefined
      ? {}
      : { worktreeSubmodules: settings.worktreeSubmodules }),
    branchNamingMode: settings.branchNamingMode,
    branchNamePrefix: settings.branchNamePrefix,
    branchNameInstructions: settings.branchNameInstructions,
    storageCleanup: settings.storageCleanup,
    ...(settings.worktreeCleanup === undefined
      ? {}
      : { worktreeCleanup: settings.worktreeCleanup }),
    sourceControlWritingStyle: settings.sourceControlWritingStyle,
    pullRequestMergeMethod: settings.pullRequestMergeMethod,
    removeAgentCreditsOnMerge: settings.removeAgentCreditsOnMerge,
    defaultAutoPull: settings.defaultAutoPull,
    reviewGuidesEnabled: settings.reviewGuidesEnabled,
    reviewGuideModelSelection: settings.reviewGuideModelSelection,
    reviewGuideInstructions: settings.reviewGuideInstructions,
    sourceControlWriterModelSelection: settings.sourceControlWriterModelSelection,
    enableProviderUpdateChecks: settings.enableProviderUpdateChecks,
    continueThreadsAfterServerUpdate: settings.continueThreadsAfterServerUpdate,
    keepAwakeWhileAgentsWork: settings.keepAwakeWhileAgentsWork,
    providerInstances: Object.fromEntries(
      Object.entries(settings.providerInstances).map(([id, instance]) => [
        id,
        publicProviderInstance(instance, settingsEditor),
      ]),
    ),
    projectSettingsOverrides: Object.fromEntries(
      Object.entries(settings.projectSettingsOverrides)
        .filter(([id]) => permitsProject(ProjectId.make(id)))
        .map(([id, override]) => [
          id,
          {
            ...(override.defaultModelSelection === undefined
              ? {}
              : { defaultModelSelection: override.defaultModelSelection }),
            ...(override.providerInstances === undefined
              ? {}
              : { providerInstances: override.providerInstances }),
          },
        ]),
    ),
  };
}

export function panelDescriptor(
  environment: ExecutionEnvironmentDescriptor,
): ExecutionEnvironmentDescriptor {
  // postMessage uses Effect's single-chunk acknowledgement, separate from the server socket.
  return {
    ...environment,
    capabilities: {
      ...environment.capabilities,
      wsAckWindow: 1,
      projectProviderInstanceOverrides: false,
      secretSourceCheck: false,
    },
  };
}
