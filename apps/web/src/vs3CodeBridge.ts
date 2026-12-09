export type Vs3PresentationMode = "sidebar" | "settings" | "panel";

export type Vs3ExecutionMode = "single" | "orchestrator";
export type Vs3RoutingPolicy = "quality_first" | "balanced" | "quota_saver" | "manual";

export interface Vs3OrchestrationPreferences {
  readonly defaultPolicy: Vs3RoutingPolicy;
  readonly preferredPlannerModels: ReadonlyArray<string>;
  readonly preferredImplementerModels: ReadonlyArray<string>;
  readonly preferredReviewerModels: ReadonlyArray<string>;
  readonly efficientModels: ReadonlyArray<string>;
  readonly allowedProviders: ReadonlyArray<string>;
  readonly allowedModels: ReadonlyArray<string>;
  readonly maxAgentRuns: number;
  readonly maxRetries: number;
  readonly maxParallelAgents: number;
  readonly quotaReservePercent: number;
  readonly allowCrossProviderHandoff: boolean;
}

export interface Vs3WorkflowStep {
  readonly id: string;
  readonly title: string;
  readonly role: string;
  readonly kind: "agent" | "deterministic";
  readonly dependsOn: ReadonlyArray<string>;
  readonly permissionScope: "read" | "write";
  readonly providerInstanceId?: string | undefined;
  readonly driverKind?: string | undefined;
  readonly model?: string | undefined;
  readonly modelDisplayName?: string | undefined;
  readonly reasoningEffort?: string | undefined;
  readonly optional?: boolean | undefined;
  readonly reviewIndependence?: "cross_model" | "separate_run_same_model" | undefined;
  readonly command?: string | undefined;
  readonly status: string;
  readonly outputSummary?: string | undefined;
  readonly toolSummaries?: ReadonlyArray<string> | undefined;
  readonly changedFiles?: ReadonlyArray<string> | undefined;
  readonly routingReason?: string | undefined;
  readonly startedAt?: string | undefined;
  readonly completedAt?: string | undefined;
  readonly exitCode?: number | undefined;
  readonly error?: string | undefined;
}

export interface Vs3WorkflowPlan {
  readonly workflowId: string;
  readonly threadId?: string | undefined;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly originalTask: string;
  readonly complexity: "simple" | "standard" | "complex";
  readonly policy: Vs3RoutingPolicy;
  readonly permissionPolicy: "read" | "write";
  readonly budget: {
    readonly maxAgentRuns: number;
    readonly maxSteps: number;
    readonly maxRetries: number;
    readonly maxParallelAgents: number;
    readonly quotaReservePercent: number;
  };
  readonly steps: ReadonlyArray<Vs3WorkflowStep>;
  readonly status: string;
  readonly usedAgentRuns: number;
  readonly usedDeterministicOps: number;
  readonly error?: string | undefined;
}

export interface Vs3OrchestrationSnapshot {
  readonly mode: Vs3ExecutionMode;
  readonly policy: Vs3RoutingPolicy;
  readonly activeThreadId?: string | null | undefined;
  readonly preferences?: Vs3OrchestrationPreferences | undefined;
  readonly workflows: ReadonlyArray<Vs3WorkflowPlan>;
  readonly lastError?: string | null | undefined;
}

