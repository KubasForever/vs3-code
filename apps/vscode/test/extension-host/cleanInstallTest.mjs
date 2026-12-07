import * as NodeAssert from "node:assert/strict";
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeModule from "node:module";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const { chromium } = NodeModule.createRequire(
  new URL("../../../web/package.json", import.meta.url),
)("playwright");

const extensionDir = NodeURL.fileURLToPath(new URL("../../", import.meta.url));
const repoRoot = NodePath.resolve(extensionDir, "../..");
const vsixPath = NodePath.resolve(repoRoot, "release", "vs3-code-0.1.0-alpha.1-darwin-arm64.vsix");
const executable =
  process.env.VS3CODE_VSCODE_EXECUTABLE ||
  "/Applications/Visual Studio Code.app/Contents/MacOS/Code";
const cliExecutable =
  process.env.VS3CODE_VSCODE_CLI ||
  "/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code";

if (!NodeFS.existsSync(vsixPath)) {
  throw new Error(`Missing VSIX artifact at ${vsixPath}`);
}

const tempRoot = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "vs3-clean-install-"));
const workspaceDir = NodePath.join(tempRoot, "clean-workspace");
const untrustedWorkspaceDir = NodePath.join(tempRoot, "untrusted-workspace");
const profileDir = NodePath.join(tempRoot, "user-data");
const extensionsDir = NodePath.join(tempRoot, "extensions");
const stateDir = NodePath.join(tempRoot, "isolated-state");
const evidenceDir = NodePath.resolve(
  process.env.VS3CODE_EVIDENCE_DIR || NodePath.join(repoRoot, "release", "evidence"),
);

await Promise.all([
  NodeFSP.mkdir(workspaceDir, { recursive: true }),
  NodeFSP.mkdir(untrustedWorkspaceDir, { recursive: true }),
  NodeFSP.mkdir(NodePath.join(profileDir, "User"), { recursive: true }),
  NodeFSP.mkdir(extensionsDir, { recursive: true }),
  NodeFSP.mkdir(NodePath.join(stateDir, "userdata"), { recursive: true }),
  NodeFSP.mkdir(evidenceDir, { recursive: true }),
]);

// Initialize clean disposable Git repo.
NodeChildProcess.execFileSync("git", ["init", "-q", workspaceDir]);
NodeChildProcess.execFileSync("git", ["-C", workspaceDir, "config", "user.name", "Clean Alpha"]);
NodeChildProcess.execFileSync("git", [
  "-C",
  workspaceDir,
  "config",
  "user.email",
  "alpha@example.invalid",
]);
NodeFS.writeFileSync(NodePath.join(workspaceDir, "hello.ts"), 'export const hello = "vs3";\n');
NodeChildProcess.execFileSync("git", ["-C", workspaceDir, "add", "hello.ts"]);
NodeChildProcess.execFileSync("git", ["-C", workspaceDir, "commit", "-qm", "Initial commit"]);

await NodeFSP.writeFile(
  NodePath.join(profileDir, "User", "settings.json"),
  JSON.stringify(
    {
      "security.workspace.trust.enabled": true,
      "security.workspace.trust.startupPrompt": "never",
      "workbench.colorTheme": "Dark Modern",
      "workbench.startupEditor": "none",
      "workbench.secondarySideBar.defaultVisibility": "hidden",
      "update.mode": "none",
      "telemetry.telemetryLevel": "off",
      "workbench.enableExperiments": false,
      "vs3code.stateDir": stateDir,
      "vs3code.nodePath": process.execPath,
      "vs3code.autoStart": true,
    },
    null,
    2,
  ),
);

await NodeFSP.writeFile(
  NodePath.join(stateDir, "userdata", "settings.json"),
  JSON.stringify({
    defaultRuntimeMode: "approval-required",
    providerInstances: {
      codex: { driver: "codex", enabled: false },
      claudeAgent: { driver: "claudeAgent", enabled: false },
    },
  }),
);

const cleanEnv = Object.fromEntries(
  Object.entries(process.env).filter(
    ([key]) =>
      key !== "ELECTRON_RUN_AS_NODE" &&
      !/^(ANTHROPIC_|CLAUDE_|CODEX_|OPENAI_|CURSOR_|GROK_|T3CODE_|VS3CODE_SERVER_)/.test(key),
  ),
);

function runVsCodeCli(args) {
  return NodeChildProcess.execFileSync(cliExecutable, args, {
    cwd: tempRoot,
    env: cleanEnv,
    encoding: "utf8",
    timeout: 30_000,
  });
}

// 1. Clean-install VSIX into isolated profile/extensions dir from unrelated temp cwd.
console.log("[clean-install] Installing VSIX:", vsixPath);
const installOut = runVsCodeCli([
  "--user-data-dir",
  profileDir,
  "--extensions-dir",
  extensionsDir,
  "--install-extension",
  vsixPath,
  "--force",
]);
console.log("[clean-install]", installOut.trim());

