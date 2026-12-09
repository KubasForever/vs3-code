/* oxlint-disable t3code/no-untranslated-copy -- VS3 Code-only sidebar orchestrator surface */
import { CheckIcon, PauseIcon, PlayIcon, XIcon } from "lucide-react";
import { memo, useEffect, useState } from "react";
import {
  vs3ApproveOrchestrationPlan,
  vs3CancelOrchestrationPlan,
  vs3CreateOrchestrationPlan,
  vs3GetOrchestrationSnapshot,
  vs3PauseOrchestrationPlan,
  vs3ResumeOrchestrationPlan,
  vs3SetOrchestrationMode,
  vs3SubscribeOrchestration,
  type Vs3OrchestrationSnapshot,
  type Vs3RoutingPolicy,
} from "../../vs3CodeBridge";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";

const POLICY_OPTIONS: ReadonlyArray<{ readonly value: Vs3RoutingPolicy; readonly label: string }> =
  [
    { value: "quality_first", label: "Quality First" },
    { value: "balanced", label: "Balanced" },
    { value: "quota_saver", label: "Quota Saver" },
    { value: "manual", label: "Manual" },
  ];

export const Vs3OrchestratorPanel = memo(function Vs3OrchestratorPanel() {
  const [snapshot, setSnapshot] = useState<Vs3OrchestrationSnapshot>(vs3GetOrchestrationSnapshot);
  const [task, setTask] = useState("");
  const [verifyCmd, setVerifyCmd] = useState("");

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to host extension orchestration store
  useEffect(() => vs3SubscribeOrchestration(setSnapshot), []);

  const latest = snapshot.workflows[0];

  return (
    <div
      data-vs3-orchestrator-panel=""
      className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 pt-2 pb-32 text-xs"
    >
      <div className="flex items-center justify-between gap-2 border-b border-border pb-2">
        <div className="flex items-center gap-1.5">
          <span className="font-medium text-foreground">Orchestrator</span>
          <Badge variant="outline" size="sm">
            {snapshot.policy.replace("_", " ")}
          </Badge>
        </div>
        <select
          aria-label="Routing policy"
          className="h-6 rounded border border-border bg-background px-1.5 text-xs text-foreground"
          value={snapshot.policy}
          onChange={(e) =>
            vs3SetOrchestrationMode("orchestrator", e.target.value as Vs3RoutingPolicy)
          }
        >
          {POLICY_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </div>

      {snapshot.lastError ? (
        <div className="rounded border border-destructive/40 bg-destructive/10 px-2 py-1.5 text-destructive">
          {snapshot.lastError}
        </div>
      ) : null}

      <div className="flex flex-col gap-1.5">
        <textarea
          aria-label="Orchestration task"
          rows={2}
          placeholder="Describe multi-step task for plan & routing..."
          className="w-full resize-none rounded border border-border bg-background p-2 text-xs text-foreground outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
          value={task}
          onChange={(e) => setTask(e.target.value)}
        />
        <div className="flex items-center gap-1.5">
          <input
            aria-label="Verification command"
            placeholder="Optional check (e.g. vp test run ...)"
            className="h-7 min-w-0 flex-1 rounded border border-border bg-background px-2 text-xs text-foreground outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
            value={verifyCmd}
            onChange={(e) => setVerifyCmd(e.target.value)}
          />
          <Button
            size="xs"
            disabled={!task.trim()}
            onClick={() => {
              vs3CreateOrchestrationPlan({
                task: task.trim(),
                policy: snapshot.policy,
                permissionPolicy: "write",
                ...(verifyCmd.trim() ? { verificationCommand: verifyCmd.trim() } : {}),
              });
            }}
          >
            Preview Plan
          </Button>
        </div>
      </div>

      {latest ? (
        <div
          data-vs3-workflow-card={latest.workflowId}
          className="flex flex-col gap-2 rounded border border-border bg-card p-2.5"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="truncate font-medium text-foreground">{latest.originalTask}</span>
            <Badge variant="outline" size="sm">
              {latest.status}
            </Badge>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-muted-foreground">
            <span>Complexity: {latest.complexity}</span>
            <span>·</span>
            <span>
              Runs: {latest.usedAgentRuns}/{latest.budget.maxAgentRuns}
            </span>
            <span>·</span>
            <span>Deterministic: {latest.usedDeterministicOps}</span>
          </div>

          <div className="flex flex-col gap-1.5">
            {latest.steps.map((step) => (
              <div
                key={step.id}
                data-vs3-workflow-step={step.id}
                className="flex flex-col gap-0.5 rounded border border-border/60 bg-background/60 px-2 py-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 font-medium text-foreground">
                    {step.status === "running" ? (
                      <Spinner size="sm" />
                    ) : step.status === "completed" ? (
                      <CheckIcon className="size-3 text-success" />
                    ) : null}
                    {step.title}
                  </span>
                  <Badge variant="outline" size="sm">
                    {step.kind === "deterministic" ? "check" : step.role} · {step.status}
                  </Badge>
                </div>
                {step.model ? (
                  <span className="text-muted-foreground">
                    Model: {step.providerInstanceId}/{step.model} ({step.permissionScope})
                  </span>
                ) : step.command ? (
                  <span className="font-mono text-muted-foreground">{step.command}</span>
                ) : null}
                {step.routingReason ? (
                  <span className="text-muted-foreground/80">{step.routingReason}</span>
                ) : null}
                {step.outputSummary ? (
                  <span className="line-clamp-2 text-foreground/80">{step.outputSummary}</span>
                ) : null}
                {step.error ? <span className="text-destructive">{step.error}</span> : null}
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 pt-1">
            {latest.status === "awaiting_approval" ? (
              <Button size="xs" onClick={() => vs3ApproveOrchestrationPlan(latest.workflowId)}>
                <PlayIcon className="size-3" />
                Approve & Run
              </Button>
            ) : null}
            {latest.status === "running" ? (
              <Button
                size="xs"
                variant="outline"
                onClick={() => vs3PauseOrchestrationPlan(latest.workflowId)}
              >
                <PauseIcon className="size-3" />
                Pause
              </Button>
            ) : null}
            {latest.status === "paused" ? (
              <Button size="xs" onClick={() => vs3ResumeOrchestrationPlan(latest.workflowId)}>
                <PlayIcon className="size-3" />
                Resume
              </Button>
            ) : null}
            {latest.status !== "completed" &&
            latest.status !== "failed" &&
            latest.status !== "cancelled" ? (
              <Button
                size="xs"
                variant="ghost"
                onClick={() => vs3CancelOrchestrationPlan(latest.workflowId)}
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
