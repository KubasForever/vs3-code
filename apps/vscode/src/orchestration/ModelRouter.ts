import type {
  ProviderDriverKind,
  ProviderInstanceId,
  ServerProvider,
  ServerProviderModel,
  ServerProviderUsageWindow,
} from "@t3tools/contracts";
import { SecretRedactor } from "../diagnostics/Redactor.ts";
import type {
  ExecutionBudget,
  OrchestrationRole,
  RequiredCapabilities,
  RoutingPolicy,
} from "./OrchestrationContracts.ts";

const DEFAULT_QUOTA_STALE_MS = 15 * 60_000;

export type QuotaAvailabilityStatus =
  | "available"
  | "stale"
  | "usage_access_denied"
  | "unsupported"
  | "unavailable"
  | "exhausted";

export interface QuotaEvaluation {
  readonly status: QuotaAvailabilityStatus;
  readonly remainingPercent: number | null;
  readonly poolId: string | null;
  readonly isFresh: boolean;
  readonly checkedAt: string | null;
}

export interface RoutingCandidate {
  readonly instanceId: ProviderInstanceId;
  readonly driver: ProviderDriverKind;
  readonly model: string;
  readonly quota: QuotaEvaluation;
  readonly score: number;
  readonly reason: string;
}

export interface RoutingResult {
  readonly selected: RoutingCandidate | null;
  readonly rejectedReasons: ReadonlyArray<string>;
}

function windowAppliesToModel(
  driver: ProviderDriverKind,
  window: ServerProviderUsageWindow,
  modelSlug: string,
): boolean {
  if (window.modelIds && window.modelIds.length > 0) {
    return window.modelIds.includes(modelSlug);
  }
  if (driver === "antigravity") {
    const normalized = modelSlug.toLowerCase();
    const isGemini = normalized.startsWith("gemini");
    if (window.id.startsWith("gemini-")) return isGemini;
    if (window.id.startsWith("3p-")) return !isGemini;
  }
  return true;
}

/**
 * Evaluates quota for a `(provider, modelSlug)` pair without fabricating limits.
 * Takes the minimum remaining percentage across all applicable windows so a high
 * short-term limit never hides an exhausted longer-term limit.
 */
export function evaluateModelQuota(
  provider: ServerProvider,
  modelSlug: string,
  nowMs = Date.now(),
  staleAfterMs = DEFAULT_QUOTA_STALE_MS,
): QuotaEvaluation {
  const limits = provider.usageLimits;
  if (!limits) {
    return {
      status: "unavailable",
      remainingPercent: null,
      poolId: null,
      isFresh: false,
      checkedAt: null,
    };
  }
  if (limits.needsUsageAccess) {
    return {
      status: "usage_access_denied",
      remainingPercent: null,
      poolId: null,
      isFresh: false,
      checkedAt: limits.checkedAt,
    };
  }
  if (limits.unavailable) {
    return {
      status: limits.unavailable.reason === "unsupported" ? "unsupported" : "unavailable",
      remainingPercent: null,
      poolId: null,
      isFresh: false,
      checkedAt: limits.checkedAt,
    };
  }

  const applicable = limits.windows.filter((w) =>
    windowAppliesToModel(provider.driver, w, modelSlug),
  );
  if (applicable.length === 0) {
    return {
      status: "unsupported",
      remainingPercent: null,
      poolId: null,
      isFresh: false,
      checkedAt: limits.checkedAt,
    };
  }

  const checkedMs = Date.parse(limits.checkedAt);
  const isFresh = Number.isFinite(checkedMs) && nowMs - checkedMs <= staleAfterMs;

  let minRemaining = 100;
  let constrainingPool = applicable[0]!.id;
  for (const w of applicable) {
    const remaining = Math.max(0, Math.min(100, Math.round((100 - w.usedPercent) * 10) / 10));
    if (remaining < minRemaining) {
      minRemaining = remaining;
      constrainingPool = w.id;
    }
  }

  if (minRemaining <= 0) {
    return {
      status: "exhausted",
      remainingPercent: 0,
      poolId: constrainingPool,
      isFresh,
      checkedAt: limits.checkedAt,
    };
  }

  return {
    status: isFresh ? "available" : "stale",
    remainingPercent: minRemaining,
    poolId: constrainingPool,
    isFresh,
    checkedAt: limits.checkedAt,
  };
}

