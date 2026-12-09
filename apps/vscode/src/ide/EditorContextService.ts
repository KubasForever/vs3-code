import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import * as vscode from "vscode";

import type { TrustGuard } from "../security/TrustGuard.ts";
import { resolveAuthorizedWorkspacePath } from "./WorkspacePathGuard.ts";
import type { WorktreeResolver } from "./WorktreeResolver.ts";

export const MAX_CONTEXT_BYTES = 64 * 1024;

export interface EditorContextAttachmentPayload {
  readonly kind: "file" | "selection";
  readonly path: string;
  readonly relativePath: string;
  readonly rootPath: string;
  readonly environmentId?: EnvironmentId;
  readonly threadId?: ThreadId;
  readonly startLine?: number;
  readonly endLine?: number;
  readonly startColumn?: number;
  readonly endColumn?: number;
  readonly text?: string;
  readonly isDirty?: boolean;
  readonly documentVersion?: number;
  readonly truncated?: boolean;
}

export class EditorContextService {
  readonly #trust: TrustGuard;
  readonly #worktrees: WorktreeResolver;

  constructor(trust: TrustGuard, worktrees: WorktreeResolver) {
    this.#trust = trust;
    this.#worktrees = worktrees;
  }

  async collectCurrentFile(
    environmentId?: EnvironmentId,
    threadId?: ThreadId,
  ): Promise<EditorContextAttachmentPayload> {
    this.#trust.assertCanStartManagedServer();
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
      throw new Error("No active text editor is open.");
    }
    return this.#buildFilePayload(editor.document.uri, editor.document, environmentId, threadId);
  }

  async collectSelection(
    environmentId?: EnvironmentId,
    threadId?: ThreadId,
  ): Promise<EditorContextAttachmentPayload> {
    this.#trust.assertCanStartManagedServer();
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
      throw new Error("No active text editor is open.");
    }
    const { document, selection } = editor;
    if (selection.isEmpty) {
      return this.#buildFilePayload(document.uri, document, environmentId, threadId);
    }

    const validated = this.#validateDocumentUri(document.uri, environmentId, threadId);
    const rawText = document.getText(selection);
    const { text, truncated } = truncateUtf8(rawText, MAX_CONTEXT_BYTES);

    return {
      kind: "selection",
      path: validated.canonicalPath,
      relativePath: validated.relativePath,
      rootPath: validated.rootPath,
      ...(environmentId ? { environmentId } : {}),
      ...(threadId ? { threadId } : {}),
      startLine: selection.start.line + 1,
      startColumn: selection.start.character + 1,
      endLine: selection.end.line + 1,
      endColumn: selection.end.character + 1,
      text,
      isDirty: document.isDirty,
      documentVersion: document.version,
      ...(truncated ? { truncated: true } : {}),
    };
  }

  async collectUris(
    uris: ReadonlyArray<vscode.Uri>,
    environmentId?: EnvironmentId,
    threadId?: ThreadId,
  ): Promise<ReadonlyArray<EditorContextAttachmentPayload>> {
    this.#trust.assertCanStartManagedServer();
    if (uris.length === 0) {
      throw new Error("No files selected.");
    }
    const results: Array<EditorContextAttachmentPayload> = [];
    for (const uri of uris) {
      const openDoc = vscode.workspace.textDocuments.find(
        (doc) => doc.uri.toString() === uri.toString(),
      );
      results.push(await this.#buildFilePayload(uri, openDoc, environmentId, threadId));
    }
    return results;
  }

  #validateDocumentUri(uri: vscode.Uri, environmentId?: EnvironmentId, threadId?: ThreadId) {
    if (uri.scheme !== "file") {
      throw new Error(`Unsupported document scheme for agent context: ${uri.scheme}`);
    }
    const roots = this.#worktrees.getAuthorizedRoots(environmentId, threadId);
    if (roots.length === 0) {
      throw new Error("No authorized workspace or worktree is associated with VS3 Code.");
    }
    const validated = resolveAuthorizedWorkspacePath(uri.fsPath, roots);
    if (!validated) {
      throw new Error(
        `File ${NodePath.basename(uri.fsPath)} is outside the authorized workspace or active worktree.`,
      );
    }
    return validated;
  }

  async #buildFilePayload(
    uri: vscode.Uri,
    openDoc: vscode.TextDocument | undefined,
    environmentId?: EnvironmentId,
    threadId?: ThreadId,
  ): Promise<EditorContextAttachmentPayload> {
    const validated = this.#validateDocumentUri(uri, environmentId, threadId);
    if (validated.exists) {
      const stat = await NodeFS.promises.stat(validated.canonicalPath);
      if (stat.isDirectory()) {
        throw new Error(`Cannot attach directory directly: ${validated.relativePath}`);
      }
      if (!openDoc?.isDirty && stat.size > 1024 * 1024) {
        throw new Error(`File exceeds 1 MiB context limit: ${validated.relativePath}`);
      }
      if (!openDoc) {
        const sample = await readFilePrefix(validated.canonicalPath, 4096);
        if (sample.includes(0)) {
          throw new Error(
            `Binary files cannot be attached as text context: ${validated.relativePath}`,
          );
        }
      }
    }

    const dirtyContent = openDoc?.isDirty
      ? truncateUtf8(openDoc.getText(), MAX_CONTEXT_BYTES)
      : null;

    return {
      kind: "file",
      path: validated.canonicalPath,
      relativePath: validated.relativePath,
      rootPath: validated.rootPath,
      ...(environmentId ? { environmentId } : {}),
      ...(threadId ? { threadId } : {}),
      ...(openDoc ? { isDirty: openDoc.isDirty, documentVersion: openDoc.version } : {}),
      ...(dirtyContent
        ? {
            text: dirtyContent.text,
            ...(dirtyContent.truncated ? { truncated: true } : {}),
          }
        : {}),
    };
  }
}

function truncateUtf8(
  input: string,
  maxBytes: number,
): { readonly text: string; readonly truncated: boolean } {
  const buf = Buffer.from(input, "utf8");
  if (buf.byteLength <= maxBytes) {
    return { text: input, truncated: false };
  }
  return {
    text: buf.subarray(0, maxBytes).toString("utf8"),
    truncated: true,
  };
}

async function readFilePrefix(filePath: string, maxBytes: number): Promise<Buffer> {
  const handle = await NodeFS.promises.open(filePath, "r");
  try {
    const buffer = Buffer.allocUnsafe(maxBytes);
    const { bytesRead } = await handle.read(buffer, 0, maxBytes, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}
