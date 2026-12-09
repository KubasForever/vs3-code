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
  return STATUS_LABELS[status] ?? status;
}

function formatRole(role: string): string {
  return ROLE_LABELS[role] ?? role;
}

function modelHasReasoning(model: ServerProvider["models"][number]): boolean {
  const descriptors = model.capabilities?.optionDescriptors;
  if (!descriptors) return false;
  return descriptors.some((d) => /reason|effort|thinking/i.test(d.id));
}

function getReasoningOptions(
  model: ServerProvider["models"][number] | undefined,
): ReadonlyArray<{ readonly id: string; readonly label: string }> {
  const desc = model?.capabilities?.optionDescriptors?.find((d) =>
    /reason|effort|thinking/i.test(d.id),
  );
  if (!desc || !("options" in desc)) return [];
  return desc.options.map((o) => ({ id: o.id, label: o.label }));
}

function StepModelAssignmentMenu(props: {
  readonly plan: Vs3WorkflowPlan;
  readonly step: Vs3WorkflowStep;
  readonly providers: ReadonlyArray<ServerProvider>;
}) {
  const { plan, step, providers } = props;
  const activeProvider = providers.find((p) => p.instanceId === step.providerInstanceId);
  const activeModel = activeProvider?.models.find((m) => m.slug === step.model);
  const reasoningOptions = getReasoningOptions(activeModel);
  const canEdit = plan.status === "awaiting_approval" || plan.status === "draft";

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
        <span>{step.modelDisplayName ?? activeModel?.name ?? step.model}</span>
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
          <ChevronDownIcon className="size-3 text-muted-foreground" />
        </MenuTrigger>
        <MenuPopup align="start" sideOffset={4} className="max-h-72 overflow-y-auto">
          {providers.map((provider) => {
            const unavailableReason = !provider.enabled
              ? "Disabled"
              : !provider.installed
                ? "Not installed"
                : provider.status === "error"
                  ? "Provider error"
                  : provider.auth.status === "unauthenticated"
                    ? "Sign in required"
                    : null;
            return (
              <div key={provider.instanceId}>
                <div className="px-2 py-1 text-3xs font-medium uppercase tracking-wider text-muted-foreground">
                  {provider.displayName}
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
                <MenuSeparator />
              </div>
            );
          })}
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
                <span>{opt.label}</span>
                {step.reasoningEffort === opt.id ? <CheckIcon className="ms-auto size-3" /> : null}
              </MenuItem>
            ))}
          </MenuPopup>
        </Menu>
      ) : null}
    </div>
  );
}

