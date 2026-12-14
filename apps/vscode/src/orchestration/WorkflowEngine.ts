import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { ProviderDriverKind, ProviderInstanceId, ServerProvider } from "@t3tools/contracts";
import {
  DEFAULT_EXECUTION_BUDGET,
  extractBudgetConstraint,
  isTerminalWorkflowStatus,
  validateWorkflowPlan,
  type ExecutionBudget,
  type OrchestrationPreferences,
  type OrchestrationRole,
  type RoutingPolicy,
  type StepPermissionScope,
  type TaskComplexity,
  type WorkflowPlan,
  type WorkflowStep,
} from "./OrchestrationContracts.ts";
import { resolveHtmlArtifact } from "./HtmlArtifactVerification.ts";
import { buildRoleContextHandoff, selectModelForRole } from "./ModelRouter.ts";
import type { WorkflowStore } from "./WorkflowStore.ts";

export interface AgentExecutionRequest {
  readonly workflowId: string;
  readonly step: WorkflowStep;
  readonly providerInstanceId: ProviderInstanceId;
  readonly model: string;
  readonly prompt: string;
  readonly worktreePath?: string | undefined;
  readonly onProgress?:
    | ((progress: {
        readonly threadId?: string | undefined;
        readonly outputSummary?: string | undefined;
        readonly toolSummaries?: ReadonlyArray<string> | undefined;
      }) => void)
    | undefined;
}

export class AgentDispatchRejected extends Error {}

export interface AgentExecutionResult {
  readonly threadId: string;
  readonly outputSummary: string;
  readonly toolSummaries?: ReadonlyArray<string> | undefined;
  readonly changedFiles?: ReadonlyArray<string> | undefined;
  readonly diffRef?: string | undefined;
  readonly checkpointRef?: string | undefined;
  readonly reviewStatus?: "approved" | "changes_requested" | undefined;
}

export interface DeterministicExecutionResult {
  readonly exitCode: number;
  readonly outputSummary: string;
}

export interface StructuredDeterministicCommand {
  readonly executable: string;
  readonly args: ReadonlyArray<string>;
}

export interface WorkflowEngineDeps {
  readonly store: WorkflowStore;
  readonly getProviders: () => ReadonlyArray<ServerProvider>;
  readonly getPreferences?: (() => OrchestrationPreferences) | undefined;
  readonly executeAgentStep?: (request: AgentExecutionRequest) => Promise<AgentExecutionResult>;
  readonly agentExecutionUnavailableReason?: string;
  readonly executeDeterministicStep: (
    workspaceRoot: string,
    command: StructuredDeterministicCommand,
    plan: WorkflowPlan,
  ) => Promise<DeterministicExecutionResult>;
  readonly interruptThread?: ((threadId: string) => Promise<void>) | undefined;
  readonly allocateWorktree?:
    | ((workflowId: string, stepId: string) => Promise<string | null>)
    | undefined;
  readonly assertAuthorized?: ((permissionPolicy: StepPermissionScope) => void) | undefined;
  readonly onDidChange?: ((plan: WorkflowPlan) => void) | undefined;
}

const ALLOWED_EXECUTABLES = new Set([
  "vp",
  "pnpm",
  "npm",
  "npx",
  "git",
  "shasum",
  "pytest",
  "verify:html",
]);
const DISALLOWED_GIT_SUBCOMMANDS = new Set([
  "push",
  "reset",
  "checkout",
  "clean",
  "rebase",
  "merge",
  "cherry-pick",
  "commit",
  "add",
  "rm",
]);

/**
 * Parses and validates a deterministic verification command into structured `(executable, args)`
 * without invoking a shell. Rejects metacharacters, path traversal, dangerous flags, and
 * mutating git/package subcommands.
 */
