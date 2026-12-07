import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

export const MIN_REQUIRED_NODE_MAJOR = 26;

export type NodeRuntimeErrorKind = "missing" | "incompatible" | "unexecutable";

export class NodeRuntimeError extends Error {
  readonly kind: NodeRuntimeErrorKind;
  readonly candidatePath: string | undefined;

  constructor(kind: NodeRuntimeErrorKind, message: string, candidatePath?: string) {
    super(message);
    this.name = "NodeRuntimeError";
    this.kind = kind;
    this.candidatePath = candidatePath;
  }
}

export interface DiscoveredNodeRuntime {
  readonly executablePath: string;
  readonly version: string;
  readonly major: number;
  readonly source: "setting" | "env" | "vite-plus" | "path";
}

export interface NodeVersionProbe {
  (executablePath: string, timeoutMs: number): Promise<string>;
}

const defaultProbe: NodeVersionProbe = (executablePath, timeoutMs) =>
  new Promise((resolve, reject) => {
    NodeChildProcess.execFile(
      executablePath,
      ["--version"],
      { timeout: timeoutMs, windowsHide: true },
      (error, stdout) => {
        if (error) {
          reject(error);
          return;
        }
        resolve(stdout.trim());
      },
    );
  });

export function parseNodeMajor(versionString: string): number | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)/.exec(versionString.trim());
  if (!match?.[1]) {
    return null;
  }
  const major = Number.parseInt(match[1], 10);
  return Number.isFinite(major) ? major : null;
}

function isExecutableFile(filePath: string): boolean {
  try {
    NodeFS.accessSync(filePath, NodeFS.constants.X_OK);
    return NodeFS.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

export interface NodeDiscoveryOptions {
  readonly configuredPath?: string | undefined;
  readonly envPath?: string | undefined;
  readonly systemPath?: string | undefined;
  readonly homeDir?: string | undefined;
  readonly probe?: NodeVersionProbe | undefined;
  readonly timeoutMs?: number | undefined;
  readonly minMajor?: number | undefined;
}

export async function discoverNodeRuntime(
  options: NodeDiscoveryOptions = {},
): Promise<DiscoveredNodeRuntime> {
  const probe = options.probe ?? defaultProbe;
  const timeoutMs = options.timeoutMs ?? 5_000;
  const minMajor = options.minMajor ?? MIN_REQUIRED_NODE_MAJOR;
  const homeDir = options.homeDir ?? NodeOS.homedir();
  // oxlint-disable-next-line t3code/no-global-process-runtime -- Extension host discovery runs outside Effect HostProcess.
  const exeName = NodeOS.platform() === "win32" ? "node.exe" : "node";

  const explicit = options.configuredPath?.trim();
  if (explicit) {
    return validateCandidate(explicit, "setting", probe, timeoutMs, minMajor);
  }

  const fromEnv = options.envPath?.trim();
  if (fromEnv) {
    return validateCandidate(fromEnv, "env", probe, timeoutMs, minMajor);
  }

  const candidates: Array<{ path: string; source: DiscoveredNodeRuntime["source"] }> = [];
  const seen = new Set<string>();
  const addCandidate = (candidatePath: string, source: DiscoveredNodeRuntime["source"]) => {
    const resolved = NodePath.resolve(candidatePath);
    if (!seen.has(resolved)) {
      seen.add(resolved);
      candidates.push({ path: resolved, source });
    }
  };

  addCandidate(NodePath.join(homeDir, ".local", "share", "vite-plus", "bin", exeName), "vite-plus");

  const rawPath = options.systemPath ?? process.env.PATH ?? "";
  for (const dir of rawPath.split(NodePath.delimiter)) {
    const trimmed = dir.trim();
    if (trimmed) {
      addCandidate(NodePath.join(trimmed, exeName), "path");
    }
  }

  let incompatibleFailure: NodeRuntimeError | null = null;
  for (const candidate of candidates) {
    if (!isExecutableFile(candidate.path)) {
      continue;
    }
    try {
      return await validateCandidate(candidate.path, candidate.source, probe, timeoutMs, minMajor);
    } catch (error) {
      if (error instanceof NodeRuntimeError && error.kind === "incompatible") {
        incompatibleFailure ??= error;
      }
    }
  }

  if (incompatibleFailure) {
    throw incompatibleFailure;
  }

  throw new NodeRuntimeError(
    "missing",
    `No compatible Node.js >=${minMajor} runtime found. Configure 'vs3code.nodePath' or install Vite+ Node >=${minMajor}.`,
  );
}

async function validateCandidate(
  executablePath: string,
  source: DiscoveredNodeRuntime["source"],
  probe: NodeVersionProbe,
  timeoutMs: number,
  minMajor: number,
): Promise<DiscoveredNodeRuntime> {
  if (!isExecutableFile(executablePath)) {
    throw new NodeRuntimeError(
      "missing",
      `Configured Node.js runtime does not exist or is not executable: ${executablePath}`,
      executablePath,
    );
  }

  let version: string;
  try {
    version = await probe(executablePath, timeoutMs);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new NodeRuntimeError(
      "unexecutable",
      `Failed to execute Node.js runtime '${executablePath}': ${detail}`,
      executablePath,
    );
  }

  const major = parseNodeMajor(version);
  if (major === null) {
    throw new NodeRuntimeError(
      "unexecutable",
      `Unrecognized Node.js version output '${version}' from '${executablePath}'.`,
      executablePath,
    );
  }

  if (major < minMajor) {
    throw new NodeRuntimeError(
      "incompatible",
      `Node.js runtime '${executablePath}' is ${version}, but apps/server requires Node.js >=${minMajor} (node:sqlite).`,
      executablePath,
    );
  }

  return { executablePath, version, major, source };
}
