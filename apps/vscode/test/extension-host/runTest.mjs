import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { runTests } from "@vscode/test-electron";

const __dirname = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));
const extensionDevelopmentPath = NodePath.resolve(__dirname, "..", "..");
const extensionTestsPath = NodePath.resolve(
  extensionDevelopmentPath,
  "dist",
  "test",
  "extension-host-suite.cjs",
);

function findLocalVsCodeExecutable() {
  if (process.env.VS3CODE_VSCODE_EXECUTABLE) {
    return process.env.VS3CODE_VSCODE_EXECUTABLE;
  }
  // oxlint-disable-next-line t3code/no-global-process-runtime -- Standalone test launcher script outside Effect runtime.
  if (NodeOS.platform() === "darwin") {
    const macApp = "/Applications/Visual Studio Code.app/Contents/MacOS/Code";
    if (NodeFS.existsSync(macApp)) {
      return macApp;
    }
  }
  return undefined;
}

async function main() {
  // Ensure VS Code launches as Electron GUI, never as plain Node if inherited from parent IDE.
  delete process.env.ELECTRON_RUN_AS_NODE;

  const tempRoot = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "vs3code-exthost-"));
  const workspaceDir = NodePath.join(tempRoot, "workspace");
  const stateDir = NodePath.join(tempRoot, "state");
  const userDataDir = NodePath.join(tempRoot, "user-data");
  const extensionsDir = NodePath.join(tempRoot, "extensions");
  const resultsFile = NodePath.join(tempRoot, "results.json");

  NodeFS.mkdirSync(workspaceDir, { recursive: true });
  NodeFS.mkdirSync(stateDir, { recursive: true });
  NodeFS.mkdirSync(NodePath.join(userDataDir, "User"), { recursive: true });
  NodeFS.mkdirSync(extensionsDir, { recursive: true });

  NodeFS.writeFileSync(
    NodePath.join(userDataDir, "User", "settings.json"),
    JSON.stringify(
      {
        "security.workspace.trust.enabled": true,
        "security.workspace.trust.startupPrompt": "never",
      },
      null,
      2,
    ),
  );

  const vscodeExecutablePath = findLocalVsCodeExecutable();
  const baseEnv = {
    ...process.env,
    VS3CODE_STATE_DIR: stateDir,
    VS3CODE_NODE_PATH: process.execPath,
    VS3CODE_SERVER_ENTRY_PATH: NodePath.resolve(
      extensionDevelopmentPath,
      "..",
      "server",
      "dist",
      "bin.mjs",
    ),
    VS3CODE_REPLAY_AGENT_PATH: NodePath.resolve(
      extensionDevelopmentPath,
      "..",
      "server",
      "scripts",
      "dev-replay-agent.ts",
    ),
    VS3CODE_E2E_RESULTS_FILE: resultsFile,
    VS3CODE_E2E_MODE: "trusted",
  };

  try {
    console.log("[extension-host] Running real VS Code Extension Host E2E suite...");
    await runTests({
      ...(vscodeExecutablePath ? { vscodeExecutablePath } : {}),
      extensionDevelopmentPath,
      extensionTestsPath,
      launchArgs: [
        workspaceDir,
        "--user-data-dir",
        userDataDir,
        "--extensions-dir",
        extensionsDir,
        "--disable-extensions",
      ],
      extensionTestsEnv: baseEnv,
    });
    const result = JSON.parse(NodeFS.readFileSync(resultsFile, "utf8"));
    console.log("[extension-host] PASS result:", JSON.stringify(result, null, 2));
  } finally {
    NodeFS.rmSync(tempRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error("[extension-host] FAILED:", err);
  process.exit(1);
});
