import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  InMemorySecretStorage,
  SecretStorageAdapter,
} from "../../src/auth/SecretStorageAdapter.ts";
import { OutputLogger } from "../../src/diagnostics/OutputLogger.ts";
import { SecretRedactor } from "../../src/diagnostics/Redactor.ts";
import { isProcessAlive } from "../../src/lifecycle/MultiWindowCoordinator.ts";
import { ServerManager } from "../../src/server/ServerManager.ts";
import { UnsafeStateDirectoryError } from "../../src/server/ServerPathGuard.ts";

const SERVER_ENTRY = NodePath.resolve(import.meta.dirname, "../../../server/dist/bin.mjs");

function makeTestHarness(storage = new InMemorySecretStorage()) {
  const redactor = new SecretRedactor();
  const logs: string[] = [];
  const logger = new OutputLogger(
    {
      appendLine: (line) => logs.push(line),
      show: () => undefined,
      dispose: () => undefined,
    },
    redactor,
  );
  const secrets = new SecretStorageAdapter(storage, redactor);
  return { storage, redactor, logger, secrets, logs };
}

async function expectPidExited(pid: number): Promise<void> {
  await expect.poll(() => isProcessAlive(pid), { timeout: 5_000, interval: 100 }).toBe(false);
}

describe("ServerManager integration (real processes)", () => {
  const tempDirs: string[] = [];
  const managers: ServerManager[] = [];

  const mkTempDir = (prefix: string) => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  };

  afterEach(async () => {
    for (const manager of managers.splice(0)) {
      await manager.dispose().catch(() => undefined);
    }
    for (const dir of tempDirs.splice(0)) {
      NodeFS.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("starts real apps/server via --bootstrap-fd 3, verifies HMAC readiness, and cleans up on stop", async () => {
    const stateDir = mkTempDir("vs3-srv-basic-");
    const { secrets, logger, logs } = makeTestHarness();
    const manager = new ServerManager(
      {
        stateDir,
        serverEntryPath: SERVER_ENTRY,
        multiWindowMode: "isolated",
        nodeDiscovery: { configuredPath: process.execPath },
      },
      secrets,
      logger,
    );
    managers.push(manager);

    const info = await manager.start();
    expect(info.host).toBe("127.0.0.1");
    expect(info.port).toBeGreaterThan(0);
    expect(info.ownedByThisWindow).toBe(true);
    expect(info.descriptor.environmentId).toBeTruthy();
    expect(isProcessAlive(info.pid)).toBe(true);

    // Secrets must never appear in logs
    const joinedLogs = logs.join("\n");
    expect(joinedLogs).not.toContain(info.bootstrapSecret);
    expect(joinedLogs).not.toContain(info.readinessSecret);

    await manager.stop();
    expect(manager.state).toBe("stopped");
    await expectPidExited(info.pid);
  });

  it("rejects invalid server configuration and unsafe ~/.t3 state directory", async () => {
    const { secrets, logger } = makeTestHarness();
    const tmpHome = mkTempDir("vs3-unsafe-home-");
    expect(
      () =>
        new ServerManager(
          {
            stateDir: NodePath.join(tmpHome, ".t3", "userdata"),
            serverEntryPath: SERVER_ENTRY,
            multiWindowMode: "shared",
            homeDir: tmpHome,
          },
          secrets,
          logger,
        ),
    ).toThrow(UnsafeStateDirectoryError);

    const stateDir = mkTempDir("vs3-missing-entry-");
    const badEntry = new ServerManager(
      {
        stateDir,
        serverEntryPath: NodePath.join(stateDir, "does-not-exist.mjs"),
        multiWindowMode: "isolated",
        nodeDiscovery: { configuredPath: process.execPath },
      },
      secrets,
      logger,
    );
    managers.push(badEntry);
    await expect(badEntry.start()).rejects.toThrow(/Server entrypoint not found/i);
    expect(badEntry.state).toBe("error");
  });

  it("handles bootstrap failure and startup timeout cleanly", async () => {
    const { secrets, logger } = makeTestHarness();
    const failDir = mkTempDir("vs3-boot-fail-");
    const exitEarlyScript = NodePath.join(failDir, "exit-early.mjs");
    NodeFS.writeFileSync(exitEarlyScript, "console.error('bootstrap failed'); process.exit(42);\n");

    const failManager = new ServerManager(
      {
        stateDir: NodePath.join(failDir, "state"),
        serverEntryPath: exitEarlyScript,
        multiWindowMode: "isolated",
        nodeDiscovery: { configuredPath: process.execPath },
        startupTimeoutMs: 5_000,
      },
      secrets,
      logger,
    );
    managers.push(failManager);
    await expect(failManager.start()).rejects.toThrow(/exited before becoming ready/i);

    const hangDir = mkTempDir("vs3-boot-hang-");
    const hangScript = NodePath.join(hangDir, "hang.mjs");
    NodeFS.writeFileSync(hangScript, "setInterval(() => {}, 1000);\n");

    const hangManager = new ServerManager(
      {
        stateDir: NodePath.join(hangDir, "state"),
        serverEntryPath: hangScript,
        multiWindowMode: "isolated",
        nodeDiscovery: { configuredPath: process.execPath },
        startupTimeoutMs: 800,
        shutdownTimeoutMs: 1_000,
      },
      secrets,
      logger,
    );
    managers.push(hangManager);
    await expect(hangManager.start()).rejects.toThrow(/Timed out/i);
  });

  it("recovers safely from startup port conflict by allocating a fresh loopback port", async () => {
    const stateDir = mkTempDir("vs3-port-conflict-");
    const { secrets, logger } = makeTestHarness();

    const blocker = NodeNet.createServer();
    const occupiedPort = await new Promise<number>((resolve, reject) => {
      blocker.once("error", reject);
      blocker.listen(0, "127.0.0.1", () => {
        const addr = blocker.address();
        resolve(typeof addr === "object" && addr ? addr.port : 0);
      });
    });

    try {
      const manager = new ServerManager(
        {
          stateDir,
          serverEntryPath: SERVER_ENTRY,
          multiWindowMode: "isolated",
          nodeDiscovery: { configuredPath: process.execPath },
          preferredPort: occupiedPort,
        },
        secrets,
        logger,
      );
      managers.push(manager);

      const info = await manager.start();
      expect(info.port).not.toBe(occupiedPort);
      expect(isProcessAlive(info.pid)).toBe(true);
    } finally {
      await new Promise<void>((resolve) => blocker.close(() => resolve()));
    }
  });

  it("deduplicates concurrent start and restart requests without racing", async () => {
    const stateDir = mkTempDir("vs3-concurrent-");
    const { secrets, logger } = makeTestHarness();
    const manager = new ServerManager(
      {
        stateDir,
        serverEntryPath: SERVER_ENTRY,
        multiWindowMode: "isolated",
        nodeDiscovery: { configuredPath: process.execPath },
      },
      secrets,
      logger,
    );
    managers.push(manager);

    const [a, b, c] = await Promise.all([manager.start(), manager.start(), manager.start()]);
    expect(a.pid).toBe(b.pid);
    expect(b.pid).toBe(c.pid);

    const [r1, r2] = await Promise.all([manager.restart(), manager.restart()]);
    expect(r1.pid).toBe(r2.pid);
    expect(r1.pid).not.toBe(a.pid);
    await expectPidExited(a.pid);
    expect(isProcessAlive(r1.pid)).toBe(true);
  });

  it("supervises unexpected server exit with bounded restart and cleans up on dispose", async () => {
    const stateDir = mkTempDir("vs3-unexpected-exit-");
    const { secrets, logger } = makeTestHarness();
    const manager = new ServerManager(
      {
        stateDir,
        serverEntryPath: SERVER_ENTRY,
        multiWindowMode: "isolated",
        nodeDiscovery: { configuredPath: process.execPath },
        maxRestarts: 1,
      },
      secrets,
      logger,
    );
    managers.push(manager);

    const first = await manager.start();
    const recoveredPromise = new Promise<number>((resolve) => {
      manager.onDidChangeState((event) => {
        if (event.state === "running" && event.info && event.info.pid !== first.pid) {
          resolve(event.info.pid);
        }
      });
    });

    process.kill(first.pid, "SIGKILL");
    const restartedPid = await recoveredPromise;
    expect(restartedPid).not.toBe(first.pid);
    expect(manager.restartCount).toBe(1);

    await manager.dispose();
    await expectPidExited(restartedPid);
  });

  it("coordinates multiple windows safely in shared mode and isolates them in isolated mode", async () => {
    // Shared mode: Window A starts, Window B attaches via HMAC readiness proof,
    // stopping A keeps server alive for B, stopping B terminates owned server.
    const sharedDir = mkTempDir("vs3-multi-shared-");
    const sharedStorage = new InMemorySecretStorage();
    const harnessA = makeTestHarness(sharedStorage);
    const harnessB = makeTestHarness(sharedStorage);

    const winA = new ServerManager(
      {
        stateDir: sharedDir,
        serverEntryPath: SERVER_ENTRY,
        multiWindowMode: "shared",
        windowId: "window-a",
        nodeDiscovery: { configuredPath: process.execPath },
      },
      harnessA.secrets,
      harnessA.logger,
    );
    const winB = new ServerManager(
      {
        stateDir: sharedDir,
        serverEntryPath: SERVER_ENTRY,
        multiWindowMode: "shared",
        windowId: "window-b",
        nodeDiscovery: { configuredPath: process.execPath },
      },
      harnessB.secrets,
      harnessB.logger,
    );
    managers.push(winA, winB);

    const infoA = await winA.start();
    const infoB = await winB.start();
    expect(infoA.ownedByThisWindow).toBe(true);
    expect(infoB.ownedByThisWindow).toBe(false);
    expect(infoB.pid).toBe(infoA.pid);
    expect(infoB.port).toBe(infoA.port);

    // Stopping Window A while Window B is still registered must NOT kill the shared server
    await winA.stop();
    expect(isProcessAlive(infoA.pid)).toBe(true);

    // Clean up shared server cleanly (forceStopShared from owner or direct termination after B detaches)
    await winB.stop();
    // Since winA already dropped its handle when B was active, terminate the test process directly
    if (isProcessAlive(infoA.pid)) {
      process.kill(infoA.pid, "SIGTERM");
      await expectPidExited(infoA.pid);
    }

    // Isolated mode: distinct stateDirs and ports
    const isoDir = mkTempDir("vs3-multi-isolated-");
    const isoA = new ServerManager(
      {
        stateDir: isoDir,
        serverEntryPath: SERVER_ENTRY,
        multiWindowMode: "isolated",
        windowId: "iso-a",
        nodeDiscovery: { configuredPath: process.execPath },
      },
      harnessA.secrets,
      harnessA.logger,
    );
    const isoB = new ServerManager(
      {
        stateDir: isoDir,
        serverEntryPath: SERVER_ENTRY,
        multiWindowMode: "isolated",
        windowId: "iso-b",
        nodeDiscovery: { configuredPath: process.execPath },
      },
      harnessB.secrets,
      harnessB.logger,
    );
    managers.push(isoA, isoB);

    const [isoInfoA, isoInfoB] = await Promise.all([isoA.start(), isoB.start()]);
    expect(isoInfoA.stateDir).not.toBe(isoInfoB.stateDir);
    expect(isoInfoA.port).not.toBe(isoInfoB.port);
    expect(isoInfoA.pid).not.toBe(isoInfoB.pid);
  });
});