function modelHasReasoning(model: ServerProviderModel): boolean {
  const descriptors = model.capabilities?.optionDescriptors;
  if (!descriptors) return false;
  return descriptors.some((d) => /reason|effort|thinking/i.test(d.id));
}

function modelSatisfiesCapabilities(
  model: ServerProviderModel,
  required: RequiredCapabilities,
): boolean {
  if (required.reasoning && model.capabilities) {
    if (!modelHasReasoning(model)) return false;
  }
  return true;
}

function isProviderHealthyAndAllowed(
  provider: ServerProvider,
  budget: ExecutionBudget,
): string | null {
  if (!provider.enabled) return `${provider.displayName}: disabled`;
  if (!provider.installed) return `${provider.displayName}: not installed`;
  if (provider.status === "error") return `${provider.displayName}: error status`;
  if (provider.auth.status === "unauthenticated") {
    return `${provider.displayName}: unauthenticated`;
  }
  if (budget.allowedProviders && !budget.allowedProviders.includes(provider.driver)) {
    return `${provider.displayName}: disallowed by budget.allowedProviders`;
  }
  return null;
}

function scoreCandidate(
  provider: ServerProvider,
  model: ServerProviderModel,
  role: OrchestrationRole,
  policy: RoutingPolicy,
  quota: QuotaEvaluation,
  budget: ExecutionBudget,
): number {
  let score = 50;

  // Quota pressure scoring (only when fresh and known)
  if (quota.status === "exhausted") {
    score -= 1000;
  } else if (quota.isFresh && quota.remainingPercent !== null) {
    if (quota.remainingPercent < budget.quotaReservePercent) {
      score -= 200;
    } else {
      score += Math.min(30, quota.remainingPercent * 0.3);
    }
  } else if (quota.status === "stale") {
    score -= 10;
  }

  const hasReasoning = modelHasReasoning(model);
  const isFast =
    /flash|mini|haiku|fast|lite/i.test(model.slug) ||
    /flash|mini|haiku|fast|lite/i.test(model.name);

  if (policy === "quality_first") {
    if (hasReasoning) score += 20;
    if (!isFast && (role === "planner" || role === "implementer" || role === "reviewer")) {
      score += 15;
    }
  } else if (policy === "quota_saver") {
    if (isFast && (role === "researcher" || role === "planner" || role === "reviewer")) {
      score += 25;
    }
    if (provider.driver === "antigravity" || provider.driver === "codex") {
      score += 5;
    }
  } else {
    // balanced
    if (role === "implementer" && hasReasoning) score += 12;
    if ((role === "researcher" || role === "planner") && isFast) score += 10;
  }

  return score;
}

/**
 * Selects the best eligible `(instanceId, model)` for a role using deterministic capability
 * filtering first, followed by policy and fresh-quota scoring.
 */
