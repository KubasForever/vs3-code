import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import WebSocket from "ws";

import {
  InMemorySecretStorage,
  SecretStorageAdapter,
} from "../../src/auth/SecretStorageAdapter.ts";
import {
  exchangeBootstrapTokenForBearer,
  probeAuthenticatedSession,
} from "../../src/auth/ServerAuthClient.ts";
import { OutputLogger } from "../../src/diagnostics/OutputLogger.ts";
import { SecretRedactor } from "../../src/diagnostics/Redactor.ts";
import { VsCodeClientRuntime } from "../../src/runtime/VsCodeClientRuntime.ts";
import { TrustGuard } from "../../src/security/TrustGuard.ts";
import { ServerManager, type RunningServerInfo } from "../../src/server/ServerManager.ts";

const SERVER_ENTRY = NodePath.resolve(import.meta.dirname, "../../../server/dist/bin.mjs");
const REPLAY_AGENT_SCRIPT = NodePath.resolve(
  import.meta.dirname,
  "../../../server/scripts/dev-replay-agent.ts",
);

async function expectWebSocketUpgradeFailure(
  url: string,
  headers?: Readonly<Record<string, string>>,
): Promise<number> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, headers ? { headers: { ...headers } } : undefined);
    ws.once("open", () => {
      ws.close();
      reject(new Error(`Expected WebSocket upgrade to fail for ${url}, but it opened.`));
    });
    ws.once("unexpected-response", (_req, res) => {
      resolve(res.statusCode ?? 0);
    });
    ws.once("error", () => {
      // Handled via unexpected-response when HTTP status is present.
    });
  });
}

