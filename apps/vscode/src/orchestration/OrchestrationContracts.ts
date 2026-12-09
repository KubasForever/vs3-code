import type { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts";

export type ExecutionMode = "single" | "orchestrator";

export type OrchestrationRole =
  | "planner"
  | "implementer"
  | "test_executor"
  | "reviewer"
  | "researcher";

export type TaskComplexity = "simple" | "standard" | "complex";

export type RoutingPolicy = "quality_first" | "balanced" | "quota_saver" | "manual";

export type WorkflowStatus =
  | "draft"
  | "planning"
  | "awaiting_approval"
  | "queued"
  | "running"
  | "awaiting_agent_approval"
  | "paused"
  | "blocked"
  | "completed"
  | "failed"
  | "cancelled"
  | "interrupted_unknown";

export type StepStatus = WorkflowStatus;

export type StepKind = "agent" | "deterministic";

export type StepPermissionScope = "read" | "write";

export interface RequiredCapabilities {
  readonly reasoning?: boolean | undefined;
  readonly imageInput?: boolean | undefined;
  readonly toolUse?: boolean | undefined;
}

export interface ExecutionBudget {
  readonly maxAgentRuns: number;
  readonly maxSteps: number;
  readonly maxRetries: number;
  readonly maxParallelAgents: number;
  readonly maxDurationMs: number;
  readonly quotaReservePercent: number;
  readonly allowedProviders?: ReadonlyArray<ProviderDriverKind> | undefined;
  readonly allowedModels?: ReadonlyArray<string> | undefined;
  readonly allowCrossProviderHandoff?: boolean | undefined;
}

export const DEFAULT_EXECUTION_BUDGET: ExecutionBudget = {
  maxAgentRuns: 6,
  maxSteps: 8,
  maxRetries: 1,
  maxParallelAgents: 2,
  maxDurationMs: 15 * 60_000,
  quotaReservePercent: 10,
  allowCrossProviderHandoff: true,
};

export interface OrchestrationPreferences {
  readonly defaultPolicy: RoutingPolicy;
  readonly preferredPlannerModels: ReadonlyArray<string>;
  readonly preferredImplementerModels: ReadonlyArray<string>;
  readonly preferredReviewerModels: ReadonlyArray<string>;
  readonly efficientModels: ReadonlyArray<string>;
  readonly allowedProviders: ReadonlyArray<ProviderDriverKind>;
  readonly allowedModels: ReadonlyArray<string>;
  readonly maxAgentRuns: number;
  readonly maxRetries: number;
  readonly maxParallelAgents: number;
  readonly quotaReservePercent: number;
  readonly allowCrossProviderHandoff: boolean;
}

export const DEFAULT_ORCHESTRATION_PREFERENCES: OrchestrationPreferences = {
  defaultPolicy: "balanced",
  preferredPlannerModels: [],
  preferredImplementerModels: [],
  preferredReviewerModels: [],
  efficientModels: [],
  allowedProviders: [],
  allowedModels: [],
  maxAgentRuns: DEFAULT_EXECUTION_BUDGET.maxAgentRuns,
  maxRetries: DEFAULT_EXECUTION_BUDGET.maxRetries,
  maxParallelAgents: DEFAULT_EXECUTION_BUDGET.maxParallelAgents,
  quotaReservePercent: DEFAULT_EXECUTION_BUDGET.quotaReservePercent,
  allowCrossProviderHandoff: true,
};

export interface WorkflowStep {
  readonly id: string;
  readonly title: string;
  readonly role: OrchestrationRole;
  readonly kind: StepKind;
  readonly dependsOn: ReadonlyArray<string>;
  readonly permissionScope: StepPermissionScope;
  readonly requiredCapabilities: RequiredCapabilities;
  readonly providerInstanceId?: ProviderInstanceId | undefined;
  readonly driverKind?: ProviderDriverKind | undefined;
  readonly model?: string | undefined;
  readonly modelDisplayName?: string | undefined;
  readonly reasoningEffort?: string | undefined;
  readonly optional?: boolean | undefined;
  readonly reviewIndependence?: "cross_model" | "separate_run_same_model" | undefined;
  readonly command?: string | undefined;
  readonly expectedOutputs: ReadonlyArray<string>;
  readonly verificationCriteria: ReadonlyArray<string>;
  readonly status: StepStatus;
  readonly threadId?: string | undefined;
  readonly worktreePath?: string | undefined;
  readonly checkpointRef?: string | undefined;
  readonly outputSummary?: string | undefined;
  readonly toolSummaries?: ReadonlyArray<string> | undefined;
  readonly changedFiles?: ReadonlyArray<string> | undefined;
  readonly diffRef?: string | undefined;
  readonly exitCode?: number | undefined;
  readonly error?: string | undefined;
  readonly retryCount: number;
  readonly routingReason?: string | undefined;
  readonly startedAt?: string | undefined;
  readonly completedAt?: string | undefined;
}

export interface WorkflowPlan {
  readonly workflowId: string;
  readonly workspaceRoot: string;
  readonly environmentId: string;
  readonly projectId?: string | undefined;
  readonly threadId?: string | undefined;
  readonly legacyUnscoped?: boolean | undefined;
  readonly originalTask: string;
  readonly complexity: TaskComplexity;
  readonly policy: RoutingPolicy;
  readonly permissionPolicy: StepPermissionScope;
  readonly budget: ExecutionBudget;
  readonly steps: ReadonlyArray<WorkflowStep>;
  readonly status: WorkflowStatus;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly approvedAt?: string | undefined;
  readonly completedAt?: string | undefined;
  readonly usedAgentRuns: number;
  readonly usedDeterministicOps: number;
  readonly usedRetries: number;
  readonly error?: string | undefined;
}

export interface PlanValidationResult {
  readonly valid: boolean;
  readonly errors: ReadonlyArray<string>;
}

const TERMINAL_STATUSES = new Set<WorkflowStatus>(["completed", "failed", "cancelled"]);

export function isTerminalWorkflowStatus(status: WorkflowStatus): boolean {
  return TERMINAL_STATUSES.has(status);
}

const WORD_NUMBERS: Readonly<Record<string, number>> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
};

