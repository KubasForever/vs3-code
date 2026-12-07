import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type * as NodeStream from "node:stream";

import { DesktopBackendBootstrap, type ExecutionEnvironmentDescriptor } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import type { SecretStorageAdapter } from "../auth/SecretStorageAdapter.ts";
import {
  deriveDesktopBootstrapTokenSync,
  fetchLoopbackEnvironmentDescriptor,
  verifyServerReadinessProof,
} from "../auth/ServerAuthClient.ts";
import type { OutputLogger } from "../diagnostics/OutputLogger.ts";
import { MultiWindowCoordinator, isProcessAlive } from "../lifecycle/MultiWindowCoordinator.ts";
import {
  discoverNodeRuntime,
  type DiscoveredNodeRuntime,
  type NodeDiscoveryOptions,
} from "./NodeRuntimeDiscovery.ts";
import { allocateLoopbackPort, isLoopbackPortAvailable } from "./PortAllocator.ts";
import { validateIsolatedStateDir } from "./ServerPathGuard.ts";

const encodeBootstrap = Schema.encodeSync(DesktopBackendBootstrap);

export type ServerLifecycleState =
  | "not_initialized"
  | "stopped"
  | "starting"
  | "running"
  | "stopping"
  | "error";

export type MultiWindowMode = "shared" | "isolated";

export interface ServerManagerConfig {
  readonly stateDir: string;
  readonly serverEntryPath: string;
  readonly multiWindowMode: MultiWindowMode;
  readonly windowId?: string;
  readonly nodeDiscovery?: NodeDiscoveryOptions;
  readonly preferredPort?: number;
  readonly startupTimeoutMs?: number;
  readonly shutdownTimeoutMs?: number;
  readonly maxRestarts?: number;
  readonly homeDir?: string;
}

export interface RunningServerInfo {
  readonly pid: number;
  readonly host: "127.0.0.1";
  readonly port: number;
  readonly httpBaseUrl: string;
  readonly wsBaseUrl: string;
  readonly stateDir: string;
  readonly ownedByThisWindow: boolean;
  readonly bootstrapSecret: string;
  readonly readinessSecret: string;
  readonly nodeRuntime: DiscoveredNodeRuntime | null;
  readonly descriptor: ExecutionEnvironmentDescriptor;
}

export interface ServerLifecycleEvent {
  readonly state: ServerLifecycleState;
  readonly info: RunningServerInfo | null;
  readonly error?: string;
  readonly restartCount: number;
}

const DEFAULT_STARTUP_TIMEOUT_MS = 20_000;
const DEFAULT_SHUTDOWN_TIMEOUT_MS = 5_000;
const DEFAULT_MAX_RESTARTS = 3;
const MAX_PORT_RETRIES = 3;

export class ServerManager {
  readonly #config: ServerManagerConfig;
  readonly #secrets: SecretStorageAdapter;
  readonly #logger: OutputLogger;
  readonly #windowId: string;
  readonly #effectiveStateDir: string;
  readonly #coordinator: MultiWindowCoordinator;
  readonly #listeners = new Set<(event: ServerLifecycleEvent) => void>();

  #state: ServerLifecycleState = "not_initialized";
  #child: NodeChildProcess.ChildProcess | null = null;
  #info: RunningServerInfo | null = null;
  #lastError: string | undefined;
  #restartCount = 0;
  #intentionalStop = false;
  #disposed = false;
  #startPromise: Promise<RunningServerInfo> | null = null;
  #stopPromise: Promise<void> | null = null;
  #restartPromise: Promise<RunningServerInfo> | null = null;
  #restartTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(config: ServerManagerConfig, secrets: SecretStorageAdapter, logger: OutputLogger) {
    this.#config = config;
    this.#secrets = secrets;
    this.#logger = logger;
    this.#windowId = config.windowId ?? NodeCrypto.randomUUID();
    const baseStateDir = validateIsolatedStateDir(config.stateDir, config.homeDir);
    this.#effectiveStateDir =
      config.multiWindowMode === "isolated"
        ? NodePath.join(baseStateDir, "windows", this.#windowId)
        : baseStateDir;
    this.#coordinator = new MultiWindowCoordinator(this.#effectiveStateDir, this.#windowId);
  }

  get state(): ServerLifecycleState {
    return this.#state;
  }

