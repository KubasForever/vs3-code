/* oxlint-disable t3code/no-untranslated-copy -- VS3 Code-only sidebar orchestrator surface */
import { useAtomValue } from "@effect/atom-react";
import {
  type EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  PauseIcon,
  PlayIcon,
  SlidersHorizontalIcon,
  XIcon,
} from "lucide-react";
import { memo, useEffect, useState } from "react";
import { serverEnvironment } from "../../state/server";
import {
  vs3ApproveOrchestrationPlan,
  vs3CancelOrchestrationPlan,
  vs3GetOrchestrationSnapshot,
  vs3OpenSettings,
  vs3PauseOrchestrationPlan,
  vs3ResumeOrchestrationPlan,
  vs3SetOrchestrationActiveThread,
  vs3SubscribeOrchestration,
  vs3UpdateOrchestrationPlan,
  type Vs3OrchestrationSnapshot,
  type Vs3RoutingPolicy,
  type Vs3WorkflowPlan,
  type Vs3WorkflowStep,
} from "../../vs3CodeBridge";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { Spinner } from "../ui/spinner";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";

const STATUS_LABELS: Readonly<Record<string, string>> = {
  draft: "Draft",
  planning: "Planning",
  awaiting_approval: "Awaiting approval",
  queued: "Queued",
  running: "Running",
  awaiting_agent_approval: "Awaiting agent approval",
  paused: "Paused",
  blocked: "Blocked",
  completed: "Completed",
  failed: "Failed",
  cancelled: "Cancelled",
  interrupted_unknown: "Needs reconciliation",
};

const POLICY_LABELS: Readonly<Record<Vs3RoutingPolicy, string>> = {
  quality_first: "Quality First",
  balanced: "Balanced",
  quota_saver: "Quota Saver",
  manual: "Manual",
};

const ROLE_LABELS: Readonly<Record<string, string>> = {
  planner: "Planner",
  implementer: "Implementer",
  test_executor: "Verification",
  reviewer: "Reviewer",
  researcher: "Researcher",
};

function formatStatus(status: string): string {
  return STATUS_LABELS[status] ?? status.replaceAll("_", " ");
}

