import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as vscode from "vscode";

import type { VsCodeClientRuntime } from "../runtime/VsCodeClientRuntime.ts";
import type { TrustGuard } from "../security/TrustGuard.ts";
import type { CheckpointViewModel } from "../state/OrchestrationProjection.ts";
import type { ViewStateStore } from "../state/ViewStateStore.ts";
import { isWithinRoot } from "./WorkspacePathGuard.ts";
import type { WorktreeResolver } from "./WorktreeResolver.ts";

export interface CheckpointRestorePrecheck {
  readonly ok: boolean;
  readonly reason?: string;
  readonly workspaceRoot?: string;
  readonly isWorktree?: boolean;
  readonly dirtyEditorFiles: ReadonlyArray<string>;
}

export class CheckpointRestoreService {
  readonly #trust: TrustGuard;
  readonly #runtime: VsCodeClientRuntime;
  readonly #store: ViewStateStore;
  readonly #worktrees: WorktreeResolver;

  constructor(
    trust: TrustGuard,
    runtime: VsCodeClientRuntime,
    store: ViewStateStore,
    worktrees: WorktreeResolver,
  ) {
    this.#trust = trust;
    this.#runtime = runtime;
    this.#store = store;
    this.#worktrees = worktrees;
  }

  async evaluatePreconditions(checkpoint: CheckpointViewModel): Promise<CheckpointRestorePrecheck> {
    this.#trust.assertCanRunWorkspaceWrite("checkpointRestore");

    const thread = this.#store.getThread(checkpoint.environmentId, checkpoint.threadId);
    if (!thread) {
      return {
        ok: false,
        reason: "Target thread is no longer present in state.",
        dirtyEditorFiles: [],
      };
    }
    if (
      thread.activeRunId !== null ||
      thread.displayStatus === "running" ||
      thread.displayStatus === "awaiting_approval"
    ) {
      return {
        ok: false,
        reason:
          "Cannot restore checkpoint while an agent run is active or awaiting approval on this thread.",
        dirtyEditorFiles: [],
      };
    }

    const workspace = this.#worktrees.resolveThreadWorkspace(
      checkpoint.environmentId,
      checkpoint.threadId,
    );
    if (!workspace) {
      return {
        ok: false,
        reason: "Thread workspace or worktree is outside the authorized VS Code workspace.",
        dirtyEditorFiles: [],
      };
    }

