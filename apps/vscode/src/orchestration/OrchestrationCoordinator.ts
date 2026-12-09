import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeUtil from "node:util";
import type {
  ProviderDriverKind,
  ProjectId,
  ProviderInstanceId,
  ServerProvider,
  ThreadId,
} from "@t3tools/contracts";
import type { VsCodeClientRuntime } from "../runtime/VsCodeClientRuntime.ts";
import type { TrustGuard } from "../security/TrustGuard.ts";
import type { ViewStateStore } from "../state/ViewStateStore.ts";
import type {
  ExecutionBudget,
  ExecutionMode,
  OrchestrationPreferences,
  RoutingPolicy,
  StepPermissionScope,
  WorkflowPlan,
} from "./OrchestrationContracts.ts";
import { WorkflowEngine } from "./WorkflowEngine.ts";
import { WorkflowStore } from "./WorkflowStore.ts";

const execFileAsync = NodeUtil.promisify(NodeChildProcess.execFile);

export interface OrchestrationSnapshot {
  readonly mode: ExecutionMode;
  readonly policy: RoutingPolicy;
  readonly activeThreadId: string | null;
  readonly preferences: OrchestrationPreferences;
  readonly workflows: ReadonlyArray<WorkflowPlan>;
}

export class OrchestrationCoordinator {
  readonly #store: WorkflowStore;
  readonly #engine: WorkflowEngine;
  readonly #runtime: VsCodeClientRuntime;
  readonly #trustGuard: TrustGuard;
  readonly #viewStore: ViewStateStore;
  readonly #workspaceRoot: string;
  readonly #listeners = new Set<(snapshot: OrchestrationSnapshot) => void>();
  #mode: ExecutionMode = "single";
  #policy: RoutingPolicy;
  #activeThreadId: string | null = null;
  #preferences: OrchestrationPreferences;
  #cachedProviders: ReadonlyArray<ServerProvider> = [];
  #projectId: ProjectId | undefined;

