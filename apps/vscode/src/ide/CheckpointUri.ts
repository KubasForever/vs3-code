import * as NodePath from "node:path";
import type { CheckpointId, EnvironmentId, ThreadId } from "@t3tools/contracts";

export const CHECKPOINT_URI_SCHEME = "vs3-checkpoint";

export interface CheckpointDocumentRef {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly checkpointId: CheckpointId;
  readonly side: "before" | "after";
  readonly relativePath: string;
}

export function parseCheckpointUri(uri: {
  readonly scheme: string;
  readonly path: string;
  readonly query: string;
}): CheckpointDocumentRef | null {
  if (uri.scheme !== CHECKPOINT_URI_SCHEME) return null;
  const parts = uri.path.replace(/^\/+/, "").split("/");
  if (parts.length < 4) return null;
  const [rawEnv, rawThread, rawCheckpoint, ...pathParts] = parts;
  if (!rawEnv || !rawThread || !rawCheckpoint || pathParts.length === 0) return null;
  const sideParam = new URLSearchParams(uri.query).get("side");
  const side = sideParam === "before" ? "before" : sideParam === "after" ? "after" : null;
  if (!side) return null;
  const relativePath = pathParts.map((part) => decodeURIComponent(part)).join("/");
  if (!relativePath || relativePath.includes("\0") || NodePath.isAbsolute(relativePath)) {
    return null;
  }
  const normalized = NodePath.posix.normalize(relativePath);
  if (normalized === ".." || normalized.startsWith("../")) {
    return null;
  }
  return {
    environmentId: decodeURIComponent(rawEnv) as EnvironmentId,
    threadId: decodeURIComponent(rawThread) as ThreadId,
    checkpointId: decodeURIComponent(rawCheckpoint) as CheckpointId,
    side,
    relativePath: normalized,
  };
}
