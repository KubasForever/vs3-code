import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  InMemorySecretStorage,
  SecretStorageAdapter,
} from "../../src/auth/SecretStorageAdapter.ts";
import { verifyServerReadinessProof } from "../../src/auth/ServerAuthClient.ts";
import { OutputLogger } from "../../src/diagnostics/OutputLogger.ts";
import { SecretRedactor } from "../../src/diagnostics/Redactor.ts";
import { isProcessAlive } from "../../src/lifecycle/MultiWindowCoordinator.ts";
import { ServerManager } from "../../src/server/ServerManager.ts";

const SERVER_ENTRY = NodePath.resolve(import.meta.dirname, "../../../server/dist/bin.mjs");
const SUPERVISOR_ENTRY = NodePath.resolve(import.meta.dirname, "../../dist/server-supervisor.cjs");

function makeHarness(storage: InMemorySecretStorage) {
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
  return { logger, secrets, logs };
}

describe("M1.1 Multi-window lease-supervised lifecycle hardening", () => {
  const tempDirs: string[] = [];
  const managers: ServerManager[] = [];

  const mkTempDir = (prefix: string) => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  };

  afterEach(async () => {
    for (const m of managers.splice(0)) {
      await m.dispose().catch(() => undefined);
    }
    for (const d of tempDirs.splice(0)) {
      NodeFS.rmSync(d, { recursive: true, force: true });
    }
  });

  it("H02 + H03: closing original owner keeps shared server alive for Window B, and closing final client shuts server + supervisor down cleanly", async () => {
    const stateDir = mkTempDir("vs3-m11-handoff-");
    const sharedSecrets = new InMemorySecretStorage();
    const hA = makeHarness(sharedSecrets);
    const hB = makeHarness(sharedSecrets);

    const winA = new ServerManager(
      {
        stateDir,
        serverEntryPath: SERVER_ENTRY,
        supervisorEntryPath: SUPERVISOR_ENTRY,
        multiWindowMode: "shared",
        windowId: "owner-window-a",
        nodeDiscovery: { configuredPath: process.execPath },
      },
      hA.secrets,
      hA.logger,
    );
    const winB = new ServerManager(
      {
        stateDir,
        serverEntryPath: SERVER_ENTRY,
        supervisorEntryPath: SUPERVISOR_ENTRY,
        multiWindowMode: "shared",
        windowId: "attached-window-b",
        nodeDiscovery: { configuredPath: process.execPath },
      },
      hB.secrets,
      hB.logger,
    );
    managers.push(winA, winB);

    const infoA = await winA.start();
    expect(infoA.supervisorPid).toBeGreaterThan(0);
    expect(isProcessAlive(infoA.pid)).toBe(true);
    expect(isProcessAlive(infoA.supervisorPid!)).toBe(true);

    const infoB = await winB.start();
    expect(infoB.pid).toBe(infoA.pid);
    expect(infoB.port).toBe(infoA.port);
    expect(infoB.supervisorPid).toBe(infoA.supervisorPid);

    // Restart while another client is attached must fail safely without silent session loss
    await expect(winA.restart()).rejects.toThrow(/other VS Code windows are attached/i);

    // H02: Close original owner Window A while Window B remains active
    await winA.dispose();
    expect(isProcessAlive(infoA.pid)).toBe(true);
    expect(isProcessAlive(infoA.supervisorPid!)).toBe(true);
    expect(
      await verifyServerReadinessProof(infoB.host, infoB.port, infoB.readinessSecret, 2_000),
    ).toBe(true);

    // H03: Close final Window B -> lease-based supervisor automatically shuts down apps/server + exits
    await winB.dispose();
    await expect
      .poll(() => isProcessAlive(infoA.pid), { timeout: 10_000, interval: 100 })
      .toBe(false);
    await expect
      .poll(() => isProcessAlive(infoA.supervisorPid!), { timeout: 10_000, interval: 100 })
      .toBe(false);
  });

  it("H04: recovers safely from corrupted/malicious PID & stale lock files without killing unrelated processes", async () => {
    const stateDir = mkTempDir("vs3-m11-stale-");
    const sharedSecrets = new InMemorySecretStorage();
    const { secrets, logger } = makeHarness(sharedSecrets);

    // Plant a stale lock owned by a dead PID + a forged instance file pointing at PID 1 / bad port
    const lockDir = NodePath.join(stateDir, ".vs3-coordinator.lock");
    NodeFS.mkdirSync(lockDir, { recursive: true });
    NodeFS.writeFileSync(
      NodePath.join(lockDir, "owner.json"),
      JSON.stringify({ windowId: "crashed-win", pid: 999999, acquiredAt: 1 }),
    );
    NodeFS.writeFileSync(
      NodePath.join(stateDir, "vs3-server-instance.json"),
      JSON.stringify({
        pid: process.pid,
        supervisorPid: process.pid,
        host: "127.0.0.1",
        port: 1,
        startedAt: "2020-01-01T00:00:00.000Z",
        stateDir,
        ownerWindowId: "malicious",
        ownerExtensionHostPid: process.pid,
      }),
    );

    const manager = new ServerManager(
      {
        stateDir,
        serverEntryPath: SERVER_ENTRY,
        supervisorEntryPath: SUPERVISOR_ENTRY,
        multiWindowMode: "shared",
        windowId: "recovery-win",
        nodeDiscovery: { configuredPath: process.execPath },
      },
      secrets,
      logger,
    );
    managers.push(manager);

    const info = await manager.start();
    // Refused forged metadata (HMAC failed), evicted stale lock, spawned clean verified server
    expect(info.pid).not.toBe(process.pid);
    expect(info.port).not.toBe(1);
    expect(
      await verifyServerReadinessProof(info.host, info.port, info.readinessSecret, 2_000),
    ).toBe(true);

    await manager.dispose();
    await expect
      .poll(() => isProcessAlive(info.pid), { timeout: 10_000, interval: 100 })
      .toBe(false);
  });

  it("H05: simultaneous concurrent multi-window startup launches exactly one server against statev2.sqlite", async () => {
    const stateDir = mkTempDir("vs3-m11-race-");
    const sharedSecrets = new InMemorySecretStorage();
    const h1 = makeHarness(sharedSecrets);
    const h2 = makeHarness(sharedSecrets);
    const h3 = makeHarness(sharedSecrets);

    const w1 = new ServerManager(
      {
        stateDir,
        serverEntryPath: SERVER_ENTRY,
        supervisorEntryPath: SUPERVISOR_ENTRY,
        multiWindowMode: "shared",
        windowId: "race-1",
        nodeDiscovery: { configuredPath: process.execPath },
      },
      h1.secrets,
      h1.logger,
    );
    const w2 = new ServerManager(
      {
        stateDir,
        serverEntryPath: SERVER_ENTRY,
        supervisorEntryPath: SUPERVISOR_ENTRY,
        multiWindowMode: "shared",
        windowId: "race-2",
        nodeDiscovery: { configuredPath: process.execPath },
      },
      h2.secrets,
      h2.logger,
    );
    const w3 = new ServerManager(
      {
        stateDir,
        serverEntryPath: SERVER_ENTRY,
        supervisorEntryPath: SUPERVISOR_ENTRY,
        multiWindowMode: "shared",
        windowId: "race-3",
        nodeDiscovery: { configuredPath: process.execPath },
      },
      h3.secrets,
      h3.logger,
    );
    managers.push(w1, w2, w3);

    const [i1, i2, i3] = await Promise.all([w1.start(), w2.start(), w3.start()]);
    expect(i1.pid).toBe(i2.pid);
    expect(i2.pid).toBe(i3.pid);
    expect(i1.port).toBe(i2.port);
    expect(i2.port).toBe(i3.port);

    await Promise.all([w1.dispose(), w2.dispose(), w3.dispose()]);
    await expect.poll(() => isProcessAlive(i1.pid), { timeout: 10_000, interval: 100 }).toBe(false);
  });
});
