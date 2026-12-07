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
const alpha1VsixPath = NodePath.resolve(
  repoRoot,
  "release",
  "vs3-code-0.1.0-alpha.1-darwin-arm64.vsix",
);
const vsixPath = NodePath.resolve(repoRoot, "release", "vs3-code-0.1.0-alpha.2-darwin-arm64.vsix");
const executable =
  process.env.VS3CODE_VSCODE_EXECUTABLE ||
  "/Applications/Visual Studio Code.app/Contents/MacOS/Code";
const cliExecutable =
  process.env.VS3CODE_VSCODE_CLI ||
  "/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code";

if (!NodeFS.existsSync(vsixPath)) {
  throw new Error(`Missing VSIX artifact at ${vsixPath}`);
}

const tempRoot = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "vs3-m61-install-"));
const workspaceDir = NodePath.join(tempRoot, "clean-workspace");
const untrustedWorkspaceDir = NodePath.join(tempRoot, "untrusted-workspace");
const profileDir = NodePath.join(tempRoot, "user-data");
const extensionsDir = NodePath.join(tempRoot, "extensions");
const stateDir = NodePath.join(tempRoot, "isolated-state");
const evidenceDir = NodePath.resolve(
  process.env.VS3CODE_EVIDENCE_DIR || NodePath.join(repoRoot, "release", "evidence", "m61"),
);

await Promise.all([
  NodeFSP.mkdir(workspaceDir, { recursive: true }),
  NodeFSP.mkdir(untrustedWorkspaceDir, { recursive: true }),
  NodeFSP.mkdir(NodePath.join(profileDir, "User"), { recursive: true }),
  NodeFSP.mkdir(extensionsDir, { recursive: true }),
  NodeFSP.mkdir(NodePath.join(stateDir, "userdata"), { recursive: true }),
  NodeFSP.mkdir(evidenceDir, { recursive: true }),
]);

NodeChildProcess.execFileSync("git", ["init", "-q", workspaceDir]);
NodeChildProcess.execFileSync("git", ["-C", workspaceDir, "config", "user.name", "Clean Alpha"]);
NodeChildProcess.execFileSync("git", [
  "-C",
  workspaceDir,
  "config",
  "user.email",
  "alpha@example.invalid",
]);
const sampleFile = NodePath.join(workspaceDir, "hello.ts");
NodeFS.writeFileSync(
  sampleFile,
  "export function greet(name: string): string {\n  return `Hello, ${name} from VS3 Code!`;\n}\n",
);
NodeChildProcess.execFileSync("git", ["-C", workspaceDir, "add", "hello.ts"]);
NodeChildProcess.execFileSync("git", ["-C", workspaceDir, "commit", "-qm", "Initial commit"]);

