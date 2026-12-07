import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

export function resolveServerEntryPath(options: {
  readonly configuredPath?: string | undefined;
  readonly envPath?: string | undefined;
  readonly extensionPath: string;
}): string {
  const configured = options.configuredPath?.trim();
  if (configured) {
    return NodePath.resolve(configured);
  }
  const fromEnv = options.envPath?.trim();
  if (fromEnv) {
    return NodePath.resolve(fromEnv);
  }

  const candidates = [
    NodePath.resolve(options.extensionPath, "..", "server", "dist", "bin.mjs"),
    NodePath.resolve(options.extensionPath, "..", "..", "apps", "server", "dist", "bin.mjs"),
    NodePath.resolve(options.extensionPath, "server", "dist", "bin.mjs"),
  ];

  for (const candidate of candidates) {
    if (NodeFS.existsSync(candidate)) {
      return candidate;
    }
  }
  return candidates[0]!;
}

export function resolveReplayAgentScriptPath(options: {
  readonly envPath?: string | undefined;
  readonly extensionPath: string;
}): string | null {
  const fromEnv = options.envPath?.trim();
  if (fromEnv && NodeFS.existsSync(fromEnv)) {
    return NodePath.resolve(fromEnv);
  }

  const candidates = [
    NodePath.resolve(options.extensionPath, "..", "server", "scripts", "dev-replay-agent.ts"),
    NodePath.resolve(
      options.extensionPath,
      "..",
      "..",
      "apps",
      "server",
      "scripts",
      "dev-replay-agent.ts",
    ),
  ];

  for (const candidate of candidates) {
    if (NodeFS.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}
