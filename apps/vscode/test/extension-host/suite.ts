import * as NodeAssert from "node:assert/strict";
import * as NodeFS from "node:fs";

import * as vscode from "vscode";

import type { Vs3CodeExtensionApi } from "../../src/extension.ts";

const EXPECTED_COMMANDS = [
  "vs3code.startServer",
  "vs3code.stopServer",
  "vs3code.restartServer",
  "vs3code.showServerStatus",
  "vs3code.showDiagnostics",
  "vs3code.runConnectionTest",
] as const;

function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export async function run(): Promise<void> {
  const mode = process.env.VS3CODE_E2E_MODE ?? "trusted";
  const resultsFile = process.env.VS3CODE_E2E_RESULTS_FILE;

  const extension = vscode.extensions.getExtension<Vs3CodeExtensionApi>("kubasforever.vs3-code");
  NodeAssert.ok(
    extension,
    "Expected kubasforever.vs3-code extension to be loaded in Extension Host",
  );

  const api = await extension.activate();
  NodeAssert.ok(api, "Extension activate() must return Vs3CodeExtensionApi");

  const registeredCommands = await vscode.commands.getCommands(true);
  for (const command of EXPECTED_COMMANDS) {
    NodeAssert.ok(
      registeredCommands.includes(command),
      `Expected command '${command}' to be registered`,
    );
  }

  if (mode === "restricted") {
    NodeAssert.equal(
      api.isTrusted(),
      false,
      "Expected untrusted workspace in restricted test mode",
    );
    NodeAssert.equal(
      api.getStatus(),
      "Restricted",
      "Expected Restricted status in untrusted workspace",
    );

    const startResult = (await vscode.commands.executeCommand("vs3code.startServer")) as {
      ok: boolean;
      error?: string;
    };
    NodeAssert.equal(startResult.ok, false, "startServer must be denied in Restricted Mode");
    NodeAssert.match(
      startResult.error ?? "",
      /Restricted Mode|untrusted/i,
      "Expected Restricted Mode denial message",
    );
    NodeAssert.equal(api.getServerInfo(), null, "No server process may run in Restricted Mode");

    if (resultsFile) {
      NodeFS.writeFileSync(
        resultsFile,
        JSON.stringify(
          {
            mode,
            passed: true,
            status: api.getStatus(),
            isTrusted: api.isTrusted(),
            startDeniedError: startResult.error,
          },
          null,
          2,
        ),
      );
    }
    return;
  }

  // Trusted full E2E proof inside real VS Code Extension Host
  NodeAssert.equal(api.isTrusted(), true, "Expected trusted workspace for E2E proof");
  NodeAssert.equal(api.getStatus(), "Stopped", "Initial trusted status should be Stopped");

  const serverInfo = await api.startServerAndConnect();
  NodeAssert.ok(serverInfo.pid > 0, "Managed server must have valid PID");
  NodeAssert.equal(serverInfo.host, "127.0.0.1", "Managed server must bind loopback 127.0.0.1");
  NodeAssert.equal(api.getStatus(), "Ready", "Status must reach Ready after auth + config check");

  const history = api.getStatusHistory();
  for (const expectedState of ["Starting", "Connecting", "Authenticated", "Ready"] as const) {
    NodeAssert.ok(
      history.includes(expectedState),
      `Expected status history ${JSON.stringify(history)} to include '${expectedState}'`,
    );
  }

  const connTest = (await vscode.commands.executeCommand("vs3code.runConnectionTest")) as {
    ok: boolean;
    environmentId: string | null;
    serverVersion: string | null;
  };
  NodeAssert.equal(connTest.ok, true, "vs3code.runConnectionTest must succeed");
  NodeAssert.equal(connTest.environmentId, serverInfo.descriptor.environmentId);

  const proof = await api.runReplaySessionProof();
  NodeAssert.ok(proof.streamedItemCount > 0, "Expected live streamed orchestration items");
  NodeAssert.equal(proof.terminalRunStatus, "completed", "Expected replay run to complete");
  NodeAssert.ok(
    proof.messageCount >= 2,
    `Expected >=2 persisted messages, got ${proof.messageCount}`,
  );
  NodeAssert.ok(
    proof.assistantTextPreview.length > 0,
    "Expected non-empty assistant output from replay provider",
  );

  // Disconnect and reconnect, then verify persisted thread state remains readable
  await api.reconnectClient();
  NodeAssert.equal(api.getStatus(), "Ready", "Status must return to Ready after reconnect");
  const persistedAfterReconnect = await api.getThreadProjection(proof.threadId);
  NodeAssert.equal(persistedAfterReconnect.thread.id, proof.threadId);
  NodeAssert.equal(persistedAfterReconnect.messages.length, proof.messageCount);

  // Verify secrets never leaked into OutputChannel logs
  const logs = api.getSanitizedLogs().join("\n");
  NodeAssert.equal(
    logs.includes(serverInfo.bootstrapSecret),
    false,
    "bootstrapSecret must never appear in logs",
  );
  NodeAssert.equal(
    logs.includes(serverInfo.readinessSecret),
    false,
    "readinessSecret must never appear in logs",
  );

  // Stop managed server and verify process cleanup
  const ownedPid = serverInfo.pid;
  await api.stopServer();
  NodeAssert.equal(api.getStatus(), "Stopped", "Status must be Stopped after stopServer()");
  NodeAssert.equal(api.getServerInfo(), null, "ServerInfo must be null after stop");

  // Wait briefly for OS process table teardown
  for (let i = 0; i < 20 && isPidAlive(ownedPid); i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  NodeAssert.equal(isPidAlive(ownedPid), false, `Owned server pid ${ownedPid} must be terminated`);

  if (resultsFile) {
    NodeFS.writeFileSync(
      resultsFile,
      JSON.stringify(
        {
          mode,
          passed: true,
          vscodeVersion: vscode.version,
          extensionHostNodeVersion: process.versions.node,
          serverPid: ownedPid,
          serverPort: serverInfo.port,
          environmentId: serverInfo.descriptor.environmentId,
          statusHistory: api.getStatusHistory(),
          replayProof: proof,
          persistedMessageCountAfterReconnect: persistedAfterReconnect.messages.length,
          cleanedUp: !isPidAlive(ownedPid),
        },
        null,
        2,
      ),
    );
  }
}