  constructor(params: {
    readonly storageDir: string;
    readonly runtime: VsCodeClientRuntime;
    readonly trustGuard: TrustGuard;
    readonly viewStore: ViewStateStore;
    readonly workspaceRoot: string;
  }) {
    this.#store = new WorkflowStore(params.storageDir);
    this.#runtime = params.runtime;
    this.#trustGuard = params.trustGuard;
    this.#viewStore = params.viewStore;
    this.#workspaceRoot = params.workspaceRoot;
    this.#preferences = this.#store.loadPreferences();
    this.#policy = this.#preferences.defaultPolicy;

    this.#engine = new WorkflowEngine({
      store: this.#store,
      getProviders: () => this.#cachedProviders,
      getPreferences: () => this.#preferences,
      assertAuthorized: (permissionPolicy) => {
        this.#trustGuard.assertCanStartManagedServer();
        if (permissionPolicy === "write") {
          this.#trustGuard.assertCanRunWorkspaceWrite("orchestration.write");
        }
      },
      executeAgentStep: async (req) => {
        const config = await this.#runtime.getServerConfig();
        this.#cachedProviders = config.providers;
        const projects = this.#viewStore.getProjects(config.environment.environmentId);
        const norm = (p: string) => {
          try {
            return NodeFS.realpathSync(p);
          } catch {
            return p;
          }
        };
        const targetRoot = norm(this.#workspaceRoot);
        const existingProject =
          projects.find((p) => norm(p.workspaceRoot) === targetRoot) ?? projects[0];
        this.#projectId ??=
          existingProject?.id ??
          (await this.#runtime.createProject(this.#workspaceRoot, "Orchestration"));
        const threadId = await this.#runtime.launchThreadTurn({
          projectId: this.#projectId,
          title: `M8: ${req.step.title}`,
          instanceId: req.providerInstanceId,
          model: req.model,
          prompt: req.prompt,
        });
        const deadline = Date.now() + 120_000;
        let lastOutput = "";
        let lastToolCount = -1;
        while (Date.now() < deadline) {
          const projection = await this.#runtime.getThreadProjection(threadId);
          const assistantMsgs = projection.messages.filter((m) => m.role === "assistant");
          const currentOutput = assistantMsgs
            .map((m) => m.text)
            .filter(Boolean)
            .join("\n\n")
            .slice(0, 4000);
          const toolSummaries = projection.nodes.slice(-8).map((n) => `${n.kind} (${n.status})`);
          if (currentOutput !== lastOutput || toolSummaries.length !== lastToolCount) {
            lastOutput = currentOutput;
            lastToolCount = toolSummaries.length;
            req.onProgress?.({
              threadId,
              outputSummary: currentOutput || undefined,
              toolSummaries: toolSummaries.length > 0 ? toolSummaries : undefined,
            });
          }
          const latestRun = projection.runs[projection.runs.length - 1];
          if (latestRun && latestRun.status !== "running" && latestRun.status !== "queued") {
            return {
              threadId,
              outputSummary: currentOutput || `Completed ${req.step.role}`,
              toolSummaries: toolSummaries.length > 0 ? toolSummaries : undefined,
            };
          }
          await new Promise((r) => setTimeout(r, 400));
        }
        return {
          threadId,
          outputSummary: `Step ${req.step.id} finished`,
        };
      },
      executeDeterministicStep: async (workspaceRoot, command) => {
        this.#trustGuard.assertCanStartManagedServer();
        const canonicalRoot = NodeFS.realpathSync(workspaceRoot);
        const canonicalExpected = NodeFS.realpathSync(this.#workspaceRoot);
        if (canonicalRoot !== canonicalExpected) {
          throw new Error("Deterministic command cwd escapes authorized workspace root.");
        }
        try {
          const { stdout, stderr } = await execFileAsync(command.executable, [...command.args], {
            cwd: canonicalRoot,
            timeout: 60_000,
            maxBuffer: 256 * 1024,
            shell: false,
          });
          return {
            exitCode: 0,
            outputSummary: `${stdout}\n${stderr}`.trim().slice(0, 1200) || "Command exited 0",
          };
        } catch (error) {
          const err = error as {
            code?: number;
            stdout?: string;
            stderr?: string;
            message?: string;
          };
          return {
            exitCode: typeof err.code === "number" ? err.code : 1,
            outputSummary: `${err.stdout ?? ""}\n${err.stderr ?? err.message ?? ""}`
              .trim()
              .slice(0, 1200),
          };
        }
      },
      interruptThread: async (threadId) => {
        await this.#runtime.cancelActiveTurn(threadId as ThreadId);
      },
      onDidChange: () => {
        this.#notify();
      },
    });
  }

  getSnapshot(): OrchestrationSnapshot {
    return {
      mode: this.#mode,
      policy: this.#policy,
      activeThreadId: this.#activeThreadId,
      preferences: this.#preferences,
      workflows: this.#store.listForThread(this.#activeThreadId),
    };
  }

  setActiveThread(threadId: string | null): OrchestrationSnapshot {
    if (this.#activeThreadId === threadId) return this.getSnapshot();
    this.#activeThreadId = threadId;
    this.#notify();
    return this.getSnapshot();
  }

  onDidChange(listener: (snapshot: OrchestrationSnapshot) => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  #notify(): void {
    const snap = this.getSnapshot();
    for (const listener of this.#listeners) {
      listener(snap);
    }
  }

  setMode(mode: ExecutionMode, policy?: RoutingPolicy): OrchestrationSnapshot {
    this.#mode = mode;
    if (policy) this.#policy = policy;
    this.#notify();
    return this.getSnapshot();
  }

  updatePreferences(patch: Partial<OrchestrationPreferences>): OrchestrationSnapshot {
    this.#trustGuard.assertCanStartManagedServer();
    this.#preferences = this.#store.savePreferences({
      ...this.#preferences,
      ...patch,
    });
    if (patch.defaultPolicy) {
      this.#policy = patch.defaultPolicy;
    }
    this.#notify();
    return this.getSnapshot();
  }

  async createPlan(input: {
    readonly task: string;
    readonly threadId?: string | undefined;
    readonly projectId?: string | undefined;
    readonly policy?: RoutingPolicy | undefined;
    readonly permissionPolicy?: StepPermissionScope | undefined;
    readonly verificationCommand?: string | undefined;
  }): Promise<WorkflowPlan> {
    this.#trustGuard.assertCanStartManagedServer();
    const config = await this.#runtime.getServerConfig();
    this.#cachedProviders = config.providers;
    if (input.threadId) {
      this.#activeThreadId = input.threadId;
      const projects = this.#viewStore.getProjects(config.environment.environmentId);
      const resolvedProjectId =
        (input.projectId as ProjectId | undefined) ??
        this.#projectId ??
        projects[0]?.id ??
        (await this.#runtime.createProject(this.#workspaceRoot, "Orchestration"));
      await this.#runtime.ensureThread({
        threadId: input.threadId as ThreadId,
        projectId: resolvedProjectId,
        title: input.task,
      });
    }
    return this.#engine.createPlan({
      workspaceRoot: this.#workspaceRoot,
      environmentId: this.#runtime.activeEnvironmentId ?? "local",
      projectId: input.projectId,
      threadId: input.threadId ?? this.#activeThreadId ?? undefined,
      task: input.task,
      policy: input.policy ?? this.#policy,
      permissionPolicy: input.permissionPolicy ?? "write",
      verificationCommand: input.verificationCommand,
    });
  }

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
    this.#trustGuard.assertCanStartManagedServer();
    return this.#engine.updatePlan(workflowId, patch);
  }

  async approveAndRun(
    workflowId: string,
    overrides?: ReadonlyMap<
      string,
      { readonly instanceId: ProviderInstanceId; readonly model: string }
    >,
  ): Promise<WorkflowPlan> {
    return this.#engine.approveAndRun(workflowId, overrides);
  }

  pause(workflowId: string): WorkflowPlan {
    return this.#engine.pause(workflowId);
  }

  async resume(workflowId: string): Promise<WorkflowPlan> {
    return this.#engine.resume(workflowId);
  }

  async cancel(workflowId: string): Promise<WorkflowPlan> {
    return this.#engine.cancel(workflowId);
  }
}
