import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import * as vscode from "vscode";

import type { TrustGuard } from "../security/TrustGuard.ts";
import { parseFileReference, resolveAuthorizedWorkspacePath } from "./WorkspacePathGuard.ts";
import type { WorktreeResolver } from "./WorktreeResolver.ts";

export interface OpenFileRequest {
  readonly path: string;
  readonly environmentId?: EnvironmentId;
  readonly threadId?: ThreadId;
  readonly line?: number;
  readonly column?: number;
  readonly endLine?: number;
  readonly endColumn?: number;
  readonly preserveAgentFocus?: boolean;
}

export class FileNavigationService {
  readonly #trust: TrustGuard;
  readonly #worktrees: WorktreeResolver;

  constructor(trust: TrustGuard, worktrees: WorktreeResolver) {
    this.#trust = trust;
    this.#worktrees = worktrees;
  }

  async openFile(request: OpenFileRequest): Promise<vscode.TextEditor | null> {
    this.#trust.assertCanStartManagedServer();
    const parsed = parseFileReference(request.path);
    if (!parsed) {
      throw new Error("Unsupported or invalid file reference.");
    }

    const roots = this.#worktrees.getAuthorizedRoots(request.environmentId, request.threadId);
    if (roots.length === 0) {
      throw new Error("No authorized workspace root is available for this file reference.");
    }

    const validated = resolveAuthorizedWorkspacePath(request.path, roots);
    if (!validated) {
      throw new Error("File path is outside the authorized workspace or worktree.");
    }
    if (!validated.exists) {
      void vscode.window.showWarningMessage(
        `File no longer exists on disk: ${validated.relativePath || validated.requestedPath}`,
      );
      return null;
    }

    const line = request.line ?? parsed.line;
    const column = request.column ?? parsed.column;
    const endLine = request.endLine ?? parsed.endLine;
    const endColumn = request.endColumn ?? parsed.endColumn;

    const uri = vscode.Uri.file(validated.canonicalPath);
    const document = await vscode.workspace.openTextDocument(uri);
    const selection =
      line !== undefined
        ? new vscode.Range(
            Math.max(0, line - 1),
            Math.max(0, (column ?? 1) - 1),
            Math.max(0, (endLine ?? line) - 1),
            Math.max(0, (endColumn ?? column ?? 1) - 1),
          )
        : undefined;

    return vscode.window.showTextDocument(document, {
      viewColumn: vscode.ViewColumn.One,
      preserveFocus: request.preserveAgentFocus ?? false,
      ...(selection ? { selection } : {}),
    });
  }
}
