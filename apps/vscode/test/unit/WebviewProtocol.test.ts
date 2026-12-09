import {
  AuthOrchestrationOperateScope,
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
  AuthSourceControlWriteScope,
  authScopeResponse,
  clientRpcRequiredScopes,
  type AuthSessionState,
  CommandId,
  MessageId,
  NodeId,
  type OrchestrationV2Command,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  WS_METHODS,
} from "@t3tools/contracts";
import {
  DEFAULT_SERVER_SETTINGS,
  ServerSettings,
  resolveProjectProviderInstanceEnabled,
} from "@t3tools/contracts/settings";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { decodePanelMessage, decodeRpcFrame, externalHttpUrl } from "../../src/webview/protocol.ts";
import {
  isConversationCommand,
  isSupportedProviderMutation,
  panelScopes,
  panelSettingsScopes,
  PANEL_RPC_METHODS,
  PROVIDER_SETUP_RPC_METHODS,
  panelDescriptor,
  projectMutationScopes,
  publicSettings,
  reviewedProjectOverrides,
  scopeShellStream,
  SETTINGS_RPC_METHODS,
} from "../../src/webview/rpcPolicy.ts";

const encodeSettings = Schema.encodeSync(Schema.toCodecJson(ServerSettings));

describe("VS3 Code webview boundary", () => {
  it("recognizes transport correlation frames and drops attached headers", () => {
    const request = {
      _tag: "Request",
      id: "72",
      tag: "orchestration.subscribeThread",
      payload: { threadId: "thread-1" },
      headers: [["authorization", "webview-supplied"]],
    };
    expect(Option.getOrThrow(decodeRpcFrame(request))).toEqual({
      _tag: "Request",
      id: "72",
      tag: request.tag,
      payload: request.payload,
    });
    expect(Option.isSome(decodeRpcFrame({ _tag: "Interrupt", requestId: "72" }))).toBe(true);
    expect(Option.isNone(decodeRpcFrame({ _tag: "Eof" }))).toBe(true);
    expect(Option.isNone(decodePanelMessage({ type: "frame", id: -1, data: "{}" }))).toBe(true);
    expect(
      Option.isNone(decodePanelMessage({ type: "command", name: "workbench.action.reloadWindow" })),
    ).toBe(true);
    expect(Option.getOrThrow(decodePanelMessage({ type: "openSettings" }))).toEqual({
      type: "openSettings",
    });
    expect(
      Option.getOrThrow(decodePanelMessage({ type: "openSettings", section: "providers" })),
    ).toEqual({
      type: "openSettings",
      section: "providers",
    });
    expect(
      Option.getOrThrow(
        decodePanelMessage({ type: "openSplit", environmentId: "env-1", threadId: "t1" }),
      ),
    ).toEqual({
      type: "openSplit",
      environmentId: "env-1",
      threadId: "t1",
    });
  });

  it("permits scoped conversation actions and excludes checkpoint, terminal and provider administration", () => {
    const ids = { commandId: CommandId.make("cmd"), threadId: ThreadId.make("thread") };
    expect(
      isConversationCommand({ type: "thread.metadata.update", ...ids, title: "Renamed" }),
    ).toBe(true);
    expect(
      isConversationCommand({ type: "thread.metadata.update", ...ids, worktreePath: "/tmp/other" }),
    ).toBe(false);
    expect(isConversationCommand({ type: "thread.pin", ...ids })).toBe(true);
    expect(isConversationCommand({ type: "thread.unpin", ...ids })).toBe(true);
    const supported: readonly OrchestrationV2Command[] = [
      { type: "thread.snooze", ...ids, snoozedUntil: "2026-12-09T12:00:00Z" },
      { type: "thread.unsnooze", ...ids, reason: "user" },
      { type: "thread.settle", ...ids },
      { type: "thread.unsettle", ...ids, reason: "user" },
      { type: "thread.auto-settle.set", ...ids, enabled: false },
      { type: "thread.pin.reorder", ...ids, orderKey: "a0" },
      { type: "thread.active.reorder", ...ids, orderKey: "a0" },
      { type: "subagent.stop", ...ids, runId: RunId.make("run"), subagentId: NodeId.make("sub") },
    ];
    expect(supported.every(isConversationCommand)).toBe(true);
    expect(isConversationCommand({ type: "thread.delete", ...ids })).toBe(false);
    expect(
      isConversationCommand({
        type: "thread.fork",
        ...ids,
        sourceThreadId: ThreadId.make("source-thread"),
        createdBy: "user",
      } as never),
    ).toBe(true);
    expect(
      isConversationCommand({
        type: "thread.fork",
        ...ids,
        sourceThreadId: ThreadId.make("source-thread"),
        createdBy: "agent",
      } as never),
    ).toBe(false);
    expect(isConversationCommand({ type: "thread.delete", ...ids })).toBe(false);
    expect(isConversationCommand({ type: "checkpoint.rollback", ...ids } as never)).toBe(false);
    expect(PANEL_RPC_METHODS).toContain("vcs.switchRef");
    expect(PANEL_RPC_METHODS).toContain("vcs.listRefs");
    expect(PANEL_RPC_METHODS).toContain("vcs.refreshStatus");
    expect(PANEL_RPC_METHODS).toContain("subscribeVcsStatus");
    expect(PANEL_RPC_METHODS).toContain("subscribeWorktreeSetup");
    expect(PANEL_RPC_METHODS).toContain("orchestration.searchThreads");
    expect(PANEL_RPC_METHODS).toContain("orchestration.searchThread");
    expect(PANEL_RPC_METHODS).toContain("orchestration.searchThreadStream");
    expect(PANEL_RPC_METHODS).toContain("projects.searchEntries");
    expect(PANEL_RPC_METHODS).toContain("assets.createUrl");
    expect(PANEL_RPC_METHODS).toContain("assets.persistChatAttachments");
    expect(PANEL_RPC_METHODS).toContain("attachments.createUploadUrl");
    expect(PANEL_RPC_METHODS).toContain("attachments.delete");
    expect(PANEL_RPC_METHODS).not.toContain("projects.searchContents");
    expect(PANEL_RPC_METHODS).not.toContain("vcs.createRef");
    expect(PANEL_RPC_METHODS).not.toContain("vcs.createWorktree");
    expect(PANEL_RPC_METHODS).not.toContain("terminal.write");
    expect(PANEL_RPC_METHODS).not.toContain("server.updateSettings");
    expect(PANEL_RPC_METHODS).not.toContain("server.updateProvider");
    expect(PANEL_RPC_METHODS).not.toContain("server.getUsageSummary");
    expect(PANEL_RPC_METHODS).not.toContain("server.refreshUsageRates");
    expect(PANEL_RPC_METHODS).not.toContain("projects.mutate");
    expect(SETTINGS_RPC_METHODS).toContain("projects.mutate");
    expect(SETTINGS_RPC_METHODS).toContain("server.updateProvider");
    expect(clientRpcRequiredScopes("server.updateProvider", undefined)).toEqual([
      AuthProvidersManageScope,
    ]);
    for (const tag of PROVIDER_SETUP_RPC_METHODS) {
      expect(SETTINGS_RPC_METHODS).toContain(tag);
      expect(PANEL_RPC_METHODS).not.toContain(tag);
    }
    const providerCommandTags = [
      WS_METHODS.serverUpdateProvider,
      WS_METHODS.serverCheckSecretSource,
      WS_METHODS.providerAuthStart,
      WS_METHODS.providerAuthRespond,
      WS_METHODS.providerAuthComplete,
      WS_METHODS.providerAuthCancel,
      WS_METHODS.providerAuthLogout,
      WS_METHODS.providerAuthRemoveMethod,
      WS_METHODS.providerInstallStart,
      WS_METHODS.providerInstallCancel,
      WS_METHODS.providerInstallRemove,
      WS_METHODS.chatGptReconnectProfile,
      WS_METHODS.chatGptImportProfile,
      WS_METHODS.serverPrepareAcpRegistryAgent,
      WS_METHODS.serverUninstallAcpRegistryManagedBinary,
      WS_METHODS.serverAcceptAcpRegistryUrlAuth,
      WS_METHODS.serverImportAcpRegistrySession,
      WS_METHODS.serverDeleteAcpRegistrySession,
      WS_METHODS.serverSetAcpRegistryProvider,
      WS_METHODS.serverDisableAcpRegistryProvider,
      WS_METHODS.serverLogoutAcpRegistry,
    ];
    for (const tag of providerCommandTags) {
      expect(SETTINGS_RPC_METHODS).toContain(tag);
      expect(clientRpcRequiredScopes(tag, undefined).length).toBeGreaterThan(0);
    }
    expect(SETTINGS_RPC_METHODS).toContain("server.getUsageSummary");
    expect(SETTINGS_RPC_METHODS).toContain("server.refreshUsageRates");
    expect(PANEL_RPC_METHODS).not.toContain("server.upsertKeybinding");
  });

  it("projects exact authenticated permissions solely into the trusted local Settings surface", () => {
    const session = {
      authenticated: true,
      auth: {
        policy: "desktop-managed-local",
        bootstrapMethods: ["desktop-bootstrap"],
        sessionMethods: ["bearer-access-token"],
        sessionCookieName: "fixture",
        serverUpdateScope: "environment:maintain",
      },
      ...authScopeResponse([
        "orchestration:read",
        AuthSettingsWriteScope,
        AuthProvidersManageScope,
      ]),
    } satisfies AuthSessionState;
    expect(session.scopes).not.toContain(AuthProvidersManageScope);
    expect(panelScopes(session, true)).toEqual([
      "orchestration:read",
      AuthSettingsWriteScope,
      AuthProvidersManageScope,
    ]);
    expect(panelScopes(session, false)).toEqual(["orchestration:read"]);
    expect(
      panelScopes({ ...session, auth: { ...session.auth, policy: "remote-reachable" } }, true),
    ).toEqual(["orchestration:read"]);
    expect(panelScopes({ ...session, permissions: ["orchestration:read"] }, true)).toEqual([
      "orchestration:read",
    ]);
    expect(panelScopes({ ...session, authenticated: false }, true)).toEqual([]);
    // Checkout is offered only on a session the server already granted source-control writes.
    expect(
      panelScopes(
        {
          ...session,
          ...authScopeResponse(["orchestration:read", AuthSourceControlWriteScope]),
        },
        false,
      ),
    ).toEqual(["orchestration:read", AuthSourceControlWriteScope]);
    expect(panelScopes({ ...session, permissions: ["orchestration:read"] }, true)).not.toContain(
      AuthSourceControlWriteScope,
    );
  });

  it("validates provider mutations and denies settings patches outside the editor's responsibilities", () => {
    const mutation = {
      operation: "create",
      instanceId: ProviderInstanceId.make("antigravityFixture"),
      instance: {
        driver: ProviderDriverKind.make("antigravity"),
        config: { binaryPath: "/fixture/agy" },
      },
    } as const;
    expect(panelSettingsScopes({}, mutation)).toEqual([AuthProvidersManageScope]);
    expect(panelSettingsScopes({ setModelFavorites: [] }, mutation)).toEqual([
      AuthSettingsWriteScope,
      AuthProvidersManageScope,
    ]);
    expect(panelSettingsScopes({ enablePreviewTunnel: true }, undefined)).toBeNull();
    expect(panelSettingsScopes({ defaultTheme: "fixture-theme" }, undefined)).toBeNull();
    expect(panelSettingsScopes({ defaultAppearance: "light" }, undefined)).toBeNull();
    expect(panelSettingsScopes({ providerInstances: {} }, mutation)).toBeNull();
    expect(
      panelSettingsScopes(
        {
          projectSettingsOverrides: { [ProjectId.make("project-mine")]: { defaultAutoPull: true } },
        },
        undefined,
      ),
    ).toEqual([AuthSettingsWriteScope]);
    expect(isSupportedProviderMutation(mutation)).toBe(true);
    expect(
      isSupportedProviderMutation({
        ...mutation,
        instance: { ...mutation.instance, config: { binaryPath: 2 } },
      }),
    ).toBe(false);
    expect(
      isSupportedProviderMutation({
        ...mutation,
        instance: { ...mutation.instance, config: { secretReference: "hidden" } },
      }),
    ).toBe(false);

    const settings = publicSettings(
      {
        ...DEFAULT_SERVER_SETTINGS,
        defaultTheme: "fixture-theme",
        defaultThemeSetAt: "2026-12-08T00:00:00Z",
        defaultAppearance: "light",
        defaultAppearanceSetAt: "2026-12-08T00:00:00Z",
        providerInstances: {
          [mutation.instanceId]: {
            ...mutation.instance,
            config: {
              binaryPath: "/fixture/agy",
              apiKey: "fixture-secret",
              hiddenToken: "private-token",
            },
          },
        },
      },
      () => false,
      true,
    );
    expect(settings.providerInstances[mutation.instanceId]?.config).toMatchObject({
      binaryPath: "/fixture/agy",
      apiKey: "••••••",
    });
    expect(settings.defaultTheme).toBe(DEFAULT_SERVER_SETTINGS.defaultTheme);
    expect(settings.defaultThemeSetAt).toBe(DEFAULT_SERVER_SETTINGS.defaultThemeSetAt);
    expect(settings.defaultAppearance).toBe(DEFAULT_SERVER_SETTINGS.defaultAppearance);
    expect(settings.defaultAppearanceSetAt).toBe(DEFAULT_SERVER_SETTINGS.defaultAppearanceSetAt);
    const encoded = encodeSettings(settings);
    expect(JSON.stringify(encoded)).not.toMatch(/fixture-secret|private-token/);
  });

  it("keeps configured model instances eligible without forwarding provider credentials", () => {
    const replay = ProviderInstanceId.make("devReplay");
    const settings = publicSettings(
      {
        ...DEFAULT_SERVER_SETTINGS,
        providerInstances: {
          [replay]: {
            driver: ProviderDriverKind.make("acpRegistry"),
            enabled: true,
            displayName: "Replay (dev)",
            config: { commandPath: "/private/path", apiToken: "fixture-credential" },
          },
        },
      },
      () => false,
    );
    expect(resolveProjectProviderInstanceEnabled(settings, null, replay)).toBe(true);
    expect(settings.providerInstances[replay]?.config).toBeUndefined();
    expect(JSON.stringify(settings)).not.toContain("fixture-credential");
  });

  it.each([
    "javascript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "vbscript:msgbox(1)",
    "file:///tmp/workspace",
    "command:workbench.action.closeWindow",
    "vscode:file/tmp/workspace",
    "https://user:token@example.invalid",
  ])("blocks a link outside the external HTTP boundary (%s)", (url) =>
    expect(externalHttpUrl(url)).toBeNull(),
  );

  it("allows clean external http/https URLs", () => {
    expect(externalHttpUrl("https://github.com/KubasForever/vs3-code")?.href).toBe(
      "https://github.com/KubasForever/vs3-code",
    );
  });

  it("permits approval responses, interrupts, model/effort selection, and runtime mode updates while blocking agent-authored or worktree commands", () => {
    const ids = { commandId: CommandId.make("cmd"), threadId: ThreadId.make("thread") };
    expect(
      isConversationCommand({
        type: "thread.model-selection.set",
        ...ids,
        modelSelection: {
          provider: "codex",
          model: "gpt-5.4",
          options: { reasoningEffort: "high" },
        } as never,
      }),
    ).toBe(true);
    expect(
      isConversationCommand({
        type: "runtime-request.respond",
        ...ids,
        requestId: RuntimeRequestId.make("req-1"),
        decision: "accept",
      }),
    ).toBe(true);
    expect(
      isConversationCommand({
        type: "run.interrupt",
        ...ids,
        runId: RunId.make("run-1"),
      }),
    ).toBe(true);
    expect(
      isConversationCommand({
        type: "thread.runtime-mode.set",
        ...ids,
        runtimeMode: "approval-required",
      }),
    ).toBe(true);
    expect(
      isConversationCommand({
        type: "message.dispatch",
        ...ids,
        message: {
          messageId: MessageId.make("msg-1"),
          role: "user",
          text: "hi",
          attachments: [],
        },
        dispatchMode: { type: "start_immediately" },
        createdBy: "agent",
      } as never),
    ).toBe(false);
    expect(
      isConversationCommand({
        type: "thread.create",
        ...ids,
        projectId: ProjectId.make("proj-1"),
        title: "New",
        modelSelection: { provider: "acpRegistry", model: "devReplay:multi-turn" } as never,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: "/tmp/escape",
        createdBy: "user",
        creationSource: "web",
      } as never),
    ).toBe(false);
  });

  it("isolates shell stream snapshots and updates by associated project and pinned thread", () => {
    const allowedProject = ProjectId.make("proj-allowed");
    const forbiddenProject = ProjectId.make("proj-forbidden");
    const pinnedThread = ThreadId.make("thread-pinned");
    const siblingThread = ThreadId.make("thread-sibling");
    const foreignThread = ThreadId.make("thread-foreign");

    const filter = scopeShellStream((id) => id === allowedProject, pinnedThread);
    const snapshot = filter({
      kind: "snapshot",
      snapshot: {
        schemaVersion: 2,
        snapshotSequence: 10,
        projects: [
          { id: allowedProject, title: "Allowed" } as never,
          { id: forbiddenProject, title: "Forbidden" } as never,
        ],
        threads: [
          { id: pinnedThread, projectId: allowedProject, title: "Pinned" } as never,
          { id: siblingThread, projectId: allowedProject, title: "Sibling" } as never,
          { id: foreignThread, projectId: forbiddenProject, title: "Foreign" } as never,
        ],
        archivedThreads: [],
      },
    });
    expect(snapshot.kind).toBe("snapshot");
    if (snapshot.kind === "snapshot") {
      expect(snapshot.snapshot.projects.map((p) => p.id)).toEqual([allowedProject]);
      expect(snapshot.snapshot.threads.map((t) => t.id)).toEqual([pinnedThread]);
    }

    const blockedPatch = filter({
      kind: "thread.patched",
      sequence: 11,
      threadId: siblingThread,
      patch: { title: "Hijacked" },
    } as never);
    expect(blockedPatch).toEqual({ kind: "cursor", sequence: 11 });

    const allowedPatch = filter({
      kind: "thread.patched",
      sequence: 12,
      threadId: pinnedThread,
      patch: { title: "Updated" },
    } as never);
    expect(allowedPatch.kind).toBe("thread.patched");
  });

  it("reviews project overrides against open projects and keeps unreviewed keys as stored", () => {
    const mine = ProjectId.make("project-mine");
    const other = ProjectId.make("project-other");
    const instanceId = ProviderInstanceId.make("antigravityFixture");
    const settings = {
      projectSettingsOverrides: {
        [mine]: {
          defaultAutoPull: true,
          providerInstances: { [instanceId]: { enabled: false } },
          mcpServers: { fixture: { enabled: true } },
        },
      },
    };
    const onlyMine = (id: ProjectId) => id === mine;

    // The entry replaces the keys this window reviews; everything else survives whole.
    expect(
      reviewedProjectOverrides(
        { [mine]: { sidebarAutoSettleAfterDays: 3, enableAgentBrowserAccess: true } },
        settings,
        onlyMine,
      ),
    ).toEqual({
      [mine]: {
        providerInstances: { [instanceId]: { enabled: false } },
        mcpServers: { fixture: { enabled: true } },
        sidebarAutoSettleAfterDays: 3,
      },
    });
    // Deleting the last reviewed key inherits again, unless unreviewed keys remain.
    expect(reviewedProjectOverrides({ [mine]: {} }, settings, onlyMine)).toEqual({
      [mine]: {
        providerInstances: { [instanceId]: { enabled: false } },
        mcpServers: { fixture: { enabled: true } },
      },
    });
    expect(
      reviewedProjectOverrides({ [mine]: {} }, { projectSettingsOverrides: {} }, onlyMine),
    ).toEqual({ [mine]: null });
    expect(reviewedProjectOverrides({ [mine]: null }, settings, onlyMine)).toEqual({
      [mine]: {
        providerInstances: { [instanceId]: { enabled: false } },
        mcpServers: { fixture: { enabled: true } },
      },
    });

    // Cross-project writes and entries that do not decode are refused outright.
    expect(
      reviewedProjectOverrides({ [other]: { defaultAutoPull: true } }, settings, onlyMine),
    ).toBeNull();
    expect(
      reviewedProjectOverrides(
        { [mine]: { sidebarAutoSettleAfterDays: "three" } } as never,
        settings,
        onlyMine,
      ),
    ).toBeNull();
    expect(
      reviewedProjectOverrides(
        { [mine]: { branchNamingMode: "unlisted" } } as never,
        settings,
        onlyMine,
      ),
    ).toBeNull();
  });

  it("permits project edits for open projects and blocks creating, relocating and foreign projects", () => {
    const mine = ProjectId.make("project-mine");
    const other = ProjectId.make("project-other");
    const permitsProject = (id: ProjectId) => id === mine;
    const permitsPath = (path: string) => path.startsWith("/workspace/");
    const commandId = CommandId.make("cmd-project");
    const rename = {
      type: "project.update",
      commandId,
      projectId: mine,
      title: "Renamed",
    } as const;
    const scopes = (mutation: Parameters<typeof projectMutationScopes>[0]) =>
      projectMutationScopes(mutation, permitsProject, permitsPath);

    expect(scopes(rename)).toEqual([AuthOrchestrationOperateScope]);
    expect(scopes({ ...rename, scripts: [] })).toEqual([
      AuthOrchestrationOperateScope,
      AuthSettingsWriteScope,
    ]);
    expect(
      scopes({
        ...rename,
        trackedFolders: [{ path: "/workspace/vendor", name: "vendor" }],
      }),
    ).toEqual([AuthOrchestrationOperateScope]);
    expect(scopes({ type: "project.delete", commandId, projectId: mine })).toBeNull();
    expect(scopes({ ...rename, faviconPath: "/outside/icon.svg" })).toBeNull();
    expect(scopes({ ...rename, faviconPath: null })).toEqual([AuthOrchestrationOperateScope]);

    expect(scopes({ ...rename, projectId: other })).toBeNull();
    expect(scopes({ ...rename, workspaceRoot: "/elsewhere" })).toBeNull();
    expect(scopes({ ...rename, trackedFolders: [{ path: "/etc", name: "etc" }] })).toBeNull();
    expect(scopes({ ...rename, untrackFolders: ["/etc/passwd"] })).toBeNull();
    expect(
      scopes({
        type: "project.create",
        commandId,
        projectId: mine,
        title: "New",
        workspaceRoot: "/workspace/new",
      }),
    ).toBeNull();
  });

  it("projects only reviewed override fields for open projects", () => {
    const mine = ProjectId.make("project-mine");
    const other = ProjectId.make("project-other");
    const settings = publicSettings(
      {
        ...DEFAULT_SERVER_SETTINGS,
        projectSettingsOverrides: {
          [mine]: {
            defaultAutoPull: true,
            branchNamePrefix: "vs3/",
            mcpServers: { fixture: { enabled: true } },
            speechProjectCustomWords: [{ term: "hidden-fixture", aliases: [] }],
          },
          [other]: { defaultAutoPull: false },
        },
      },
      (id) => id === mine,
    );
    expect(settings.projectSettingsOverrides[mine]).toEqual({
      defaultAutoPull: true,
      branchNamePrefix: "vs3/",
    });
    expect(settings.projectSettingsOverrides[other]).toBeUndefined();
  });

  it("sets wsAckWindow to 1 in panelDescriptor for postMessage flow control", () => {
    const descriptor = panelDescriptor({
      environmentId: "env-1",
      capabilities: { wsAckWindow: 64 },
    } as never);
    expect(descriptor.capabilities.wsAckWindow).toBe(1);
  });
});