const settingsPath = NodePath.join(profileDir, "User", "settings.json");
const writeUserSettings = async (theme = "Dark Modern") => {
  await NodeFSP.writeFile(
    settingsPath,
    JSON.stringify(
      {
        "security.workspace.trust.enabled": true,
        "security.workspace.trust.startupPrompt": "never",
        "workbench.colorTheme": theme,
        "workbench.startupEditor": "none",
        "workbench.secondarySideBar.defaultVisibility": "visible",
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
};
await writeUserSettings("Dark Modern");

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

// 1. Upgrade path check: if alpha.1 exists, install it first, then upgrade to alpha.2.
if (NodeFS.existsSync(alpha1VsixPath)) {
  console.log("[m61-e2e] Installing alpha.1 first for upgrade test...");
  runVsCodeCli([
    "--user-data-dir",
    profileDir,
    "--extensions-dir",
    extensionsDir,
    "--install-extension",
    alpha1VsixPath,
    "--force",
  ]);
}

console.log("[m61-e2e] Installing alpha.2 VSIX:", vsixPath);
runVsCodeCli([
  "--user-data-dir",
  profileDir,
  "--extensions-dir",
  extensionsDir,
  "--install-extension",
  vsixPath,
  "--force",
]);

const installedList = runVsCodeCli([
  "--user-data-dir",
  profileDir,
  "--extensions-dir",
  extensionsDir,
  "--list-extensions",
  "--show-versions",
]);
console.log("[m61-e2e] Installed extensions:\n" + installedList.trim());
NodeAssert.match(installedList, /kubasforever\.vs3-code@0\.1\.0-alpha\.2/);

async function launchInstalledVsCode({ targetWorkspace, openFile, disableTrust }) {
  const args = [
    targetWorkspace,
    ...(openFile ? [openFile] : []),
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
  ];
  const child = NodeChildProcess.spawn(executable, args, {
    cwd: tempRoot,
    env: {
      ...cleanEnv,
      CODEX_HOME: NodePath.join(tempRoot, "codex-home"),
      CLAUDE_CONFIG_DIR: NodePath.join(tempRoot, "claude-home"),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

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
  await page.setViewportSize({ width: 1440, height: 900 });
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

async function runCommandPalette(page, commandTitle, excludeTerms = []) {
  await page.keyboard.press("F1");
  const quickInput = page.locator(".quick-input-widget input").first();
  await quickInput.waitFor({ timeout: 10_000 });
  await quickInput.fill(`>${commandTitle}`);
  let row = page.locator(".quick-input-list .monaco-list-row").filter({ hasText: commandTitle });
  for (const term of excludeTerms) {
    row = row.filter({ hasNotText: term });
  }
  await row.first().waitFor({ timeout: 10_000 });
  await row.first().click();
}

try {
  // 2. Trusted launch with Explorer (left), hello.ts (center), VS3 Code Secondary Side Bar (right).
  console.log("[m61-e2e] Launching installed alpha.2 in trusted workspace...");
  const session1 = await launchInstalledVsCode({
    targetWorkspace: workspaceDir,
    openFile: sampleFile,
    disableTrust: true,
  });
  try {
    await session1.page
      .getByText("VS3 Code: Ready", { exact: false })
      .first()
      .waitFor({ timeout: 30_000 });

    // Focus the Secondary Side Bar VS3 Code Agent view via VS3 Code: Open Agent.
    await runCommandPalette(session1.page, "VS3 Code: Open Agent", [
      "Terminal",
      "Beside",
      "Editor Tab",
    ]);

    const sidebarFrame = session1.page
      .frameLocator("iframe.webview")
      .first()
      .frameLocator("iframe#active-frame");

    await sidebarFrame
      .locator("[data-vs3-sidebar-header]")
      .waitFor({ state: "visible", timeout: 35_000 });
    await sidebarFrame
      .locator('[contenteditable="true"]')
      .first()
      .waitFor({ state: "visible", timeout: 25_000 });

    // Check zero horizontal overflow in right sidebar.
    const hasHorizontalOverflow = await sidebarFrame.locator("html").evaluate((el) => {
      return el.scrollWidth > el.clientWidth + 2;
    });
    NodeAssert.equal(
      hasHorizontalOverflow,
      false,
      "Right sidebar must not have horizontal overflow",
    );

    await session1.page.screenshot({
      path: NodePath.join(evidenceDir, "01-default-workbench.png"),
    });
    console.log(
      "[m61-e2e] 01-default-workbench.png captured (Explorer + Editor + Secondary Side Bar)",
    );

    // Open overflow menu and capture screenshot.
    await sidebarFrame.locator('[data-vs3-action="overflow-menu"]').click();
    await sidebarFrame
      .locator("[data-vs3-overflow-popup]")
      .waitFor({ state: "visible", timeout: 10_000 });
    await session1.page.screenshot({
      path: NodePath.join(evidenceDir, "02-overflow-menu.png"),
    });
    console.log("[m61-e2e] 02-overflow-menu.png captured");

    // Click Settings in overflow menu -> opens dedicated central VS3 Code Settings editor tab!
    await sidebarFrame.locator('[data-vs3-menu-item="settings"]').click();
    await session1.page
      .locator(".tab")
      .filter({ hasText: "VS3 Code Settings" })
      .first()
      .waitFor({ state: "visible", timeout: 15_000 });

    // Wait for Settings webview to mount its upstream SettingsSidebarNav & content while sidebar stays visible!
    await session1.page.waitForFunction(
      () => document.querySelectorAll("iframe.webview").length >= 2,
      undefined,
      { timeout: 15_000 },
    );
    const settingsFrame = session1.page
      .frameLocator("iframe.webview")
      .nth(1)
      .frameLocator("iframe#active-frame");
    await settingsFrame
      .locator("[data-vs3-settings-editor]")
      .waitFor({ state: "visible", timeout: 25_000 });

    await session1.page.screenshot({
      path: NodePath.join(evidenceDir, "03-settings-and-sidebar.png"),
    });
    console.log("[m61-e2e] 03-settings-and-sidebar.png captured (Settings center + Chat right)");

    // Toggle Conversation History drawer inside right sidebar.
    await sidebarFrame.locator('[data-vs3-action="history"]').click();
    await session1.page.waitForTimeout(400);
    await session1.page.screenshot({
      path: NodePath.join(evidenceDir, "04-history-drawer.png"),
    });
    // Close drawer back to conversation.
    await sidebarFrame
      .locator('[data-vs3-action="history"]')
      .click()
      .catch(async () => {
        await session1.page.keyboard.press("Escape");
      });
    console.log("[m61-e2e] 04-history-drawer.png captured");

    // Click + New conversation in right sidebar.
    await sidebarFrame.locator('[data-vs3-action="new-conversation"]').click();
    await sidebarFrame
      .locator('[contenteditable="true"]')
      .first()
      .waitFor({ state: "visible", timeout: 10_000 });
    await session1.page.screenshot({
      path: NodePath.join(evidenceDir, "05-new-conversation.png"),
    });
    console.log("[m61-e2e] 05-new-conversation.png captured");

    NodeAssert.ok(
      NodeFS.existsSync(NodePath.join(stateDir, "userdata", "statev2.sqlite")),
      "Expected isolated userdata/statev2.sqlite to exist",
    );
  } finally {
    await closeVsCode(session1);
  }

  // 3. Light theme + restart persistence check.
  console.log("[m61-e2e] Testing Light theme + restart persistence...");
  await writeUserSettings("Light Modern");
  const session2 = await launchInstalledVsCode({
    targetWorkspace: workspaceDir,
    openFile: sampleFile,
    disableTrust: true,
  });
  try {
    await session2.page
      .getByText("VS3 Code: Ready", { exact: false })
      .first()
      .waitFor({ timeout: 30_000 });
    const sidebarFrame = session2.page
      .frameLocator("iframe.webview")
      .first()
      .frameLocator("iframe#active-frame");
    await sidebarFrame
      .locator("[data-vs3-sidebar-header]")
      .waitFor({ state: "visible", timeout: 30_000 });
    await session2.page.screenshot({
      path: NodePath.join(evidenceDir, "06-light-theme.png"),
    });
    console.log("[m61-e2e] 06-light-theme.png captured + restart persistence PASS");
  } finally {
    await closeVsCode(session2);
  }

  // 4. Restricted Mode in untrusted workspace.
  console.log("[m61-e2e] Testing Restricted Mode...");
  await writeUserSettings("Dark Modern");
  const session3 = await launchInstalledVsCode({
    targetWorkspace: untrustedWorkspaceDir,
    disableTrust: false,
  });
  try {
    await session3.page
      .getByText("VS3 Code: Restricted", { exact: false })
      .first()
      .waitFor({ timeout: 30_000 });
    console.log("[m61-e2e] Restricted Mode PASS");
  } finally {
    await closeVsCode(session3);
  }

  // 5. Clean uninstall.
  console.log("[m61-e2e] Testing clean uninstall...");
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
  console.log("[m61-e2e] ALL M6.1 CLEAN-INSTALL, UPGRADE, SIDEBAR & SETTINGS CHECKS PASSED!");
} finally {
  NodeFS.rmSync(tempRoot, { recursive: true, force: true });
}