export function selectModelForRole(input: {
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly role: OrchestrationRole;
  readonly requiredCapabilities: RequiredCapabilities;
  readonly policy: RoutingPolicy;
  readonly budget: ExecutionBudget;
  readonly preferred?:
    | { readonly instanceId: ProviderInstanceId; readonly model: string }
    | undefined;
  readonly excludeInstanceIds?: ReadonlySet<ProviderInstanceId> | undefined;
  readonly nowMs?: number | undefined;
}): RoutingResult {
  const rejectedReasons: string[] = [];
  const candidates: RoutingCandidate[] = [];
  const nowMs = input.nowMs ?? Date.now();

  for (const provider of input.providers) {
    if (input.excludeInstanceIds?.has(provider.instanceId)) {
      rejectedReasons.push(`${provider.displayName}: excluded`);
      continue;
    }
    const providerReject = isProviderHealthyAndAllowed(provider, input.budget);
    if (providerReject) {
      rejectedReasons.push(providerReject);
      continue;
    }

    for (const model of provider.models) {
      if (input.budget.allowedModels && !input.budget.allowedModels.includes(model.slug)) {
        continue;
      }
      if (!modelSatisfiesCapabilities(model, input.requiredCapabilities)) {
        rejectedReasons.push(`${provider.displayName}/${model.slug}: missing required capability`);
        continue;
      }

      const quota = evaluateModelQuota(provider, model.slug, nowMs);
      if (quota.status === "exhausted") {
        rejectedReasons.push(
          `${provider.displayName}/${model.slug}: quota exhausted (${quota.poolId})`,
        );
        continue;
      }

      const isManualMatch =
        input.preferred !== undefined &&
        input.preferred.instanceId === provider.instanceId &&
        input.preferred.model === model.slug;
      if (input.policy === "manual" && input.preferred !== undefined && !isManualMatch) {
        continue;
      }

      const baseScore = scoreCandidate(
        provider,
        model,
        input.role,
        input.policy,
        quota,
        input.budget,
      );
      const score = isManualMatch ? baseScore + 500 : baseScore;
      const quotaDetail =
        quota.status === "available" && quota.remainingPercent !== null
          ? `fresh quota ${quota.remainingPercent}% (pool ${quota.poolId}) vs ${input.budget.quotaReservePercent}% reserve`
          : `quota ${quota.status}`;
      const reason = `Selected ${provider.displayName}/${model.slug} for ${input.role} (${input.policy} policy; ${quotaDetail}).`;

      candidates.push({
        instanceId: provider.instanceId,
        driver: provider.driver,
        model: model.slug,
        quota,
        score,
        reason,
      });
    }
  }

  if (candidates.length === 0) {
    return { selected: null, rejectedReasons };
  }

  candidates.sort((a, b) => b.score - a.score);
  return {
    selected: candidates[0]!,
    rejectedReasons,
  };
}

export interface RoleContextHandoffInput {
  readonly originalTask: string;
  readonly role: OrchestrationRole;
  readonly verificationCriteria: ReadonlyArray<string>;
  readonly completedSummaries: ReadonlyArray<{ readonly stepId: string; readonly summary: string }>;
  readonly relevantFiles: ReadonlyArray<string>;
  readonly diffRef?: string | undefined;
  readonly testEvidence?: string | undefined;
  readonly blockers?: ReadonlyArray<string> | undefined;
  readonly maxBytes?: number | undefined;
}

/**
 * Builds a bounded, secret-redacted context packet containing only what the next role needs.
 */
export function buildRoleContextHandoff(input: RoleContextHandoffInput): string {
  const redactor = new SecretRedactor();
  const redactText = (value: string) =>
    redactor.redact(value).replace(/\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}\b/g, "[REDACTED]");
  const maxBytes = input.maxBytes ?? 16 * 1024;
  const sections: string[] = [`Role: ${input.role}`, `Task: ${redactText(input.originalTask)}`];

  if (input.verificationCriteria.length > 0) {
    sections.push(`Acceptance Criteria:\n- ${input.verificationCriteria.join("\n- ")}`);
  }
  if (input.completedSummaries.length > 0) {
    sections.push(
      `Completed Steps:\n${input.completedSummaries
        .map((s) => `- [${s.stepId}] ${redactText(s.summary)}`)
        .join("\n")}`,
    );
  }
  if (input.relevantFiles.length > 0) {
    sections.push(`Relevant Files:\n- ${input.relevantFiles.slice(0, 40).join("\n- ")}`);
  }
  if (input.diffRef) {
    sections.push(`Diff Reference: ${redactText(input.diffRef)}`);
  }
  if (input.testEvidence) {
    sections.push(`Test Evidence:\n${redactText(input.testEvidence).slice(0, 4096)}`);
  }
  if (input.blockers && input.blockers.length > 0) {
    sections.push(`Known Blockers:\n- ${input.blockers.map((b) => redactText(b)).join("\n- ")}`);
  }

  const combined = sections.join("\n\n");
  if (Buffer.byteLength(combined, "utf8") <= maxBytes) {
    return combined;
  }
  return `${combined.slice(0, maxBytes - 32)}\n...[truncated to budget]`;
}
