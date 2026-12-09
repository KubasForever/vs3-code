# M7 Provider Intelligence Report

## Summary

M7 Provider Intelligence exposes upstream T3 Code's provider quota and historical usage infrastructure inside VS3 Code without duplicating provider runtimes, weakening CSP/RPC boundaries, or fabricating unavailable limits.

## Upstream Infrastructure Reused

- **Contracts:** `ServerProviderUsageLimits`, `ServerProviderUsageWindow`, `ProviderUsageAccess`, `UsageSummary`, `UsageBucket` (`packages/contracts/src/{providerUsageLimits,providerInstance,usage}.ts`).
- **Codex & Antigravity Backends:** `apps/server/src/provider/{codexUsageLimits,antigravityUsageLimits}.ts`, `CodexProvider.ts`, `AntigravityProvider.ts`, `Drivers/codexUsage.ts`.
- **Shared Logic & UI:** `@t3tools/shared/{usageLimits,usageLimitsCopy,usageFormat,usageMerge}`, `@t3tools/client-runtime/state/usage`, and `apps/web/src/components/usage/UsagePage.tsx` (`/usage`).

## VS3 Code M7 Additions

1. **Host & RPC Bridge (`apps/vscode/src/webview/{rpcPolicy,rpcSession,protocol,AgentPanel}.ts`):**
   - Admitted `server.getUsageSummary` and `server.refreshUsageRates` strictly on `SETTINGS_RPC_METHODS` (`allowSettingsWrite: true` + `canManageProviders()`), keeping them blocked from the sidebar chat panel.
   - Forwarded `fresh`, `limitsOnly`, and `usageLimitsCommand` on `server.refreshProviders` so user-initiated refreshes work without polling loops.
   - Added `AgentPanels.openUsage()`, `openUsage` panel message, `vs3code.showUsage` ("VS3 Code: Show Provider Usage"), and overflow menu entry in `Vs3SidebarHeader.tsx`.
2. **Model Picker Quota Indicators (`apps/web/src/components/chat/{modelQuotaIndicator,ModelPickerContent,ModelListRow}.tsx`):**
   - Added `resolveModelQuotaIndicator` matching model-scoped `modelIds` pools first, then shared fallback windows.
   - Displays a compact single-line remaining percentage badge with tooltip (`label`, `% left`, `resets in ...`, `shared pool`, `cached` when >15m old).
   - Returns `null` when `needsUsageAccess`, `unavailable`, or empty—never shows `0%` for unavailable data and never disables models on stale quota.

## Security & Privacy Verification

- `usageAccess` remains opt-in (`"allowed" | "denied"`), omitted from sidebar `publicSettings(..., false)`.
- Restricted Mode blocks managed server startup and usage panels.
- No credentials, raw session contents, or external telemetry added.
- `server.getUsageSummary` and `server.refreshUsageRates` denied on `PANEL_RPC_METHODS`.

## Acceptance Gates (G01–G20)

All M7 implementation, security, privacy, caching, UI, and unit/integration gates are satisfied within deterministic fixture scope; live Codex/Antigravity account quota verification remains an owner-run manual check.
