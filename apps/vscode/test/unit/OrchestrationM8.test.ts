import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import {
  AuthFilesystemReadScope,
  AuthOrchestrationOperateScope,
  EnvironmentId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ThreadId,
  type ServerProvider,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { runEfficiencyBenchmark } from "../../src/orchestration/EfficiencyBenchmark.ts";
import {
  buildRoleContextHandoff,
  evaluateModelQuota,
  selectModelForRole,
} from "../../src/orchestration/ModelRouter.ts";
import {
  DEFAULT_EXECUTION_BUDGET,
  extractBudgetConstraint,
  validateWorkflowPlan,
  type WorkflowPlan,
} from "../../src/orchestration/OrchestrationContracts.ts";
import {
  detectWorkspaceCapabilities,
  discoverVerificationCommand,
  isAllowlistedDeterministicCommand,
  isReadOnlyTask,
  parseStructuredDeterministicCommand,
  WorkflowEngine,
} from "../../src/orchestration/WorkflowEngine.ts";
import { reconcileInterruptedPlan, WorkflowStore } from "../../src/orchestration/WorkflowStore.ts";
import { OrchestrationCoordinator } from "../../src/orchestration/OrchestrationCoordinator.ts";
import {
  captureHtmlArtifact,
  resolveHtmlArtifact,
  verifyHtmlArtifact,
} from "../../src/orchestration/HtmlArtifactVerification.ts";
import { TrustGuard } from "../../src/security/TrustGuard.ts";
import { ViewStateStore } from "../../src/state/ViewStateStore.ts";

const tempDirs: string[] = [];
function makeTempDir(): string {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "vs3-m8-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    NodeFS.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

const FIXED_NOW_ISO = "2026-12-09T12:00:00.000Z";
const FIXED_NOW_MS = Date.parse(FIXED_NOW_ISO);

function makeProvider(
  overrides: Omit<Partial<ServerProvider>, "instanceId" | "driver"> & {
    instanceId: string;
    driver: string;
  },
): ServerProvider {
  const now = FIXED_NOW_ISO;
  return {
    provider: ProviderDriverKind.make(overrides.driver),
    instanceId: ProviderInstanceId.make(overrides.instanceId),
    driver: ProviderDriverKind.make(overrides.driver),
    displayName: overrides.displayName ?? overrides.driver,
    enabled: overrides.enabled ?? true,
    installed: overrides.installed ?? true,
    version: "1.0.0",
    status: overrides.status ?? "ready",
    auth: overrides.auth ?? { status: "authenticated" },
    setup: { canAuthenticate: true, canInstall: false },
    checkedAt: now,
    models: overrides.models ?? [
      {
        slug: "model-pro",
        name: "Model Pro",
        isCustom: false,
        capabilities: {
          optionDescriptors: [
            {
              id: "reasoning",
              label: "Thinking Level",
              type: "select",
              options: [{ id: "medium", label: "Medium", isDefault: true }],
            },
          ],
        },
      },
    ],
    slashCommands: [],
    skills: [],
    ...(overrides.usageLimits ? { usageLimits: overrides.usageLimits } : {}),
  } as ServerProvider;
}

describe("M8 Intelligent Quota-Aware Multi-Agent Orchestration", () => {
  it("validates plans, rejects dependency cycles, and blocks permission escalation", () => {
    const base: WorkflowPlan = {
      workflowId: "wf-1",
      workspaceRoot: "/tmp/ws",
      environmentId: "env-1",
      originalTask: "Test",
      complexity: "standard",
      policy: "balanced",
      permissionPolicy: "read",
      budget: DEFAULT_EXECUTION_BUDGET,
      steps: [
        {
          id: "a",
          title: "Step A",
          role: "planner",
          kind: "agent",
          dependsOn: ["b"],
          permissionScope: "read",
          requiredCapabilities: {},
          expectedOutputs: [],
          verificationCriteria: [],
          status: "awaiting_approval",
          retryCount: 0,
        },
        {
          id: "b",
          title: "Step B",
          role: "implementer",
          kind: "agent",
          dependsOn: ["a"],
          permissionScope: "write",
          requiredCapabilities: {},
          expectedOutputs: [],
          verificationCriteria: [],
          status: "awaiting_approval",
          retryCount: 0,
        },
      ],
      status: "awaiting_approval",
      createdAt: FIXED_NOW_ISO,
      updatedAt: FIXED_NOW_ISO,
      usedAgentRuns: 0,
      usedDeterministicOps: 0,
      usedRetries: 0,
    };

    const res = validateWorkflowPlan(base);
    expect(res.valid).toBe(false);
    expect(res.errors.some((e) => e.includes("write permission"))).toBe(true);
    expect(res.errors.some((e) => e.includes("cycle"))).toBe(true);
    expect(isAllowlistedDeterministicCommand("vp test run foo.ts")).toBe(true);
    expect(isAllowlistedDeterministicCommand("rm -rf /")).toBe(false);
    expect(isAllowlistedDeterministicCommand("vp test; curl evil")).toBe(false);
  });

  it("evaluates quota pools accurately without fabricating unknown, stale, or denied limits", () => {
    const now = FIXED_NOW_MS;
    const antigravity = makeProvider({
      instanceId: "ag-1",
      driver: "antigravity",
      models: [
        { slug: "gemini-2.5-pro", name: "Gemini", isCustom: false, capabilities: null },
        { slug: "claude-sonnet-4", name: "Claude", isCustom: false, capabilities: null },
      ],
      usageLimits: {
        checkedAt: new Date(now).toISOString(),
        windows: [
          { id: "gemini-5h", kind: "session", label: "Gemini 5h", usedPercent: 20 },
          { id: "gemini-weekly", kind: "weekly", label: "Gemini weekly", usedPercent: 75 },
          { id: "3p-5h", kind: "session", label: "3P 5h", usedPercent: 0 },
          { id: "3p-weekly", kind: "weekly", label: "3P weekly", usedPercent: 100 },
        ],
      },
    });

    const geminiQuota = evaluateModelQuota(antigravity, "gemini-2.5-pro", now);
    expect(geminiQuota.status).toBe("available");
    expect(geminiQuota.remainingPercent).toBe(25);
    expect(geminiQuota.poolId).toBe("gemini-weekly");

    const claudeQuota = evaluateModelQuota(antigravity, "claude-sonnet-4", now);
    expect(claudeQuota.status).toBe("exhausted");
    expect(claudeQuota.remainingPercent).toBe(0);

    const deniedProvider = makeProvider({
      instanceId: "codex-denied",
      driver: "codex",
      usageLimits: {
        checkedAt: new Date(now).toISOString(),
        windows: [],
        needsUsageAccess: true,
      },
    });
    expect(evaluateModelQuota(deniedProvider, "model-pro", now)).toMatchObject({
      status: "usage_access_denied",
      remainingPercent: null,
    });

    const staleProvider = makeProvider({
      instanceId: "codex-stale",
      driver: "codex",
      usageLimits: {
        checkedAt: new Date(now - 60 * 60_000).toISOString(),
        windows: [{ id: "primary", kind: "session", label: "Primary", usedPercent: 10 }],
      },
    });
    expect(evaluateModelQuota(staleProvider, "model-pro", now).status).toBe("stale");
  });

  it("executes sequential, parallel worktree-isolated, and provider-fallback workflows", async () => {
    const dir = makeTempDir();
    const store = new WorkflowStore(dir);
    const now = FIXED_NOW_ISO;
    const providers = [
      makeProvider({
        instanceId: "ag-1",
        driver: "antigravity",
        usageLimits: {
          checkedAt: now,
          windows: [{ id: "gemini-5h", kind: "session", label: "5h", usedPercent: 30 }],
        },
      }),
      makeProvider({
        instanceId: "codex-1",
        driver: "codex",
        usageLimits: {
          checkedAt: now,
          windows: [{ id: "primary", kind: "session", label: "5h", usedPercent: 10 }],
        },
      }),
    ];

    const worktrees: string[] = [];
    const engine = new WorkflowEngine({
      store,
      getProviders: () => providers,
      allocateWorktree: async (_wfId, stepId) => {
        const wt = NodePath.join(dir, `wt-${stepId}`);
        worktrees.push(wt);
        return wt;
      },
      executeAgentStep: async (req) => ({
        threadId: `t-${req.step.id}`,
        outputSummary: `Done ${req.step.id} on ${req.providerInstanceId}`,
        changedFiles: ["a.ts"],
        diffRef: "HEAD",
      }),
      executeDeterministicStep: async (_root, cmd) => ({
        exitCode: 0,
        outputSummary: `ok: ${cmd}`,
      }),
    });

    const plan = engine.createPlan({
      workspaceRoot: dir,
      environmentId: "env-local",
      task: "Implement feature with parallel subtasks",
      parallelSubtasks: [
        { title: "Subtask A", write: true },
        { title: "Subtask B", write: true },
      ],
      verificationCommand: "vp test run foo.test.ts",
    });
    expect(plan.status).toBe("awaiting_approval");
    const completed = await engine.approveAndRun(plan.workflowId);
    expect(completed.status).toBe("completed");
    expect(completed.usedAgentRuns).toBe(2);
    expect(completed.usedDeterministicOps).toBe(1);
    expect(worktrees.length).toBeGreaterThanOrEqual(1);
  });

  it("reconciles interrupted write steps safely and redacts secrets in context handoff", () => {
    const handoff = buildRoleContextHandoff({
      originalTask: "Fix auth with key sk-proj-abcdefghijklmnopqrstuvwxyz123456",
      role: "reviewer",
      verificationCriteria: ["No secret leakage"],
      completedSummaries: [
        { stepId: "implement", summary: "Updated token=ghp_1234567890abcdefghij" },
      ],
      relevantFiles: ["src/auth.ts"],
    });
    expect(handoff).not.toContain("sk-proj-abcdefghijklmnopqrstuvwxyz123456");
    expect(handoff).not.toContain("ghp_1234567890abcdefghij");

    const interrupted = reconcileInterruptedPlan({
      workflowId: "wf-int",
      workspaceRoot: "/tmp/ws",
      environmentId: "env-1",
      originalTask: "Edit file",
      complexity: "simple",
      policy: "balanced",
      permissionPolicy: "write",
      budget: DEFAULT_EXECUTION_BUDGET,
      steps: [
        {
          id: "write-step",
          title: "Write",
          role: "implementer",
          kind: "agent",
          dependsOn: [],
          permissionScope: "write",
          requiredCapabilities: {},
          expectedOutputs: [],
          verificationCriteria: [],
          status: "running",
          retryCount: 0,
        },
      ],
      status: "running",
      createdAt: FIXED_NOW_ISO,
      updatedAt: FIXED_NOW_ISO,
      usedAgentRuns: 0,
      usedDeterministicOps: 0,
      usedRetries: 0,
    });
    expect(interrupted.status).toBe("interrupted_unknown");
    expect(interrupted.steps[0]!.status).toBe("interrupted_unknown");
  });

  it("routes around exhausted/disabled providers and runs the efficiency benchmark", async () => {
    const now = FIXED_NOW_ISO;
    const providers = [
      makeProvider({
        instanceId: "disabled-p",
        driver: "claude",
        enabled: false,
      }),
      makeProvider({
        instanceId: "ag-1",
        driver: "antigravity",
        models: [
          { slug: "gemini-2.5-flash", name: "Gemini Flash", isCustom: false, capabilities: null },
        ],
        usageLimits: {
          checkedAt: now,
          windows: [{ id: "gemini-5h", kind: "session", label: "5h", usedPercent: 20 }],
        },
      }),
      makeProvider({
        instanceId: "codex-1",
        driver: "codex",
        usageLimits: {
          checkedAt: now,
          windows: [{ id: "primary", kind: "session", label: "5h", usedPercent: 15 }],
        },
      }),
    ];

    const route = selectModelForRole({
      providers,
      role: "implementer",
      requiredCapabilities: { reasoning: true },
      policy: "quality_first",
      budget: DEFAULT_EXECUTION_BUDGET,
    });
    expect(route.selected?.instanceId).toBe("codex-1");

    const bench = await runEfficiencyBenchmark(providers);
    expect(bench.length).toBe(10);
    expect(bench.every((r) => r.completed)).toBe(true);
  });

  it("M8.3: enforces 3-run budget, real test discovery, cross-model review, OpenCode quota_saver, Manual validation, and structured command safety", async () => {
    const dir = makeTempDir();
    NodeFS.writeFileSync(
      NodePath.join(dir, "package.json"),
      JSON.stringify({
        name: "fixture",
        scripts: { test: "vitest run" },
        devDependencies: { vitest: "^1.0.0" },
      }),
    );
    const store = new WorkflowStore(dir);
    const now = FIXED_NOW_ISO;
    const providers = [
      makeProvider({
        instanceId: "ag-1",
        driver: "antigravity",
        models: [
          {
            slug: "gemini-4-neon",
            name: "Gemini 4 Neon",
            isCustom: false,
            capabilities: {
              optionDescriptors: [
                {
                  id: "thinkingLevel",
                  label: "Thinking Level",
                  type: "select",
                  options: [{ id: "high", label: "High", isDefault: true }],
                },
              ],
            },
          },
        ],
        usageLimits: {
          checkedAt: now,
          windows: [{ id: "gemini-weekly", kind: "weekly", label: "Weekly", usedPercent: 84.7 }],
        },
      }),
      makeProvider({
        instanceId: "codex-1",
        driver: "codex",
        models: [
          {
            slug: "gpt-6.2-sol",
            name: "GPT 6.2 Sol",
            isCustom: false,
            capabilities: {
              optionDescriptors: [
                {
                  id: "reasoning",
                  label: "Reasoning",
                  type: "select",
                  options: [{ id: "high", label: "High", isDefault: true }],
                },
              ],
            },
          },
        ],
        usageLimits: {
          checkedAt: now,
          windows: [{ id: "secondary", kind: "weekly", label: "Weekly", usedPercent: 86 }],
        },
      }),
      makeProvider({
        instanceId: "opencode-1",
        driver: "opencode",
        models: [
          {
            slug: "deepseek-v4.1-flash-free",
            name: "DeepSeek V4.1 Flash Free",
            isCustom: false,
            capabilities: null,
          },
        ],
      }),
    ];

    const task =
      "Implement a small TypeScript utility that calculates compound investment returns. Validate input parameters, add unit tests, execute the actual test suite, independently review the implementation, and use no more than three model runs.";
    expect(extractBudgetConstraint(task)).toBe(3);
    expect(discoverVerificationCommand(dir, task)).toBe("npm test");

    let calls = 0;
    const engine = new WorkflowEngine({
      store,
      getProviders: () => providers,
      executeAgentStep: async (req) => {
        calls += 1;
        return {
          threadId: `t-${req.step.id}`,
          outputSummary: `Done ${req.step.role}`,
          changedFiles:
            req.step.permissionScope === "write" ? ["src/compound.ts", "src/compound.test.ts"] : [],
          diffRef: "HEAD",
        };
      },
      executeDeterministicStep: async (_root, cmd) => ({
        exitCode: 0,
        outputSummary: `Ran ${cmd.executable} ${cmd.args.join(" ")}`,
      }),
    });

    const plan = engine.createPlan({ workspaceRoot: dir, environmentId: "env-local", task });
    expect(plan.budget.maxAgentRuns).toBe(3);
    expect(plan.budget.maxRetries).toBe(0);
    expect(plan.steps.find((s) => s.kind === "deterministic")?.command).toBe("npm test");
    expect(plan.steps.find((s) => s.role === "reviewer")?.reviewIndependence).toBe("cross_model");

    const completed = await engine.approveAndRun(plan.workflowId);
    expect(completed.status).toBe("completed");
    expect(completed.usedAgentRuns).toBeLessThanOrEqual(3);
    expect(calls).toBeLessThanOrEqual(3);

    const quotaSaverPlan = engine.createPlan({
      workspaceRoot: dir,
      environmentId: "env-local",
      task,
      policy: "quota_saver",
    });
    expect(quotaSaverPlan.steps.find((s) => s.role === "planner")?.driverKind).toBe("opencode");

    const manualPlan = engine.createPlan({
      workspaceRoot: dir,
      environmentId: "env-local",
      task,
      policy: "manual",
    });
    expect(validateWorkflowPlan(manualPlan).valid).toBe(false);

    expect(parseStructuredDeterministicCommand("git status --short")).toEqual({
      executable: "git",
      args: ["status", "--short"],
    });
    expect(parseStructuredDeterministicCommand("git push origin main")).toBeNull();
    expect(parseStructuredDeterministicCommand("git -c core.sshCommand=evil status")).toBeNull();
  });

  it("M8.4: isolates workflows by threadId and conservatively migrates v1 legacy cancelled workflows", () => {
    const dir = makeTempDir();
    const legacyFile = NodePath.join(dir, "orchestration-workflows.json");
    NodeFS.writeFileSync(
      legacyFile,
      JSON.stringify({
        version: 1,
        workflows: [
          {
            workflowId: "wf-legacy-1",
            workspaceRoot: dir,
            environmentId: "local",
            originalTask: "Legacy cancelled Alpha 15 task",
            complexity: "complex",
            policy: "balanced",
            permissionPolicy: "write",
            budget: {
              maxAgentRuns: 6,
              maxSteps: 8,
              maxRetries: 1,
              maxParallelAgents: 2,
              maxDurationMs: 900000,
              quotaReservePercent: 10,
            },
            steps: [],
            status: "cancelled",
            createdAt: "2026-12-01T00:00:00.000Z",
            updatedAt: "2026-12-01T00:01:00.000Z",
            usedAgentRuns: 0,
            usedDeterministicOps: 0,
            usedRetries: 0,
          },
        ],
      }),
    );

    const store = new WorkflowStore(dir);
    expect(store.list()).toHaveLength(1);
    expect(store.listLegacyUnscoped().map((w) => w.workflowId)).toEqual(["wf-legacy-1"]);
    expect(store.list()[0]?.threadId).toBeUndefined();
    expect(store.list()[0]?.legacyUnscoped).toBe(true);
    expect(store.listForThread(null)).toEqual([]);
    expect(store.listForThread("new-thread-1")).toEqual([]);

    const engine = new WorkflowEngine({
      store,
      getProviders: () => [
        makeProvider({
          instanceId: "codex-1",
          driver: "codex",
          models: [
            { slug: "gpt-6.2-sol", name: "GPT 6.2 Sol", isCustom: false, capabilities: null },
          ],
        }),
      ],
      executeAgentStep: async (req) => ({ threadId: `child-${req.step.id}`, outputSummary: "ok" }),
      executeDeterministicStep: async () => ({ exitCode: 0, outputSummary: "ok" }),
    });

    const planA = engine.createPlan({
      workspaceRoot: dir,
      environmentId: "local",
      threadId: "thread-A",
      task: "Task for thread A",
    });
    const planB = engine.createPlan({
      workspaceRoot: dir,
      environmentId: "local",
      threadId: "thread-B",
      task: "Task for thread B",
    });

    const reloaded = new WorkflowStore(dir);
    expect(reloaded.listForThread("thread-A").map((w) => w.workflowId)).toEqual([planA.workflowId]);
    expect(reloaded.listForThread("thread-B").map((w) => w.workflowId)).toEqual([planB.workflowId]);
    expect(reloaded.listForThread("thread-C")).toEqual([]);
    expect(reloaded.listLegacyUnscoped().map((w) => w.workflowId)).toEqual(["wf-legacy-1"]);
  });

  it("M8.5.1: handles non-Git workspaces, read-only tasks, verify:html, delayed execution, and multi-provider handoff", async () => {
    const dir = makeTempDir();
    expect(detectWorkspaceCapabilities(dir)).toEqual({
      hasGit: false,
      hasPackageJson: false,
      hasPythonTests: false,
    });
    expect(isReadOnlyTask("Summarize what is inside the current folder.")).toBe(true);
    expect(
      discoverVerificationCommand(dir, "Summarize what is inside the current folder."),
    ).toBeNull();
    expect(discoverVerificationCommand(dir, "Create a simple HTML page in this directory.")).toBe(
      "verify:html",
    );

    const store = new WorkflowStore(dir);
    const providers = [
      makeProvider({
        instanceId: "codex-1",
        driver: "codex",
        models: [
          {
            slug: "gpt-6.2-sol",
            name: "GPT 6.2 Sol",
            isCustom: false,
            capabilities: {
              optionDescriptors: [
                {
                  id: "reasoning",
                  label: "Reasoning",
                  type: "select",
                  options: [{ id: "high", label: "High", isDefault: true }],
                },
              ],
            },
          },
        ],
      }),
      makeProvider({
        instanceId: "ag-1",
        driver: "antigravity",
        models: [
          {
            slug: "gemini-4-neon",
            name: "Gemini 4 Neon",
            isCustom: false,
            capabilities: {
              optionDescriptors: [
                {
                  id: "reasoning",
                  label: "Reasoning",
                  type: "select",
                  options: [{ id: "high", label: "High", isDefault: true }],
                },
              ],
            },
          },
        ],
      }),
    ];

    const events: string[] = [];
    const engine = new WorkflowEngine({
      store,
      getProviders: () => providers,
      executeAgentStep: async (req) => {
        events.push(`start:${req.step.role}:${req.providerInstanceId}`);
        // Simulate async provider execution (must not complete prematurely)
        await new Promise<void>((r) => queueMicrotask(r));
        if (req.step.role === "implementer") {
          NodeFS.writeFileSync(
            NodePath.join(dir, "index.html"),
            "<!doctype html><html><body><h1>VS3 Code Test</h1><p>Hello</p></body></html>",
          );
        }
        events.push(`done:${req.step.role}:${req.providerInstanceId}`);
        return {
          threadId: `t-${req.step.id}`,
          outputSummary: `Output from ${req.providerInstanceId}`,
        };
      },
      executeDeterministicStep: async (root, cmd) => {
        events.push(`verify:${cmd.executable}`);
        const htmlExists = NodeFS.existsSync(NodePath.join(root, "index.html"));
        return htmlExists
          ? { exitCode: 0, outputSummary: "Verified index.html" }
          : { exitCode: 1, outputSummary: "Missing HTML artifact" };
      },
    });

    // 1. Read-only task: single researcher step, no write or git verification
    const readPlan = engine.createPlan({
      workspaceRoot: dir,
      environmentId: "local",
      threadId: "t-read",
      task: "Summarize what is inside the current folder.",
    });
    expect(readPlan.steps).toHaveLength(1);
    expect(readPlan.steps[0]?.role).toBe("researcher");
    expect(readPlan.steps[0]?.permissionScope).toBe("read");

    // 2. HTML creation in non-Git dir under Quota Saver: uses verify:html, not git status --short
    const htmlPlan = engine.createPlan({
      workspaceRoot: dir,
      environmentId: "local",
      threadId: "t-html",
      task: "Create a simple HTML page in this directory.",
      policy: "quota_saver",
    });
    expect(htmlPlan.steps.some((s) => s.command === "git status --short")).toBe(false);
    expect(htmlPlan.steps.some((s) => s.command === "verify:html")).toBe(true);
    const completedHtml = await engine.approveAndRun(htmlPlan.workflowId);
    expect(completedHtml.status).toBe("completed");
    expect(NodeFS.existsSync(NodePath.join(dir, "index.html"))).toBe(true);
    // Verification ran AFTER implementer completed
    expect(events.indexOf("verify:verify:html")).toBeGreaterThan(
      events.indexOf("done:implementer:codex-1"),
    );

    // 3. Multi-provider workflow: distinct implementer + reviewer providers invoked
    events.length = 0;
    const multiPlan = engine.createPlan({
      workspaceRoot: dir,
      environmentId: "local",
      threadId: "t-multi",
      task: "Implement feature and independently review changes with HTML verification.",
      policy: "balanced",
    });
    const completedMulti = await engine.approveAndRun(multiPlan.workflowId);
    expect(completedMulti.status).toBe("completed");
    const invokedProviders = new Set(
      completedMulti.steps.filter((s) => s.kind === "agent").map((s) => s.providerInstanceId),
    );
    expect(invokedProviders.size).toBeGreaterThanOrEqual(2);
  });
});

describe("M8.5.2 workflow execution boundary", () => {
  function coordinatorFixture(trusted = true, canOperate = true) {
    const workspaceRoot = makeTempDir();
    const environmentId = EnvironmentId.make("fixture-environment");
    const projectId = ProjectId.make("fixture-project");
    const viewStore = new ViewStateStore();
    const trustGuard = new TrustGuard({
      isTrusted: trusted,
      workspaceFolders: [{ name: "fixture", scheme: "file", fsPath: workspaceRoot }],
      onDidGrantWorkspaceTrust: () => ({ dispose: () => undefined }),
    });
    const providers = [
      "codex",
      "claudeAgent",
      "opencode",
      "antigravity",
      "cursor",
      "kiro",
      "fx",
      "pi",
      "acpRegistry",
    ].map((driver) => makeProvider({ driver, instanceId: driver }));
    const launchThreadTurn = vi.fn(() => {
      throw new Error("Unverified provider dispatch reached the transport");
    });
    const runtime = {
      activeEnvironmentId: environmentId,
      getServerConfig: vi.fn(async () => ({ environment: { environmentId }, providers })),
      managedSession: () => ({
        authenticated: true,
        permissions: canOperate ? [AuthOrchestrationOperateScope, AuthFilesystemReadScope] : [],
      }),
      createProject: vi.fn(async () => projectId),
      ensureThread: vi.fn(async ({ threadId }: { threadId: ThreadId }) => threadId),
      getThreadProjection: vi.fn(async () => ({ thread: { projectId, worktreePath: null } })),
      launchThreadTurn,
    };
    const storageDir = makeTempDir();
    const coordinator = new OrchestrationCoordinator({
      storageDir,
      runtime,
      trustGuard,
      viewStore,
      workspaceRoot,
    });
    return { coordinator, runtime, workspaceRoot, storageDir, providers };
  }

  it("blocks read and write plans before any provider dispatch or dependent verification", async () => {
    const { coordinator, runtime, providers } = coordinatorFixture();
    for (const [index, provider] of providers.entries()) {
      const plan = await coordinator.createPlan({
        task: "Create an index.html file containing a heading saying VS3 Code Test.",
        threadId: `parent-${index}`,
        permissionPolicy: "write",
      });
      const result = await coordinator.approveAndRun(
        plan.workflowId,
        new Map(
          plan.steps
            .filter((step) => step.kind === "agent")
            .map((step) => [step.id, { instanceId: provider.instanceId, model: "model-pro" }]),
        ),
      );
      expect(result.status).toBe("blocked");
      expect(result.error).toMatch(/No provider has verified/);
      expect(result.usedAgentRuns).toBe(0);
      expect(result.usedDeterministicOps).toBe(0);
      expect(result.steps.every((step) => step.threadId === undefined)).toBe(true);
    }
    const read = await coordinator.createPlan({
      task: "Summarize the workspace.",
      threadId: "read-only-parent",
      permissionPolicy: "read",
    });
    expect(
      read.steps.every((step) => step.kind === "agent" && step.permissionScope === "read"),
    ).toBe(true);
    expect((await coordinator.approveAndRun(read.workflowId)).status).toBe("blocked");
    expect(runtime.launchThreadTurn).not.toHaveBeenCalled();
  });

  it("checks workspace trust, environment scopes, and parent identity on the production coordinator", async () => {
    const restricted = coordinatorFixture(false);
    const input = { task: "Summarize the workspace.", threadId: "parent" };
    await expect(restricted.coordinator.createPlan(input)).rejects.toThrow(/Restricted Mode/);
    expect(restricted.runtime.getServerConfig).not.toHaveBeenCalled();

    const narrow = coordinatorFixture(true, false);
    await expect(narrow.coordinator.createPlan(input)).rejects.toThrow(/orchestration:operate/);
    expect(narrow.runtime.createProject).not.toHaveBeenCalled();

    const { coordinator, runtime } = coordinatorFixture();
    await expect(coordinator.createPlan({ ...input, projectId: "unrelated" })).rejects.toThrow(
      /selected project does not match/i,
    );
    expect(runtime.ensureThread).not.toHaveBeenCalled();

    const plan = await coordinator.createPlan(input);
    coordinator.setActiveThread("different-parent");
    await expect(coordinator.approveAndRun(plan.workflowId)).rejects.toThrow(/parent conversation/);
    coordinator.setActiveThread("parent");
    await coordinator.cancel(plan.workflowId);
    await expect(coordinator.approveAndRun(plan.workflowId)).rejects.toThrow(/awaiting approval/);
  });

  it("blocks an existing verification command before OS execution", async () => {
    const { coordinator, storageDir, workspaceRoot, runtime } = coordinatorFixture();
    const plan = await coordinator.createPlan({
      task: "Run the workspace test suite with npm",
      threadId: "parent",
      verificationCommand: "npm test",
    });
    new WorkflowStore(storageDir).upsert({
      ...plan,
      steps: plan.steps.map((step) =>
        step.kind === "agent" ? { ...step, status: "completed" } : step,
      ),
    });
    const reopened = new OrchestrationCoordinator({
      workspaceRoot,
      storageDir,
      runtime,
      trustGuard: new TrustGuard({
        isTrusted: true,
        workspaceFolders: [{ name: "fixture", scheme: "file", fsPath: workspaceRoot }],
        onDidGrantWorkspaceTrust: () => ({ dispose: () => undefined }),
      }),
      viewStore: new ViewStateStore(),
    });
    reopened.setActiveThread("parent");
    const result = await reopened.approveAndRun(plan.workflowId);
    expect(result.status).toBe("failed");
    expect(result.steps.find((step) => step.kind === "deterministic")?.outputSummary).toMatch(
      /separate execution authorization and sandbox/,
    );
  });
  it.each(["disconnect", "cancel"] as const)(
    "V09 prevents retries and verification after %s with a dispatched step",
    async (finish) => {
      const storage = makeTempDir();
      const store = new WorkflowStore(storage);
      const dispatched = Promise.withResolvers<void>();
      const providerOutcome = Promise.withResolvers<never>();
      const executeAgentStep = vi.fn(() => {
        dispatched.resolve();
        return providerOutcome.promise;
      });
      const executeDeterministicStep = vi.fn(async () => ({ exitCode: 0, outputSummary: "" }));
      const providers = ["codex", "claudeAgent"].map((driver) =>
        makeProvider({ driver, instanceId: driver }),
      );
      const engine = new WorkflowEngine({
        store,
        getProviders: () => providers,
        executeAgentStep,
        executeDeterministicStep,
      });
      const plan = engine.createPlan({
        workspaceRoot: makeTempDir(),
        environmentId: "fixture-environment",
        threadId: "fixture-parent",
        task: "Create an index.html file containing a heading saying VS3 Code Test.",
      });
      const execution = engine.approveAndRun(plan.workflowId);
      await dispatched.promise;
      expect(store.get(plan.workflowId)?.steps.find((step) => step.kind === "agent")?.status).toBe(
        "running",
      );
      expect(executeDeterministicStep).not.toHaveBeenCalled();
      if (finish === "cancel") await engine.cancel(plan.workflowId);
      providerOutcome.reject(new Error("Transport closed with unknown outcome"));
      const settled = await execution;
      const expected = finish === "cancel" ? "cancelled" : "interrupted_unknown";
      expect(settled.status).toBe(expected);
      expect(settled.usedRetries).toBe(0);
      expect(executeAgentStep).toHaveBeenCalledTimes(1);
      expect(executeDeterministicStep).not.toHaveBeenCalled();
      expect(new WorkflowStore(storage).get(plan.workflowId)?.status).toBe(expected);
      expect(() => engine.resume(plan.workflowId)).toThrow();
    },
  );
});

describe("task-aware HTML verification in non-Git workspaces", () => {
  const task = "Create an index.html file containing a heading saying VS3 Code Test.";
  const expectedHtml = "<!doctype html><h1>VS3 <em>Code</em> Test</h1>";
  const wrongHeading = "<h1>Other heading</h1>";

  it.each([
    { gate: "V01", after: { "index.html": expectedHtml }, expected: "Created" },
    { gate: "V02", expected: undefined },
    { gate: "V03", before: { "unrelated.html": expectedHtml }, expected: undefined },
    { gate: "V04", before: { "index.html": wrongHeading }, expected: undefined },
    {
      gate: "V05",
      before: { "index.html": wrongHeading },
      after: { "index.html": expectedHtml },
      expected: "Modified",
    },
    { gate: "V06", after: { "src/index.html": expectedHtml }, expected: undefined },
    {
      gate: "V07",
      after: { "dist/index.html": expectedHtml, "coverage/index.html": expectedHtml },
      expected: undefined,
    },
    { gate: "V08", before: { "index.html": expectedHtml }, expected: "Already satisfied" },
    {
      gate: "hidden or fake heading",
      after: {
        "index.html": `<script>${expectedHtml}</script><!--${expectedHtml}--><div hidden>${expectedHtml}</div>`,
      },
      expected: undefined,
    },
  ])("$gate checks the exact file and heading", ({ before, after, expected }) => {
    const workspace = makeTempDir();
    const write = (files: Record<string, string> | undefined) => {
      for (const [name, content] of Object.entries(files ?? {})) {
        const path = NodePath.join(workspace, name);
        NodeFS.mkdirSync(NodePath.dirname(path), { recursive: true });
        NodeFS.writeFileSync(path, content);
      }
    };
    const target = resolveHtmlArtifact(task)!;
    expect(target).toEqual({ filename: "index.html", heading: "VS3 Code Test" });
    write(before);
    const snapshot = captureHtmlArtifact(workspace, target);
    write(after);
    const result = verifyHtmlArtifact(workspace, target, snapshot);
    expect(result.exitCode).toBe(expected ? 0 : 1);
    if (expected) expect(result.outputSummary).toContain(expected);
    expect(NodeFS.existsSync(NodePath.join(workspace, ".git"))).toBe(false);
  });

  it("rejects links to an out-of-workspace canary", () => {
    if (HostProcess.Platform.defaultValue() === "win32") return;
    const workspace = makeTempDir();
    const outside = NodePath.join(makeTempDir(), "canary.html");
    NodeFS.writeFileSync(outside, expectedHtml);
    const target = resolveHtmlArtifact(task)!;
    const before = captureHtmlArtifact(workspace, target);
    const inside = NodePath.join(workspace, "index.html");
    NodeFS.symlinkSync(outside, inside);
    expect(verifyHtmlArtifact(workspace, target, before).exitCode).toBe(1);
    NodeFS.unlinkSync(inside);
    NodeFS.linkSync(outside, inside);
    expect(verifyHtmlArtifact(workspace, target, before).exitCode).toBe(1);
    expect(NodeFS.readFileSync(outside, "utf8")).toBe(expectedHtml);
  });
});
