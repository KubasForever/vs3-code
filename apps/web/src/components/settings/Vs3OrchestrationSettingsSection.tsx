/* oxlint-disable t3code/no-untranslated-copy -- VS3 Code-only orchestration preferences section */
import { useEffect, useState } from "react";
import {
  vs3GetOrchestrationSnapshot,
  vs3SubscribeOrchestration,
  vs3UpdateOrchestrationPreferences,
  type Vs3OrchestrationPreferences,
  type Vs3RoutingPolicy,
} from "../../vs3CodeBridge";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { SettingsRow, SettingsSection } from "./settingsLayout";

const POLICY_LABELS: Readonly<Record<Vs3RoutingPolicy, string>> = {
  quality_first: "Quality First",
  balanced: "Balanced",
  quota_saver: "Quota Saver",
  manual: "Manual",
};

const DEFAULT_PREFS: Vs3OrchestrationPreferences = {
  defaultPolicy: "balanced",
  preferredPlannerModels: [],
  preferredImplementerModels: [],
  preferredReviewerModels: [],
  efficientModels: [],
  allowedProviders: [],
  allowedModels: [],
  maxAgentRuns: 6,
  maxRetries: 1,
  maxParallelAgents: 2,
  quotaReservePercent: 10,
  allowCrossProviderHandoff: true,
};

function parseCsv(value: string): string[] {
  return value
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export function Vs3OrchestrationSettingsSection() {
  const [prefs, setPrefs] = useState<Vs3OrchestrationPreferences>(
    () => vs3GetOrchestrationSnapshot().preferences ?? DEFAULT_PREFS,
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to host orchestration preferences
  useEffect(
    () =>
      vs3SubscribeOrchestration((snapshot) => {
        if (snapshot.preferences) setPrefs(snapshot.preferences);
      }),
    [],
  );

  const update = (patch: Partial<Vs3OrchestrationPreferences>) => {
    setPrefs((prev) => ({ ...prev, ...patch }));
    vs3UpdateOrchestrationPreferences(patch);
  };

  return (
    <SettingsSection title="Orchestration">
      <SettingsRow
        title="Default execution policy"
        description="Routing strategy used when creating new Orchestrator plans."
        control={
          <Select
            value={prefs.defaultPolicy}
            onValueChange={(value) => {
              if (
                value === "quality_first" ||
                value === "balanced" ||
                value === "quota_saver" ||
                value === "manual"
              ) {
                update({ defaultPolicy: value });
              }
            }}
          >
            <SelectTrigger
              size="sm"
              className="w-full sm:w-40"
              aria-label="Default execution policy"
            >
              <SelectValue>{POLICY_LABELS[prefs.defaultPolicy]}</SelectValue>
            </SelectTrigger>
            <SelectPopup align="end" alignItemWithTrigger={false}>
              <SelectItem hideIndicator value="quality_first">
                Quality First
              </SelectItem>
              <SelectItem hideIndicator value="balanced">
                Balanced
              </SelectItem>
              <SelectItem hideIndicator value="quota_saver">
                Quota Saver
              </SelectItem>
              <SelectItem hideIndicator value="manual">
                Manual
              </SelectItem>
            </SelectPopup>
          </Select>
        }
      />
      <SettingsRow
        title="Maximum model runs"
        description="Hard limit on total AI model runs per workflow unless overridden in the plan."
        control={
          <Input
            aria-label="Maximum model runs"
            type="number"
            min={1}
            max={20}
            className="w-24"
            value={String(prefs.maxAgentRuns)}
            onChange={(e) => {
              const val = Number.parseInt(e.target.value, 10);
              if (Number.isFinite(val) && val >= 1) update({ maxAgentRuns: val });
            }}
          />
        }
      />
      <SettingsRow
        title="Maximum retries"
        description="Bounded fallback retries per workflow within the approved run budget."
        control={
          <Input
            aria-label="Maximum retries"
            type="number"
            min={0}
            max={5}
            className="w-24"
            value={String(prefs.maxRetries)}
            onChange={(e) => {
              const val = Number.parseInt(e.target.value, 10);
              if (Number.isFinite(val) && val >= 0) update({ maxRetries: val });
            }}
          />
        }
      />
      <SettingsRow
        title="Maximum parallel agents"
        description="Bounded concurrent agent steps when dependencies and isolation allow."
        control={
          <Input
            aria-label="Maximum parallel agents"
            type="number"
            min={1}
            max={4}
            className="w-24"
            value={String(prefs.maxParallelAgents)}
            onChange={(e) => {
              const val = Number.parseInt(e.target.value, 10);
              if (Number.isFinite(val) && val >= 1) update({ maxParallelAgents: val });
            }}
          />
        }
      />
      <SettingsRow
        title="Quota reserve (%)"
        description="Preserve remaining provider quota above this threshold when alternatives exist."
        control={
          <Input
            aria-label="Quota reserve percent"
            type="number"
            min={0}
            max={90}
            className="w-24"
            value={String(prefs.quotaReservePercent)}
            onChange={(e) => {
              const val = Number.parseInt(e.target.value, 10);
              if (Number.isFinite(val) && val >= 0) update({ quotaReservePercent: val });
            }}
          />
        }
      />
      <SettingsRow
        title="Efficient models"
        description="Comma-separated model slugs preferred by Quota Saver for routine stages."
        control={
          <Input
            aria-label="Efficient models"
            placeholder="e.g. deepseek-v4.1-flash-free"
            className="w-full sm:w-56"
            defaultValue={prefs.efficientModels.join(", ")}
            onBlur={(e) => update({ efficientModels: parseCsv(e.target.value) })}
          />
        }
      />
      <SettingsRow
        title="Cross-provider fallback"
        description="Allow bounded fallback to another authorized provider when the active provider fails."
        control={
          <Switch
            aria-label="Cross-provider fallback"
            checked={prefs.allowCrossProviderHandoff}
            onCheckedChange={(checked) => update({ allowCrossProviderHandoff: checked })}
          />
        }
      />
    </SettingsSection>
  );
}
