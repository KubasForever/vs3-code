import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import {
  DEFAULT_ORCHESTRATION_PREFERENCES,
  type OrchestrationPreferences,
  type WorkflowPlan,
  type WorkflowStep,
} from "./OrchestrationContracts.ts";

interface PersistedWorkflowsFile {
  readonly version: 1 | 2;
  readonly workflows: ReadonlyArray<WorkflowPlan>;
}

/**
 * Atomic JSON persistence for M8 workflows and preferences under extension globalStorageUri.
 * On startup, reconciles any workflow/step left in `running` state so interrupted
 * write mutations are never blindly retried, and coordinates cross-window run locks.
 */
export class WorkflowStore {
  readonly #filePath: string;
  readonly #prefsPath: string;
  readonly #lockDir: string;
  readonly #workflows = new Map<string, WorkflowPlan>();

  constructor(storageDir: string) {
    this.#filePath = NodePath.join(storageDir, "orchestration-workflows.json");
    this.#prefsPath = NodePath.join(storageDir, "orchestration-preferences.json");
    this.#lockDir = NodePath.join(storageDir, "orchestration-locks");
    this.load();
  }

  load(): void {
    this.#workflows.clear();
    if (!NodeFS.existsSync(this.#filePath)) return;
    try {
      const raw = JSON.parse(NodeFS.readFileSync(this.#filePath, "utf8")) as PersistedWorkflowsFile;
      if ((raw?.version !== 1 && raw?.version !== 2) || !Array.isArray(raw.workflows)) return;
      let migrated = raw.version === 1;
      for (const plan of raw.workflows) {
        const normalized: WorkflowPlan =
          !plan.threadId && !plan.legacyUnscoped ? { ...plan, legacyUnscoped: true } : plan;
        if (normalized !== plan) migrated = true;
        this.#workflows.set(plan.workflowId, reconcileInterruptedPlan(normalized));
      }
      if (migrated) {
        this.save();
      }
    } catch {
      // Corrupt store is ignored rather than crashing extension activation.
    }
  }

  save(): void {
    const dir = NodePath.dirname(this.#filePath);
    NodeFS.mkdirSync(dir, { recursive: true });
    const tmpPath = `${this.#filePath}.tmp`;
    const payload: PersistedWorkflowsFile = {
      version: 2,
      workflows: this.list(),
    };
    NodeFS.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), "utf8");
    NodeFS.renameSync(tmpPath, this.#filePath);
  }

  loadPreferences(): OrchestrationPreferences {
    if (!NodeFS.existsSync(this.#prefsPath)) return DEFAULT_ORCHESTRATION_PREFERENCES;
    try {
      const parsed = JSON.parse(
        NodeFS.readFileSync(this.#prefsPath, "utf8"),
      ) as Partial<OrchestrationPreferences>;
      return {
        ...DEFAULT_ORCHESTRATION_PREFERENCES,
        ...parsed,
      };
    } catch {
      return DEFAULT_ORCHESTRATION_PREFERENCES;
    }
  }

  savePreferences(prefs: OrchestrationPreferences): OrchestrationPreferences {
    const dir = NodePath.dirname(this.#prefsPath);
    NodeFS.mkdirSync(dir, { recursive: true });
    const tmpPath = `${this.#prefsPath}.tmp`;
    NodeFS.writeFileSync(tmpPath, JSON.stringify(prefs, null, 2), "utf8");
    NodeFS.renameSync(tmpPath, this.#prefsPath);
    return prefs;
  }

  acquireRunLock(workflowId: string): boolean {
    NodeFS.mkdirSync(this.#lockDir, { recursive: true });
    const lockPath = NodePath.join(this.#lockDir, `${workflowId}.lock`);
    try {
      NodeFS.writeFileSync(lockPath, JSON.stringify({ pid: process.pid, at: Date.now() }), {
        flag: "wx",
      });
      return true;
    } catch {
      return false;
    }
  }

  releaseRunLock(workflowId: string): void {
    const lockPath = NodePath.join(this.#lockDir, `${workflowId}.lock`);
    try {
      NodeFS.rmSync(lockPath, { force: true });
    } catch {
      // Best-effort cleanup
    }
  }

  list(): ReadonlyArray<WorkflowPlan> {
    return Array.from(this.#workflows.values()).sort((a, b) =>
      b.updatedAt.localeCompare(a.updatedAt),
    );
  }

  listForThread(threadId: string | null | undefined): ReadonlyArray<WorkflowPlan> {
    if (!threadId) return [];
    return this.list().filter((plan) => plan.threadId === threadId && !plan.legacyUnscoped);
  }

  listLegacyUnscoped(): ReadonlyArray<WorkflowPlan> {
    return this.list().filter((plan) => plan.legacyUnscoped === true || !plan.threadId);
  }

  get(workflowId: string): WorkflowPlan | undefined {
    return this.#workflows.get(workflowId);
  }

  upsert(plan: WorkflowPlan): WorkflowPlan {
    this.#workflows.set(plan.workflowId, plan);
    this.save();
    return plan;
  }

  delete(workflowId: string): boolean {
    const existed = this.#workflows.delete(workflowId);
    if (existed) this.save();
    return existed;
  }
}

export function reconcileInterruptedPlan(plan: WorkflowPlan): WorkflowPlan {
  if (plan.status !== "running" && plan.status !== "queued") {
    return plan;
  }
  let hasUnknownWrite = false;
  const steps: WorkflowStep[] = plan.steps.map((step) => {
    if (step.status !== "running") return step;
    if (step.permissionScope === "write") {
      hasUnknownWrite = true;
      return {
        ...step,
        status: "interrupted_unknown",
        error:
          "Write step was interrupted by host restart; verify workspace state before resuming.",
      };
    }
    return {
      ...step,
      status: "paused",
      error: "Read/verification step interrupted by restart; safe to resume.",
    };
  });
  return {
    ...plan,
    status: hasUnknownWrite ? "interrupted_unknown" : "paused",
    steps,
    updatedAt: new Date().toISOString(),
  };
}
