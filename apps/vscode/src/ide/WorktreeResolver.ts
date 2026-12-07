import * as NodeFS from "node:fs";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";

import type { VsCodeClientRuntime } from "../runtime/VsCodeClientRuntime.ts";
import type { ViewStateStore } from "../state/ViewStateStore.ts";
import type { WorkspaceSync } from "../workspace/WorkspaceSync.ts";

export interface ResolvedThreadWorkspace {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly projectId: ProjectId;
  readonly primaryRoot: string;
  readonly activeRoot: string;
  readonly worktreePath: string | null;
  readonly isWorktree: boolean;
  readonly branch: string | null;
}

export class WorktreeResolver {
  readonly #store: ViewStateStore;
  readonly #workspace: WorkspaceSync;
  readonly #runtime: VsCodeClientRuntime;

  constructor(store: ViewStateStore, workspace: WorkspaceSync, runtime: VsCodeClientRuntime) {
    this.#store = store;
    this.#workspace = workspace;
    this.#runtime = runtime;
  }

  resolveThreadWorkspace(
    environmentId: EnvironmentId,
    threadId: ThreadId,
  ): ResolvedThreadWorkspace | null {
    if (environmentId !== this.#runtime.activeEnvironmentId) {
      return null;
    }
    const thread = this.#store.getThread(environmentId, threadId);
    if (!thread) return null;
    if (!this.#workspace.getAssociatedProjectIds(environmentId).has(thread.projectId)) {
      return null;
    }
    const project = this.#store
      .getProjects(environmentId)
      .find((entry) => entry.id === thread.projectId);
    if (!project) return null;

    const primaryRoot = safeRealpath(project.workspaceRoot);
    if (!primaryRoot) return null;

    if (thread.worktreePath) {
      const worktreeRoot = safeRealpath(thread.worktreePath);
      if (!worktreeRoot) {
        return null;
      }
      return {
        environmentId,
        threadId,
        projectId: project.id,
        primaryRoot,
        activeRoot: worktreeRoot,
        worktreePath: worktreeRoot,
        isWorktree: worktreeRoot !== primaryRoot,
        branch: thread.branch,
      };
    }

    return {
      environmentId,
      threadId,
      projectId: project.id,
      primaryRoot,
      activeRoot: primaryRoot,
      worktreePath: null,
      isWorktree: false,
      branch: thread.branch,
    };
  }

  getAuthorizedRoots(environmentId?: EnvironmentId, threadId?: ThreadId): ReadonlyArray<string> {
    if (environmentId && threadId) {
      const resolved = this.resolveThreadWorkspace(environmentId, threadId);
      // Never substitute primary repository when thread owns an isolated worktree.
      return resolved ? [resolved.activeRoot] : [];
    }
    const activeEnv = this.#runtime.activeEnvironmentId;
    if (!activeEnv) return [];
    const associated = this.#workspace.getAssociatedProjectIds(activeEnv);
    const roots = new Set<string>();
    for (const project of this.#store.getProjects(activeEnv)) {
      if (associated.has(project.id)) {
        const real = safeRealpath(project.workspaceRoot);
        if (real) roots.add(real);
      }
    }
    for (const folder of this.#workspace.snapshot.localFolders) {
      roots.add(folder.canonicalPath);
    }
    return [...roots];
  }
}

function safeRealpath(input: string): string | null {
  try {
    return NodeFS.realpathSync.native(input);
  } catch {
    return null;
  }
}
