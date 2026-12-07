import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

export interface ParsedFileReference {
  readonly rawPath: string;
  readonly line?: number;
  readonly column?: number;
  readonly endLine?: number;
  readonly endColumn?: number;
}

export interface ValidatedWorkspacePath {
  readonly requestedPath: string;
  readonly canonicalPath: string;
  readonly relativePath: string;
  readonly rootPath: string;
  readonly exists: boolean;
}

function parsePositiveInt(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const parsed = Number.parseInt(value, 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
}

export function parseFileReference(input: string): ParsedFileReference | null {
  const trimmed = input.trim();
  if (!trimmed || trimmed.length > 4096) return null;

  let candidate = trimmed;
  let line: number | undefined;
  let column: number | undefined;
  let endLine: number | undefined;
  let endColumn: number | undefined;

  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(candidate) && !/^[a-zA-Z]:[\\/]/.test(candidate)) {
    if (!candidate.toLowerCase().startsWith("file://")) {
      return null;
    }
    try {
      const url = new URL(candidate);
      if (url.hash) {
        const hashMatch = /^#L(\d+)(?:C(\d+))?(?:-L?(\d+)(?:C(\d+))?)?$/i.exec(url.hash);
        if (hashMatch) {
          line = parsePositiveInt(hashMatch[1]);
          column = parsePositiveInt(hashMatch[2]);
          endLine = parsePositiveInt(hashMatch[3]);
          endColumn = parsePositiveInt(hashMatch[4]);
        }
      }
      candidate = NodeURL.fileURLToPath(url);
    } catch {
      return null;
    }
  } else {
    const hashMatch = /^(.*?)#L(\d+)(?:C(\d+))?(?:-L?(\d+)(?:C(\d+))?)?$/i.exec(candidate);
    if (hashMatch?.[1]) {
      candidate = hashMatch[1];
      line = parsePositiveInt(hashMatch[2]);
      column = parsePositiveInt(hashMatch[3]);
      endLine = parsePositiveInt(hashMatch[4]);
      endColumn = parsePositiveInt(hashMatch[5]);
    } else {
      const colonMatch = /^(.*?):(\d+)(?::(\d+))?(?:-(\d+)(?::(\d+))?)?$/.exec(candidate);
      if (colonMatch?.[1] && !/^[a-zA-Z]:$/.test(colonMatch[1])) {
        candidate = colonMatch[1];
        line = parsePositiveInt(colonMatch[2]);
        column = parsePositiveInt(colonMatch[3]);
        endLine = parsePositiveInt(colonMatch[4]);
        endColumn = parsePositiveInt(colonMatch[5]);
      }
    }
  }

  if (!candidate || candidate.includes("\0")) return null;
  return {
    rawPath: candidate,
    ...(line !== undefined ? { line } : {}),
    ...(column !== undefined ? { column } : {}),
    ...(endLine !== undefined ? { endLine } : {}),
    ...(endColumn !== undefined ? { endColumn } : {}),
  };
}

function canonicalizeWithinRoot(
  targetPath: string,
  canonicalRoot: string,
): {
  readonly canonicalPath: string;
  readonly exists: boolean;
} | null {
  try {
    const canonical = NodeFS.realpathSync.native(targetPath);
    if (isWithinRoot(canonical, canonicalRoot)) {
      return { canonicalPath: canonical, exists: true };
    }
    return null;
  } catch {
    const parent = NodePath.dirname(targetPath);
    if (parent === targetPath) return null;
    try {
      const canonicalParent = NodeFS.realpathSync.native(parent);
      if (!isWithinRoot(canonicalParent, canonicalRoot)) {
        return null;
      }
      const reconstructed = NodePath.join(canonicalParent, NodePath.basename(targetPath));
      if (!isWithinRoot(reconstructed, canonicalRoot)) {
        return null;
      }
      return { canonicalPath: reconstructed, exists: false };
    } catch {
      return null;
    }
  }
}

export function isWithinRoot(
  candidatePath: string,
  rootPath: string,
  caseInsensitive = /^[a-zA-Z]:[\\/]|^\\\\/.test(rootPath),
): boolean {
  const normalizedCandidate = caseInsensitive ? candidatePath.toLowerCase() : candidatePath;
  const normalizedRoot = caseInsensitive ? rootPath.toLowerCase() : rootPath;
  const relative = NodePath.relative(normalizedRoot, normalizedCandidate);
  return relative === "" || (!relative.startsWith("..") && !NodePath.isAbsolute(relative));
}

export function resolveAuthorizedWorkspacePath(
  reference: string,
  allowedRoots: ReadonlyArray<string>,
): ValidatedWorkspacePath | null {
  const parsed = parseFileReference(reference);
  if (!parsed) return null;

  const canonicalRoots: Array<string> = [];
  for (const root of allowedRoots) {
    try {
      canonicalRoots.push(NodeFS.realpathSync.native(root));
    } catch {
      // Unreachable root cannot authorize paths.
    }
  }

  for (const canonicalRoot of canonicalRoots) {
    const resolved = NodePath.isAbsolute(parsed.rawPath)
      ? NodePath.resolve(parsed.rawPath)
      : NodePath.resolve(canonicalRoot, parsed.rawPath);

    if (!NodePath.isAbsolute(parsed.rawPath) && !isWithinRoot(resolved, canonicalRoot)) {
      continue;
    }
    const checked = canonicalizeWithinRoot(resolved, canonicalRoot);
    if (checked) {
      return {
        requestedPath: parsed.rawPath,
        canonicalPath: checked.canonicalPath,
        relativePath: NodePath.relative(canonicalRoot, checked.canonicalPath),
        rootPath: canonicalRoot,
        exists: checked.exists,
      };
    }
  }
  return null;
}