const installedList = runVsCodeCli([
  "--user-data-dir",
  profileDir,
  "--extensions-dir",
  extensionsDir,
  "--list-extensions",
  "--show-versions",
]);
console.log("[clean-install] Installed extensions:\n" + installedList.trim());
NodeAssert.match(installedList, /kubasforever\.vs3-code@0\.1\.0-alpha\.1/);

// Verify self-contained server binary exists inside installed extensionsDir.
const installedEntries = NodeFS.readdirSync(extensionsDir).filter((e) =>
  e.startsWith("kubasforever.vs3-code"),
);
NodeAssert.equal(installedEntries.length, 1, "Expected installed vs3-code extension folder");
const installedExtRoot = NodePath.join(extensionsDir, installedEntries[0]);
NodeAssert.ok(
  NodeFS.existsSync(NodePath.join(installedExtRoot, "server", "dist", "bin.mjs")),
  "Installed VSIX must contain self-contained server/dist/bin.mjs",
);
NodeAssert.ok(
  NodeFS.existsSync(NodePath.join(installedExtRoot, "webview-dist", "assets")),
  "Installed VSIX must contain webview-dist/assets",
);

async function launchInstalledVsCode({ targetWorkspace, disableTrust }) {
  const child = NodeChildProcess.spawn(
    executable,
    [
      targetWorkspace,
      "--user-data-dir",
      profileDir,
      "--extensions-dir",
      extensionsDir,
      "--disable-telemetry",
      "--skip-welcome",
      "--skip-release-notes",
      ...(disableTrust ? ["--disable-workspace-trust"] : []),
      "--remote-debugging-address=127.0.0.1",
      "--remote-debugging-port=0",
    ],
    {
      cwd: tempRoot,
      env: {
        ...cleanEnv,
        CODEX_HOME: NodePath.join(tempRoot, "codex-home"),
        CLAUDE_CONFIG_DIR: NodePath.join(tempRoot, "claude-home"),
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );

  const debuggerUrl = await new Promise((resolve, reject) => {
    let stderrBuf = "";
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error(`VS Code CDP did not start in time. stderr:\n${stderrBuf}`));
      }
    }, 30_000);
    child.once("exit", (code) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(new Error(`VS Code exited early (${code}). stderr:\n${stderrBuf}`));
      }
    });
    child.stderr.on("data", (chunk) => {
      stderrBuf += chunk.toString();
      const match = stderrBuf.match(/DevTools listening on (ws:\/\/127\.0\.0\.1:[^\s]+)/);
      if (match && !settled) {
        settled = true;
        clearTimeout(timer);
        resolve(match[1]);
      }
    });
  });

  const browser = await chromium.connectOverCDP(debuggerUrl);
  const context = browser.contexts()[0];
  const page =
    context.pages().find((p) => p.url().includes("workbench")) ??
    (await context.waitForEvent("page", { timeout: 25_000 }));
  await page.waitForURL(/workbench\.html/);
  return { child, browser, page };
}

async function closeVsCode(session) {
  await session.browser.close().catch(() => undefined);
  session.child.kill("SIGTERM");
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      session.child.kill("SIGKILL");
      resolve();
    }, 8_000);
    session.child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

