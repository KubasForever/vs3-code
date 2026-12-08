import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { CommandId, MessageId, ProviderInstanceId, WS_METHODS } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import { afterEach, describe, expect, it } from "@effect/vitest";

import {
  InMemorySecretStorage,
  SecretStorageAdapter,
} from "../../src/auth/SecretStorageAdapter.ts";
import { OutputLogger } from "../../src/diagnostics/OutputLogger.ts";
import { SecretRedactor } from "../../src/diagnostics/Redactor.ts";
import { VsCodeClientRuntime } from "../../src/runtime/VsCodeClientRuntime.ts";
import { TrustGuard } from "../../src/security/TrustGuard.ts";
import { ServerManager } from "../../src/server/ServerManager.ts";

const REPO_ROOT = NodePath.resolve(import.meta.dirname, "../../../..");
const SERVER_ENTRY = NodePath.join(REPO_ROOT, "apps/server/dist/bin.mjs");
const REPLAY_AGENT_SCRIPT = NodePath.join(REPO_ROOT, "apps/server/scripts/dev-replay-agent.ts");

const tempDirs: Array<string> = [];

function makeTempDir(prefix: string): string {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function git(cwd: string, args: ReadonlyArray<string>): string {
  return NodeChildProcess.execFileSync("git", ["-C", cwd, ...args], {
    encoding: "utf8",
  }).trim();
}

function createNoopOutputChannel() {
  return {
    appendLine: () => undefined,
    show: () => undefined,
    dispose: () => undefined,
  };
}

function writeRecordingAgentWrapper(logPath: string): string {
  const wrapperDir = makeTempDir("vs3-handoff-agent-");
  const wrapperPath = NodePath.join(wrapperDir, "recording-replay-agent.mjs");
  NodeFS.writeFileSync(
    wrapperPath,
    [
      'import { spawn } from "node:child_process";',
      'import { appendFileSync } from "node:fs";',
      'import { createInterface } from "node:readline";',
      `const logPath = ${JSON.stringify(logPath)};`,
      `const child = spawn(process.execPath, [${JSON.stringify(REPLAY_AGENT_SCRIPT)}], { stdio: ["pipe", "pipe", "inherit"] });`,
      "const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });",
      'rl.on("line", (line) => {',
      "  try {",
      "    const msg = JSON.parse(line);",
      '    if (msg?.method === "session/prompt") {',
      '      appendFileSync(logPath, line + "\\n");',
      "    }",
      "  } catch {}",
      '  child.stdin.write(line + "\\n");',
      "});",
      'rl.on("close", () => child.stdin.end());',
      "child.stdout.pipe(process.stdout);",
      'child.on("exit", (code) => process.exit(code ?? 0));',
    ].join("\n"),
    "utf8",
  );
  return wrapperPath;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      NodeFS.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("VS3 Code Context Handoff integration (real server + runtime)", () => {
  it.live(
    "preserves history, instructions, worktree identity, metadata, reload state, and active/unavailable guards across bidirectional provider switching",
    () =>
      Effect.gen(function* () {
        const stateDir = makeTempDir("vs3-handoff-state-");
        const repoDir = makeTempDir("vs3-handoff-repo-");
        const wtDir = makeTempDir("vs3-handoff-wt-");
        NodeFS.rmSync(wtDir, { recursive: true, force: true });

        NodeChildProcess.execFileSync("git", ["init", "-q", repoDir]);
        git(repoDir, ["config", "user.name", "VS3 Handoff Test"]);
        git(repoDir, ["config", "user.email", "handoff@example.invalid"]);
        NodeFS.writeFileSync(NodePath.join(repoDir, "README.md"), "handoff baseline\n", "utf8");
        git(repoDir, ["add", "README.md"]);
        git(repoDir, ["commit", "-q", "-m", "init"]);
        git(repoDir, ["worktree", "add", "-q", "-b", "wt-handoff", wtDir]);

        const providerALog = NodePath.join(makeTempDir("vs3-handoff-loga-"), "prompts.jsonl");
        const providerBLog = NodePath.join(makeTempDir("vs3-handoff-logb-"), "prompts.jsonl");
        const agentA = writeRecordingAgentWrapper(providerALog);
        const agentB = writeRecordingAgentWrapper(providerBLog);

        const redactor = new SecretRedactor();
        const logger = new OutputLogger(createNoopOutputChannel(), redactor);
        const secrets = new SecretStorageAdapter(new InMemorySecretStorage(), redactor);
        const trust = new TrustGuard({
          isTrusted: true,
          workspaceFolders: [{ name: "repo", scheme: "file", fsPath: repoDir }],
          onDidGrantWorkspaceTrust: () => ({ dispose: () => undefined }),
        });

        const serverManager = new ServerManager(
          {
            stateDir,
            serverEntryPath: SERVER_ENTRY,
            multiWindowMode: "isolated",
            nodeDiscovery: { configuredPath: process.execPath },
          },
          secrets,
          logger,
        );

        const runtime = new VsCodeClientRuntime(secrets, redactor, trust, logger);
        yield* Effect.promise(() => runtime.initialize());

        const providerAId = ProviderInstanceId.make("handoffSourceA");
        const providerBId = ProviderInstanceId.make("handoffTargetB");
        const missingProviderId = ProviderInstanceId.make("missingProvider");

        try {
          const info = yield* Effect.promise(() => serverManager.start());
          yield* Effect.promise(() => runtime.connect(info));
          const envId = runtime.activeEnvironmentId!;
          const session = yield* runtime.webviewSession(envId);

          const registerInstance = (
            instanceId: ProviderInstanceId,
            displayName: string,
            path: string,
          ) =>
            session.client[WS_METHODS.serverUpdateSettings]({
              patch: {},
              providerInstanceMutation: {
                operation: "upsert",
                instanceId,
                instance: {
                  driver: "acpRegistry" as never,
                  enabled: true,
                  displayName,
                  config: {
                    source: "local",
                    commandPath: process.execPath,
                    commandArgs: [path],
                  },
                },
              },
            });

          yield* registerInstance(providerAId, "Fixture Source A", agentA);
          yield* registerInstance(providerBId, "Fixture Target B", agentB);

          yield* Effect.promise(() =>
            expect
              .poll(
                async () => {
                  const cfg = await runtime.getServerConfig();
                  const a = cfg.providers.some(
                    (p) => p.instanceId === providerAId && p.status === "ready",
                  );
                  const b = cfg.providers.some(
                    (p) => p.instanceId === providerBId && p.status === "ready",
                  );
                  return a && b;
                },
                { timeout: 20_000, interval: 100 },
              )
              .toBe(true),
          );

          const projectId = yield* Effect.promise(() =>
            runtime.createProject(repoDir, "VS3 Context Handoff Repo"),
          );

          // Turn 1 on Provider A in worktree wtDir.
          const modelA = { instanceId: providerAId, model: "multi-turn" };
          const launched = yield* session.client["orchestration.launchThread"]({
            commandId: CommandId.make("cmd-handoff-launch"),
            projectId,
            title: "Bidirectional Context Handoff Thread",
            modelSelection: modelA as never,
            runtimeMode: "full-access",
            interactionMode: "default",
            workspaceStrategy: { type: "existing_worktree", worktreePath: wtDir },
            creationSource: "web",
            initialMessage: {
              messageId: MessageId.make("msg-turn-1"),
              text: "Instruction Alpha: preserve token X-42 across provider switches.",
              attachments: [],
            },
          });
          const threadId = launched.threadId;

          yield* Effect.promise(() =>
            expect
              .poll(
                async () => {
                  const proj = await runtime.getThreadProjection(threadId);
                  return proj.runs.some((r) => r.ordinal === 1 && r.status === "completed");
                },
                { timeout: 20_000, interval: 100 },
              )
              .toBe(true),
          );
          const afterTurn1 = yield* Effect.promise(() => runtime.getThreadProjection(threadId));
          expect(afterTurn1.thread.projectId).toBe(projectId);
          expect(afterTurn1.thread.worktreePath).toBe(wtDir);
          expect(afterTurn1.thread.modelSelection?.instanceId).toBe(providerAId);
          expect(afterTurn1.messages.filter((m) => m.role === "user")).toHaveLength(1);

          // Unavailable target provider must fail cleanly without mutating thread messages.
          const missingResult = yield* session.client["orchestration.dispatchCommand"]({
            type: "message.dispatch",
            commandId: CommandId.make("cmd-handoff-missing"),
            threadId,
            messageId: MessageId.make("msg-missing"),
            text: "Should fail on missing provider",
            attachments: [],
            modelSelection: {
              instanceId: missingProviderId,
              model: "multi-turn",
            } as never,
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          }).pipe(Effect.result);
          expect(Result.isFailure(missingResult)).toBe(true);

          // Switch Provider A -> Provider B in the same conversation.
          const modelB = { instanceId: providerBId, model: "multi-turn" };
          yield* session.client["orchestration.dispatchCommand"]({
            type: "message.dispatch",
            commandId: CommandId.make("cmd-handoff-a-to-b"),
            threadId,
            messageId: MessageId.make("msg-turn-2"),
            text: "Continue in Provider B with X-42.",
            attachments: [],
            modelSelection: modelB as never,
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });

          yield* Effect.promise(() =>
            expect
              .poll(
                async () => {
                  const proj = await runtime.getThreadProjection(threadId);
                  return proj.runs.some((r) => r.ordinal === 2 && r.status === "completed");
                },
                { timeout: 20_000, interval: 100 },
              )
              .toBe(true),
          );
          const afterTurn2 = yield* Effect.promise(() => runtime.getThreadProjection(threadId));
          expect(afterTurn2.thread.projectId).toBe(projectId);
          expect(afterTurn2.thread.worktreePath).toBe(wtDir);
          expect(afterTurn2.thread.modelSelection?.instanceId).toBe(providerBId);
          expect(afterTurn2.messages.filter((m) => m.role === "user")).toHaveLength(2);
          expect(afterTurn2.messages.filter((m) => m.role === "assistant")).toHaveLength(2);
          expect(
            afterTurn2.contextHandoffs.some(
              (h) => h.targetRunId !== null && h.strategy === "full_thread_summary",
            ),
          ).toBe(true);

          const providerBPrompts = NodeFS.readFileSync(providerBLog, "utf8");
          expect(providerBPrompts).toContain("Instruction Alpha: preserve token X-42");
          expect(providerBPrompts).toContain("Continue in Provider B with X-42.");

          // Switch back Provider B -> Provider A in the same conversation.
          yield* session.client["orchestration.dispatchCommand"]({
            type: "message.dispatch",
            commandId: CommandId.make("cmd-handoff-b-to-a"),
            threadId,
            messageId: MessageId.make("msg-turn-3"),
            text: "Back to Provider A.",
            attachments: [],
            modelSelection: modelA as never,
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });

          yield* Effect.promise(() =>
            expect
              .poll(
                async () => {
                  const proj = await runtime.getThreadProjection(threadId);
                  return proj.runs.some((r) => r.ordinal === 3 && r.status === "completed");
                },
                { timeout: 20_000, interval: 100 },
              )
              .toBe(true),
          );
          const afterTurn3 = yield* Effect.promise(() => runtime.getThreadProjection(threadId));
          expect(afterTurn3.thread.modelSelection?.instanceId).toBe(providerAId);
          expect(afterTurn3.messages.filter((m) => m.role === "user")).toHaveLength(3);
          expect(afterTurn3.messages.filter((m) => m.role === "assistant")).toHaveLength(3);
          expect(NodeFS.readFileSync(providerALog, "utf8")).toContain(
            "Continue in Provider B with X-42.",
          );

          // Active-turn guard: start an approval turn on Provider A, then queue a switch while running.
          yield* session.client["orchestration.dispatchCommand"]({
            type: "thread.runtime-mode.set",
            commandId: CommandId.make("cmd-set-approval-mode"),
            threadId,
            runtimeMode: "approval-required",
          });
          yield* session.client["orchestration.dispatchCommand"]({
            type: "message.dispatch",
            commandId: CommandId.make("cmd-start-approval"),
            threadId,
            messageId: MessageId.make("msg-turn-4"),
            text: "Pause for approval.",
            attachments: [],
            modelSelection: { instanceId: providerAId, model: "approval" } as never,
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });
          yield* Effect.promise(() =>
            expect
              .poll(
                async () => {
                  const proj = await runtime.getThreadProjection(threadId);
                  return proj.runtimeRequests.some((r) => r.status === "pending");
                },
                { timeout: 20_000, interval: 100 },
              )
              .toBe(true),
          );
          const pendingReq = (yield* Effect.promise(() =>
            runtime.getThreadProjection(threadId),
          )).runtimeRequests.find((r) => r.status === "pending")!;

          yield* session.client["orchestration.dispatchCommand"]({
            type: "message.dispatch",
            commandId: CommandId.make("cmd-busy-switch"),
            threadId,
            messageId: MessageId.make("msg-busy"),
            text: "Switch while busy",
            attachments: [],
            modelSelection: modelB as never,
            dispatchMode: { type: "queue_after_active" },
            createdBy: "user",
            creationSource: "web",
          });
          const duringBusy = yield* Effect.promise(() => runtime.getThreadProjection(threadId));
          expect(duringBusy.runs.some((r) => r.ordinal === 4 && r.status === "running")).toBe(true);
          expect(duringBusy.runs.some((r) => r.status === "queued")).toBe(true);

          yield* Effect.promise(() =>
            runtime.respondToRuntimeRequest({
              threadId,
              requestId: pendingReq.id,
              decision: "accept",
            }),
          );
          yield* Effect.promise(() =>
            expect
              .poll(
                async () => {
                  const proj = await runtime.getThreadProjection(threadId);
                  return proj.runs.some((r) => r.ordinal === 5 && r.status === "completed");
                },
                { timeout: 20_000, interval: 100 },
              )
              .toBe(true),
          );

          // Reload persistence check: restart server + reconnect runtime and verify preserved projection.
          const restartedInfo = yield* Effect.promise(() => serverManager.restart());
          yield* Effect.promise(() => runtime.connect(restartedInfo));
          yield* Effect.promise(() =>
            expect
              .poll(
                async () => {
                  const proj = await runtime.getThreadProjection(threadId).catch(() => null);
                  return proj !== null;
                },
                { timeout: 20_000, interval: 100 },
              )
              .toBe(true),
          );
          const reloaded = yield* Effect.promise(() => runtime.getThreadProjection(threadId));
          expect(reloaded.thread.projectId).toBe(projectId);
          expect(reloaded.thread.worktreePath).toBe(wtDir);
          expect(reloaded.thread.modelSelection?.instanceId).toBe(providerBId);
          expect(reloaded.messages.filter((m) => m.role === "user")).toHaveLength(5);
          expect(reloaded.contextHandoffs.length).toBeGreaterThanOrEqual(2);
        } finally {
          yield* Effect.promise(() => runtime.dispose().catch(() => undefined));
          yield* Effect.promise(() => serverManager.dispose().catch(() => undefined));
        }
      }),
  );
});
