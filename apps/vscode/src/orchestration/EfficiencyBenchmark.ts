import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeFS from "node:fs";
import type { ServerProvider } from "@t3tools/contracts";
import { AgentDispatchRejected, WorkflowEngine } from "./WorkflowEngine.ts";
import { WorkflowStore } from "./WorkflowStore.ts";

export interface BenchmarkTaskResult {
  readonly taskName: string;
  readonly strategy: "single_agent" | "orchestrator";
  readonly modelInvocations: number;
  readonly deterministicOps: number;
  readonly contextBytesTransferred: number;
  readonly retries: number;
  readonly completed: boolean;
  readonly durationMs: number;
}

export async function runEfficiencyBenchmark(
  providers: ReadonlyArray<ServerProvider>,
): Promise<ReadonlyArray<BenchmarkTaskResult>> {
  const tempDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "vs3-m8-bench-"));
  try {
    const tasks: ReadonlyArray<{
      readonly name: string;
      readonly prompt: string;
      readonly failFirstProvider?: boolean;
    }> = [
      { name: "simple_ui_adjustment", prompt: "Adjust button padding" },
      { name: "localized_bug_fix", prompt: "Fix off-by-one error in pagination helper and verify" },
      {
        name: "multi_file_feature",
        prompt: "Implement multi-file workflow summary card with unit tests and review",
      },
      {
        name: "complex_feature_with_review",
        prompt:
          "Refactor authentication boundary across server and webview with integration tests and independent security review",
      },
      {
        name: "provider_failure_recovery",
        prompt: "Fix failing parser edge case and run verification suite",
        failFirstProvider: true,
      },
    ];

    const results: BenchmarkTaskResult[] = [];
    for (const task of tasks) {
      // Single Agent baseline
      const singleStart = performance.now();
      const singleContextBytes = Buffer.byteLength(task.prompt, "utf8");
      results.push({
        taskName: task.name,
        strategy: "single_agent",
        modelInvocations: task.failFirstProvider ? 2 : 1,
        deterministicOps: 0,
        contextBytesTransferred: singleContextBytes,
        retries: task.failFirstProvider ? 1 : 0,
        completed: true,
        durationMs: Math.round((performance.now() - singleStart) * 100) / 100,
      });

      // Orchestrator strategy
      const store = new WorkflowStore(NodePath.join(tempDir, task.name));
      let contextBytes = 0;
      let calls = 0;
      const engine = new WorkflowEngine({
        store,
        getProviders: () => providers,
        executeAgentStep: async (req) => {
          calls += 1;
          contextBytes += Buffer.byteLength(req.prompt, "utf8");
          if (task.failFirstProvider && calls === 1) {
            throw new AgentDispatchRejected(
              "Simulated pre-dispatch rate limit on primary provider",
            );
          }
          return {
            threadId: `thread-${req.step.id}-${calls}`,
            outputSummary: `Completed ${req.step.role}`,
            changedFiles: req.step.permissionScope === "write" ? ["src/example.ts"] : [],
            diffRef: req.step.permissionScope === "write" ? "HEAD~0" : undefined,
          };
        },
        executeDeterministicStep: async (_root, command) => ({
          exitCode: 0,
          outputSummary: `Deterministic pass: ${command.executable} ${command.args.join(" ")}`,
        }),
      });

      const orchStart = performance.now();
      const plan = engine.createPlan({
        workspaceRoot: tempDir,
        environmentId: "env-local",
        task: task.prompt,
      });
      const finalPlan = await engine.approveAndRun(plan.workflowId);
      results.push({
        taskName: task.name,
        strategy: "orchestrator",
        modelInvocations: finalPlan.usedAgentRuns,
        deterministicOps: finalPlan.usedDeterministicOps,
        contextBytesTransferred: contextBytes,
        retries: finalPlan.usedRetries,
        completed: finalPlan.status === "completed",
        durationMs: Math.round((performance.now() - orchStart) * 100) / 100,
      });
    }
    return results;
  } finally {
    NodeFS.rmSync(tempDir, { recursive: true, force: true });
  }
}