  get info(): RunningServerInfo | null {
    return this.#info;
  }

  get effectiveStateDir(): string {
    return this.#effectiveStateDir;
  }

  get restartCount(): number {
    return this.#restartCount;
  }

  get lastError(): string | undefined {
    return this.#lastError;
  }

  onDidChangeState(listener: (event: ServerLifecycleEvent) => void): { dispose(): void } {
    this.#listeners.add(listener);
    return {
      dispose: () => {
        this.#listeners.delete(listener);
      },
    };
  }

  async start(): Promise<RunningServerInfo> {
    if (this.#disposed) {
      throw new Error("ServerManager has been disposed.");
    }
    if (this.#state === "running" && this.#info) {
      return this.#info;
    }
    if (this.#startPromise) {
      return this.#startPromise;
    }
    if (this.#stopPromise) {
      await this.#stopPromise;
    }

    this.#intentionalStop = false;
    this.#clearRestartTimer();
    this.#startPromise = this.#startInternal().finally(() => {
      this.#startPromise = null;
    });
    return this.#startPromise;
  }

  async stop(options?: { readonly forceStopShared?: boolean }): Promise<void> {
    if (this.#stopPromise) {
      return this.#stopPromise;
    }
    this.#intentionalStop = true;
    this.#clearRestartTimer();

    if (this.#startPromise) {
      try {
        await this.#startPromise;
      } catch {
        // Start failed; proceed to cleanup.
      }
    }

    this.#stopPromise = this.#stopInternal(options?.forceStopShared ?? false).finally(() => {
      this.#stopPromise = null;
    });
    return this.#stopPromise;
  }

  async restart(): Promise<RunningServerInfo> {
    if (this.#restartPromise) {
      return this.#restartPromise;
    }
    this.#restartPromise = (async () => {
      this.#restartCount = 0;
      await this.stop({ forceStopShared: true });
      return this.start();
    })().finally(() => {
      this.#restartPromise = null;
    });
    return this.#restartPromise;
  }

  async dispose(): Promise<void> {
    if (this.#disposed) {
      return;
    }
    this.#disposed = true;
    await this.stop({ forceStopShared: false });
    this.#listeners.clear();
  }

  async #startInternal(): Promise<RunningServerInfo> {
    this.#transition("starting", null);
    const startupTimeoutMs = this.#config.startupTimeoutMs ?? DEFAULT_STARTUP_TIMEOUT_MS;

    try {
      const info = await this.#coordinator.withLock(startupTimeoutMs, async () => {
        const secrets = await this.#secrets.getOrCreateServerSecrets(this.#effectiveStateDir);

        // In shared mode, attach to an existing server only after cryptographic readiness verification.
        if (this.#config.multiWindowMode === "shared") {
          const existing = await this.#tryAttachToSharedServer(secrets);
          if (existing) {
            this.#coordinator.registerClient();
            return existing;
          }
        }

        const serverEntry = NodePath.resolve(this.#config.serverEntryPath);
        if (!NodeFS.existsSync(serverEntry)) {
          throw new Error(`Server entrypoint not found: ${serverEntry}`);
        }

        const nodeRuntime = await discoverNodeRuntime(this.#config.nodeDiscovery);
        this.#logger.info(
          "ServerManager",
          `Using Node ${nodeRuntime.version} (${nodeRuntime.source}) at ${nodeRuntime.executablePath}`,
        );

        NodeFS.mkdirSync(this.#effectiveStateDir, { recursive: true, mode: 0o700 });

        let lastSpawnError: unknown = null;
        for (let attempt = 0; attempt < MAX_PORT_RETRIES; attempt += 1) {
          let port: number;
          if (attempt === 0 && this.#config.preferredPort !== undefined) {
            const preferredFree = await isLoopbackPortAvailable(
              this.#config.preferredPort,
              "127.0.0.1",
            );
            if (preferredFree) {
              port = this.#config.preferredPort;
            } else {
              this.#logger.warn(
                "ServerManager",
                `Preferred port ${this.#config.preferredPort} is already in use; allocating a fresh loopback port.`,
              );
              port = await allocateLoopbackPort("127.0.0.1");
            }
          } else {
            port = await allocateLoopbackPort("127.0.0.1");
          }

          try {
            const started = await this.#spawnAndAwaitReady({
              nodeRuntime,
              serverEntry,
              port,
              bootstrapSecret: secrets.bootstrapSecret,
              readinessSecret: secrets.readinessSecret,
              startupTimeoutMs,
            });
            this.#coordinator.writeInstanceMetadata({
              pid: started.pid,
              host: started.host,
              port: started.port,
              startedAt: new Date().toISOString(),
              stateDir: this.#effectiveStateDir,
              ownerWindowId: this.#windowId,
              ownerExtensionHostPid: process.pid,
            });
            this.#coordinator.registerClient();
            return started;
          } catch (error) {
            lastSpawnError = error;
            const message = error instanceof Error ? error.message : String(error);
            if (!message.includes("EADDRINUSE") && attempt >= 1) {
              throw error;
            }
            this.#logger.warn(
              "ServerManager",
              `Startup attempt ${attempt + 1} on port ${port} failed: ${message}`,
            );
          }
        }
        throw lastSpawnError instanceof Error ? lastSpawnError : new Error(String(lastSpawnError));
      });

      this.#info = info;
      this.#lastError = undefined;
      this.#transition("running", info);
      return info;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.#lastError = msg;
      this.#logger.error("ServerManager", "Failed to start managed server", error);
      this.#transition("error", null, msg);
      throw error;
    }
  }

  async #tryAttachToSharedServer(secrets: {
    readonly bootstrapSecret: string;
    readonly readinessSecret: string;
  }): Promise<RunningServerInfo | null> {
    const metadata = this.#coordinator.readInstanceMetadata();
    if (!metadata) {
      return null;
    }
    if (!isProcessAlive(metadata.pid)) {
      this.#logger.info(
        "ServerManager",
        `Clearing stale shared server metadata (dead pid ${metadata.pid})`,
      );
      this.#coordinator.clearInstanceMetadata();
      return null;
    }
    if (metadata.host !== "127.0.0.1") {
      return null;
    }

    const verified = await verifyServerReadinessProof(
      metadata.host,
      metadata.port,
      secrets.readinessSecret,
      2_000,
    );
    if (!verified) {
      this.#logger.warn(
        "ServerManager",
        `Existing server on port ${metadata.port} failed HMAC readiness proof; refusing to attach.`,
      );
      return null;
    }

    const descriptor = await fetchLoopbackEnvironmentDescriptor(
      metadata.host,
      metadata.port,
      5_000,
    );
    this.#logger.info(
      "ServerManager",
      `Attached to verified shared server pid=${metadata.pid} on 127.0.0.1:${metadata.port}`,
    );
    return {
      pid: metadata.pid,
      host: "127.0.0.1",
      port: metadata.port,
      httpBaseUrl: `http://127.0.0.1:${metadata.port}`,
      wsBaseUrl: `ws://127.0.0.1:${metadata.port}`,
      stateDir: this.#effectiveStateDir,
      ownedByThisWindow: false,
      bootstrapSecret: secrets.bootstrapSecret,
      readinessSecret: secrets.readinessSecret,
      nodeRuntime: null,
      descriptor,
    };
  }

  async #spawnAndAwaitReady(params: {
    readonly nodeRuntime: DiscoveredNodeRuntime;
    readonly serverEntry: string;
    readonly port: number;
    readonly bootstrapSecret: string;
    readonly readinessSecret: string;
    readonly startupTimeoutMs: number;
  }): Promise<RunningServerInfo> {
    const args = [
      params.serverEntry,
      "--mode",
      "desktop",
      "--host",
      "127.0.0.1",
      "--port",
      String(params.port),
      "--base-dir",
      this.#effectiveStateDir,
      "--no-browser",
      "--bootstrap-fd",
      "3",
    ];

    const sanitizedEnv: NodeJS.ProcessEnv = { ...process.env };
    delete sanitizedEnv.T3CODE_DEV_AUTH_TOKEN;
    delete sanitizedEnv.T3CODE_TOKEN;
    delete sanitizedEnv.T3CODE_SECRET;
    delete sanitizedEnv.T3CODE_HOME;
    delete sanitizedEnv.T3CODE_PORT;
    delete sanitizedEnv.T3CODE_HOST;
    sanitizedEnv.T3CODE_TELEMETRY_ENABLED = "0";
    sanitizedEnv.T3CODE_OTEL_SDK_DISABLED = "1";

    const child = NodeChildProcess.spawn(params.nodeRuntime.executablePath, args, {
      cwd: this.#effectiveStateDir,
      stdio: ["ignore", "pipe", "pipe", "pipe"],
      shell: false,
      windowsHide: true,
      env: sanitizedEnv,
    });

    if (typeof child.pid !== "number") {
      throw new Error("Failed to spawn server child process (missing PID).");
    }

    const recentStderr: string[] = [];
    let exitedBeforeReady: { code: number | null; signal: NodeJS.Signals | null } | null = null;

    child.stdout?.on("data", (chunk: Buffer) => {
      for (const line of chunk.toString("utf8").split(/\r?\n/u)) {
        if (line.trim()) {
          this.#logger.debug("ServerStdout", line);
        }
      }
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      for (const line of chunk.toString("utf8").split(/\r?\n/u)) {
        const trimmed = line.trim();
        if (trimmed) {
          recentStderr.push(trimmed);
          if (recentStderr.length > 20) {
            recentStderr.shift();
          }
          this.#logger.warn("ServerStderr", trimmed);
        }
      }
    });

    const exitPromise = new Promise<never>((_, reject) => {
      child.once("error", (err) => {
        reject(new Error(`Server process spawn error: ${err.message}`));
      });
      child.once("exit", (code, signal) => {
        exitedBeforeReady = { code, signal };
        const stderrTail = recentStderr.slice(-5).join(" | ");
        reject(
          new Error(
            `Server exited before becoming ready (code=${String(code)}, signal=${String(signal)})${stderrTail ? `: ${stderrTail}` : ""}`,
          ),
        );
      });
    });

    // Write DesktopBackendBootstrap JSON line over inherited fd 3 and close immediately.
    const bootstrapPayload = encodeBootstrap({
      mode: "desktop",
      noBrowser: true,
      port: params.port,
      host: "127.0.0.1",
      t3Home: this.#effectiveStateDir,
      desktopBootstrapToken: deriveDesktopBootstrapTokenSync(params.bootstrapSecret, Date.now()),
      desktopBootstrapSecret: params.bootstrapSecret,
      desktopReadinessSecret: params.readinessSecret,
      tailscaleServeEnabled: false,
      tailscaleServePort: 3773,
    });

    const fd3 = child.stdio[3] as NodeStream.Writable | null | undefined;
    if (!fd3) {
      await this.#terminateChild(child);
      throw new Error("Bootstrap file descriptor 3 is unavailable on spawned server process.");
    }
    await new Promise<void>((resolve, reject) => {
      fd3.once("error", reject);
      fd3.end(`${JSON.stringify(bootstrapPayload)}\n`, "utf8", () => resolve());
    });

    const readinessPromise = (async () => {
      const deadline = Date.now() + params.startupTimeoutMs;
      while (Date.now() < deadline) {
        if (exitedBeforeReady) {
          throw new Error("Server exited before readiness proof succeeded.");
        }
        const verified = await verifyServerReadinessProof(
          "127.0.0.1",
          params.port,
          params.readinessSecret,
          1_500,
        );
        if (verified) {
          return fetchLoopbackEnvironmentDescriptor("127.0.0.1", params.port, 5_000);
        }
        await new Promise((resolve) => setTimeout(resolve, 150));
      }
      throw new Error(
        `Timed out after ${params.startupTimeoutMs}ms waiting for managed server readiness on 127.0.0.1:${params.port}.`,
      );
    })();

    let descriptor: ExecutionEnvironmentDescriptor;
    try {
      descriptor = await Promise.race([readinessPromise, exitPromise]);
    } catch (error) {
      await this.#terminateChild(child);
      throw error;
    }

    // Prevent unhandled rejection from exitPromise after readiness succeeds.
    exitPromise.catch(() => undefined);

    this.#child = child;
    child.on("exit", (code, signal) => {
      this.#handleOwnedChildExit(child, code, signal);
    });

    this.#logger.info(
      "ServerManager",
      `Managed server ready: pid=${child.pid} port=${params.port} envId=${descriptor.environmentId}`,
    );

    return {
      pid: child.pid,
      host: "127.0.0.1",
      port: params.port,
      httpBaseUrl: `http://127.0.0.1:${params.port}`,
      wsBaseUrl: `ws://127.0.0.1:${params.port}`,
      stateDir: this.#effectiveStateDir,
      ownedByThisWindow: true,
      bootstrapSecret: params.bootstrapSecret,
      readinessSecret: params.readinessSecret,
      nodeRuntime: params.nodeRuntime,
      descriptor,
    };
  }

  #handleOwnedChildExit(
    child: NodeChildProcess.ChildProcess,
    code: number | null,
    signal: NodeJS.Signals | null,
  ): void {
    if (this.#child !== child) {
      return;
    }
    this.#child = null;
    this.#info = null;
    this.#coordinator.clearInstanceMetadata();

    if (this.#intentionalStop || this.#disposed) {
      return;
    }

    const reason = `Managed server exited unexpectedly (code=${String(code)}, signal=${String(signal)}).`;
    this.#lastError = reason;
    this.#logger.error("ServerManager", reason);

    const maxRestarts = this.#config.maxRestarts ?? DEFAULT_MAX_RESTARTS;
    if (this.#restartCount < maxRestarts) {
      this.#restartCount += 1;
      const delayMs = Math.min(1_000 * 2 ** (this.#restartCount - 1), 8_000);
      this.#logger.warn(
        "ServerManager",
        `Scheduling automatic restart ${this.#restartCount}/${maxRestarts} in ${delayMs}ms`,
      );
      this.#transition("error", null, reason);
      this.#restartTimer = setTimeout(() => {
        this.#restartTimer = null;
        if (!this.#intentionalStop && !this.#disposed) {
          void this.start().catch(() => undefined);
        }
      }, delayMs);
    } else {
      this.#transition("error", null, `${reason} Max restarts (${maxRestarts}) exhausted.`);
    }
  }

  async #stopInternal(forceStopShared: boolean): Promise<void> {
    if (this.#state === "stopped" || this.#state === "not_initialized") {
      this.#coordinator.unregisterClient();
      return;
    }

    this.#transition("stopping", this.#info);
    this.#coordinator.unregisterClient();

    const ownedChild = this.#child;
    this.#child = null;
    const prevInfo = this.#info;
    this.#info = null;

    if (ownedChild) {
      const otherClients =
        this.#config.multiWindowMode === "shared" && !forceStopShared
          ? this.#coordinator.countOtherLiveClients()
          : 0;
      if (otherClients > 0) {
        this.#logger.info(
          "ServerManager",
          `Leaving shared server pid=${ownedChild.pid} running for ${otherClients} active window(s).`,
        );
      } else {
        await this.#terminateChild(ownedChild);
        this.#coordinator.clearInstanceMetadata();
        this.#logger.info("ServerManager", `Stopped owned server pid=${ownedChild.pid}`);
      }
    } else if (prevInfo && forceStopShared) {
      this.#logger.info(
        "ServerManager",
        `Detached from shared server pid=${prevInfo.pid} (owned by another window; not killing foreign process).`,
      );
    }

    this.#transition("stopped", null);
  }

  async #terminateChild(child: NodeChildProcess.ChildProcess): Promise<void> {
    if (child.exitCode !== null || child.signalCode !== null) {
      return;
    }
    const shutdownTimeoutMs = this.#config.shutdownTimeoutMs ?? DEFAULT_SHUTDOWN_TIMEOUT_MS;
    await new Promise<void>((resolve) => {
      let settled = false;
      const finish = () => {
        if (!settled) {
          settled = true;
          clearTimeout(forceKillTimer);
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

      const forceKillTimer = setTimeout(() => {
        if (!settled) {
          this.#logger.warn(
            "ServerManager",
            `Owned server pid=${String(child.pid)} did not exit within ${shutdownTimeoutMs}ms; sending SIGKILL.`,
          );
          try {
            child.kill("SIGKILL");
          } catch {
            // Process already exited.
          }
          finish();
        }
      }, shutdownTimeoutMs);
    });
  }

  #clearRestartTimer(): void {
    if (this.#restartTimer !== null) {
      clearTimeout(this.#restartTimer);
      this.#restartTimer = null;
    }
  }

  #transition(state: ServerLifecycleState, info: RunningServerInfo | null, error?: string): void {
    this.#state = state;
    const event: ServerLifecycleEvent =
      error !== undefined
        ? { state, info, error, restartCount: this.#restartCount }
        : { state, info, restartCount: this.#restartCount };
    for (const listener of this.#listeners) {
      listener(event);
    }
  }
}
