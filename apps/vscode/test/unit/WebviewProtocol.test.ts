import {
  CommandId,
  MessageId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  RuntimeRequestId,
  ThreadId,
} from "@t3tools/contracts";
import {
  DEFAULT_SERVER_SETTINGS,
  resolveProjectProviderInstanceEnabled,
} from "@t3tools/contracts/settings";
import * as Option from "effect/Option";
import { describe, expect, it } from "vite-plus/test";

import { decodePanelMessage, decodeRpcFrame, externalHttpUrl } from "../../src/webview/protocol.ts";
import {
  isConversationCommand,
  PANEL_RPC_METHODS,
  panelDescriptor,
  publicSettings,
  scopeShellStream,
} from "../../src/webview/rpcPolicy.ts";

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
    expect(PANEL_RPC_METHODS).not.toContain("terminal.write");
    expect(PANEL_RPC_METHODS).not.toContain("server.updateSettings");
    expect(PANEL_RPC_METHODS).not.toContain("server.upsertKeybinding");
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

  it("sets wsAckWindow to 1 in panelDescriptor for postMessage flow control", () => {
    const descriptor = panelDescriptor({
      environmentId: "env-1",
      capabilities: { wsAckWindow: 64 },
    } as never);
    expect(descriptor.capabilities.wsAckWindow).toBe(1);
  });
});
