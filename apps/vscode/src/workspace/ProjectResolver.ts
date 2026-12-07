import type { EnvironmentId, OrchestrationProjectShell, ProjectId } from "@t3tools/contracts";

import { canonicalizeLocalPath, type CanonicalWorkspaceFolder } from "./WorkspaceIdentity.ts";

export interface WorkspaceProjectAssociation {
  readonly folder: CanonicalWorkspaceFolder;
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly projectTitle: string;
  readonly workspaceRoot: string;
}

export interface ProjectResolutionResult {
  readonly associations: ReadonlyArray<WorkspaceProjectAssociation>;
  readonly unregisteredFolders: ReadonlyArray<CanonicalWorkspaceFolder>;
  readonly missingFolders: ReadonlyArray<CanonicalWorkspaceFolder>;
}

export function resolveWorkspaceProjects(params: {
  readonly environmentId: EnvironmentId;
  readonly folders: ReadonlyArray<CanonicalWorkspaceFolder>;
  readonly projects: ReadonlyArray<OrchestrationProjectShell>;
}): ProjectResolutionResult {
  const byCanonicalRoot = new Map<string, OrchestrationProjectShell>();
  for (const project of params.projects) {
    if (project.archivedAt) {
      continue;
    }
    const { canonicalPath } = canonicalizeLocalPath(project.workspaceRoot);
    if (!byCanonicalRoot.has(canonicalPath)) {
      byCanonicalRoot.set(canonicalPath, project);
    }
  }

  const associations: WorkspaceProjectAssociation[] = [];
  const unregisteredFolders: CanonicalWorkspaceFolder[] = [];
  const missingFolders: CanonicalWorkspaceFolder[] = [];

  for (const folder of params.folders) {
    const matched = byCanonicalRoot.get(folder.canonicalPath);
    if (matched) {
      associations.push({
        folder,
        environmentId: params.environmentId,
        projectId: matched.id,
        projectTitle: matched.title,
        workspaceRoot: matched.workspaceRoot,
      });
    } else if (!folder.exists) {
      missingFolders.push(folder);
    } else {
      unregisteredFolders.push(folder);
    }
  }

  return { associations, unregisteredFolders, missingFolders };
}
