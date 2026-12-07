import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

export class UnsafeStateDirectoryError extends Error {
  readonly code = "UNSAFE_STATE_DIR" as const;

  constructor(message: string) {
    super(message);
    this.name = "UnsafeStateDirectoryError";
  }
}

function resolveCanonical(targetPath: string): string {
  const absolute = NodePath.resolve(targetPath);
  try {
    return NodeFS.realpathSync(absolute);
  } catch {
    const parent = NodePath.dirname(absolute);
    if (parent === absolute) {
      return absolute;
    }
    return NodePath.join(resolveCanonical(parent), NodePath.basename(absolute));
  }
}

function isSameOrInside(candidate: string, forbiddenRoot: string): boolean {
  const rel = NodePath.relative(forbiddenRoot, candidate);
  return rel === "" || (!rel.startsWith("..") && !NodePath.isAbsolute(rel));
}

export function validateIsolatedStateDir(
  stateDir: string,
  homeDir: string = NodeOS.homedir(),
): string {
  const trimmed = stateDir.trim();
  if (!trimmed) {
    throw new UnsafeStateDirectoryError("State directory must be a non-empty path.");
  }
  const canonicalCandidate = resolveCanonical(trimmed);
  const forbiddenT3Root = resolveCanonical(NodePath.join(homeDir, ".t3"));
  if (isSameOrInside(canonicalCandidate, forbiddenT3Root)) {
    throw new UnsafeStateDirectoryError(
      `Refusing to use '${canonicalCandidate}': overlaps with T3 Code home directory '${forbiddenT3Root}'.`,
    );
  }
  return canonicalCandidate;
}
