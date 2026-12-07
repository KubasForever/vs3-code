import {
  ORCHESTRATION_V2_WS_METHODS as ORCH,
  WS_METHODS as WS,
  type OrchestrationV2Command,
  type OrchestrationV2ShellStreamItem,
  ProjectId,
  type ExecutionEnvironmentDescriptor,
  type ThreadId,
} from "@t3tools/contracts";
import {
  DEFAULT_SERVER_SETTINGS,
  resolveProviderInstanceEnabled,
  type ServerSettings,
} from "@t3tools/contracts/settings";

export const PANEL_RPC_METHODS = [
  WS.serverProbe,
  WS.serverGetConfig,
  WS.subscribeServerConfig,
  WS.subscribeServerLifecycle,
  WS.serverRefreshProviders,
  ORCH.subscribeShell,
  ORCH.subscribeThread,
  ORCH.getThreadProjection,
  ORCH.getTurnItem,
  ORCH.subscribeCommandOutput,
  ORCH.launchThread,
  ORCH.dispatchCommand,
] as const;

export const PANEL_SCOPES = ["orchestration:read", "orchestration:operate"] as const;

export const SETTINGS_RPC_METHODS = [
  ...PANEL_RPC_METHODS,
  WS.serverUpdateSettings,
  WS.serverUpsertKeybinding,
] as const;

export const SETTINGS_SCOPES = [...PANEL_SCOPES, "settings:write"] as const;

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
          command.dispatchMode.workspaceStrategy.type === "root")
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
): ServerSettings {
  return {
    ...DEFAULT_SERVER_SETTINGS,
    defaultModelSelection: settings.defaultModelSelection,
    providerInstances: Object.fromEntries(
      Object.entries(settings.providerInstances).map(([id, instance]) => [
        id,
        {
          driver: instance.driver,
          displayName: instance.displayName,
          enabled: resolveProviderInstanceEnabled(instance),
        },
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
  return { ...environment, capabilities: { ...environment.capabilities, wsAckWindow: 1 } };
}
