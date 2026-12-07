import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type * as NodeStream from "node:stream";

interface SupervisorBootstrapEnvelope {
  readonly serverEntry: string;
  readonly stateDir: string;
  readonly port: number;
  readonly bootstrapJson: string;
  readonly shutdownTimeoutMs: number;
  readonly leaseCheckIntervalMs?: number;
  readonly initialClientGraceMs?: number;
}

interface LeaseRecord {
  readonly windowId: string;
  readonly extensionHostPid: number;
  readonly heartbeatAt: number;
  readonly leaseTtlMs: number;
}

const INSTANCE_FILE_NAME = "vs3-server-instance.json";
const CLIENTS_DIR_NAME = "vs3-clients";

function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

function readEnvelopeFromFd3(): Promise<SupervisorBootstrapEnvelope> {
  return new Promise((resolve, reject) => {
    const stream = NodeFS.createReadStream("", { fd: 3, encoding: "utf8" });
    let data = "";
    const timer = setTimeout(() => {
      stream.destroy();
      reject(new Error("Timed out reading supervisor bootstrap envelope from fd 3."));
    }, 5_000);

    stream.on("data", (chunk) => {
      data += chunk;
      const idx = data.indexOf("\n");
      if (idx !== -1) {
        clearTimeout(timer);
        stream.destroy();
        try {
          resolve(JSON.parse(data.slice(0, idx)) as SupervisorBootstrapEnvelope);
        } catch (err) {
          reject(err);
        }
      }
    });
    stream.on("end", () => {
      clearTimeout(timer);
      const trimmed = data.trim();
      if (!trimmed) {
        reject(new Error("Empty supervisor bootstrap envelope on fd 3."));
        return;
      }
      try {
        resolve(JSON.parse(trimmed) as SupervisorBootstrapEnvelope);
      } catch (err) {
        reject(err);
      }
    });
    stream.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

function countLiveClientLeases(clientsDir: string, now: number): number {
  if (!NodeFS.existsSync(clientsDir)) {
    return 0;
  }
  let live = 0;
  for (const file of NodeFS.readdirSync(clientsDir)) {
    if (!file.endsWith(".json")) {
      continue;
    }
    const fullPath = NodePath.join(clientsDir, file);
    try {
      const parsed = JSON.parse(NodeFS.readFileSync(fullPath, "utf8")) as Partial<LeaseRecord>;
      const valid =
        typeof parsed.windowId === "string" &&
        typeof parsed.extensionHostPid === "number" &&
        typeof parsed.heartbeatAt === "number" &&
        typeof parsed.leaseTtlMs === "number";
      if (!valid) {
        NodeFS.rmSync(fullPath, { force: true });
        continue;
      }
      const pidAlive = isProcessAlive(parsed.extensionHostPid!);
      const withinTtl = now - parsed.heartbeatAt! <= parsed.leaseTtlMs!;
      if (!pidAlive || !withinTtl) {
        NodeFS.rmSync(fullPath, { force: true });
        continue;
      }
      live += 1;
    } catch {
      NodeFS.rmSync(fullPath, { force: true });
    }
  }
  return live;
}

function clearInstanceMetadata(stateDir: string): void {
  try {
    NodeFS.rmSync(NodePath.join(stateDir, INSTANCE_FILE_NAME), { force: true });
  } catch {
    // Ignore cleanup errors.
  }
}

async function terminateChild(
  child: NodeChildProcess.ChildProcess,
  shutdownTimeoutMs: number,
): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) {
    return;
  }
  await new Promise<void>((resolve) => {
    let done = false;
    const finish = () => {
      if (!done) {
        done = true;
        clearTimeout(killTimer);
        resolve();
      }
    };
    child.once("exit", finish);
    child.once("close", finish);
    try {
      child.kill("SIGTERM");
    } catch {
      finish();
      return;
    }
    const killTimer = setTimeout(() => {
      if (!done) {
        try {
          child.kill("SIGKILL");
        } catch {
          // Already exited.
        }
        finish();
      }
    }, shutdownTimeoutMs);
  });
}

async function main(): Promise<void> {
  const envelope = await readEnvelopeFromFd3();
  const clientsDir = NodePath.join(envelope.stateDir, CLIENTS_DIR_NAME);
  NodeFS.mkdirSync(clientsDir, { recursive: true, mode: 0o700 });

  const args = [
    envelope.serverEntry,
    "--mode",
    "desktop",
    "--host",
    "127.0.0.1",
    "--port",
    String(envelope.port),
    "--base-dir",
    envelope.stateDir,
    "--no-browser",
    "--bootstrap-fd",
    "3",
  ];

  const child = NodeChildProcess.spawn(process.execPath, args, {
    cwd: envelope.stateDir,
    stdio: ["ignore", "ignore", "ignore", "pipe"],
    shell: false,
    windowsHide: true,
    env: process.env,
  });

  if (typeof child.pid !== "number") {
    throw new Error("Supervisor failed to spawn apps/server (missing PID).");
  }

  const fd3 = child.stdio[3] as NodeStream.Writable | null | undefined;
  if (!fd3) {
    await terminateChild(child, envelope.shutdownTimeoutMs);
    throw new Error("Supervisor bootstrap fd 3 unavailable on server child.");
  }
  await new Promise<void>((resolve, reject) => {
    fd3.once("error", reject);
    fd3.end(`${envelope.bootstrapJson}\n`, "utf8", () => resolve());
  });

  // Notify launcher synchronously of supervisor + server PIDs via stdout, then close stdout.
  process.stdout.write(
    `${JSON.stringify({ event: "spawned", supervisorPid: process.pid, serverPid: child.pid })}\n`,
  );

  let shuttingDown = false;
  let everSawClient = countLiveClientLeases(clientsDir, Date.now()) > 0;
  const startedAt = Date.now();
  const initialGraceMs = envelope.initialClientGraceMs ?? 15_000;
  const checkIntervalMs = envelope.leaseCheckIntervalMs ?? 250;

  const shutdown = async (exitCode: number) => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    clearInterval(leaseTimer);
    await terminateChild(child, envelope.shutdownTimeoutMs);
    clearInstanceMetadata(envelope.stateDir);
    process.exit(exitCode);
  };

  child.once("exit", () => {
    if (!shuttingDown) {
      shuttingDown = true;
      clearInterval(leaseTimer);
      clearInstanceMetadata(envelope.stateDir);
      process.exit(0);
    }
  });

  process.on("SIGTERM", () => {
    void shutdown(0);
  });
  process.on("SIGINT", () => {
    void shutdown(0);
  });

  const leaseTimer = setInterval(() => {
    const now = Date.now();
    const liveClients = countLiveClientLeases(clientsDir, now);
    if (liveClients > 0) {
      everSawClient = true;
      return;
    }
    if (everSawClient || now - startedAt >= initialGraceMs) {
      void shutdown(0);
    }
  }, checkIntervalMs);
}

main().catch((err) => {
  process.stderr.write(
    `vs3-supervisor error: ${err instanceof Error ? err.message : String(err)}\n`,
  );
  process.exit(1);
});
