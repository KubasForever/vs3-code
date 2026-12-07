import * as NodePath from "node:path";
import type { CheckpointId, EnvironmentId, ThreadId } from "@t3tools/contracts";
import * as vscode from "vscode";

import type { TrustGuard } from "../security/TrustGuard.ts";
import type { CheckpointViewModel } from "../state/OrchestrationProjection.ts";
import type { ViewStateStore } from "../state/ViewStateStore.ts";
import { buildCheckpointUri } from "./CheckpointContentProvider.ts";
import { resolveAuthorizedWorkspacePath } from "./WorkspacePathGuard.ts";
import type { WorktreeResolver } from "./WorktreeResolver.ts";

export interface OpenDiffRequest {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly checkpointId: CheckpointId;
  readonly relativePath: string;
  readonly mode: "checkpoint-change" | "checkpoint-to-working-tree";
  readonly compareCheckpointId?: CheckpointId;
}

export class NativeDiffService {
  readonly #trust: TrustGuard;
  readonly #store: ViewStateStore;
  readonly #worktrees: WorktreeResolver;

  constructor(trust: TrustGuard, store: ViewStateStore, worktrees: WorktreeResolver) {
    this.#trust = trust;
    this.#store = store;
    this.#worktrees = worktrees;
  }

  async openCheckpointDiff(checkpoint: CheckpointViewModel, relativePath?: string): Promise<void> {
    this.#trust.assertCanStartManagedServer();
    const targetPath = relativePath ?? checkpoint.files[0]?.path;
    if (!targetPath) {
      void vscode.window.showInformationMessage("This checkpoint has no changed files to diff.");
      return;
    }
    await this.openDiff({
      environmentId: checkpoint.environmentId,
      threadId: checkpoint.threadId,
      checkpointId: checkpoint.id,
      relativePath: targetPath,
      mode: "checkpoint-change",
    });
  }

  async openDiff(request: OpenDiffRequest): Promise<void> {
    this.#trust.assertCanStartManagedServer();
    const checkpoint = this.#store
      .getCheckpoints()
      .find(
        (cp) =>
          cp.environmentId === request.environmentId &&
          cp.threadId === request.threadId &&
          cp.id === request.checkpointId,
      );
    if (!checkpoint) {
      throw new Error("Checkpoint not found for diff.");
    }

    const workspace = this.#worktrees.resolveThreadWorkspace(
      request.environmentId,
      request.threadId,
    );
    if (!workspace) {
      throw new Error("Thread workspace is outside the authorized VS Code workspace.");
    }
    const validated = resolveAuthorizedWorkspacePath(request.relativePath, [workspace.activeRoot]);
    if (!validated) {
      throw new Error("Diff path is outside the authorized workspace or worktree.");
    }

    const fileName = NodePath.basename(validated.relativePath);
    if (request.mode === "checkpoint-change") {
      const left = buildCheckpointUri({
        environmentId: request.environmentId,
        threadId: request.threadId,
        checkpointId: request.checkpointId,
        side: "before",
        relativePath: validated.relativePath,
      });
      const right = request.compareCheckpointId
        ? buildCheckpointUri({
            environmentId: request.environmentId,
            threadId: request.threadId,
            checkpointId: request.compareCheckpointId,
            side: "after",
            relativePath: validated.relativePath,
          })
        : buildCheckpointUri({
            environmentId: request.environmentId,
            threadId: request.threadId,
            checkpointId: request.checkpointId,
            side: "after",
            relativePath: validated.relativePath,
          });

      const title = request.compareCheckpointId
        ? `${fileName} (${checkpoint.label} ↔ ${request.compareCheckpointId})`
        : `${fileName} (${checkpoint.label})`;
      await vscode.commands.executeCommand("vscode.diff", left, right, title, {
        preview: true,
        preserveFocus: false,
      });
      return;
    }

    const left = buildCheckpointUri({
      environmentId: request.environmentId,
      threadId: request.threadId,
      checkpointId: request.checkpointId,
      side: "after",
      relativePath: validated.relativePath,
    });
    const right = vscode.Uri.file(validated.canonicalPath);
    const hasUnsavedBuffer = vscode.workspace.textDocuments.some(
      (doc) => doc.uri.toString() === right.toString() && doc.isDirty,
    );
    const title = hasUnsavedBuffer
      ? `${fileName} (${checkpoint.label} ↔ Unsaved Buffer)`
      : `${fileName} (${checkpoint.label} ↔ Working Tree)`;

    await vscode.commands.executeCommand("vscode.diff", left, right, title, {
      preview: true,
      preserveFocus: false,
    });
  }
}
