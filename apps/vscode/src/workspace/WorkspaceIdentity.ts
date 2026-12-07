import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import type { WorkspaceFolderSnapshot } from "../security/TrustGuard.ts";

export interface CanonicalWorkspaceFolder {
  readonly name: string;
  readonly originalPath: string;
  readonly canonicalPath: string;
  readonly exists: boolean;
  readonly isSymlink: boolean;
}

export function canonicalizeLocalPath(inputPath: string): {
  readonly canonicalPath: string;
  readonly exists: boolean;
  readonly isSymlink: boolean;
} {
  const resolved = NodePath.resolve(inputPath);
  try {
    const stat = NodeFS.lstatSync(resolved);
    const real = NodeFS.realpathSync(resolved);
    return {
      canonicalPath: real,
      exists: true,
      isSymlink: stat.isSymbolicLink() || real !== resolved,
    };
  } catch {
    // Missing or deleted directory: canonicalize nearest existing ancestor deterministically.
    const parent = NodePath.dirname(resolved);
    if (parent === resolved) {
      return { canonicalPath: resolved, exists: false, isSymlink: false };
    }
    const parentInfo = canonicalizeLocalPath(parent);
    return {
      canonicalPath: NodePath.join(parentInfo.canonicalPath, NodePath.basename(resolved)),
      exists: false,
      isSymlink: parentInfo.isSymlink,
    };
  }
}

export function normalizeWorkspaceFolders(folders: ReadonlyArray<WorkspaceFolderSnapshot>): {
  readonly localFolders: ReadonlyArray<CanonicalWorkspaceFolder>;
  readonly unsupportedSchemes: ReadonlyArray<string>;
} {
  const unsupportedSchemes = new Set<string>();
  const seenCanonical = new Set<string>();
  const localFolders: CanonicalWorkspaceFolder[] = [];

  for (const folder of folders) {
    if (folder.scheme !== "file") {
      unsupportedSchemes.add(folder.scheme);
      continue;
    }
    const info = canonicalizeLocalPath(folder.fsPath);
    if (seenCanonical.has(info.canonicalPath)) {
      continue;
    }
    seenCanonical.add(info.canonicalPath);
    localFolders.push({
      name: folder.name,
      originalPath: folder.fsPath,
      canonicalPath: info.canonicalPath,
      exists: info.exists,
      isSymlink: info.isSymlink,
    });
  }

  return {
    localFolders,
    unsupportedSchemes: Array.from(unsupportedSchemes),
  };
}
