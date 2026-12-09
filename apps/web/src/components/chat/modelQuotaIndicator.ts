import type { ServerProviderUsageLimits, ServerProviderUsageWindow } from "@t3tools/contracts";
import { remainingPercent, resetCountdown } from "@t3tools/shared/usageLimits";
import { formatDuration } from "@t3tools/shared/usageLimitsCopy";

const STALE_USAGE_MS = 15 * 60_000;

export interface ModelQuotaIndicator {
  readonly remainingPercent: number;
  readonly label: string;
  readonly resetsIn: string | null;
  readonly isStale: boolean;
  readonly isExhausted: boolean;
  readonly isSharedPool: boolean;
  readonly tooltip: string;
}

function matchingWindowsForModel(
  windows: ReadonlyArray<ServerProviderUsageWindow>,
  modelSlug: string,
): ReadonlyArray<ServerProviderUsageWindow> {
  const modelScoped = windows.filter((window) => window.modelIds?.includes(modelSlug));
  if (modelScoped.length > 0) return modelScoped;
  const normalized = modelSlug.toLowerCase();
  const isGemini = normalized.includes("gemini");
  const isThirdParty = normalized.includes("claude") || normalized.includes("gpt");
  const hasAntigravityPools = windows.some(
    (window) => window.id.startsWith("gemini-") || window.id.startsWith("3p-"),
  );
  if (hasAntigravityPools && (isGemini || isThirdParty)) {
    const poolPrefix = isGemini ? "gemini-" : "3p-";
    const poolScoped = windows.filter((window) => window.id.startsWith(poolPrefix));
    if (poolScoped.length > 0) return poolScoped;
  }
  return windows.filter((window) => window.modelIds === undefined);
}

/** Resolves a compact quota badge for a model row from provider-reported usage limits. */
export function resolveModelQuotaIndicator(
  usageLimits: ServerProviderUsageLimits | undefined,
  modelSlug: string,
  nowMs = Date.now(),
): ModelQuotaIndicator | null {
  if (
    !usageLimits ||
    usageLimits.needsUsageAccess ||
    usageLimits.unavailable ||
    usageLimits.windows.length === 0
  ) {
    return null;
  }
  const candidates = matchingWindowsForModel(usageLimits.windows, modelSlug);
  if (candidates.length === 0) return null;

  let tightest = candidates[0]!;
  let lowestRemaining = remainingPercent(tightest);
  for (let i = 1; i < candidates.length; i += 1) {
    const candidate = candidates[i]!;
    const rem = remainingPercent(candidate);
    if (rem < lowestRemaining) {
      tightest = candidate;
      lowestRemaining = rem;
    }
  }

  const pct = Math.round(lowestRemaining);
  const countdown = resetCountdown(tightest, nowMs);
  const resetsIn =
    countdown === null
      ? null
      : countdown.kind === "now"
        ? "now"
        : countdown.kind === "momentarily"
          ? "<1m"
          : formatDuration(countdown.ms);
  const checkedAtMs = Date.parse(usageLimits.checkedAt);
  const isStale = Number.isFinite(checkedAtMs) && nowMs - checkedAtMs > STALE_USAGE_MS;
  const isSharedPool = tightest.modelIds === undefined || tightest.modelIds.length > 1;
  const parts = [`${tightest.label}: ${pct}% left`];
  if (resetsIn) {
    parts.push(resetsIn === "now" ? "resetting now" : `resets in ${resetsIn}`);
  }
  if (isSharedPool) parts.push("shared pool");
  if (isStale) parts.push("cached");

  return {
    remainingPercent: pct,
    label: tightest.label,
    resetsIn,
    isStale,
    isExhausted: pct <= 0,
    isSharedPool,
    tooltip: parts.join(" · "),
  };
}