describe("VsCodeClientRuntime + Auth + Replay E2E integration", () => {
  let tempRoot: string;
  let workspaceDir: string;
  let serverManager: ServerManager;
  let serverInfo: RunningServerInfo;
  let secrets: SecretStorageAdapter;
  let redactor: SecretRedactor;
  let logger: OutputLogger;
  let logs: string[];
  let trustGuard: TrustGuard;
  let runtime: VsCodeClientRuntime;

  beforeAll(async () => {
    tempRoot = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "vs3-rt-e2e-"));
    workspaceDir = NodePath.join(tempRoot, "workspace");
    NodeFS.mkdirSync(workspaceDir, { recursive: true });

    redactor = new SecretRedactor();
    logs = [];
    logger = new OutputLogger(
      {
        appendLine: (line) => logs.push(line),
        show: () => undefined,
        dispose: () => undefined,
      },
      redactor,
    );
    secrets = new SecretStorageAdapter(new InMemorySecretStorage(), redactor);
    trustGuard = new TrustGuard({
      isTrusted: true,
      workspaceFolders: [{ name: "workspace", scheme: "file", fsPath: workspaceDir }],
      onDidGrantWorkspaceTrust: () => ({ dispose: () => undefined }),
    });

    serverManager = new ServerManager(
      {
        stateDir: NodePath.join(tempRoot, "state"),
        serverEntryPath: SERVER_ENTRY,
        multiWindowMode: "isolated",
        nodeDiscovery: { configuredPath: process.execPath },
      },
      secrets,
      logger,
    );
    serverInfo = await serverManager.start();
    runtime = new VsCodeClientRuntime(secrets, redactor, trustGuard, logger);
  });

  afterAll(async () => {
    await runtime?.dispose().catch(() => undefined);
    await serverManager?.dispose().catch(() => undefined);
    trustGuard?.dispose();
    if (tempRoot) {
      NodeFS.rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  it("rejects missing credentials, invalid credentials, and incompatible protocol versions", async () => {
    // Missing credentials on HTTP session probe
    const unauthSession = await probeAuthenticatedSession(serverInfo.host, serverInfo.port);
    expect(unauthSession.authenticated).toBe(false);

    // Invalid bootstrap credential on POST /oauth/token
    await expect(
      exchangeBootstrapTokenForBearer({
        host: serverInfo.host,
        port: serverInfo.port,
        staticBootstrapToken: "invalid-bootstrap-token-0000000000",
      }),
    ).rejects.toThrow();

    // Narrowed read-only bearer token must be rejected on write-scoped RPC (server.updateSettings)
    const readOnlyToken = await exchangeBootstrapTokenForBearer({
      host: serverInfo.host,
      port: serverInfo.port,
      bootstrapSecret: serverInfo.bootstrapSecret,
      scopes: ["orchestration:read"],
    });
    const readOnlyRuntime = new VsCodeClientRuntime(secrets, redactor, trustGuard, logger);
    try {
      await readOnlyRuntime.connect(serverInfo, {
        explicitBearerToken: readOnlyToken.access_token,
      });
      await expect(
        readOnlyRuntime.registerReplayProvider(process.execPath, REPLAY_AGENT_SCRIPT),
      ).rejects.toThrow();
    } finally {
      await readOnlyRuntime.dispose();
    }

    // Missing credentials on WebSocket upgrade
    const missingWsStatus = await expectWebSocketUpgradeFailure(
      `${serverInfo.wsBaseUrl}/ws?orchestrationProtocol=2`,
    );
    expect(missingWsStatus).toBe(401);

    // Invalid bearer token on WebSocket upgrade
    const invalidWsStatus = await expectWebSocketUpgradeFailure(
      `${serverInfo.wsBaseUrl}/ws?orchestrationProtocol=2`,
      { authorization: "Bearer completely-invalid-token" },
    );
    expect(invalidWsStatus).toBe(401);

    // Protocol incompatibility rejected with HTTP 426
    const validBearer = await exchangeBootstrapTokenForBearer({
      host: serverInfo.host,
      port: serverInfo.port,
      bootstrapSecret: serverInfo.bootstrapSecret,
    });
    const badProtoStatus = await expectWebSocketUpgradeFailure(
      `${serverInfo.wsBaseUrl}/ws?orchestrationProtocol=999`,
      { authorization: `Bearer ${validBearer.access_token}` },
    );
    expect(badProtoStatus).toBe(426);
  });

  it("establishes authenticated RPC session, runs deterministic replay session, reconnects, and verifies persistence", async () => {
    const states: string[] = [];
    const sub = runtime.onDidChangeState((s) => states.push(s));

    const config = await runtime.connect(serverInfo);
    expect(config.environment.environmentId).toBe(serverInfo.descriptor.environmentId);
    expect(runtime.state).toBe("ready");
    expect(states).toContain("connecting");
    expect(states).toContain("authenticated");
    expect(states).toContain("ready");

    const probe = await runtime.probe();
    expect(probe).toBeDefined();

    // Execute full deterministic Replay (devReplay) session + live event stream
    const proof = await runtime.runReplaySessionProof({
      workspaceRoot: workspaceDir,
      nodePath: process.execPath,
      replayAgentScriptPath: REPLAY_AGENT_SCRIPT,
    });
    expect(proof.streamedItemCount).toBeGreaterThan(0);
    expect(proof.terminalRunStatus).toBe("completed");
    expect(proof.messageCount).toBeGreaterThanOrEqual(2);
    expect(proof.assistantTextPreview.length).toBeGreaterThan(0);

    // Disconnect & reconnect, then verify persisted thread projection survives
    await runtime.reconnect();
    expect(runtime.state).toBe("ready");

    const persisted = await runtime.getThreadProjection(proof.threadId);
    expect(persisted.thread.id).toBe(proof.threadId);
    expect(persisted.messages.length).toBe(proof.messageCount);

    // Verify zero secrets leaked in OutputLogger
    const allLogs = logs.join("\n");
    expect(allLogs).not.toContain(serverInfo.bootstrapSecret);
    expect(allLogs).not.toContain(serverInfo.readinessSecret);

    sub.dispose();
  });
});
