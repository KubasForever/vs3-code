import * as NodeFS from "node:fs";
import {
  AuthFilesystemReadScope,
  AuthOrchestrationOperateScope,
  sessionGrantsScope,
  type EnvironmentId,
  type ProjectId,
  type ProviderDriverKind,
  type ProviderInstanceId,
  type ServerProvider,
  type ThreadId,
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

import {
  captureHtmlArtifact,
  resolveHtmlArtifact,
  verifyHtmlArtifact,
} from "./HtmlArtifactVerification.ts";

type CoordinatorRuntime = Pick<
  VsCodeClientRuntime,
  "activeEnvironmentId" | "createProject" | "ensureThread"
> & {
  getServerConfig(): Promise<{
    readonly environment: { readonly environmentId: EnvironmentId };
    readonly providers: ReadonlyArray<ServerProvider>;
  }>;
  getThreadProjection(threadId: ThreadId): Promise<{
    readonly thread: { readonly projectId: ProjectId; readonly worktreePath: string | null };
  }>;
  managedSession(environmentId: EnvironmentId): Parameters<typeof sessionGrantsScope>[0] | null;
};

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
  readonly #runtime: CoordinatorRuntime;
  readonly #trustGuard: TrustGuard;
  readonly #viewStore: ViewStateStore;
  readonly #workspaceRoot: string;
  readonly #listeners = new Set<(snapshot: OrchestrationSnapshot) => void>();
  #mode: ExecutionMode = "single";
  #policy: RoutingPolicy;
  #activeThreadId: string | null = null;
  #preferences: OrchestrationPreferences;
  #cachedProviders: ReadonlyArray<ServerProvider> = [];
  readonly #artifactBaselines = new Map<string, ReturnType<typeof captureHtmlArtifact>>();

  constructor(params: {
    readonly storageDir: string;
    readonly runtime: CoordinatorRuntime;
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
      agentExecutionUnavailableReason:
        "Workflow agent execution is blocked. No provider has verified workspace restrictions, operation approvals, and completion guarantees for this workflow.",
      executeDeterministicStep: async (workspaceRoot, command, plan) => {
        const canonicalRoot = this.#assertWorkflowContext(plan);
        if (workspaceRoot !== plan.workspaceRoot) throw new Error("Verification root changed.");
        this.#assertEnvironmentAccess(AuthFilesystemReadScope);
        if (command.executable !== "verify:html" || command.args.length !== 0) {
          return {
            exitCode: 1,
            outputSummary:
              "Workflow verification commands require a separate execution authorization and sandbox.",
          };
        }
        const target = resolveHtmlArtifact(plan.originalTask);
        const baseline = this.#artifactBaselines.get(plan.workflowId);
        if (!target || !baseline) {
          return {
            exitCode: 1,
            outputSummary:
              "HTML verification requires an explicit target file and heading, with a pre-execution snapshot.",
          };
        }
        return verifyHtmlArtifact(canonicalRoot, target, baseline);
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
      workflows: this.#store
        .listForThread(this.#activeThreadId)
        .filter(
          (plan) =>
            plan.workspaceRoot === this.#workspaceRoot &&
            plan.environmentId === this.#runtime.activeEnvironmentId,
        ),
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
    const environmentId = config.environment.environmentId;
    this.#assertEnvironmentAccess();
    if (environmentId !== this.#runtime.activeEnvironmentId) {
      throw new Error("The managed environment changed while preparing the workflow.");
    }
    const canonicalRoot = this.#authorizedRoot();
    const projects = this.#viewStore.getProjects(environmentId);
    const project = projects.find(
      (candidate) =>
        (input.projectId === undefined || candidate.id === input.projectId) &&
        NodeFS.existsSync(candidate.workspaceRoot) &&
        NodeFS.realpathSync(candidate.workspaceRoot) === canonicalRoot,
    );
    if (input.projectId !== undefined && !project) {
      throw new Error("The selected project does not match the authorized workspace.");
    }
    const projectId =
      project?.id ?? (await this.#runtime.createProject(this.#workspaceRoot, "Orchestration"));
    const threadId = input.threadId ?? this.#activeThreadId;
    if (threadId) {
      await this.#runtime.ensureThread({
        threadId: threadId as ThreadId,
        projectId,
        title: input.task,
      });
      const parent = await this.#runtime.getThreadProjection(threadId as ThreadId);
      if (parent.thread.projectId !== projectId || parent.thread.worktreePath !== null) {
        throw new Error(
          "The parent conversation does not belong to the authorized workspace root.",
        );
      }
      this.#activeThreadId = threadId;
    }
    return this.#engine.createPlan({
      workspaceRoot: this.#workspaceRoot,
      environmentId,
      projectId,
      threadId: threadId ?? undefined,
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
    this.#getWorkflow(workflowId);
    return this.#engine.updatePlan(workflowId, patch);
  }

  async approveAndRun(
    workflowId: string,
    overrides?: ReadonlyMap<
      string,
      { readonly instanceId: ProviderInstanceId; readonly model: string }
    >,
  ): Promise<WorkflowPlan> {
    const plan = this.#getWorkflow(workflowId);
    return this.#runWithArtifactBaseline(plan, () =>
      this.#engine.approveAndRun(workflowId, overrides),
    );
  }

  pause(workflowId: string): WorkflowPlan {
    this.#getWorkflow(workflowId);
    return this.#engine.pause(workflowId);
  }

  async resume(workflowId: string): Promise<WorkflowPlan> {
    const plan = this.#getWorkflow(workflowId);
    return this.#runWithArtifactBaseline(plan, () => this.#engine.resume(workflowId));
  }

  async cancel(workflowId: string): Promise<WorkflowPlan> {
    this.#getWorkflow(workflowId);
    return this.#engine.cancel(workflowId);
  }

  async #runWithArtifactBaseline(plan: WorkflowPlan, run: () => Promise<WorkflowPlan>) {
    if (this.#artifactBaselines.has(plan.workflowId)) {
      throw new Error("Workflow verification is already in progress.");
    }
    const target = resolveHtmlArtifact(plan.originalTask);
    if (!target || !plan.steps.some((step) => step.command === "verify:html")) return run();
    this.#assertEnvironmentAccess(AuthFilesystemReadScope);
    const root = this.#authorizedRoot();
    this.#artifactBaselines.set(plan.workflowId, captureHtmlArtifact(root, target));
    try {
      return await run();
    } finally {
      this.#artifactBaselines.delete(plan.workflowId);
    }
  }

  #assertWorkflowContext(plan: WorkflowPlan): string {
    const root = this.#authorizedRoot();
    if (
      plan.workspaceRoot !== this.#workspaceRoot ||
      plan.environmentId !== this.#runtime.activeEnvironmentId
    ) {
      throw new Error("Workflow belongs to a different workspace or environment.");
    }
    return root;
  }

  #authorizedRoot(): string {
    this.#trustGuard.assertCanStartManagedServer();
    const workspace = this.#trustGuard.classify();
    const root = NodeFS.realpathSync(this.#workspaceRoot);
    if (
      (workspace.kind !== "trusted-local" && workspace.kind !== "trusted-remote") ||
      !workspace.roots.some(
        (folder) => NodeFS.existsSync(folder) && NodeFS.realpathSync(folder) === root,
      )
    ) {
      throw new Error("The workflow root is not an open trusted workspace folder.");
    }
    return root;
  }

  #assertEnvironmentAccess(
    scope:
      | typeof AuthOrchestrationOperateScope
      | typeof AuthFilesystemReadScope = AuthOrchestrationOperateScope,
  ) {
    const environmentId = this.#runtime.activeEnvironmentId;
    const session = environmentId && this.#runtime.managedSession(environmentId);
    if (!session || !sessionGrantsScope(session, scope)) {
      throw new Error(`The managed environment session does not grant ${scope}.`);
    }
  }

  #getWorkflow(workflowId: string): WorkflowPlan {
    const plan = this.#store.get(workflowId);
    if (!plan) throw new Error("Workflow not found.");
    this.#assertWorkflowContext(plan);
    this.#assertEnvironmentAccess();
    if (!plan.threadId || plan.threadId !== this.#activeThreadId) {
      throw new Error("Open the workflow's parent conversation before changing it.");
    }
    return plan;
  }
}