    // Check if another active thread shares the same checkout root.
    for (const other of this.#store.getThreads({ environmentId: checkpoint.environmentId })) {
      if (other.id === thread.id) continue;
      if (other.displayStatus !== "running" && other.displayStatus !== "awaiting_approval") {
        continue;
      }
      const otherWorkspace = this.#worktrees.resolveThreadWorkspace(
        checkpoint.environmentId,
        other.id,
      );
      if (otherWorkspace && otherWorkspace.activeRoot === workspace.activeRoot) {
        return {
          ok: false,
          reason: `Another active thread (${other.title}) is running in the same checkout.`,
          dirtyEditorFiles: [],
        };
      }
    }

    const indexLock = NodePath.join(workspace.activeRoot, ".git", "index.lock");
    if (NodeFS.existsSync(indexLock)) {
      return {
        ok: false,
        reason: "Git index.lock exists in the target checkout. Wait for Git operations to finish.",
        dirtyEditorFiles: [],
      };
    }

    const dirtyEditorFiles = vscode.workspace.textDocuments
      .filter((doc) => doc.isDirty && doc.uri.scheme === "file")
      .map((doc) => doc.uri.fsPath)
      .filter((fsPath) => isWithinRoot(fsPath, workspace.activeRoot));

    if (dirtyEditorFiles.length > 0) {
      return {
        ok: false,
        reason: `Save or discard ${dirtyEditorFiles.length} unsaved editor file(s) in this checkout before restoring.`,
        workspaceRoot: workspace.activeRoot,
        isWorktree: workspace.isWorktree,
        dirtyEditorFiles,
      };
    }

    if (checkpoint.status !== "ready") {
      return {
        ok: false,
        reason: `Checkpoint "${checkpoint.label}" has status "${checkpoint.status}" and cannot restore files safely.`,
        workspaceRoot: workspace.activeRoot,
        isWorktree: workspace.isWorktree,
        dirtyEditorFiles: [],
      };
    }

    const refValid = await verifyGitCommitRef(workspace.activeRoot, checkpoint.ref);
    if (!refValid) {
      return {
        ok: false,
        reason: `Checkpoint ref "${checkpoint.ref}" could not be verified in ${workspace.activeRoot}.`,
        workspaceRoot: workspace.activeRoot,
        isWorktree: workspace.isWorktree,
        dirtyEditorFiles: [],
      };
    }

    const dirtyTrackedFiles = await listDirtyTrackedFiles(workspace.activeRoot);
    if (dirtyTrackedFiles.length > 0) {
      return {
        ok: false,
        reason: `Working tree has ${dirtyTrackedFiles.length} uncommitted tracked change(s) (${dirtyTrackedFiles.slice(0, 3).join(", ")}). Commit or stash them before restoring.`,
        workspaceRoot: workspace.activeRoot,
        isWorktree: workspace.isWorktree,
        dirtyEditorFiles: [],
      };
    }

    return {
      ok: true,
      workspaceRoot: workspace.activeRoot,
      isWorktree: workspace.isWorktree,
      dirtyEditorFiles: [],
    };
  }

  async restoreWithConfirmation(
    checkpoint: CheckpointViewModel,
    skipModalConfirmation = false,
  ): Promise<boolean> {
    const initialCheck = await this.evaluatePreconditions(checkpoint);
    if (!initialCheck.ok) {
      void vscode.window.showWarningMessage(initialCheck.reason ?? "Checkpoint restore blocked.");
      return false;
    }

    if (!skipModalConfirmation) {
      const filesSummary =
        checkpoint.files.length > 0
          ? checkpoint.files
              .slice(0, 5)
              .map((file) => `${file.kind}: ${file.path}`)
              .join("\n")
          : `${checkpoint.changedFileCount} changed file(s)`;
      const checkoutLabel = initialCheck.isWorktree
        ? `Worktree: ${initialCheck.workspaceRoot}`
        : `Workspace: ${initialCheck.workspaceRoot}`;

      const choice = await vscode.window.showWarningMessage(
        `Restore checkpoint "${checkpoint.label}"?\n\nThread: ${checkpoint.threadTitle}\n${checkoutLabel}\n${filesSummary}`,
        { modal: true },
        "Restore Checkpoint",
      );
      if (choice !== "Restore Checkpoint") {
        return false;
      }
    }

    // Revalidate immediately before mutation.
    const recheck = await this.evaluatePreconditions(checkpoint);
    if (!recheck.ok) {
      void vscode.window.showWarningMessage(
        recheck.reason ?? "Checkpoint restore aborted due to changed workspace state.",
      );
      return false;
    }

    await this.#runtime.rollbackCheckpoint({
      threadId: checkpoint.threadId,
      scopeId: checkpoint.scopeId,
      checkpointId: checkpoint.id,
      restoreFiles: true,
    });
    return true;
  }
}

function verifyGitCommitRef(cwd: string, ref: string): Promise<boolean> {
  if (!ref || ref.startsWith("-") || /[\s\0~^:?*[\\]/.test(ref)) {
    return Promise.resolve(false);
  }
  return new Promise((resolve) => {
    NodeChildProcess.execFile(
      "git",
      ["-C", cwd, "rev-parse", "--verify", "--quiet", `${ref}^{commit}`],
      (error) => resolve(error === null),
    );
  });
}

function listDirtyTrackedFiles(cwd: string): Promise<ReadonlyArray<string>> {
  return new Promise((resolve) => {
    NodeChildProcess.execFile(
      "git",
      ["-C", cwd, "status", "--porcelain", "--untracked-files=no"],
      { encoding: "utf8" },
      (error, stdout) => {
        if (error) {
          resolve([]);
          return;
        }
        const files = stdout
          .split("\n")
          .map((line) => line.trimEnd())
          .filter((line) => line.length > 3)
          .map((line) => line.slice(3).trim());
        resolve(files);
      },
    );
  });
}
