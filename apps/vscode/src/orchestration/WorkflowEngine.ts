import * as NodeCrypto from "node:crypto";
import type { ProviderInstanceId, ServerProvider } from "@t3tools/contracts";
import {
  DEFAULT_EXECUTION_BUDGET,
  isTerminalWorkflowStatus,
  validateWorkflowPlan,
  type ExecutionBudget,
  type OrchestrationRole,
  type RoutingPolicy,
  type StepPermissionScope,
  type TaskComplexity,
  type WorkflowPlan,
  type WorkflowStep,
} from "./OrchestrationContracts.ts";
import { buildRoleContextHandoff, selectModelForRole } from "./ModelRouter.ts";
import type { WorkflowStore } from "./WorkflowStore.ts";

export interface AgentExecutionRequest {
  readonly workflowId: string;
  readonly step: WorkflowStep;
  readonly providerInstanceId: ProviderInstanceId;
  readonly model: string;
  readonly prompt: string;
  readonly worktreePath?: string | undefined;
}

export interface AgentExecutionResult {
  readonly threadId: string;
  readonly outputSummary: string;
  readonly changedFiles?: ReadonlyArray<string> | undefined;
  readonly diffRef?: string | undefined;
  readonly checkpointRef?: string | undefined;
  readonly reviewStatus?: "approved" | "changes_requested" | undefined;
}

export interface DeterministicExecutionResult {
  readonly exitCode: number;
  readonly outputSummary: string;
}

export interface WorkflowEngineDeps {
  readonly store: WorkflowStore;
  readonly getProviders: () => ReadonlyArray<ServerProvider>;
  readonly executeAgentStep: (request: AgentExecutionRequest) => Promise<AgentExecutionResult>;
  readonly executeDeterministicStep: (
    workspaceRoot: string,
    command: string,
  ) => Promise<DeterministicExecutionResult>;
  readonly interruptThread?: ((threadId: string) => Promise<void>) | undefined;
  readonly allocateWorktree?:
    | ((workflowId: string, stepId: string) => Promise<string | null>)
    | undefined;
  readonly assertAuthorized?: ((permissionPolicy: StepPermissionScope) => void) | undefined;
  readonly onDidChange?: ((plan: WorkflowPlan) => void) | undefined;
}

const ALLOWED_DETERMINISTIC_PREFIXES = [
  "vp test",
  "vp run",
  "pnpm test",
  "npm test",
  "git diff",
  "git status",
  "shasum",
] as const;