export function parseStructuredDeterministicCommand(
  command: string,
): StructuredDeterministicCommand | null {
  const trimmed = command.trim();
  if (!trimmed || /[;&|`$<>\\!\n\r]/.test(trimmed)) return null;
  const parts = trimmed.split(/\s+/);
  const executable = parts[0];
  const args = parts.slice(1);
  if (!executable || !ALLOWED_EXECUTABLES.has(executable)) return null;
  for (const arg of args) {
    if (arg.includes("..") || arg === "--exec" || arg === "-c" || arg === "--upload-pack") {
      return null;
    }
  }
  if (executable === "git") {
    const sub = args[0];
    if (!sub || DISALLOWED_GIT_SUBCOMMANDS.has(sub)) return null;
    if (sub !== "status" && sub !== "diff" && sub !== "log" && sub !== "rev-parse") return null;
  }
  if (executable === "vp") {
    const sub = args[0];
    if (sub !== "test" && sub !== "run") return null;
  }
  if (executable === "pnpm" || executable === "npm") {
    const sub = args[0];
    if (sub !== "test" && sub !== "run") return null;
  }
  if (executable === "npx") {
    const sub = args[0];
    if (sub !== "vitest" && sub !== "tsc") return null;
  }
  return { executable, args };
}

export function isAllowlistedDeterministicCommand(command: string): boolean {
  return parseStructuredDeterministicCommand(command) !== null;
}

export function isReadOnlyTask(task: string): boolean {
  const normalized = task.toLowerCase();
  const hasReadVerb =
    /\b(summarize|explain|list|inspect|describe|analyze|what\s+is|show\s+me)\b/.test(normalized);
  const hasWriteVerb =
    /\b(create|write|edit|fix|implement|add|refactor|build|update|delete|remove|make|generate|modify|change)\b/.test(
      normalized,
    );
  return hasReadVerb && !hasWriteVerb;
}

export function detectWorkspaceCapabilities(workspaceRoot: string): {
  readonly hasGit: boolean;
  readonly hasPackageJson: boolean;
  readonly hasPythonTests: boolean;
} {
  return {
    hasGit: NodeFS.existsSync(NodePath.join(workspaceRoot, ".git")),
    hasPackageJson: NodeFS.existsSync(NodePath.join(workspaceRoot, "package.json")),
    hasPythonTests:
      NodeFS.existsSync(NodePath.join(workspaceRoot, "pyproject.toml")) ||
      NodeFS.existsSync(NodePath.join(workspaceRoot, "pytest.ini")),
  };
}

/**
 * Inspects workspace capabilities and task intent to propose an appropriate
 * verification command, never falling back to `git status --short` in non-Git folders.
 */
export function discoverVerificationCommand(workspaceRoot: string, task: string): string | null {
  if (isReadOnlyTask(task)) return null;
  if (resolveHtmlArtifact(task)) return "verify:html";
  const wantsTests = /\b(unit\s+tests?|test\s+suite|tests?|vitest|jest|typecheck|pytest)\b/i.test(
    task,
  );
  const caps = detectWorkspaceCapabilities(workspaceRoot);
  const pkgPath = NodePath.join(workspaceRoot, "package.json");
  if (caps.hasPackageJson) {
    try {
      const pkg = JSON.parse(NodeFS.readFileSync(pkgPath, "utf8")) as {
        readonly scripts?: Readonly<Record<string, string>>;
        readonly packageManager?: string;
        readonly devDependencies?: Readonly<Record<string, string>>;
        readonly dependencies?: Readonly<Record<string, string>>;
      };
      const scripts = pkg.scripts ?? {};
      const deps = { ...pkg.dependencies, ...pkg.devDependencies };
      if (wantsTests) {
        if ("vite-plus" in deps || pkg.packageManager?.startsWith("vp")) {
          return "vp test run";
        }
        if (scripts.test && !scripts.test.includes("no test specified")) {
          if (pkg.packageManager?.startsWith("pnpm")) return "pnpm test";
          return "npm test";
        }
        if ("vitest" in deps) return "npx vitest run";
      }
      if ("typecheck" in scripts) {
        return pkg.packageManager?.startsWith("pnpm") ? "pnpm run typecheck" : "npm run typecheck";
      }
    } catch {
      // Ignore invalid package.json
    }
  }
  if (wantsTests && caps.hasPythonTests) {
    return "pytest";
  }
  if (/\bhtml\b|index\.html/i.test(task)) {
    return "verify:html";
  }
  if (wantsTests && caps.hasPackageJson) {
    return "npx vitest run";
  }
  return caps.hasGit ? "git status --short" : null;
}

/**
 * Deterministic complexity classifier so simple tasks avoid multi-agent overhead.
 */
export function classifyTaskComplexity(task: string): TaskComplexity {
  if (isReadOnlyTask(task)) {
    return "simple";
  }
  const normalized = task.toLowerCase();
  const wordCount = task.trim().split(/\s+/).length;
  if (
    wordCount >= 18 ||
    /\b(refactor|architecture|multi-file|migrate|review|end-to-end|orchestrat|suite|parallel|independently\s+review)\b/.test(
      normalized,
    )
  ) {
    return "complex";
  }
  if (
    wordCount >= 7 ||
    /\b(fix|implement|add|update|test|verify|bug|feature|utility|create|html)\b/.test(normalized)
  ) {
    return "standard";
  }
  return "simple";
}

export class WorkflowEngine {
  readonly #deps: WorkflowEngineDeps;
  readonly #activeRuns = new Map<string, Promise<WorkflowPlan>>();

  constructor(deps: WorkflowEngineDeps) {
    this.#deps = deps;
  }

  #emit(plan: WorkflowPlan): WorkflowPlan {
    this.#deps.store.upsert(plan);
    this.#deps.onDidChange?.(plan);
    return plan;
  }

  #mutatePlan(workflowId: string, updater: (current: WorkflowPlan) => WorkflowPlan): WorkflowPlan {
    const current = this.#deps.store.get(workflowId)!;
    return this.#emit(updater(current));
  }

  createPlan(input: {
    readonly workspaceRoot: string;
    readonly environmentId: string;
    readonly projectId?: string | undefined;
    readonly threadId?: string | undefined;
    readonly task: string;
    readonly policy?: RoutingPolicy | undefined;
    readonly permissionPolicy?: StepPermissionScope | undefined;
    readonly budget?: Partial<ExecutionBudget> | undefined;
    readonly verificationCommand?: string | undefined;
    readonly complexityOverride?: TaskComplexity | undefined;
    readonly parallelSubtasks?:
      | ReadonlyArray<{ readonly title: string; readonly write?: boolean }>
      | undefined;
  }): WorkflowPlan {
    const now = new Date().toISOString();
    const prefs = this.#deps.getPreferences?.();
    const policy = input.policy ?? prefs?.defaultPolicy ?? "balanced";
    const permissionPolicy = input.permissionPolicy ?? "write";
    const extractedMaxRuns = extractBudgetConstraint(input.task);

    const baseBudget: ExecutionBudget = {
      ...DEFAULT_EXECUTION_BUDGET,
      ...(prefs
        ? {
            maxAgentRuns: prefs.maxAgentRuns,
            maxRetries: prefs.maxRetries,
            maxParallelAgents: prefs.maxParallelAgents,
            quotaReservePercent: prefs.quotaReservePercent,
            allowCrossProviderHandoff: prefs.allowCrossProviderHandoff,
            ...(prefs.allowedProviders.length > 0
              ? { allowedProviders: prefs.allowedProviders }
              : {}),
            ...(prefs.allowedModels.length > 0 ? { allowedModels: prefs.allowedModels } : {}),
          }
        : {}),
      ...input.budget,
      ...(extractedMaxRuns !== null && input.budget?.maxAgentRuns === undefined
        ? { maxAgentRuns: extractedMaxRuns }
        : {}),
    };

    const complexity = input.complexityOverride ?? classifyTaskComplexity(input.task);
    const providers = this.#deps.getProviders();

    const routeStep = (
      role: OrchestrationRole,
      needsReasoning: boolean,
      preferDifferentFrom?: { readonly instanceId: ProviderInstanceId; readonly model: string },
    ) =>
      selectModelForRole({
        providers,
        role,
        requiredCapabilities: { reasoning: needsReasoning },
        policy,
        budget: baseBudget,
        preferences: prefs,
        preferDifferentFrom,
      });

    const verifyCmd =
      input.verificationCommand && isAllowlistedDeterministicCommand(input.verificationCommand)
        ? input.verificationCommand
        : discoverVerificationCommand(input.workspaceRoot, input.task);

    const steps: WorkflowStep[] = [];

    if (input.parallelSubtasks && input.parallelSubtasks.length > 0) {
      const implIds: string[] = [];
      input.parallelSubtasks.forEach((sub, idx) => {
        const id = `implement-${idx + 1}`;
        implIds.push(id);
        const route = routeStep("implementer", true);
        steps.push({
          id,
          title: sub.title,
          role: "implementer",
          kind: "agent",
          dependsOn: [],
          permissionScope: sub.write === false ? "read" : permissionPolicy,
          requiredCapabilities: { reasoning: true },
          providerInstanceId: route.selected?.instanceId,
          driverKind: route.selected?.driver,
          model: route.selected?.model,
          modelDisplayName: route.selected?.modelDisplayName,
          routingReason: route.selected?.reason ?? route.rejectedReasons.join("; "),
          expectedOutputs: ["Implementation changes"],
          verificationCriteria: ["Changes match task requirements"],
          status: "awaiting_approval",
          retryCount: 0,
        });
      });
      if (verifyCmd !== null) {
        steps.push({
          id: "verify-deterministic",
          title: "Run verification suite",
          role: "test_executor",
          kind: "deterministic",
          dependsOn: implIds,
          permissionScope: "read",
          requiredCapabilities: {},
          command: verifyCmd,
          expectedOutputs: ["Exit code 0"],
          verificationCriteria: ["Verification command exits with 0"],
          status: "awaiting_approval",
          retryCount: 0,
        });
      }
    } else if (complexity === "simple") {
      const readOnly = isReadOnlyTask(input.task);
      const role: OrchestrationRole = readOnly ? "researcher" : "implementer";
      const route = routeStep(role, false);
      steps.push({
        id: "execute",
        title: readOnly ? "Analyze workspace" : "Direct execution",
        role,
        kind: "agent",
        dependsOn: [],
        permissionScope: readOnly ? "read" : permissionPolicy,
        requiredCapabilities: {},
        providerInstanceId: route.selected?.instanceId,
        driverKind: route.selected?.driver,
        model: route.selected?.model,
        modelDisplayName: route.selected?.modelDisplayName,
        routingReason: route.selected?.reason ?? route.rejectedReasons.join("; "),
        expectedOutputs: ["Task result"],
        verificationCriteria: ["Task completed"],
        status: "awaiting_approval",
        retryCount: 0,
      });
      if (!readOnly && verifyCmd !== null) {
        steps.push({
          id: "verify",
          title: verifyCmd === "verify:html" ? "Verify HTML artifact" : "Run verification suite",
          role: "test_executor",
          kind: "deterministic",
          dependsOn: ["execute"],
          permissionScope: "read",
          requiredCapabilities: {},
          command: verifyCmd,
          expectedOutputs: ["Verification passed"],
          verificationCriteria: ["Exit code 0"],
          status: "awaiting_approval",
          retryCount: 0,
        });
      }
    } else if (
      complexity === "standard" ||
      (policy === "quota_saver" && !/\breview\b/i.test(input.task)) ||
      baseBudget.maxAgentRuns <= 2
    ) {
      const implRoute = routeStep("implementer", false);
      const canReview = baseBudget.maxAgentRuns >= 2 && /\breview\b/i.test(input.task);
      steps.push({
        id: "implement",
        title: "Implement requested change",
        role: "implementer",
        kind: "agent",
        dependsOn: [],
        permissionScope: permissionPolicy,
        requiredCapabilities: {},
        providerInstanceId: implRoute.selected?.instanceId,
        driverKind: implRoute.selected?.driver,
        model: implRoute.selected?.model,
        modelDisplayName: implRoute.selected?.modelDisplayName,
        routingReason: implRoute.selected?.reason ?? implRoute.rejectedReasons.join("; "),
        expectedOutputs: ["Code and tests"],
        verificationCriteria: ["Implementation matches request"],
        status: "awaiting_approval",
        retryCount: 0,
      });
      if (verifyCmd !== null) {
        steps.push({
          id: "verify",
          title: verifyCmd === "verify:html" ? "Verify HTML artifact" : "Run verification suite",
          role: "test_executor",
          kind: "deterministic",
          dependsOn: ["implement"],
          permissionScope: "read",
          requiredCapabilities: {},
          command: verifyCmd,
          expectedOutputs: ["Test output"],
          verificationCriteria: ["Exit code 0"],
          status: "awaiting_approval",
          retryCount: 0,
        });
      }
      if (canReview) {
        const implChoice = implRoute.selected
          ? { instanceId: implRoute.selected.instanceId, model: implRoute.selected.model }
          : undefined;
        const revRoute = routeStep("reviewer", true, implChoice);
        const independence =
          revRoute.selected &&
          implChoice &&
          (revRoute.selected.instanceId !== implChoice.instanceId ||
            revRoute.selected.model !== implChoice.model)
            ? "cross_model"
            : "separate_run_same_model";
        steps.push({
          id: "review",
          title: "Independent review",
          role: "reviewer",
          kind: "agent",
          dependsOn: [verifyCmd !== null ? "verify" : "implement"],
          permissionScope: "read",
          requiredCapabilities: { reasoning: true },
          optional: true,
          reviewIndependence: revRoute.selected ? independence : undefined,
          providerInstanceId: revRoute.selected?.instanceId,
          driverKind: revRoute.selected?.driver,
          model: revRoute.selected?.model,
          modelDisplayName: revRoute.selected?.modelDisplayName,
          routingReason: revRoute.selected?.reason ?? revRoute.rejectedReasons.join("; "),
          expectedOutputs: ["Review findings"],
          verificationCriteria: ["No confirmed defects"],
          status: "awaiting_approval",
          retryCount: 0,
        });
      }
    } else {
      // Complex task: if maxAgentRuns >= 3, include planner + implement + verify + reviewer (capped cleanly)
      const includePlanner = baseBudget.maxAgentRuns >= 3;
      const planRoute = includePlanner ? routeStep("planner", false) : undefined;
      const implRoute = routeStep("implementer", true);
      const implChoice = implRoute.selected
        ? { instanceId: implRoute.selected.instanceId, model: implRoute.selected.model }
        : undefined;
      const revRoute = routeStep("reviewer", true, implChoice);
      const independence =
        revRoute.selected &&
        implChoice &&
        (revRoute.selected.instanceId !== implChoice.instanceId ||
          revRoute.selected.model !== implChoice.model)
          ? "cross_model"
          : "separate_run_same_model";

      if (includePlanner && planRoute) {
        steps.push({
          id: "plan",
          title: "Plan requirements & tests",
          role: "planner",
          kind: "agent",
          dependsOn: [],
          permissionScope: "read",
          requiredCapabilities: {},
          optional: true,
          providerInstanceId: planRoute.selected?.instanceId,
          driverKind: planRoute.selected?.driver,
          model: planRoute.selected?.model,
          modelDisplayName: planRoute.selected?.modelDisplayName,
          routingReason: planRoute.selected?.reason ?? planRoute.rejectedReasons.join("; "),
          expectedOutputs: ["Scoped execution plan"],
          verificationCriteria: ["Target files identified"],
          status: "awaiting_approval",
          retryCount: 0,
        });
      }
      steps.push({
        id: "implement",
        title: "Implement changes & tests",
        role: "implementer",
        kind: "agent",
        dependsOn: includePlanner ? ["plan"] : [],
        permissionScope: permissionPolicy,
        requiredCapabilities: { reasoning: true },
        providerInstanceId: implRoute.selected?.instanceId,
        driverKind: implRoute.selected?.driver,
        model: implRoute.selected?.model,
        modelDisplayName: implRoute.selected?.modelDisplayName,
        routingReason: implRoute.selected?.reason ?? implRoute.rejectedReasons.join("; "),
        expectedOutputs: ["Updated files and unit tests"],
        verificationCriteria: ["Acceptance criteria satisfied"],
        status: "awaiting_approval",
        retryCount: 0,
      });
      if (verifyCmd !== null) {
        steps.push({
          id: "verify",
          title: verifyCmd === "verify:html" ? "Verify HTML artifact" : "Run verification suite",
          role: "test_executor",
          kind: "deterministic",
          dependsOn: ["implement"],
          permissionScope: "read",
          requiredCapabilities: {},
          command: verifyCmd,
          expectedOutputs: ["Test/check results"],
          verificationCriteria: ["Exit code 0"],
          status: "awaiting_approval",
          retryCount: 0,
        });
      }
      steps.push({
        id: "review",
        title: "Independent review",
        role: "reviewer",
        kind: "agent",
        dependsOn: [verifyCmd !== null ? "verify" : "implement"],
        permissionScope: "read",
        requiredCapabilities: { reasoning: true },
        optional: true,
        reviewIndependence: revRoute.selected ? independence : undefined,
        providerInstanceId: revRoute.selected?.instanceId,
        driverKind: revRoute.selected?.driver,
        model: revRoute.selected?.model,
        modelDisplayName: revRoute.selected?.modelDisplayName,
        routingReason: revRoute.selected?.reason ?? revRoute.rejectedReasons.join("; "),
        expectedOutputs: ["Review findings"],
        verificationCriteria: ["No confirmed defects"],
        status: "awaiting_approval",
        retryCount: 0,
      });
    }

    const agentCount = steps.filter((s) => s.kind === "agent").length;
    const budget: ExecutionBudget = {
      ...baseBudget,
      maxRetries: Math.min(
        baseBudget.maxRetries,
        Math.max(0, baseBudget.maxAgentRuns - agentCount),
      ),
    };

    const plan: WorkflowPlan = {
      workflowId: `wf-${NodeCrypto.randomUUID().slice(0, 8)}`,
      workspaceRoot: input.workspaceRoot,
      environmentId: input.environmentId,
      projectId: input.projectId,
      ...(input.threadId ? { threadId: input.threadId } : {}),
      originalTask: input.task,
      complexity,
      policy,
      permissionPolicy,
      budget,
      steps,
      status: "awaiting_approval",
      createdAt: now,
      updatedAt: now,
      usedAgentRuns: 0,
      usedDeterministicOps: 0,
      usedRetries: 0,
    };

    return this.#emit(plan);
  }

  /**
   * Edits a pre-approval workflow plan (step assignments, reasoning effort, budget, or removing
   * an optional step). Invalidates prior approval and re-validates.
   */
  updatePlan(
    workflowId: string,
    patch: {
      readonly policy?: RoutingPolicy | undefined;
      readonly budget?: Partial<ExecutionBudget> | undefined;
      readonly stepAssignments?:
        | Readonly<
            Record<
              string,
              {
                readonly providerInstanceId: ProviderInstanceId;
                readonly driverKind: ProviderDriverKind;
                readonly model: string;
                readonly modelDisplayName?: string | undefined;
                readonly reasoningEffort?: string | undefined;
              }
            >
          >
        | undefined;
      readonly removeStepId?: string | undefined;
      readonly verificationCommand?: string | undefined;
    },
  ): WorkflowPlan {
    const existing = this.#deps.store.get(workflowId);
    if (!existing) throw new Error(`Unknown workflow: ${workflowId}`);
    if (existing.status === "running" || existing.status === "completed") {
      throw new Error(`Cannot edit workflow in "${existing.status}" state.`);
    }

    let nextSteps = [...existing.steps];
    if (patch.removeStepId) {
      const target = nextSteps.find((s) => s.id === patch.removeStepId);
      if (target?.optional) {
        nextSteps = nextSteps
          .filter((s) => s.id !== patch.removeStepId)
          .map((s) => ({
            ...s,
            dependsOn: s.dependsOn.flatMap((d) =>
              d === patch.removeStepId ? target.dependsOn : [d],
            ),
          }));
      }
    }

    if (patch.stepAssignments) {
      nextSteps = nextSteps.map((s) => {
        const assign = patch.stepAssignments![s.id];
        if (!assign) return s;
        return {
          ...s,
          providerInstanceId: assign.providerInstanceId,
          driverKind: assign.driverKind,
          model: assign.model,
          modelDisplayName: assign.modelDisplayName ?? assign.model,
          reasoningEffort: assign.reasoningEffort,
          routingReason: `Assigned by user (${assign.modelDisplayName ?? assign.model}).`,
        };
      });
    }

    if (patch.verificationCommand) {
      if (!isAllowlistedDeterministicCommand(patch.verificationCommand)) {
        throw new Error(
          `Rejected non-allowlisted verification command: ${patch.verificationCommand}`,
        );
      }
      nextSteps = nextSteps.map((s) =>
        s.kind === "deterministic" ? { ...s, command: patch.verificationCommand } : s,
      );
    }

    const nextPlan: WorkflowPlan = {
      ...existing,
      policy: patch.policy ?? existing.policy,
      budget: { ...existing.budget, ...patch.budget },
      steps: nextSteps,
      approvedAt: undefined,
      status: "awaiting_approval",
      updatedAt: new Date().toISOString(),
    };

    return this.#emit(nextPlan);
  }

  approveAndRun(
    workflowId: string,
    overrides?: ReadonlyMap<
      string,
      { readonly instanceId: ProviderInstanceId; readonly model: string }
    >,
  ): Promise<WorkflowPlan> {
    const existing = this.#deps.store.get(workflowId);
    if (!existing) throw new Error(`Unknown workflow: ${workflowId}`);
    this.#deps.assertAuthorized?.(existing.permissionPolicy);
    if (existing.status !== "awaiting_approval") {
      throw new Error("Only a workflow awaiting approval can be started.");
    }

    const updatedSteps = existing.steps.map((step) => {
      const override = overrides?.get(step.id);
      return {
        ...step,
        ...(override ? { providerInstanceId: override.instanceId, model: override.model } : {}),
        status: step.status === "completed" ? ("completed" as const) : ("queued" as const),
      };
    });

    const candidate: WorkflowPlan = {
      ...existing,
      steps: updatedSteps,
      status: "queued",
      approvedAt: existing.approvedAt ?? new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const validation = validateWorkflowPlan(candidate);
    if (!validation.valid) {
      throw new Error(`Cannot approve invalid workflow: ${validation.errors.join("; ")}`);
    }

    if (!this.#deps.store.acquireRunLock(workflowId)) {
      throw new Error(`Workflow ${workflowId} is already locked by another window or process.`);
    }

    this.#emit(candidate);
    return this.#runLoop(workflowId).finally(() => {
      this.#deps.store.releaseRunLock(workflowId);
    });
  }

  pause(workflowId: string): WorkflowPlan {
    const plan = this.#deps.store.get(workflowId);
    if (
      !plan?.approvedAt ||
      (plan.status !== "running" &&
        plan.status !== "queued" &&
        plan.status !== "awaiting_agent_approval")
    ) {
      throw new Error("Only an approved, active workflow can be paused.");
    }
    return this.#emit({ ...plan, status: "paused", updatedAt: new Date().toISOString() });
  }

  resume(workflowId: string): Promise<WorkflowPlan> {
    const plan = this.#deps.store.get(workflowId);
    if (!plan) throw new Error(`Unknown workflow: ${workflowId}`);
    if (plan.status === "interrupted_unknown") {
      throw new Error("Cannot resume an interrupted workflow with an unknown execution outcome.");
    }
    if (!plan.approvedAt || plan.status !== "paused") {
      throw new Error("Only an approved, paused workflow can be resumed.");
    }
    if (
      plan.steps.some(
        (step) => step.status === "running" || step.status === "awaiting_agent_approval",
      )
    ) {
      throw new Error("The paused workflow has an unresolved execution outcome.");
    }
    this.#deps.assertAuthorized?.(plan.permissionPolicy);
    if (!this.#deps.store.acquireRunLock(workflowId)) {
      throw new Error(`Workflow ${workflowId} is already locked by another window or process.`);
    }
    const nextSteps = plan.steps.map((s) =>
      s.status === "paused" ? { ...s, status: "queued" as const } : s,
    );
    this.#emit({
      ...plan,
      steps: nextSteps,
      status: "running",
      updatedAt: new Date().toISOString(),
    });
    return this.#runLoop(workflowId).finally(() => {
      this.#deps.store.releaseRunLock(workflowId);
    });
  }

  async cancel(workflowId: string): Promise<WorkflowPlan> {
    const plan = this.#deps.store.get(workflowId);
    if (!plan) throw new Error(`Unknown workflow: ${workflowId}`);
    if (isTerminalWorkflowStatus(plan.status)) return plan;
    const cancelled = this.#emit({
      ...plan,
      status: "cancelled",
      steps: plan.steps.map((step) =>
        step.status === "completed" ? step : { ...step, status: "cancelled" },
      ),
      updatedAt: new Date().toISOString(),
    });
    const interrupt = this.#deps.interruptThread;
    if (interrupt) {
      await Promise.allSettled(
        plan.steps.flatMap((step) =>
          (step.status === "running" || step.status === "awaiting_agent_approval") && step.threadId
            ? [interrupt(step.threadId)]
            : [],
        ),
      );
    }
    return cancelled;
  }

  #runLoop(workflowId: string): Promise<WorkflowPlan> {
    const inFlight = this.#activeRuns.get(workflowId);
    if (inFlight) return inFlight;

    const run = this.#executeLoop(workflowId).finally(() => {
      this.#activeRuns.delete(workflowId);
    });
    this.#activeRuns.set(workflowId, run);
    return run;
  }

  async #executeLoop(workflowId: string): Promise<WorkflowPlan> {
    let plan = this.#deps.store.get(workflowId)!;
    if (plan.status === "queued") {
      plan = this.#emit({ ...plan, status: "running", updatedAt: new Date().toISOString() });
    }

    while (true) {
      plan = this.#deps.store.get(workflowId)!;
      if (
        plan.status === "paused" ||
        plan.status === "cancelled" ||
        plan.status === "failed" ||
        plan.status === "interrupted_unknown"
      ) {
        return plan;
      }

      const completedIds = new Set(
        plan.steps.filter((s) => s.status === "completed").map((s) => s.id),
      );
      if (completedIds.size === plan.steps.length) {
        return this.#emit({
          ...plan,
          status: "completed",
          completedAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
      }

      const ready = plan.steps.filter(
        (s) => s.status === "queued" && s.dependsOn.every((dep) => completedIds.has(dep)),
      );
      if (ready.length === 0) {
        const hasFailed = plan.steps.some((s) => s.status === "failed");
        return this.#emit({
          ...plan,
          status: hasFailed ? "failed" : "blocked",
          error: plan.steps.find((step) => step.error)?.error,
          updatedAt: new Date().toISOString(),
        });
      }

      const batch: WorkflowStep[] = [];
      let writeInSharedCheckout = false;
      for (const candidate of ready) {
        if (batch.length >= plan.budget.maxParallelAgents) break;
        if (candidate.permissionScope === "write") {
          if (writeInSharedCheckout && !this.#deps.allocateWorktree) {
            continue;
          }
          writeInSharedCheckout = true;
        }
        batch.push(candidate);
      }

      await Promise.all(batch.map((step) => this.#executeSingleStep(workflowId, step.id)));
    }
  }

  async #executeSingleStep(workflowId: string, stepId: string): Promise<void> {
    const plan = this.#deps.store.get(workflowId)!;
    const step = plan.steps.find((s) => s.id === stepId);
    if (!step || step.status === "completed") return;

    if (step.kind === "deterministic") {
      const parsed = step.command ? parseStructuredDeterministicCommand(step.command) : null;
      if (!parsed) {
        this.#updateStep(workflowId, stepId, {
          status: "failed",
          error: `Rejected non-allowlisted deterministic command: ${step.command ?? ""}`,
        });
        return;
      }
      this.#updateStep(workflowId, stepId, {
        status: "running",
        startedAt: new Date().toISOString(),
      });
      const res = await this.#deps
        .executeDeterministicStep(plan.workspaceRoot, parsed, plan)
        .catch((error: unknown) => ({
          exitCode: 1,
          outputSummary: error instanceof Error ? error.message : String(error),
        }));
      const current = this.#deps.store.get(workflowId)!;
      if (current.status !== "running") return;
      this.#emit({
        ...current,
        usedDeterministicOps: current.usedDeterministicOps + 1,
        steps: current.steps.map((s) =>
          s.id === stepId
            ? {
                ...s,
                status: res.exitCode === 0 ? ("completed" as const) : ("failed" as const),
                exitCode: res.exitCode,
                outputSummary: res.outputSummary,
                error: res.exitCode === 0 ? undefined : `Command exited with code ${res.exitCode}`,
                completedAt: new Date().toISOString(),
              }
            : s,
        ),
        updatedAt: new Date().toISOString(),
      });
      return;
    }

    const executeAgentStep = this.#deps.executeAgentStep;
    if (!executeAgentStep) {
      this.#updateStep(workflowId, stepId, {
        status: "blocked",
        error:
          this.#deps.agentExecutionUnavailableReason ?? "Workflow agent execution is unavailable.",
      });
      return;
    }

    // Atomic budget reservation BEFORE invoking inference so concurrent steps cannot exceed maxAgentRuns.
    const latestBeforeWorktree = this.#deps.store.get(workflowId)!;
    if (latestBeforeWorktree.usedAgentRuns >= latestBeforeWorktree.budget.maxAgentRuns) {
      this.#updateStep(workflowId, stepId, {
        status: "blocked",
        error: `Execution budget exhausted: maxAgentRuns (${latestBeforeWorktree.budget.maxAgentRuns}) reached.`,
      });
      return;
    }

    const providers = this.#deps.getProviders();
    let instanceId = step.providerInstanceId;
    let model = step.model;
    if (!instanceId || !model) {
      const route = selectModelForRole({
        providers,
        role: step.role,
        requiredCapabilities: step.requiredCapabilities,
        policy: latestBeforeWorktree.policy,
        budget: latestBeforeWorktree.budget,
        preferences: this.#deps.getPreferences?.(),
      });
      if (!route.selected) {
        this.#updateStep(workflowId, stepId, {
          status: "blocked",
          error: `No eligible model available: ${route.rejectedReasons.join("; ")}`,
        });
        return;
      }
      instanceId = route.selected.instanceId;
      model = route.selected.model;
    }

    let worktreePath = step.worktreePath;
    if (
      step.permissionScope === "write" &&
      !worktreePath &&
      this.#deps.allocateWorktree &&
      latestBeforeWorktree.steps.filter(
        (s) => s.status === "running" && s.permissionScope === "write",
      ).length > 0
    ) {
      worktreePath = (await this.#deps.allocateWorktree(workflowId, stepId)) ?? undefined;
    }

    let budgetExhausted = false;
    const reserved = this.#mutatePlan(workflowId, (current) => {
      if (current.usedAgentRuns >= current.budget.maxAgentRuns) {
        budgetExhausted = true;
        return {
          ...current,
          steps: current.steps.map((s) =>
            s.id === stepId
              ? {
                  ...s,
                  status: "blocked" as const,
                  error: `Execution budget exhausted: maxAgentRuns (${current.budget.maxAgentRuns}) reached.`,
                }
              : s,
          ),
          updatedAt: new Date().toISOString(),
        };
      }
      return {
        ...current,
        usedAgentRuns: current.usedAgentRuns + 1,
        steps: current.steps.map((s) =>
          s.id === stepId
            ? {
                ...s,
                status: "running" as const,
                providerInstanceId: instanceId,
                model,
                worktreePath,
                startedAt: new Date().toISOString(),
              }
            : s,
        ),
        updatedAt: new Date().toISOString(),
      };
    });
    if (budgetExhausted) return;

    const completedSummaries = reserved.steps
      .filter((s) => s.status === "completed" && s.outputSummary)
      .map((s) => ({ stepId: s.id, summary: s.outputSummary! }));
    const relevantFiles = reserved.steps.flatMap((s) => s.changedFiles ?? []);
    const diffRef = reserved.steps.findLast((s) => s.diffRef)?.diffRef;
    const testEvidence = reserved.steps.findLast(
      (s) => s.kind === "deterministic" && s.outputSummary,
    )?.outputSummary;

    const prompt = buildRoleContextHandoff({
      originalTask: reserved.originalTask,
      role: step.role,
      verificationCriteria: step.verificationCriteria,
      completedSummaries,
      relevantFiles,
      diffRef,
      testEvidence,
    });

    try {
      const result = await executeAgentStep({
        workflowId,
        step: { ...step, providerInstanceId: instanceId, model, worktreePath },
        providerInstanceId: instanceId,
        model,
        prompt,
        worktreePath,
        onProgress: (progress) => {
          const snap = this.#deps.store.get(workflowId);
          if (!snap || snap.status === "cancelled" || snap.status === "paused") return;
          this.#emit({
            ...snap,
            steps: snap.steps.map((s) =>
              s.id === stepId
                ? {
                    ...s,
                    ...(progress.threadId ? { threadId: progress.threadId } : {}),
                    ...(progress.outputSummary !== undefined
                      ? { outputSummary: progress.outputSummary }
                      : {}),
                    ...(progress.toolSummaries !== undefined
                      ? { toolSummaries: progress.toolSummaries }
                      : {}),
                  }
                : s,
            ),
            updatedAt: new Date().toISOString(),
          });
        },
      });
      const current = this.#deps.store.get(workflowId)!;
      if (current.status === "cancelled" || current.status === "paused") return;
      this.#emit({
        ...current,
        steps: current.steps.map((s) =>
          s.id === stepId
            ? {
                ...s,
                status:
                  result.reviewStatus === "changes_requested"
                    ? ("failed" as const)
                    : ("completed" as const),
                threadId: result.threadId,
                outputSummary: result.outputSummary,
                toolSummaries: result.toolSummaries,
                changedFiles: result.changedFiles,
                diffRef: result.diffRef,
                checkpointRef: result.checkpointRef,
                error:
                  result.reviewStatus === "changes_requested"
                    ? "Reviewer requested changes."
                    : undefined,
                completedAt: new Date().toISOString(),
              }
            : s,
        ),
        updatedAt: new Date().toISOString(),
      });
    } catch (error) {
      const current = this.#deps.store.get(workflowId)!;
      if (current.status !== "running") return;
      const latestStep = current.steps.find((s) => s.id === stepId)!;
      if (
        error instanceof AgentDispatchRejected &&
        latestStep.retryCount < current.budget.maxRetries &&
        current.usedRetries < current.budget.maxRetries &&
        current.usedAgentRuns < current.budget.maxAgentRuns &&
        current.budget.allowCrossProviderHandoff !== false
      ) {
        const fallback = selectModelForRole({
          providers: this.#deps.getProviders(),
          role: step.role,
          requiredCapabilities: step.requiredCapabilities,
          policy: current.policy,
          budget: current.budget,
          preferences: this.#deps.getPreferences?.(),
          excludeInstanceIds: new Set([instanceId]),
        });
        if (fallback.selected) {
          this.#emit({
            ...current,
            usedRetries: current.usedRetries + 1,
            steps: current.steps.map((s) =>
              s.id === stepId
                ? {
                    ...s,
                    status: "queued" as const,
                    providerInstanceId: fallback.selected!.instanceId,
                    driverKind: fallback.selected!.driver,
                    model: fallback.selected!.model,
                    modelDisplayName: fallback.selected!.modelDisplayName,
                    routingReason: `Fallback after provider failure: ${fallback.selected!.reason}`,
                    retryCount: s.retryCount + 1,
                  }
                : s,
            ),
            updatedAt: new Date().toISOString(),
          });
          return;
        }
      }
      this.#emit({
        ...current,
        status: "interrupted_unknown",
        error: "Agent execution ended without a confirmed outcome.",
        steps: current.steps.map((s) =>
          s.id === stepId
            ? {
                ...s,
                status: "interrupted_unknown" as const,
                error: error instanceof Error ? error.message : String(error),
                completedAt: new Date().toISOString(),
              }
            : s,
        ),
        updatedAt: new Date().toISOString(),
      });
    }
  }

  #updateStep(workflowId: string, stepId: string, patch: Partial<WorkflowStep>): void {
    const current = this.#deps.store.get(workflowId);
    if (!current) return;
    this.#emit({
      ...current,
      steps: current.steps.map((s) => (s.id === stepId ? { ...s, ...patch } : s)),
      updatedAt: new Date().toISOString(),
    });
  }
}
