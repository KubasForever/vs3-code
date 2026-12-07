import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

export interface SharedServerInstanceMetadata {
  readonly pid: number;
  readonly supervisorPid?: number;
  readonly host: string;
  readonly port: number;
  readonly startedAt: string;
  readonly stateDir: string;
  readonly ownerWindowId: string;
  readonly ownerExtensionHostPid: number;
}

interface ClientPresenceRecord {
  readonly windowId: string;
  readonly extensionHostPid: number;
  readonly registeredAt: string;
  readonly heartbeatAt: number;
  readonly leaseTtlMs: number;
}

const LOCK_DIR_NAME = ".vs3-coordinator.lock";
const INSTANCE_FILE_NAME = "vs3-server-instance.json";
const CLIENTS_DIR_NAME = "vs3-clients";
const STALE_LOCK_MS = 30_000;
export const DEFAULT_LEASE_TTL_MS = 8_000;
export const DEFAULT_HEARTBEAT_INTERVAL_MS = 2_000;

export function isProcessAlive(pid: number): boolean {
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

export class MultiWindowCoordinator {
  readonly #stateDir: string;
  readonly #windowId: string;
  readonly #lockPath: string;
  readonly #instancePath: string;
  readonly #clientsDir: string;
  readonly #leaseTtlMs: number;
  #heartbeatTimer: ReturnType<typeof setInterval> | null = null;

  constructor(stateDir: string, windowId: string, leaseTtlMs = DEFAULT_LEASE_TTL_MS) {
    this.#stateDir = stateDir;
    this.#windowId = windowId;
    this.#lockPath = NodePath.join(stateDir, LOCK_DIR_NAME);
    this.#instancePath = NodePath.join(stateDir, INSTANCE_FILE_NAME);
    this.#clientsDir = NodePath.join(stateDir, CLIENTS_DIR_NAME);
    this.#leaseTtlMs = leaseTtlMs;
  }

  get stateDir(): string {
    return this.#stateDir;
  }

  get windowId(): string {
    return this.#windowId;
  }

  async withLock<T>(timeoutMs: number, fn: () => Promise<T>): Promise<T> {
    NodeFS.mkdirSync(this.#stateDir, { recursive: true, mode: 0o700 });
    const deadline = Date.now() + timeoutMs;

    while (true) {
      try {
        NodeFS.mkdirSync(this.#lockPath, { mode: 0o700 });
        NodeFS.writeFileSync(
          NodePath.join(this.#lockPath, "owner.json"),
          JSON.stringify({
            windowId: this.#windowId,
            pid: process.pid,
            acquiredAt: Date.now(),
          }),
          { mode: 0o600 },
        );
        break;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
          throw error;
        }
        this.#evictStaleLockIfDead();
        if (Date.now() >= deadline) {
          throw new Error(
            `Timed out waiting for VS3 Code multi-window coordination lock in ${this.#stateDir}.`,
            { cause: error },
          );
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }

    try {
      return await fn();
    } finally {
      this.#releaseLock();
    }
  }

  readInstanceMetadata(): SharedServerInstanceMetadata | null {
    try {
      const raw = NodeFS.readFileSync(this.#instancePath, "utf8");
      const parsed = JSON.parse(raw) as Partial<SharedServerInstanceMetadata>;
      if (
        typeof parsed.pid === "number" &&
        Number.isInteger(parsed.pid) &&
        parsed.pid > 0 &&
        typeof parsed.host === "string" &&
        typeof parsed.port === "number" &&
        Number.isInteger(parsed.port) &&
        parsed.port > 0 &&
        parsed.port <= 65535 &&
        typeof parsed.startedAt === "string" &&
        typeof parsed.stateDir === "string" &&
        typeof parsed.ownerWindowId === "string" &&
        typeof parsed.ownerExtensionHostPid === "number"
      ) {
        const supervisorPid =
          typeof parsed.supervisorPid === "number" && Number.isInteger(parsed.supervisorPid)
            ? parsed.supervisorPid
            : undefined;
        return {
          pid: parsed.pid,
          ...(supervisorPid !== undefined ? { supervisorPid } : {}),
          host: parsed.host,
          port: parsed.port,
          startedAt: parsed.startedAt,
          stateDir: parsed.stateDir,
          ownerWindowId: parsed.ownerWindowId,
          ownerExtensionHostPid: parsed.ownerExtensionHostPid,
        };
      }
      return null;
    } catch {
      return null;
    }
  }

  writeInstanceMetadata(metadata: SharedServerInstanceMetadata): void {
    NodeFS.mkdirSync(this.#stateDir, { recursive: true, mode: 0o700 });
    const tmpPath = `${this.#instancePath}.${process.pid}.${Date.now()}.tmp`;
    NodeFS.writeFileSync(tmpPath, JSON.stringify(metadata, null, 2), { mode: 0o600 });
    NodeFS.renameSync(tmpPath, this.#instancePath);
  }

  clearInstanceMetadata(): void {
    try {
      NodeFS.rmSync(this.#instancePath, { force: true });
    } catch {
      // Ignore cleanup errors.
    }
  }

  registerClient(heartbeatIntervalMs = DEFAULT_HEARTBEAT_INTERVAL_MS): void {
    this.#writeLease();
    this.stopLeaseHeartbeat();
    this.#heartbeatTimer = setInterval(() => {
      try {
        this.#writeLease();
      } catch {
        // State dir removed during shutdown.
      }
    }, heartbeatIntervalMs);
    this.#heartbeatTimer.unref?.();
  }

  stopLeaseHeartbeat(): void {
    if (this.#heartbeatTimer !== null) {
      clearInterval(this.#heartbeatTimer);
      this.#heartbeatTimer = null;
    }
  }

  unregisterClient(): void {
    this.stopLeaseHeartbeat();
    try {
      NodeFS.rmSync(NodePath.join(this.#clientsDir, `${this.#windowId}.json`), { force: true });
    } catch {
      // Ignore cleanup errors.
    }
  }

  countOtherLiveClients(now: number = Date.now()): number {
    if (!NodeFS.existsSync(this.#clientsDir)) {
      return 0;
    }
    let count = 0;
    for (const file of NodeFS.readdirSync(this.#clientsDir)) {
      if (!file.endsWith(".json")) {
        continue;
      }
      const fullPath = NodePath.join(this.#clientsDir, file);
      try {
        const parsed = JSON.parse(
          NodeFS.readFileSync(fullPath, "utf8"),
        ) as Partial<ClientPresenceRecord>;
        if (
          typeof parsed.windowId !== "string" ||
          typeof parsed.extensionHostPid !== "number" ||
          typeof parsed.heartbeatAt !== "number" ||
          typeof parsed.leaseTtlMs !== "number"
        ) {
          NodeFS.rmSync(fullPath, { force: true });
          continue;
        }
        if (parsed.windowId === this.#windowId) {
          continue;
        }
        const pidAlive = isProcessAlive(parsed.extensionHostPid);
        const withinTtl = now - parsed.heartbeatAt <= parsed.leaseTtlMs;
        if (!pidAlive || !withinTtl) {
          NodeFS.rmSync(fullPath, { force: true });
          continue;
        }
        count += 1;
      } catch {
        NodeFS.rmSync(fullPath, { force: true });
      }
    }
    return count;
  }

  #writeLease(): void {
    NodeFS.mkdirSync(this.#clientsDir, { recursive: true, mode: 0o700 });
    const record: ClientPresenceRecord = {
      windowId: this.#windowId,
      extensionHostPid: process.pid,
      registeredAt: new Date().toISOString(),
      heartbeatAt: Date.now(),
      leaseTtlMs: this.#leaseTtlMs,
    };
    const target = NodePath.join(this.#clientsDir, `${this.#windowId}.json`);
    const tmp = `${target}.${process.pid}.tmp`;
    NodeFS.writeFileSync(tmp, JSON.stringify(record), { mode: 0o600 });
    NodeFS.renameSync(tmp, target);
  }

  #evictStaleLockIfDead(): void {
    try {
      const ownerPath = NodePath.join(this.#lockPath, "owner.json");
      const raw = NodeFS.readFileSync(ownerPath, "utf8");
      const parsed = JSON.parse(raw) as { readonly pid?: number; readonly acquiredAt?: number };
      const deadPid = typeof parsed.pid === "number" && !isProcessAlive(parsed.pid);
      const expired =
        typeof parsed.acquiredAt === "number" && Date.now() - parsed.acquiredAt > STALE_LOCK_MS;
      if (deadPid || expired) {
        NodeFS.rmSync(this.#lockPath, { recursive: true, force: true });
      }
    } catch {
      try {
        const stat = NodeFS.statSync(this.#lockPath);
        if (Date.now() - stat.mtimeMs > STALE_LOCK_MS) {
          NodeFS.rmSync(this.#lockPath, { recursive: true, force: true });
        }
      } catch {
        // Lock already gone.
      }
    }
  }

  #releaseLock(): void {
    try {
      NodeFS.rmSync(this.#lockPath, { recursive: true, force: true });
    } catch {
      // Ignore cleanup errors.
    }
  }
}
