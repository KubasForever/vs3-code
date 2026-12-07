import type { EnvironmentId, OrchestrationProjectShell, ProjectId } from "@t3tools/contracts";

import type { OutputLogger } from "../diagnostics/OutputLogger.ts";
import type { TrustGuard, WorkspaceFolderSnapshot } from "../security/TrustGuard.ts";
import {
  resolveWorkspaceProjects,
  type ProjectResolutionResult,
  type WorkspaceProjectAssociation,
} from "./ProjectResolver.ts";
import { normalizeWorkspaceFolders, type CanonicalWorkspaceFolder } from "./WorkspaceIdentity.ts";

export interface WorkspaceSyncHost {
  readonly getWorkspaceFolders: () => ReadonlyArray<WorkspaceFolderSnapshot>;
  readonly onDidChangeWorkspaceFolders: (listener: () => void) => { dispose(): void };
}

export interface WorkspaceSyncSnapshot {
  readonly trusted: boolean;
  readonly localFolders: ReadonlyArray<CanonicalWorkspaceFolder>;
  readonly unsupportedSchemes: ReadonlyArray<string>;
  readonly associationsByEnv: ReadonlyMap<EnvironmentId, ProjectResolutionResult>;
}

export class WorkspaceSync {
  readonly #host: WorkspaceSyncHost;
  readonly #trustGuard: TrustGuard;
  readonly #logger: OutputLogger;
  readonly #listeners = new Set<(snapshot: WorkspaceSyncSnapshot) => void>();
  readonly #folderSub: { dispose(): void };
  readonly #trustSub: { dispose(): void };

  #projectsByEnv = new Map<EnvironmentId, ReadonlyArray<OrchestrationProjectShell>>();
  #snapshot: WorkspaceSyncSnapshot;
  #inFlightRegistrationRoots = new Set<string>();

  constructor(host: WorkspaceSyncHost, trustGuard: TrustGuard, logger: OutputLogger) {
    this.#host = host;
    this.#trustGuard = trustGuard;
    this.#logger = logger;
    this.#snapshot = this.#computeSnapshot();

    this.#folderSub = host.onDidChangeWorkspaceFolders(() => {
      this.#recompute("workspace-folders-changed");
    });
    this.#trustSub = trustGuard.onDidChangeTrust(() => {
      this.#recompute("trust-changed");
    });
  }

  get snapshot(): WorkspaceSyncSnapshot {
    return this.#snapshot;
  }

  onDidChange(listener: (snapshot: WorkspaceSyncSnapshot) => void): { dispose(): void } {
    this.#listeners.add(listener);
    return {
      dispose: () => {
        this.#listeners.delete(listener);
      },
    };
  }

  updateEnvironmentProjects(
    environmentId: EnvironmentId,
    projects: ReadonlyArray<OrchestrationProjectShell>,
  ): void {
    this.#projectsByEnv.set(environmentId, projects);
    this.#recompute("projects-updated");
  }

  clearEnvironment(environmentId: EnvironmentId): void {
    if (this.#projectsByEnv.delete(environmentId)) {
      this.#recompute("environment-cleared");
    }
  }

  getAssociatedProjectIds(environmentId: EnvironmentId): ReadonlySet<ProjectId> {
    const res = this.#snapshot.associationsByEnv.get(environmentId);
    if (!res) {
      return new Set();
    }
    return new Set(res.associations.map((a) => a.projectId));
  }

  getPrimaryAssociation(environmentId: EnvironmentId): WorkspaceProjectAssociation | null {
    return this.#snapshot.associationsByEnv.get(environmentId)?.associations[0] ?? null;
  }

  async registerExplicitFolder(
    environmentId: EnvironmentId,
    folder: CanonicalWorkspaceFolder,
    createProject: (workspaceRoot: string, title: string) => Promise<ProjectId>,
  ): Promise<ProjectId> {
    this.#trustGuard.assertCanRunWorkspaceWrite("registerWorkspaceProject");
    if (!folder.exists) {
      throw new Error(`Cannot register missing workspace folder: ${folder.canonicalPath}`);
    }

    // Prevent duplicate registration against already-associated project.
    const existing = this.#snapshot.associationsByEnv
      .get(environmentId)
      ?.associations.find((a) => a.folder.canonicalPath === folder.canonicalPath);
    if (existing) {
      return existing.projectId;
    }

    const dedupeKey = `${environmentId}:${folder.canonicalPath}`;
    if (this.#inFlightRegistrationRoots.has(dedupeKey)) {
      throw new Error(`Project registration already in progress for ${folder.canonicalPath}.`);
    }

    this.#inFlightRegistrationRoots.add(dedupeKey);
    try {
      const projectId = await createProject(folder.canonicalPath, folder.name);
      this.#logger.info(
        "WorkspaceSync",
        `Registered workspace '${folder.canonicalPath}' as projectId=${projectId} in env=${environmentId}`,
      );
      return projectId;
    } finally {
      this.#inFlightRegistrationRoots.delete(dedupeKey);
    }
  }

  #recompute(reason: string): void {
    const next = this.#computeSnapshot();
    this.#snapshot = next;
    this.#logger.debug(
      "WorkspaceSync",
      `Recomputed (${reason}): folders=${next.localFolders.length}, trusted=${String(next.trusted)}`,
    );
    for (const listener of this.#listeners) {
      listener(next);
    }
  }

  #computeSnapshot(): WorkspaceSyncSnapshot {
    const trusted = this.#trustGuard.isTrusted;
    const classification = this.#trustGuard.classify();
    const { localFolders, unsupportedSchemes } = normalizeWorkspaceFolders(
      this.#host.getWorkspaceFolders(),
      {
        remoteName:
          classification.kind === "trusted-remote" ? classification.remoteName : undefined,
      },
    );
    const associationsByEnv = new Map<EnvironmentId, ProjectResolutionResult>();

    if (trusted && unsupportedSchemes.length === 0) {
      for (const [envId, projects] of this.#projectsByEnv.entries()) {
        associationsByEnv.set(
          envId,
          resolveWorkspaceProjects({
            environmentId: envId,
            folders: localFolders,
            projects,
          }),
        );
      }
    }

    return {
      trusted,
      localFolders,
      unsupportedSchemes,
      associationsByEnv,
    };
  }

  dispose(): void {
    this.#folderSub.dispose();
    this.#trustSub.dispose();
    this.#listeners.clear();
  }
}
