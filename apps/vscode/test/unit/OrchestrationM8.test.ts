import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { ProviderDriverKind, ProviderInstanceId, type ServerProvider } from "@t3tools/contracts";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { runEfficiencyBenchmark } from "../../src/orchestration/EfficiencyBenchmark.ts";
import {
  buildRoleContextHandoff,
  evaluateModelQuota,
  selectModelForRole,
} from "../../src/orchestration/ModelRouter.ts";
import {
  DEFAULT_EXECUTION_BUDGET,
  validateWorkflowPlan,
  type WorkflowPlan,
} from "../../src/orchestration/OrchestrationContracts.ts";
import {
  isAllowlistedDeterministicCommand,
  WorkflowEngine,
} from "../../src/orchestration/WorkflowEngine.ts";
import { reconcileInterruptedPlan, WorkflowStore } from "../../src/orchestration/WorkflowStore.ts";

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
});
