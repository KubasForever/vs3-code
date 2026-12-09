import type { ServerProviderUsageLimits } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { resolveModelQuotaIndicator } from "./modelQuotaIndicator";

const NOW_MS = Date.parse("2026-12-09T12:00:00.000Z");

describe("resolveModelQuotaIndicator", () => {
  it("returns null when usage access is denied, unavailable, or empty", () => {
    expect(resolveModelQuotaIndicator(undefined, "gpt-5", NOW_MS)).toBeNull();
    expect(
      resolveModelQuotaIndicator(
        { checkedAt: "2026-12-09T11:59:00.000Z", windows: [], needsUsageAccess: true },
        "gpt-5",
        NOW_MS,
      ),
    ).toBeNull();
    expect(
      resolveModelQuotaIndicator(
        {
          checkedAt: "2026-12-09T11:59:00.000Z",
          windows: [],
          unavailable: { reason: "unsupported" },
        },
        "gpt-5",
        NOW_MS,
      ),
    ).toBeNull();
  });

  it("matches model-scoped quota pools before shared fallback windows", () => {
    const limits: ServerProviderUsageLimits = {
      checkedAt: "2026-12-09T11:55:00.000Z",
      windows: [
        {
          id: "gemini-5h",
          kind: "session",
          label: "Gemini 5h",
          modelIds: ["gemini-3-pro", "gemini-3-flash"],
          usedPercent: 25,
          resetsAt: "2026-12-09T14:00:00.000Z",
        },
        {
          id: "claude-5h",
          kind: "session",
          label: "Claude 5h",
          modelIds: ["claude-sonnet-4-6"],
          usedPercent: 100,
          resetsAt: "2026-12-09T13:00:00.000Z",
        },
      ],
    };

    const gemini = resolveModelQuotaIndicator(limits, "gemini-3-pro", NOW_MS);
    expect(gemini).toMatchObject({
      remainingPercent: 75,
      isExhausted: false,
      isSharedPool: true,
      isStale: false,
    });
    expect(gemini?.tooltip).toContain("75% left");
    expect(gemini?.tooltip).toContain("shared pool");

    const claude = resolveModelQuotaIndicator(limits, "claude-sonnet-4-6", NOW_MS);
    expect(claude).toMatchObject({
      remainingPercent: 0,
      isExhausted: true,
      isSharedPool: false,
    });
  });

  it("selects the tightest shared window and flags stale observations", () => {
    const limits: ServerProviderUsageLimits = {
      checkedAt: "2026-12-09T11:00:00.000Z",
      windows: [
        { id: "primary", kind: "session", label: "Session", usedPercent: 20 },
        { id: "secondary", kind: "weekly", label: "Weekly", usedPercent: 85 },
      ],
    };

    const indicator = resolveModelQuotaIndicator(limits, "gpt-5.4", NOW_MS);
    expect(indicator).toMatchObject({
      remainingPercent: 15,
      label: "Weekly",
      isStale: true,
      isSharedPool: true,
      isExhausted: false,
    });
    expect(indicator?.tooltip).toContain("cached");
  });

  it("isolates Antigravity gemini-* and 3p-* quota pools by model family", () => {
    const limits: ServerProviderUsageLimits = {
      checkedAt: "2026-12-09T11:55:00.000Z",
      windows: [
        { id: "gemini-5h", kind: "session", label: "Gemini Models · 5-hour", usedPercent: 32 },
        { id: "gemini-weekly", kind: "weekly", label: "Gemini Models · Weekly", usedPercent: 77 },
        { id: "3p-5h", kind: "session", label: "Claude and GPT models · 5-hour", usedPercent: 0 },
        {
          id: "3p-weekly",
          kind: "weekly",
          label: "Claude and GPT models · Weekly",
          usedPercent: 84,
        },
      ],
    };

    const gemini = resolveModelQuotaIndicator(limits, "gemini-2.5-pro", NOW_MS);
    expect(gemini).toMatchObject({ remainingPercent: 23, label: "Gemini Models · Weekly" });

    const claude = resolveModelQuotaIndicator(limits, "claude-sonnet-4-6", NOW_MS);
    expect(claude).toMatchObject({
      remainingPercent: 16,
      label: "Claude and GPT models · Weekly",
    });
  });
});
