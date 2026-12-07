import * as NodeChildProcess from "node:child_process";
import * as NodePath from "node:path";
import * as vscode from "vscode";

import type { TrustGuard } from "../security/TrustGuard.ts";
import type { ViewStateStore } from "../state/ViewStateStore.ts";
import {
  CHECKPOINT_URI_SCHEME,
  type CheckpointDocumentRef,
  parseCheckpointUri,
} from "./CheckpointUri.ts";
import { isWithinRoot } from "./WorkspacePathGuard.ts";
import type { WorktreeResolver } from "./WorktreeResolver.ts";

export { CHECKPOINT_URI_SCHEME, parseCheckpointUri, type CheckpointDocumentRef };
const MAX_PREVIEW_BYTES = 2 * 1024 * 1024;

export function buildCheckpointUri(ref: CheckpointDocumentRef): vscode.Uri {
  const encodedPath = ref.relativePath
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  return vscode.Uri.from({
    scheme: CHECKPOINT_URI_SCHEME,
    path: `/${encodeURIComponent(ref.environmentId)}/${encodeURIComponent(ref.threadId)}/${encodeURIComponent(ref.checkpointId)}/${encodedPath}`,
    query: `side=${ref.side}`,
  });
}

export class CheckpointContentProvider implements vscode.TextDocumentContentProvider {
  readonly #trust: TrustGuard;
  readonly #store: ViewStateStore;
  readonly #worktrees: WorktreeResolver;
  readonly #onDidChange = new vscode.EventEmitter<vscode.Uri>();

  readonly onDidChange = this.#onDidChange.event;

  constructor(trust: TrustGuard, store: ViewStateStore, worktrees: WorktreeResolver) {
    this.#trust = trust;
    this.#store = store;
    this.#worktrees = worktrees;
  }

  async provideTextDocumentContent(uri: vscode.Uri): Promise<string> {
    this.#trust.assertCanStartManagedServer();
    const parsed = parseCheckpointUri(uri);
    if (!parsed) {
      throw new Error("Invalid VS3 Code checkpoint document URI.");
    }

    const checkpoint = this.#store
      .getCheckpoints()
      .find(
        (cp) =>
          cp.environmentId === parsed.environmentId &&
          cp.threadId === parsed.threadId &&
          cp.id === parsed.checkpointId,
      );
    if (!checkpoint) {
      throw new Error("Checkpoint metadata is unavailable for this thread.");
    }

    const workspace = this.#worktrees.resolveThreadWorkspace(parsed.environmentId, parsed.threadId);
    if (!workspace) {
      throw new Error("Thread workspace is outside the authorized VS Code workspace.");
    }
    const candidate = NodePath.resolve(workspace.activeRoot, parsed.relativePath);
    if (!isWithinRoot(candidate, workspace.activeRoot)) {
      throw new Error("Checkpoint file path escapes the authorized workspace.");
    }

    const gitRevision = parsed.side === "before" ? `${checkpoint.ref}^` : checkpoint.ref;
    const objectSpec = `${gitRevision}:${parsed.relativePath}`;

    const content = await readGitBlob(workspace.activeRoot, objectSpec);
    if (content === null) {
      return "";
    }
    if (content.byteLength > MAX_PREVIEW_BYTES) {
      return `[VS3 Code] File exceeds ${MAX_PREVIEW_BYTES} byte preview limit (${content.byteLength} bytes).`;
    }
    if (content.includes(0)) {
      return `[VS3 Code] Binary file (${content.byteLength} bytes) cannot be rendered as text diff.`;
    }
    return content.toString("utf8");
  }

  dispose(): void {
    this.#onDidChange.dispose();
  }
}

function readGitBlob(cwd: string, objectSpec: string): Promise<Buffer | null> {
  return new Promise((resolve) => {
    NodeChildProcess.execFile(
      "git",
      ["-C", cwd, "show", objectSpec],
      { encoding: "buffer", maxBuffer: MAX_PREVIEW_BYTES + 1024 },
      (error, stdout) => {
        if (error) {
          resolve(null);
          return;
        }
        resolve(stdout);
      },
    );
  });
}