const Vs3WorkflowPlanCard = memo(function Vs3WorkflowPlanCard(props: {
  readonly plan: Vs3WorkflowPlan;
  readonly providers: ReadonlyArray<ServerProvider>;
}) {
  const { plan, providers } = props;
  const canEdit = plan.status === "awaiting_approval" || plan.status === "draft";
  const agentSteps = plan.steps.filter((s) => s.kind === "agent");
  const missingManualAssignment =
    plan.policy === "manual" && agentSteps.some((s) => !s.providerInstanceId || !s.model);
  const exceedsBudget = agentSteps.length > plan.budget.maxAgentRuns;

  return (
    <div
      data-vs3-workflow-card={plan.workflowId}
      className="flex flex-col gap-2.5 rounded-lg border border-border bg-card p-3"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium leading-snug text-foreground">{plan.originalTask}</p>
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-3xs text-muted-foreground">
            <span>{POLICY_LABELS[plan.policy] ?? plan.policy}</span>
            <span>·</span>
            <span>
              Runs {plan.usedAgentRuns}/{plan.budget.maxAgentRuns}
            </span>
            <span>·</span>
            <span>Checks {plan.usedDeterministicOps}</span>
          </div>
        </div>
        <Badge variant="outline" size="sm">
          {formatStatus(plan.status)}
        </Badge>
      </div>

      {canEdit ? (
        <div
          data-vs3-budget-editor=""
          className="flex flex-wrap items-center gap-2 rounded border border-border/70 bg-background/50 px-2 py-1.5 text-3xs text-muted-foreground"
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
                  vs3UpdateOrchestrationPlan(plan.workflowId, { budget: { maxAgentRuns: val } });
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
                  vs3UpdateOrchestrationPlan(plan.workflowId, { budget: { maxRetries: val } });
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

      <div className="flex flex-col gap-1.5">
        {plan.steps.map((step) => (
          <div
            key={step.id}
            data-vs3-workflow-step={step.id}
            className="flex flex-col gap-1 rounded border border-border/60 bg-background/60 px-2.5 py-2"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 font-medium text-foreground">
                {step.status === "running" ? (
                  <Spinner size="sm" />
                ) : step.status === "completed" ? (
                  <CheckIcon className="size-3 text-success" />
                ) : null}
                <span>{step.title}</span>
              </span>
              <div className="flex items-center gap-1">
                <Badge variant="outline" size="sm">
                  {formatRole(step.role)} · {step.permissionScope === "write" ? "Write" : "Read"} ·{" "}
                  {formatStatus(step.status)}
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
              <StepModelAssignmentMenu plan={plan} step={step} providers={providers} />
            ) : step.command ? (
              <code className="rounded bg-muted/60 px-1.5 py-0.5 font-mono text-3xs text-foreground">
                {step.command}
              </code>
            ) : null}

            {step.outputSummary ? (
              <p className="line-clamp-3 text-xs text-foreground/85">{step.outputSummary}</p>
            ) : null}
            {step.error ? <p className="text-xs text-destructive">{step.error}</p> : null}

            <details className="text-3xs text-muted-foreground">
              <summary className="cursor-pointer select-none hover:text-foreground">
                Details
              </summary>
              <div className="mt-1 flex flex-col gap-0.5">
                {step.dependsOn.length > 0 ? (
                  <span>Depends on: {step.dependsOn.join(", ")}</span>
                ) : null}
                {step.reviewIndependence ? (
                  <span>
                    Review:{" "}
                    {step.reviewIndependence === "cross_model"
                      ? "Cross-model independent review"
                      : "Separate review run (same model)"}
                  </span>
                ) : null}
                {step.routingReason ? <span>{step.routingReason}</span> : null}
                {step.exitCode !== undefined ? <span>Exit code: {step.exitCode}</span> : null}
              </div>
            </details>
          </div>
        ))}
      </div>

      {missingManualAssignment ? (
        <p className="text-xs text-warning">
          Select a model for every role above before approving this manual plan.
        </p>
      ) : null}
      {exceedsBudget ? (
        <p className="text-xs text-destructive">
          Plan requires {agentSteps.length} model runs, exceeding budget ({plan.budget.maxAgentRuns}
          ). Increase max runs or remove an optional stage.
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
        {plan.status === "awaiting_approval" ? (
          <Button
            size="xs"
            disabled={missingManualAssignment || exceedsBudget}
            onClick={() => vs3ApproveOrchestrationPlan(plan.workflowId)}
          >
            <PlayIcon className="size-3" />
            Approve & Run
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
        {plan.status !== "completed" && plan.status !== "failed" && plan.status !== "cancelled" ? (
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
  );
});

export const Vs3OrchestratorPanel = memo(function Vs3OrchestratorPanel({
  environmentId,
}: {
  readonly environmentId: EnvironmentId | null;
}) {
  const [snapshot, setSnapshot] = useState<Vs3OrchestrationSnapshot>(vs3GetOrchestrationSnapshot);
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(environmentId ?? (null as never))) ?? [];

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to host extension orchestration store
  useEffect(() => vs3SubscribeOrchestration(setSnapshot), []);

  return (
    <div
      data-vs3-orchestrator-panel=""
      className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 pt-2 pb-36 text-xs"
    >
      <div className="flex items-center justify-between gap-2 border-b border-border pb-2">
        <div className="flex items-center gap-1.5">
          <span className="font-medium text-foreground">Orchestrator</span>
          <Badge variant="outline" size="sm">
            {POLICY_LABELS[snapshot.policy] ?? snapshot.policy}
          </Badge>
        </div>
        <Button size="xs" variant="ghost-muted" onClick={() => vs3OpenSettings("general")}>
          <SlidersHorizontalIcon className="size-3" />
          Preferences
        </Button>
      </div>

      {snapshot.lastError ? (
        <div className="rounded border border-destructive/40 bg-destructive/10 px-2 py-1.5 text-destructive">
          {snapshot.lastError}
        </div>
      ) : null}

      {snapshot.workflows.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border p-4 text-center text-muted-foreground">
          Enter a task in the composer below to preview an execution plan and approve model
          assignments.
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {snapshot.workflows.map((plan) => (
            <Vs3WorkflowPlanCard key={plan.workflowId} plan={plan} providers={providers} />
          ))}
        </div>
      )}
    </div>
  );
});
