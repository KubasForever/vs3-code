import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import type { WorkspaceFolderSnapshot } from "../security/TrustGuard.ts";

export interface HostWorkspaceIdentity {
  readonly id: string;
  readonly remoteName: string | null;
  readonly authority: string | null;
  readonly platform: string;
  readonly arch: string;
  readonly hostname: string;
  readonly canonicalPath: string;
}

export function buildHostWorkspaceIdentity(input: {
  readonly canonicalPath: string;
  readonly remoteName?: string | undefined;
  readonly authority?: string | undefined;
  readonly platform?: string | undefined;
  readonly arch?: string | undefined;
  readonly hostname?: string | undefined;
}): HostWorkspaceIdentity {
  const remoteName = input.remoteName?.trim() || null;
  const authority = input.authority?.trim() || null;
  const platform = input.platform ?? "local";
  const arch = input.arch ?? "unknown";
  const hostname = input.hostname ?? NodeOS.hostname();
  const id = NodeCrypto.createHash("sha256")
    .update(
      JSON.stringify({
        remoteName,
        authority,
        platform,
        arch,
        hostname: remoteName ? (authority ?? hostname) : "local",
        canonicalPath: input.canonicalPath,
      }),
    )
    .digest("hex")
    .slice(0, 24);
  return {
    id,
    remoteName,
    authority,
    platform,
    arch,
    hostname,
    canonicalPath: input.canonicalPath,
  };
}

export interface CanonicalWorkspaceFolder {
  readonly name: string;
  readonly originalPath: string;
  readonly canonicalPath: string;
  readonly exists: boolean;
  readonly isSymlink: boolean;
  readonly hostIdentity?: HostWorkspaceIdentity;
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

export function normalizeWorkspaceFolders(
  folders: ReadonlyArray<WorkspaceFolderSnapshot>,
  hostContext?: {
    readonly remoteName?: string | undefined;
    readonly authority?: string | undefined;
  },
): {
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
      hostIdentity: buildHostWorkspaceIdentity({
        canonicalPath: info.canonicalPath,
        remoteName: hostContext?.remoteName,
        authority: hostContext?.authority,
      }),
    });
  }

  return {
    localFolders,
    unsupportedSchemes: Array.from(unsupportedSchemes),
  };
}