export function isAllowlistedDeterministicCommand(command: string): boolean {
  const trimmed = command.trim();
  if (/[;&|`$<>]/.test(trimmed)) return false;
  return ALLOWED_DETERMINISTIC_PREFIXES.some(
    (prefix) => trimmed === prefix || trimmed.startsWith(`${prefix} `),
  );
}

/**
 * Deterministic complexity classifier so simple tasks avoid multi-agent overhead.
 */
export function classifyTaskComplexity(task: string): TaskComplexity {
  const normalized = task.toLowerCase();
  const wordCount = task.trim().split(/\s+/).length;
  if (
    wordCount >= 18 ||
    /\b(refactor|architecture|multi-file|migrate|review|end-to-end|orchestrat|suite|parallel)\b/.test(
      normalized,
    )
  ) {
    return "complex";
  }
  if (wordCount >= 7 || /\b(fix|implement|add|update|test|verify|bug|feature)\b/.test(normalized)) {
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

  createPlan(input: {
    readonly workspaceRoot: string;
    readonly environmentId: string;
    readonly projectId?: string | undefined;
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
    const policy = input.policy ?? "balanced";
    const permissionPolicy = input.permissionPolicy ?? "write";
    const budget: ExecutionBudget = { ...DEFAULT_EXECUTION_BUDGET, ...input.budget };
    const complexity = input.complexityOverride ?? classifyTaskComplexity(input.task);
    const providers = this.#deps.getProviders();

    const routeStep = (role: OrchestrationRole, needsReasoning: boolean) =>
      selectModelForRole({
        providers,
        role,
        requiredCapabilities: { reasoning: needsReasoning },
        policy,
        budget,
      });

    const steps: WorkflowStep[] = [];
    const verifyCmd =
      input.verificationCommand && isAllowlistedDeterministicCommand(input.verificationCommand)
        ? input.verificationCommand
        : "git status --short";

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
          routingReason: route.selected?.reason ?? route.rejectedReasons.join("; "),
          expectedOutputs: ["Implementation changes"],
          verificationCriteria: ["Changes match task requirements"],
          status: "awaiting_approval",
          retryCount: 0,
        });
      });
      steps.push({
        id: "verify-deterministic",
        title: "Run deterministic verification",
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
    } else if (complexity === "simple") {
      const route = routeStep("implementer", false);
      steps.push({
        id: "execute",
        title: "Direct execution",
        role: "implementer",
        kind: "agent",
        dependsOn: [],
        permissionScope: permissionPolicy,
        requiredCapabilities: {},
        providerInstanceId: route.selected?.instanceId,
        driverKind: route.selected?.driver,
        model: route.selected?.model,
        routingReason: route.selected?.reason ?? route.rejectedReasons.join("; "),
        expectedOutputs: ["Task result"],
        verificationCriteria: ["Task completed"],
        status: "awaiting_approval",
        retryCount: 0,
      });
    } else if (complexity === "standard") {
      const implRoute = routeStep("implementer", false);
      steps.push(
        {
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
          routingReason: implRoute.selected?.reason ?? implRoute.rejectedReasons.join("; "),
          expectedOutputs: ["Code changes"],
          verificationCriteria: ["Implementation matches request"],
          status: "awaiting_approval",
          retryCount: 0,
        },
        {
          id: "verify",
          title: "Run deterministic verification",
          role: "test_executor",
          kind: "deterministic",
          dependsOn: ["implement"],
          permissionScope: "read",
          requiredCapabilities: {},
          command: verifyCmd,
          expectedOutputs: ["Command output"],
          verificationCriteria: ["Exit code 0"],
          status: "awaiting_approval",
          retryCount: 0,
        },
      );
    } else {
      const planRoute = routeStep("planner", false);
      const implRoute = routeStep("implementer", true);
      const revRoute = routeStep("reviewer", true);
      steps.push(
        {
          id: "plan",
          title: "Analyze requirements & plan",
          role: "planner",
          kind: "agent",
          dependsOn: [],
          permissionScope: "read",
          requiredCapabilities: {},
          providerInstanceId: planRoute.selected?.instanceId,
          driverKind: planRoute.selected?.driver,
          model: planRoute.selected?.model,
          routingReason: planRoute.selected?.reason ?? planRoute.rejectedReasons.join("; "),
          expectedOutputs: ["Scoped execution plan"],
          verificationCriteria: ["Target files identified"],
          status: "awaiting_approval",
          retryCount: 0,
        },
        {
          id: "implement",
          title: "Implement changes",
          role: "implementer",
          kind: "agent",
          dependsOn: ["plan"],
          permissionScope: permissionPolicy,
          requiredCapabilities: { reasoning: true },
          providerInstanceId: implRoute.selected?.instanceId,
          driverKind: implRoute.selected?.driver,
          model: implRoute.selected?.model,
          routingReason: implRoute.selected?.reason ?? implRoute.rejectedReasons.join("; "),
          expectedOutputs: ["Updated files"],
          verificationCriteria: ["Acceptance criteria satisfied"],
          status: "awaiting_approval",
          retryCount: 0,
        },
        {
          id: "verify",
          title: "Run deterministic verification",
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
        },
        {
          id: "review",
          title: "Independent read-only review",
          role: "reviewer",
          kind: "agent",
          dependsOn: ["verify"],
          permissionScope: "read",
          requiredCapabilities: { reasoning: true },
          providerInstanceId: revRoute.selected?.instanceId,
          driverKind: revRoute.selected?.driver,
          model: revRoute.selected?.model,
          routingReason: revRoute.selected?.reason ?? revRoute.rejectedReasons.join("; "),
          expectedOutputs: ["Review findings"],
          verificationCriteria: ["No confirmed defects"],
          status: "awaiting_approval",
          retryCount: 0,
        },
      );
    }

    const plan: WorkflowPlan = {
      workflowId: `wf-${NodeCrypto.randomUUID().slice(0, 8)}`,
      workspaceRoot: input.workspaceRoot,
      environmentId: input.environmentId,
      projectId: input.projectId,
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

    const validation = validateWorkflowPlan(plan);
    if (!validation.valid) {
      throw new Error(`Invalid generated workflow plan: ${validation.errors.join("; ")}`);
    }
    return this.#emit(plan);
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

    const validation = validateWorkflowPlan(existing);
    if (!validation.valid) {
      throw new Error(`Cannot approve invalid workflow: ${validation.errors.join("; ")}`);
    }

    const now = new Date().toISOString();
    const updatedSteps = existing.steps.map((step) => {
      const override = overrides?.get(step.id);
      return {
        ...step,
        ...(override ? { providerInstanceId: override.instanceId, model: override.model } : {}),
        status: step.status === "completed" ? ("completed" as const) : ("queued" as const),
      };
    });

    const approved: WorkflowPlan = {
      ...existing,
      steps: updatedSteps,
      status: "queued",
      approvedAt: existing.approvedAt ?? now,
      updatedAt: now,
    };
    this.#emit(approved);
    return this.#runLoop(workflowId);
  }

  pause(workflowId: string): WorkflowPlan {
    const plan = this.#deps.store.get(workflowId);
    if (!plan || isTerminalWorkflowStatus(plan.status)) {
      throw new Error(`Cannot pause workflow ${workflowId}`);
    }
    return this.#emit({ ...plan, status: "paused", updatedAt: new Date().toISOString() });
  }

  resume(workflowId: string): Promise<WorkflowPlan> {
    const plan = this.#deps.store.get(workflowId);
    if (!plan) throw new Error(`Unknown workflow: ${workflowId}`);
    if (plan.status === "interrupted_unknown") {
      throw new Error(
        "Cannot blindly resume an interrupted write workflow; reconcile workspace first.",
      );
    }
    this.#deps.assertAuthorized?.(plan.permissionPolicy);
    const nextSteps = plan.steps.map((s) =>
      s.status === "paused" ? { ...s, status: "queued" as const } : s,
    );
    this.#emit({
      ...plan,
      steps: nextSteps,
      status: "running",
      updatedAt: new Date().toISOString(),
    });
    return this.#runLoop(workflowId);
  }

  async cancel(workflowId: string): Promise<WorkflowPlan> {
    const plan = this.#deps.store.get(workflowId);
    if (!plan) throw new Error(`Unknown workflow: ${workflowId}`);
    for (const step of plan.steps) {
      if (step.status === "running" && step.threadId && this.#deps.interruptThread) {
        await this.#deps.interruptThread(step.threadId).catch(() => undefined);
      }
    }
    const cancelledSteps = plan.steps.map((s) =>
      s.status === "completed" ? s : { ...s, status: "cancelled" as const },
    );
    return this.#emit({
      ...plan,
      status: "cancelled",
      steps: cancelledSteps,
      updatedAt: new Date().toISOString(),
    });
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
        const hasFailed = plan.steps.some((s) => s.status === "failed" || s.status === "blocked");
        return this.#emit({
          ...plan,
          status: hasFailed ? "failed" : "blocked",
          updatedAt: new Date().toISOString(),
        });
      }

      // Write-isolation rule: at most 1 write step on the shared checkout unless worktree isolation is allocated.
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

      // Execute batch concurrently
      await Promise.all(batch.map((step) => this.#executeSingleStep(workflowId, step.id)));
    }
  }

  async #executeSingleStep(workflowId: string, stepId: string): Promise<void> {
    const plan = this.#deps.store.get(workflowId)!;
    const step = plan.steps.find((s) => s.id === stepId);
    if (!step || step.status === "completed") return;

    if (step.kind === "deterministic") {
      if (!step.command || !isAllowlistedDeterministicCommand(step.command)) {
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
      const res = await this.#deps.executeDeterministicStep(plan.workspaceRoot, step.command);
      const current = this.#deps.store.get(workflowId)!;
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

    // Agent step: check budget before invoking inference
    if (plan.usedAgentRuns >= plan.budget.maxAgentRuns) {
      this.#updateStep(workflowId, stepId, {
        status: "blocked",
        error: `Execution budget exhausted: maxAgentRuns (${plan.budget.maxAgentRuns}) reached.`,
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
        policy: plan.policy,
        budget: plan.budget,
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
      plan.steps.filter((s) => s.status === "running" && s.permissionScope === "write").length > 0
    ) {
      worktreePath = (await this.#deps.allocateWorktree(workflowId, stepId)) ?? undefined;
    }

    const completedSummaries = plan.steps
      .filter((s) => s.status === "completed" && s.outputSummary)
      .map((s) => ({ stepId: s.id, summary: s.outputSummary! }));
    const relevantFiles = plan.steps.flatMap((s) => s.changedFiles ?? []);
    const diffRef = plan.steps.findLast((s) => s.diffRef)?.diffRef;
    const testEvidence = plan.steps.findLast(
      (s) => s.kind === "deterministic" && s.outputSummary,
    )?.outputSummary;

    const prompt = buildRoleContextHandoff({
      originalTask: plan.originalTask,
      role: step.role,
      verificationCriteria: step.verificationCriteria,
      completedSummaries,
      relevantFiles,
      diffRef,
      testEvidence,
    });

    this.#updateStep(workflowId, stepId, {
      status: "running",
      providerInstanceId: instanceId,
      model,
      worktreePath,
      startedAt: new Date().toISOString(),
    });

    try {
      const result = await this.#deps.executeAgentStep({
        workflowId,
        step: { ...step, providerInstanceId: instanceId, model, worktreePath },
        providerInstanceId: instanceId,
        model,
        prompt,
        worktreePath,
      });
      const current = this.#deps.store.get(workflowId)!;
      if (current.status === "cancelled" || current.status === "paused") return;
      this.#emit({
        ...current,
        usedAgentRuns: current.usedAgentRuns + 1,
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
      const latestStep = current.steps.find((s) => s.id === stepId)!;
      // Bounded fallback to an alternative eligible provider if permitted
      if (
        latestStep.retryCount < current.budget.maxRetries &&
        current.usedRetries < current.budget.maxRetries &&
        current.budget.allowCrossProviderHandoff !== false
      ) {
        const fallback = selectModelForRole({
          providers: this.#deps.getProviders(),
          role: step.role,
          requiredCapabilities: step.requiredCapabilities,
          policy: current.policy,
          budget: current.budget,
          excludeInstanceIds: new Set([instanceId]),
        });
        if (fallback.selected) {
          this.#emit({
            ...current,
            usedAgentRuns: current.usedAgentRuns + 1,
            usedRetries: current.usedRetries + 1,
            steps: current.steps.map((s) =>
              s.id === stepId
                ? {
                    ...s,
                    status: "queued" as const,
                    providerInstanceId: fallback.selected!.instanceId,
                    driverKind: fallback.selected!.driver,
                    model: fallback.selected!.model,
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
        usedAgentRuns: current.usedAgentRuns + 1,
        steps: current.steps.map((s) =>
          s.id === stepId
            ? {
                ...s,
                status: "failed" as const,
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