interface Vs3CodeBridgeApi {
  readonly presentationMode?: Vs3PresentationMode;
  readonly openSettings?: (section?: string) => void;
  readonly openUsage?: () => void;
  readonly openFolder?: () => void;
  readonly getOrchestrationSnapshot?: () => Vs3OrchestrationSnapshot;
  readonly subscribeOrchestration?: (
    listener: (snapshot: Vs3OrchestrationSnapshot) => void,
  ) => () => void;
  readonly setOrchestrationMode?: (mode: Vs3ExecutionMode, policy?: Vs3RoutingPolicy) => void;
  readonly setOrchestrationActiveThread?: (threadId: string | null) => void;
  readonly createOrchestrationPlan?: (input: {
    readonly task: string;
    readonly threadId?: string | undefined;
    readonly projectId?: string | undefined;
    readonly policy?: Vs3RoutingPolicy | undefined;
    readonly permissionPolicy?: "read" | "write" | undefined;
    readonly verificationCommand?: string | undefined;
  }) => void;
  readonly updateOrchestrationPlan?: (workflowId: string, patch: unknown) => void;
  readonly updateOrchestrationPreferences?: (
    preferences: Partial<Vs3OrchestrationPreferences>,
  ) => void;
  readonly approveOrchestrationPlan?: (workflowId: string) => void;
  readonly pauseOrchestrationPlan?: (workflowId: string) => void;
  readonly resumeOrchestrationPlan?: (workflowId: string) => void;
  readonly cancelOrchestrationPlan?: (workflowId: string) => void;
}

function getBridge(): Vs3CodeBridgeApi | undefined {
  if (!import.meta.env.VS3CODE_WEBVIEW || typeof window === "undefined") {
    return undefined;
  }
  return (window as unknown as { readonly __vs3CodeBridge?: Vs3CodeBridgeApi }).__vs3CodeBridge;
}

export function vs3PresentationMode(): Vs3PresentationMode | null {
  return getBridge()?.presentationMode ?? null;
}

export function vs3OpenSettings(section?: string): void {
  getBridge()?.openSettings?.(section);
}

export function vs3OpenUsage(): void {
  getBridge()?.openUsage?.();
}

export function vs3OpenFolder(): void {
  getBridge()?.openFolder?.();
}

export function vs3GetOrchestrationSnapshot(): Vs3OrchestrationSnapshot {
  return (
    getBridge()?.getOrchestrationSnapshot?.() ?? {
      mode: "single",
      policy: "balanced",
      workflows: [],
    }
  );
}

export function vs3SubscribeOrchestration(
  listener: (snapshot: Vs3OrchestrationSnapshot) => void,
): () => void {
  return getBridge()?.subscribeOrchestration?.(listener) ?? (() => undefined);
}

export function vs3SetOrchestrationMode(mode: Vs3ExecutionMode, policy?: Vs3RoutingPolicy): void {
  getBridge()?.setOrchestrationMode?.(mode, policy);
}

export function vs3SetOrchestrationActiveThread(threadId: string | null): void {
  getBridge()?.setOrchestrationActiveThread?.(threadId);
}

export function vs3CreateOrchestrationPlan(input: {
  readonly task: string;
  readonly threadId?: string | undefined;
  readonly projectId?: string | undefined;
  readonly policy?: Vs3RoutingPolicy | undefined;
  readonly permissionPolicy?: "read" | "write" | undefined;
  readonly verificationCommand?: string | undefined;
}): void {
  getBridge()?.createOrchestrationPlan?.(input);
}

export function vs3UpdateOrchestrationPlan(workflowId: string, patch: unknown): void {
  getBridge()?.updateOrchestrationPlan?.(workflowId, patch);
}

export function vs3UpdateOrchestrationPreferences(
  preferences: Partial<Vs3OrchestrationPreferences>,
): void {
  getBridge()?.updateOrchestrationPreferences?.(preferences);
}

export function vs3ApproveOrchestrationPlan(workflowId: string): void {
  getBridge()?.approveOrchestrationPlan?.(workflowId);
}

export function vs3PauseOrchestrationPlan(workflowId: string): void {
  getBridge()?.pauseOrchestrationPlan?.(workflowId);
}

export function vs3ResumeOrchestrationPlan(workflowId: string): void {
  getBridge()?.resumeOrchestrationPlan?.(workflowId);
}

export function vs3CancelOrchestrationPlan(workflowId: string): void {
  getBridge()?.cancelOrchestrationPlan?.(workflowId);
}