try {
  // 2. Clean-install trusted launch (NO --extensionDevelopmentPath, NO repo server override).
  console.log("[clean-install] Launching installed VSIX in trusted workspace...");
  const session1 = await launchInstalledVsCode({
    targetWorkspace: workspaceDir,
    disableTrust: true,
  });
  try {
    // Wait for VS3 Code Activity Bar icon and status bar Ready state.
    const activityTab = session1.page.locator('[aria-label*="VS3 Code"]').first();
    await activityTab.waitFor({ timeout: 30_000 });
    await activityTab.click();

    // Wait for auto-started managed server to reach Ready in status bar.
    try {
      await session1.page
        .getByText("VS3 Code: Ready", { exact: false })
        .first()
        .waitFor({ timeout: 30_000 });
    } catch (err) {
      const statusTexts = await session1.page
        .locator(".statusbar-item")
        .allInnerTexts()
        .catch(() => []);
      const logs = [];
      const walkLogs = (dir) => {
        if (!NodeFS.existsSync(dir)) return;
        for (const e of NodeFS.readdirSync(dir, { withFileTypes: true })) {
          const p = NodePath.join(dir, e.name);
          if (e.isDirectory()) walkLogs(p);
          else if (e.name.includes("VS3 Code"))
            logs.push(`${p}:\n${NodeFS.readFileSync(p, "utf8")}`);
        }
      };
      walkLogs(NodePath.join(profileDir, "logs"));
      walkLogs(stateDir);
      throw new Error(
        `${String(err)}\nStatus bar items: ${JSON.stringify(statusTexts)}\nLogs:\n${logs.join("\n---\n")}`,
        { cause: err },
      );
    }

    // Open Command Palette and invoke VS3 Code: Open Agent.
    await session1.page.keyboard.press("F1");
    const quickInput = session1.page.locator(".quick-input-widget input").first();
    await quickInput.waitFor({ timeout: 10_000 });
    await quickInput.fill(">VS3 Code: Open Agent");
    const openAgentItem = session1.page
      .locator(".quick-input-list .monaco-list-row")
      .filter({ hasText: "VS3 Code: Open Agent" })
      .filter({ hasNotText: "Terminal" })
      .filter({ hasNotText: "Beside" })
      .first();
    await openAgentItem.waitFor({ timeout: 10_000 });
    await openAgentItem.click();

    // Verify webview frame loads upstream T3 Code React UI.
    const panel = session1.page.frameLocator("iframe.webview").frameLocator("iframe#active-frame");
    try {
      await session1.page.locator("iframe.webview").first().waitFor({ timeout: 15_000 });
      await panel.locator("#root").waitFor({ state: "attached", timeout: 20_000 });
      await panel
        .locator("button:visible, [contenteditable='true']:visible")
        .first()
        .waitFor({ timeout: 20_000 });
    } catch (err) {
      await session1.page.screenshot({
        path: NodePath.join(evidenceDir, "clean-install-failure.png"),
      });
      const iframeCount = await session1.page
        .locator("iframe")
        .count()
        .catch(() => -1);
      throw new Error(`${String(err)}\niframeCount=${iframeCount}`, { cause: err });
    }
    await session1.page.screenshot({
      path: NodePath.join(evidenceDir, "clean-install-workbench.png"),
    });

    // Verify isolated statev2.sqlite was created inside temp stateDir (not ~/.t3/userdata).
    NodeAssert.ok(
      NodeFS.existsSync(NodePath.join(stateDir, "userdata", "statev2.sqlite")),
      "Expected isolated userdata/statev2.sqlite to be created",
    );
    console.log("[clean-install] Trusted launch + webview + isolated SQLite PASS");
  } finally {
    await closeVsCode(session1);
  }

  // 3. Upgrade / reinstall over existing stateDir & verify restart persistence.
  console.log("[clean-install] Testing VSIX reinstall/upgrade + restart persistence...");
  runVsCodeCli([
    "--user-data-dir",
    profileDir,
    "--extensions-dir",
    extensionsDir,
    "--install-extension",
    vsixPath,
    "--force",
  ]);
  const session2 = await launchInstalledVsCode({
    targetWorkspace: workspaceDir,
    disableTrust: true,
  });
  try {
    await session2.page
      .getByText("VS3 Code: Ready", { exact: false })
      .first()
      .waitFor({ timeout: 30_000 });
    NodeAssert.ok(
      NodeFS.existsSync(NodePath.join(stateDir, "userdata", "statev2.sqlite")),
      "State database must survive VSIX upgrade + restart",
    );
    console.log("[clean-install] Upgrade + restart persistence PASS");
  } finally {
    await closeVsCode(session2);
  }

  // 4. Restricted Mode in untrusted workspace.
  console.log("[clean-install] Testing Restricted Mode on installed VSIX...");
  const session3 = await launchInstalledVsCode({
    targetWorkspace: untrustedWorkspaceDir,
    disableTrust: false,
  });
  try {
    await session3.page
      .getByText("VS3 Code: Restricted", { exact: false })
      .first()
      .waitFor({ timeout: 30_000 });
    NodeAssert.equal(
      await session3.page.locator("iframe.webview").count(),
      0,
      "Restricted Mode must not open agent webview",
    );
    console.log("[clean-install] Restricted Mode PASS");
  } finally {
    await closeVsCode(session3);
  }

  // 5. Clean uninstall check.
  console.log("[clean-install] Testing clean uninstall...");
  runVsCodeCli([
    "--user-data-dir",
    profileDir,
    "--extensions-dir",
    extensionsDir,
    "--uninstall-extension",
    "kubasforever.vs3-code",
  ]);
  const afterUninstall = runVsCodeCli([
    "--user-data-dir",
    profileDir,
    "--extensions-dir",
    extensionsDir,
    "--list-extensions",
  ]);
  NodeAssert.ok(
    !afterUninstall.includes("kubasforever.vs3-code"),
    "Extension must be removed after uninstall",
  );
  console.log("[clean-install] ALL CLEAN-INSTALL, UPGRADE & UNINSTALL CHECKS PASSED!");
} finally {
  NodeFS.rmSync(tempRoot, { recursive: true, force: true });
}