function formatDuration(startedAt?: string, completedAt?: string): string | null {
  if (!startedAt || !completedAt) return null;
  const ms = Date.parse(completedAt) - Date.parse(startedAt);
  if (!Number.isFinite(ms) || ms < 0) return null;
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function getReasoningOptions(
  model: ServerProvider["models"][number] | undefined,
): ReadonlyArray<{ readonly id: string; readonly label: string }> {
  const descriptors = model?.capabilities?.optionDescriptors;
  if (!descriptors) return [];
  const match = descriptors.find(
    (d) => d.type === "select" && /reason|effort|thinking/i.test(d.id),
  );
  return match?.type === "select" ? match.options : [];
}

function modelHasReasoning(model: ServerProvider["models"][number]): boolean {
  return getReasoningOptions(model).length > 0;
}

const Vs3StepModelSelector = memo(function Vs3StepModelSelector({
  plan,
  step,
  providers,
  canEdit,
}: {
  readonly plan: Vs3WorkflowPlan;
  readonly step: Vs3WorkflowStep;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly canEdit: boolean;
}) {
  const activeProvider = providers.find((p) => p.instanceId === step.providerInstanceId);
  const activeModel = activeProvider?.models.find((m) => m.slug === step.model);
  const reasoningOptions = getReasoningOptions(activeModel);

  if (!canEdit) {
    return step.model ? (
      <span className="flex items-center gap-1.5 text-muted-foreground">
        {activeProvider ? (
          <ProviderInstanceIcon
            driverKind={activeProvider.driver}
            displayName={activeProvider.displayName ?? activeProvider.driver}
            className="size-3.5"
            iconClassName="size-3.5"
          />
        ) : null}
        <span className="truncate">{step.modelDisplayName ?? activeModel?.name ?? step.model}</span>
        {step.reasoningEffort ? <span>· {step.reasoningEffort}</span> : null}
      </span>
    ) : null;
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Menu>
        <MenuTrigger render={<Button size="xs" variant="outline" data-vs3-assign-step={step.id} />}>
          {activeProvider ? (
            <ProviderInstanceIcon
              driverKind={activeProvider.driver}
              displayName={activeProvider.displayName ?? activeProvider.driver}
              className="size-3.5"
              iconClassName="size-3.5"
            />
          ) : null}
          <span className="truncate">
            {step.model
              ? (step.modelDisplayName ?? activeModel?.name ?? step.model)
              : "Select model"}
          </span>
          <ChevronDownIcon className="size-3 opacity-60" />
        </MenuTrigger>
        <MenuPopup align="start" sideOffset={4} className="max-h-72 w-64 overflow-y-auto">
          {providers.length === 0 ? (
            <MenuItem disabled>No configured providers</MenuItem>
          ) : (
            providers.map((provider, idx) => {
              const unavailableReason = !provider.enabled
                ? "Disabled"
                : provider.status !== "ready"
                  ? "Unavailable"
                  : null;
              return (
                <div key={provider.instanceId}>
                  {idx > 0 ? <MenuSeparator /> : null}
                  <div className="px-2 py-1 text-3xs font-medium text-muted-foreground">
                    {provider.displayName ?? provider.driver}
                    {unavailableReason ? ` (${unavailableReason})` : ""}
                  </div>
                  {provider.models.map((model) => {
                    const needsReasoning =
                      step.role === "implementer" && plan.complexity === "complex";
                    const missingCap =
                      needsReasoning && model.capabilities !== null && !modelHasReasoning(model);
                    const disabledReason =
                      unavailableReason ?? (missingCap ? "No reasoning support" : null);
                    const isSelected =
                      step.providerInstanceId === provider.instanceId && step.model === model.slug;
                    return (
                      <MenuItem
                        key={`${provider.instanceId}:${model.slug}`}
                        disabled={disabledReason !== null}
                        onClick={() => {
                          vs3UpdateOrchestrationPlan(plan.workflowId, {
                            stepAssignments: {
                              [step.id]: {
                                providerInstanceId: ProviderInstanceId.make(provider.instanceId),
                                driverKind: ProviderDriverKind.make(provider.driver),
                                model: model.slug,
                                modelDisplayName: model.name,
                              },
                            },
                          });
                        }}
                      >
                        <ProviderInstanceIcon
                          driverKind={provider.driver}
                          displayName={provider.displayName ?? provider.driver}
                          className="size-3.5"
                          iconClassName="size-3.5"
                        />
                        <span className="min-w-0 flex-1 truncate">{model.name}</span>
                        {disabledReason ? (
                          <span className="text-3xs text-muted-foreground">{disabledReason}</span>
                        ) : isSelected ? (
                          <CheckIcon className="size-3" />
                        ) : null}
                      </MenuItem>
                    );
                  })}
                </div>
              );
            })
          )}
        </MenuPopup>
      </Menu>

      {reasoningOptions.length > 0 ? (
        <Menu>
          <MenuTrigger render={<Button size="xs" variant="ghost-muted" />}>
            <span>{step.reasoningEffort ?? "Effort"}</span>
            <ChevronDownIcon className="size-3" />
          </MenuTrigger>
          <MenuPopup align="start" sideOffset={4}>
            {reasoningOptions.map((opt) => (
              <MenuItem
                key={opt.id}
                onClick={() => {
                  if (!step.providerInstanceId || !step.driverKind || !step.model) return;
                  vs3UpdateOrchestrationPlan(plan.workflowId, {
                    stepAssignments: {
                      [step.id]: {
                        providerInstanceId: ProviderInstanceId.make(step.providerInstanceId),
                        driverKind: ProviderDriverKind.make(step.driverKind),
                        model: step.model,
                        modelDisplayName: step.modelDisplayName,
                        reasoningEffort: opt.id,
                      },
                    },
                  });
                }}
              >
                <span className="flex-1">{opt.label}</span>
                {step.reasoningEffort === opt.id ? <CheckIcon className="size-3" /> : null}
              </MenuItem>
            ))}
          </MenuPopup>
        </Menu>
      ) : null}
    </div>
  );
});

const Vs3CompactPlanOverview = memo(function Vs3CompactPlanOverview({
  plan,
  providers,
  lastError,
  onDismiss,
}: {
  readonly plan: Vs3WorkflowPlan;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly lastError?: string | null | undefined;
  readonly onDismiss?: (() => void) | undefined;
}) {
  const defaultExpanded =
    plan.status === "awaiting_approval" ||
    plan.status === "awaiting_agent_approval" ||
    plan.status === "interrupted_unknown";
  const [expandedByWorkflow, setExpandedByWorkflow] = useState<Record<string, boolean>>({});
  const stateKey = `${plan.workflowId}:${plan.status}`;
  const isTerminal =
    plan.status === "completed" || plan.status === "cancelled" || plan.status === "failed";
  const expanded = expandedByWorkflow[stateKey] ?? (isTerminal ? false : defaultExpanded);

  const canEdit = plan.status === "awaiting_approval";
  const agentSteps = plan.steps.filter((s) => s.kind === "agent");
  const missingManualAssignment =
    plan.policy === "manual" && agentSteps.some((s) => !s.providerInstanceId || !s.model);
  const exceedsBudget = agentSteps.length > plan.budget.maxAgentRuns;
  const doneCount = plan.steps.filter((s) => s.status === "completed").length;
  const runningStep = plan.steps.find((s) => s.status === "running");
  const progressPct = plan.steps.length > 0 ? Math.round((doneCount / plan.steps.length) * 100) : 0;

  return (
    <div
      data-vs3-orchestrator-panel=""
      data-vs3-workflow-card={plan.workflowId}
      className="relative shrink-0 border-b border-border bg-card/40 text-xs"
    >
      <div className="flex items-center justify-between gap-2 px-3 py-1.5">
        <button
          type="button"
          data-vs3-plan-toggle=""
          aria-expanded={expanded}
          onClick={() =>
            setExpandedByWorkflow((prev) => ({
              ...prev,
              [stateKey]: !expanded,
            }))
          }
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-xs text-foreground hover:text-foreground/80"
        >
          {expanded ? (
            <ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground" />
          ) : (
            <ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground" />
          )}
          <span className="truncate font-medium">
            Execution plan · {doneCount}/{plan.steps.length} steps · {agentSteps.length}{" "}
            {agentSteps.length === 1 ? "agent" : "agents"} ·{" "}
            {POLICY_LABELS[plan.policy] ?? plan.policy} ·{" "}
            {runningStep ? `Running: ${runningStep.title}` : formatStatus(plan.status)}
          </span>
        </button>

        <div className="flex shrink-0 items-center gap-1.5">
          {!expanded && plan.status === "awaiting_approval" ? (
            <Button
              size="xs"
              disabled={missingManualAssignment || exceedsBudget}
              onClick={() => vs3ApproveOrchestrationPlan(plan.workflowId)}
            >
              <PlayIcon className="size-3" />
              Approve &amp; Run
            </Button>
          ) : isTerminal && onDismiss ? (
            <Button
              size="icon-micro"
              variant="ghost"
              aria-label="Dismiss execution plan summary"
              onClick={onDismiss}
            >
              <XIcon className="size-3" />
            </Button>
          ) : null}
        </div>
      </div>
      {plan.status === "running" ? (
        <div className="h-0.5 w-full bg-border/40">
          <div
            className="h-full bg-primary transition-all duration-300"
            style={{ width: `${Math.max(8, progressPct)}%` }}
          />
        </div>
      ) : null}

      {lastError ? (
        <div className="mx-3 mb-2 rounded border border-destructive/40 bg-destructive/10 px-2 py-1 text-3xs text-destructive">
          {lastError}
        </div>
      ) : null}

      {expanded ? (
        <div className="max-h-[38vh] overflow-y-auto border-t border-border/60 px-3 py-2">
          <div className="divide-y divide-border/50">
            {plan.steps.map((step) => (
              <div
                key={step.id}
                data-vs3-workflow-step={step.id}
                className="flex flex-col gap-1 py-1.5 first:pt-0 last:pb-0"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-1.5 font-medium text-foreground">
                    {step.status === "running" ? (
                      <Spinner size="sm" />
                    ) : step.status === "completed" ? (
                      <CheckIcon className="size-3 shrink-0 text-success" />
                    ) : null}
                    <span className="truncate">{step.title}</span>
                  </span>
                  <div className="flex shrink-0 items-center gap-1">
                    <Badge variant="outline" size="sm">
                      {ROLE_LABELS[step.role] ?? step.role} ·{" "}
                      {step.permissionScope === "write" ? "Write" : "Read"} ·{" "}
                      {formatStatus(step.status)}
                      {(() => {
                        const dur = formatDuration(step.startedAt, step.completedAt);
                        return dur ? ` · ${dur}` : "";
                      })()}
                    </Badge>
                    {canEdit && step.optional ? (
                      <Button
                        size="icon-micro"
                        variant="ghost"
                        aria-label={`Remove ${step.title}`}
                        onClick={() =>
                          vs3UpdateOrchestrationPlan(plan.workflowId, { removeStepId: step.id })
                        }
                      >
                        <XIcon className="size-3" />
                      </Button>
                    ) : null}
                  </div>
                </div>

                {step.kind === "agent" ? (
                  <Vs3StepModelSelector
                    plan={plan}
                    step={step}
                    providers={providers}
                    canEdit={canEdit}
                  />
                ) : (
                  <div className="flex items-center justify-between gap-2">
                    <code className="rounded bg-muted/50 px-1.5 py-0.5 text-3xs text-muted-foreground">
                      {step.command}
                    </code>
                    {step.exitCode !== undefined ? (
                      <Badge variant="outline" size="sm">
                        Exit {step.exitCode}
                      </Badge>
                    ) : null}
                  </div>
                )}

                {step.error ? <div className="text-3xs text-destructive">{step.error}</div> : null}
              </div>
            ))}
          </div>

          <details className="mt-2 border-t border-border/50 pt-1.5 text-3xs text-muted-foreground">
            <summary className="cursor-pointer select-none hover:text-foreground">
              Budget &amp; details · Runs {plan.usedAgentRuns}/{plan.budget.maxAgentRuns} · Checks{" "}
              {plan.usedDeterministicOps}
            </summary>
            <div className="mt-1.5 flex flex-col gap-2">
              {canEdit ? (
                <div
                  data-vs3-budget-editor=""
                  className="flex flex-wrap items-center gap-2 rounded border border-border/60 bg-background/50 px-2 py-1.5"
                >
                  <label className="flex items-center gap-1">
                    <span>Max runs</span>
                    <input
                      aria-label="Max model runs"
                      type="number"
                      min={1}
                      max={20}
                      className="h-5 w-11 rounded border border-border bg-background px-1 text-center text-xs text-foreground"
                      value={plan.budget.maxAgentRuns}
                      onChange={(e) => {
                        const val = Number.parseInt(e.target.value, 10);
                        if (Number.isFinite(val) && val >= 1) {
                          vs3UpdateOrchestrationPlan(plan.workflowId, {
                            budget: { maxAgentRuns: val },
                          });
                        }
                      }}
                    />
                  </label>
                  <label className="flex items-center gap-1">
                    <span>Retries</span>
                    <input
                      aria-label="Max retries"
                      type="number"
                      min={0}
                      max={5}
                      className="h-5 w-10 rounded border border-border bg-background px-1 text-center text-xs text-foreground"
                      value={plan.budget.maxRetries}
                      onChange={(e) => {
                        const val = Number.parseInt(e.target.value, 10);
                        if (Number.isFinite(val) && val >= 0) {
                          vs3UpdateOrchestrationPlan(plan.workflowId, {
                            budget: { maxRetries: val },
                          });
                        }
                      }}
                    />
                  </label>
                  <label className="flex items-center gap-1">
                    <span>Reserve %</span>
                    <input
                      aria-label="Quota reserve percent"
                      type="number"
                      min={0}
                      max={90}
                      className="h-5 w-11 rounded border border-border bg-background px-1 text-center text-xs text-foreground"
                      value={plan.budget.quotaReservePercent}
                      onChange={(e) => {
                        const val = Number.parseInt(e.target.value, 10);
                        if (Number.isFinite(val) && val >= 0) {
                          vs3UpdateOrchestrationPlan(plan.workflowId, {
                            budget: { quotaReservePercent: val },
                          });
                        }
                      }}
                    />
                  </label>
                </div>
              ) : null}

              {plan.steps.some((s) => s.routingReason) ? (
                <div className="flex flex-col gap-0.5">
                  {plan.steps.map((s) =>
                    s.routingReason ? (
                      <div key={s.id}>
                        <span className="font-medium text-foreground">{s.title}:</span>{" "}
                        {s.routingReason}
                      </div>
                    ) : null,
                  )}
                </div>
              ) : null}

              <div className="flex justify-end">
                <Button size="xs" variant="ghost-muted" onClick={() => vs3OpenSettings("general")}>
                  <SlidersHorizontalIcon className="size-3" />
                  Orchestration preferences
                </Button>
              </div>
            </div>
          </details>

          {missingManualAssignment ? (
            <div className="mt-1.5 text-3xs text-warning">
              Assign a model to every agent stage before approving Manual mode.
            </div>
          ) : null}
          {exceedsBudget ? (
            <div className="mt-1.5 text-3xs text-destructive">
              Agent stages ({agentSteps.length}) exceed max runs ({plan.budget.maxAgentRuns}).
              Increase max runs or remove an optional stage.
            </div>
          ) : null}
          {plan.error ? <div className="mt-1.5 text-3xs text-destructive">{plan.error}</div> : null}

          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {plan.status === "awaiting_approval" ? (
              <Button
                size="xs"
                disabled={missingManualAssignment || exceedsBudget}
                onClick={() => vs3ApproveOrchestrationPlan(plan.workflowId)}
              >
                <PlayIcon className="size-3" />
                Approve &amp; Run
              </Button>
            ) : null}
            {plan.status === "running" ? (
              <Button
                size="xs"
                variant="outline"
                onClick={() => vs3PauseOrchestrationPlan(plan.workflowId)}
              >
                <PauseIcon className="size-3" />
                Pause
              </Button>
            ) : null}
            {plan.status === "paused" ? (
              <Button size="xs" onClick={() => vs3ResumeOrchestrationPlan(plan.workflowId)}>
                <PlayIcon className="size-3" />
                Resume
              </Button>
            ) : null}
            {plan.status !== "completed" &&
            plan.status !== "failed" &&
            plan.status !== "cancelled" ? (
              <Button
                size="xs"
                variant="ghost"
                onClick={() => vs3CancelOrchestrationPlan(plan.workflowId)}
              >
                <XIcon className="size-3" />
                Cancel
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
});

export const Vs3OrchestratorPanel = memo(function Vs3OrchestratorPanel({
  environmentId,
  activeThreadId,
}: {
  readonly environmentId: EnvironmentId | null;
  readonly activeThreadId: string | null;
}) {
  const [snapshot, setSnapshot] = useState<Vs3OrchestrationSnapshot>(vs3GetOrchestrationSnapshot);
  const [dismissedIds, setDismissedIds] = useState<ReadonlySet<string>>(() => new Set());
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(environmentId ?? (null as never))) ?? [];

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to host extension orchestration store
  useEffect(() => vs3SubscribeOrchestration(setSnapshot), []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs active conversation identity to host orchestrator
  useEffect(() => {
    vs3SetOrchestrationActiveThread(activeThreadId);
  }, [activeThreadId]);

  const threadWorkflows = activeThreadId
    ? snapshot.workflows.filter((w) => w.threadId === activeThreadId)
    : [];
  const activePlan =
    threadWorkflows.find(
      (w) => w.status !== "completed" && w.status !== "cancelled" && w.status !== "failed",
    ) ??
    threadWorkflows[0] ??
    null;

  if (!activePlan || dismissedIds.has(activePlan.workflowId)) return null;

  return (
    <Vs3CompactPlanOverview
      plan={activePlan}
      providers={providers}
      lastError={snapshot.lastError}
      onDismiss={() => setDismissedIds((prev) => new Set([...prev, activePlan.workflowId]))}
    />
  );
});