/**
 * Extracts explicit natural-language run budget constraints such as
 * "no more than three model runs", "max 3 runs", or "at most 2 agent runs".
 */
export function extractBudgetConstraint(task: string): number | null {
  const match =
    /\b(?:no more than|at most|max(?:imum)?(?: of)?|up to)\s+(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:model\s+|agent\s+)?runs?\b/i.exec(
      task,
    );
  if (!match) return null;
  const raw = match[1]!.toLowerCase();
  const parsed = WORD_NUMBERS[raw] ?? Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed >= 1 ? parsed : null;
}

/**
 * Validates a workflow plan before execution: checks unique IDs, valid dependencies,
 * acyclic DAG, permission boundaries, manual assignments, and budget limits.
 */
export function validateWorkflowPlan(plan: WorkflowPlan): PlanValidationResult {
  const errors: string[] = [];

  if (!plan.workflowId.trim()) errors.push("workflowId is required.");
  if (!plan.workspaceRoot.trim()) errors.push("workspaceRoot is required.");
  if (!plan.originalTask.trim()) errors.push("originalTask is required.");
  if (plan.steps.length === 0) errors.push("Workflow plan must contain at least one step.");
  if (plan.steps.length > plan.budget.maxSteps) {
    errors.push(`Step count (${plan.steps.length}) exceeds maxSteps (${plan.budget.maxSteps}).`);
  }
  if (plan.budget.maxAgentRuns < 0 || plan.budget.maxParallelAgents < 1) {
    errors.push("Invalid execution budget bounds.");
  }

  const agentStepCount = plan.steps.filter((s) => s.kind === "agent").length;
  if (agentStepCount > plan.budget.maxAgentRuns) {
    errors.push(
      `Plan requires ${agentStepCount} model runs, exceeding budget (${plan.budget.maxAgentRuns}).`,
    );
  }

  const stepIds = new Set<string>();
  for (const step of plan.steps) {
    if (!step.id.trim()) {
      errors.push("Step id must be non-empty.");
      continue;
    }
    if (stepIds.has(step.id)) {
      errors.push(`Duplicate step id: ${step.id}`);
    }
    stepIds.add(step.id);

    if (plan.permissionPolicy === "read" && step.permissionScope === "write") {
      errors.push(`Step "${step.id}" requests write permission under a read-only workflow policy.`);
    }
    if (step.kind === "deterministic" && (!step.command || !step.command.trim())) {
      errors.push(`Deterministic step "${step.id}" must specify a verification command.`);
    }
    if (
      plan.policy === "manual" &&
      step.kind === "agent" &&
      (!step.providerInstanceId || !step.model)
    ) {
      errors.push(`Manual mode requires an explicit model assignment for "${step.title}".`);
    }
  }

  const byId = new Map(plan.steps.map((step) => [step.id, step] as const));
  for (const step of plan.steps) {
    for (const dep of step.dependsOn) {
      if (!byId.has(dep)) {
        errors.push(`Step "${step.id}" depends on unknown step "${dep}".`);
      }
      if (dep === step.id) {
        errors.push(`Step "${step.id}" cannot depend on itself.`);
      }
    }
  }

  // Cycle detection via 3-color DFS
  const visitState = new Map<string, "visiting" | "visited">();
  const hasCycle = (id: string): boolean => {
    const state = visitState.get(id);
    if (state === "visiting") return true;
    if (state === "visited") return false;
    visitState.set(id, "visiting");
    const step = byId.get(id);
    if (step) {
      for (const dep of step.dependsOn) {
        if (byId.has(dep) && hasCycle(dep)) return true;
      }
    }
    visitState.set(id, "visited");
    return false;
  };
  for (const step of plan.steps) {
    if (hasCycle(step.id)) {
      errors.push(`Dependency cycle detected involving step "${step.id}".`);
      break;
    }
  }

  return { valid: errors.length === 0, errors };
}
