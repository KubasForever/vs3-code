import * as NodeAssert from "node:assert/strict";
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeModule from "node:module";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import * as NodeURL from "node:url";

const { chromium } = NodeModule.createRequire(
  new URL("../../../web/package.json", import.meta.url),
)("playwright");

const extensionDir = NodeURL.fileURLToPath(new URL("../../", import.meta.url));
const repoRoot = NodePath.resolve(extensionDir, "../..");
const previousVersion = process.env.VS3CODE_E2E_PREVIOUS_VERSION ?? "0.1.0-alpha.19";
const candidateVersion = process.env.VS3CODE_E2E_VERSION ?? "0.1.0-alpha.20";
const releaseVsix = (version) =>
  NodePath.resolve(repoRoot, "release", `vs3-code-${version}-darwin-arm64.vsix`);
const previousVsixPath = releaseVsix(previousVersion);
const previousExtensionDir = process.env.VS3CODE_E2E_PREVIOUS_EXTENSION_DIR;
const vsixPath = releaseVsix(candidateVersion);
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
const serverSettingsPath = NodePath.join(stateDir, "userdata", "settings.json");
const fixtureBinary = NodePath.join(tempRoot, "agy");
const fixtureAgent = NodePath.join(repoRoot, "apps/server/scripts/acp-mock-agent.ts");
const replayAgent = NodePath.join(repoRoot, "apps/server/scripts/dev-replay-agent.ts");
const testConversation = "Upgrade fixture conversation";
const showcasePrompt = "Run showcase tour for reasoning, tools, and math.";
const workflowTask = "Add unit tests and fix helper, max 3 model runs";
const cancelledWorkflowTask = "Second workflow to cancel cleanly";
const approvalPrompt = "Show the fixture write approval";
const quote = (arg) => "'" + arg.replaceAll("'", "'\\''") + "'";
const evidenceDir = NodePath.resolve(
  process.env.VS3CODE_EVIDENCE_DIR || NodePath.join(repoRoot, "release", "evidence", "m852"),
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
NodeFS.writeFileSync(NodePath.join(workspaceDir, ".gitignore"), "ignored.log\n");
NodeFS.writeFileSync(
  sampleFile,
  "export function greet(name: string): string {\n  return `Hello, ${name} from VS3 Code!`;\n}\n",
);
NodeChildProcess.execFileSync("git", ["-C", workspaceDir, "add", ".gitignore", "hello.ts"]);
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
        "window.dialogStyle": "custom",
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

const legacyGlobalStorageDir = NodePath.join(
  profileDir,
  "User",
  "globalStorage",
  "kubasforever.vs3-code",
);
NodeFS.mkdirSync(legacyGlobalStorageDir, { recursive: true });
NodeFS.writeFileSync(
  NodePath.join(legacyGlobalStorageDir, "orchestration-workflows.json"),
  JSON.stringify({
    version: 1,
    workflows: [
      {
        workflowId: "wf-legacy-cancelled-1",
        workspaceRoot: workspaceDir,
        environmentId: "local",
        originalTask: "Historical Alpha 15 cancelled task that must not leak",
        complexity: "complex",
        policy: "balanced",
        permissionPolicy: "write",
        budget: {
          maxAgentRuns: 6,
          maxSteps: 8,
          maxRetries: 1,
          maxParallelAgents: 2,
          maxDurationMs: 900000,
          quotaReservePercent: 10,
        },
        steps: [
          {
            id: "verify",
            title: "Run deterministic verification",
            role: "test_executor",
            kind: "deterministic",
            dependsOn: [],
            permissionScope: "read",
            requiredCapabilities: {},
            command: "git status --short",
            expectedOutputs: [],
            verificationCriteria: [],
            status: "cancelled",
            retryCount: 0,
          },
        ],
        status: "cancelled",
        createdAt: "2026-12-01T00:00:00.000Z",
        updatedAt: "2026-12-01T00:01:00.000Z",
        usedAgentRuns: 0,
        usedDeterministicOps: 0,
        usedRetries: 0,
      },
    ],
  }),
);

await NodeFSP.writeFile(
  fixtureBinary,
  [
    "#!/bin/sh",
    `if [ "$1" = "--version" ]; then printf '1.5.22\\n'; exit 0; fi`,
    `if [ "$1" != "acp" ]; then exit 1; fi`,
    `if [ "$2" = "--help" ]; then printf 'Fixture ACP support\\n'; exit 0; fi`,
    "export T3_ACP_AGENT_VERSION=1.5.22 T3_ACP_ANTIGRAVITY=1 T3_ACP_ANTIGRAVITY_THOUGHT_LEVEL=1",
    `exec ${quote(process.execPath)} ${quote(fixtureAgent)} "$@"`,
    "",
  ].join("\n"),
  { mode: 0o755 },
);
const replayInstance = {
  driver: "acpRegistry",
  displayName: "Replay fixture",
  enabled: true,
  config: { source: "local", commandPath: process.execPath, commandArgs: [replayAgent] },
};
await NodeFSP.writeFile(
  serverSettingsPath,
  JSON.stringify({
    defaultRuntimeMode: "approval-required",
    enableProviderUpdateChecks: false,
    backgroundActivity: { providerHealthRefreshInterval: 0 },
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
      !/^(ANTHROPIC_|CLAUDE_|CODEX_|OPENAI_|CURSOR_|GROK_|GEMINI_|GOOGLE_|CLOUDSDK_|AGY_|ANTIGRAVITY_|T3CODE_|VS3CODE_SERVER_)/.test(
        key,
      ),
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

function install(vsix) {
  return runVsCodeCli([
    "--user-data-dir",
    profileDir,
    "--extensions-dir",
    extensionsDir,
    "--install-extension",
    vsix,
    "--force",
  ]);
}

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
  page.on("console", (event) => {
    if (event.type() === "error" && !event.text().includes("AgentHostCustomizationMarketplace"))
      console.error("[renderer]", event.text().slice(0, 550));
  });
  page.on("pageerror", (error) => console.error("[workbench] ", error.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  page.setDefaultTimeout(12_000);
  return { child, browser, page };
}

async function closeVsCode(session) {
  await session.browser.close().catch(() => undefined);
  if (session.child.exitCode !== null || session.child.signalCode !== null) return;
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      session.child.kill("SIGKILL");
    }, 8_000);
    session.child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
    session.child.kill("SIGTERM");
  });
}

function managedProcesses(session) {
  const instance = JSON.parse(
    NodeFS.readFileSync(NodePath.join(stateDir, "vs3-server-instance.json"), "utf8"),
  );
  NodeAssert.equal(instance.stateDir, NodeFS.realpathSync(stateDir));
  const processes = {
    vscode: session.child.pid,
    extensionHost: instance.ownerExtensionHostPid,
    server: instance.pid,
    ...(instance.supervisorPid ? { supervisor: instance.supervisorPid } : {}),
  };
  for (const pid of Object.values(processes)) {
    NodeAssert.ok(Number.isInteger(pid) && pid > 0 && isProcessRunning(pid));
  }
  return processes;
}

function isProcessRunning(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error.code !== "ESRCH") throw error;
    return false;
  }
}

async function expectShowcaseRendering(frame) {
  const response = frame
    .locator('[data-message-role="assistant"]')
    .filter({ hasText: "This turn is a replay." });
  for (const selector of [
    "strong",
    "em",
    "code",
    "pre code",
    "pre code span[style]",
    "table",
    ".katex math:not([display])",
    "[data-vs3-display-math] math[display=block]",
  ]) {
    await response.locator(selector).first().waitFor({ timeout: 12_000 });
  }
}

function readRestartSnapshot() {
  const workflowFile = NodePath.join(legacyGlobalStorageDir, "orchestration-workflows.json");
  const workflows = JSON.parse(NodeFS.readFileSync(workflowFile, "utf8")).workflows.filter(
    (workflow) =>
      workflow.originalTask === workflowTask || workflow.originalTask === cancelledWorkflowTask,
  );
  const blocked = workflows.find((workflow) => workflow.originalTask === workflowTask);
  const cancelled = workflows.find((workflow) => workflow.originalTask === cancelledWorkflowTask);
  NodeAssert.equal(workflows.length, 2);
  NodeAssert.equal(blocked?.status, "blocked");
  NodeAssert.equal(cancelled?.status, "cancelled");
  NodeAssert.equal(blocked.threadId, cancelled.threadId);
  NodeAssert.ok(workflows.every((workflow) => workflow.usedAgentRuns === 0));

  const database = new NodeSqlite.DatabaseSync(
    NodePath.join(stateDir, "userdata", "statev2.sqlite"),
    { readOnly: true },
  );
  try {
    const threads = database
      .prepare(
        "SELECT thread_id, project_id, title, runtime_mode, default_provider FROM orchestration_v2_projection_threads WHERE title = ? OR thread_id = ? OR thread_id IN (SELECT thread_id FROM orchestration_v2_projection_messages WHERE role = 'user' AND json_extract(payload_json, '$.text') IN (?, ?)) ORDER BY thread_id",
      )
      .all(testConversation, blocked.threadId, showcasePrompt, approvalPrompt);
    NodeAssert.ok(threads.some((thread) => thread.thread_id === blocked.threadId));
    NodeAssert.ok(threads.some((thread) => thread.title === testConversation));
    const conversations = threads.map((thread) => {
      const byThread = (sql) => database.prepare(sql).all(thread.thread_id);
      const messages = byThread(
        "SELECT message_id, run_id, role, streaming, payload_json FROM orchestration_v2_projection_messages WHERE thread_id = ? ORDER BY created_at, rowid",
      ).map(({ payload_json, ...message }) => ({ ...message, payload: JSON.parse(payload_json) }));
      const runs = byThread(
        "SELECT * FROM orchestration_v2_projection_runs WHERE thread_id = ? ORDER BY ordinal",
      );
      const items = byThread(
        "SELECT * FROM orchestration_v2_projection_turn_items WHERE thread_id = ? ORDER BY ordinal",
      );
      const checkpoints = byThread(
        "SELECT * FROM orchestration_v2_projection_checkpoints WHERE thread_id = ? ORDER BY ordinal_within_scope",
      );
      if (messages.length > 0) {
        NodeAssert.ok(messages.some((message) => message.role === "user" && message.payload.text));
        NodeAssert.ok(
          messages.some((message) => message.role === "assistant" && message.payload.text),
        );
        NodeAssert.ok(messages.every((message) => message.streaming === 0));
        NodeAssert.ok(runs.some((run) => run.status === "completed"));
      }
      if (messages.some((message) => message.payload.text === showcasePrompt)) {
        NodeAssert.ok(
          items.some((item) => item.type === "file_change" && item.status === "completed"),
        );
        NodeAssert.ok(
          items.some((item) => item.type === "command_execution" && item.status === "completed"),
        );
      }
      return { thread, messages, runs, items, checkpoints };
    });
    for (const prompt of [testConversation, showcasePrompt, approvalPrompt]) {
      NodeAssert.ok(
        conversations.some((conversation) =>
          conversation.messages.some(
            (message) => message.role === "user" && message.payload.text === prompt,
          ),
        ),
        `Expected persisted conversation for ${prompt}`,
      );
    }
    return { workspace: NodeFS.realpathSync(workspaceDir), workflows, conversations };
  } finally {
    database.close();
  }
}

async function runCommandPalette(page, commandTitle, excludeTerms = []) {
  const quickInput = page
    .locator(".quick-input-widget input.input")
    .filter({ visible: true })
    .first();
  await page
    .locator(".part.statusbar")
    .click()
    .catch(() => undefined);
  await page.keyboard.press("F1");
  try {
    await quickInput.waitFor({ timeout: 3_000 });
  } catch {
    await page.keyboard.press("Meta+Shift+P");
    await quickInput.waitFor({ timeout: 10_000 });
  }
  await quickInput.fill(`>${commandTitle}`);
  let row = page.locator(".quick-input-list .monaco-list-row").filter({ hasText: commandTitle });
  for (const term of excludeTerms) {
    row = row.filter({ hasNotText: term });
  }
  await row.first().waitFor({ timeout: 10_000 });
  await row.first().click();
}

const screenshot = (page, name) =>
  page.screenshot({ path: NodePath.join(evidenceDir, name + ".png"), animations: "disabled" });

const sidebarIn = (page) =>
  page.frameLocator("iframe.webview").first().frameLocator("iframe#active-frame");
const composerIn = (sidebar) => sidebar.locator('[data-testid="composer-editor"]');
async function openSidebar(page) {
  await page.getByText("VS3 Code: Ready", { exact: false }).first().waitFor({ timeout: 35_000 });
  await page.bringToFront();
  const sidebar = sidebarIn(page);
  const header = sidebar.locator("[data-vs3-sidebar-header]");
  if (!(await header.isVisible())) {
    const tab = page
      .locator(".part.auxiliarybar")
      .getByRole("tab", { name: "VS3 Code", exact: true });
    if (await tab.isVisible()) await tab.click();
    else
      await runCommandPalette(page, "VS3 Code: Open Agent", ["Terminal", "Beside", "Editor Tab"]);
  }
  await header.waitFor({ timeout: 30_000 });
  return sidebar;
}
async function resizeSidebar(page, width) {
  const part = page.locator(".part.auxiliarybar").first();
  const rect = await part.boundingBox();
  NodeAssert.ok(rect);
  const sash = await page.locator(".monaco-sash.vertical").evaluateAll(
    (sashes, boundary) =>
      sashes
        .map((sash) => sash.getBoundingClientRect())
        .filter((box) => box.height > 100 && Math.abs(box.x + box.width / 2 - boundary) <= 6)
        .map(({ x, y, width, height }) => ({ x: x + width / 2, y: y + height / 2 })),
    rect.x,
  );
  NodeAssert.ok(sash.length, "native Secondary Side Bar sash");
  await page.mouse.move(sash[0].x, sash[0].y);
  await page.mouse.down();
  await page.mouse.move(sash[0].x + rect.width - width, sash[0].y, { steps: 6 });
  await page.mouse.up();
  const actual = await sidebarIn(page)
    .locator("html")
    .evaluate((html) => html.clientWidth);
  NodeAssert.ok(Math.abs(actual - width) <= 4, `Requested ${width}px, received ${actual}px`);
  return actual;
}
async function expectFileSetting(matches, label) {
  const deadline = Date.now() + 10_000;
  do {
    if (matches()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  } while (Date.now() < deadline);
  throw new Error(`The server did not persist ${label}`);
}
async function checkComposer(sidebar) {
  const box = await sidebar.locator("[data-chat-composer-overlay]").evaluate((element) => {
    const { top, bottom } = element.getBoundingClientRect();
    return { top, bottom, viewport: innerHeight };
  });
  NodeAssert.ok(box.top > 0 && Math.abs(box.viewport - box.bottom) <= 6, JSON.stringify(box));
  await composerIn(sidebar).waitFor({ state: "visible" });
}

async function checkPicker(page, sidebar) {
  const metrics = [];
  const failures = [];
  for (const height of [900, 590]) {
    await page.setViewportSize({ width: 1440, height });
    for (const width of [280, 300, 320, 400, 480, 600]) {
      try {
        await resizeSidebar(page, width);
        await checkComposer(sidebar);
        const trigger = sidebar.locator('[data-chat-provider-model-picker="true"]').first();
        await trigger.press("Enter");
        const popup = sidebar.locator("[data-vs3-model-picker]");
        await popup.waitFor();
        if (width === 400 && height === 900) {
          const m72Metrics = await trigger.evaluate((el) => {
            const rect = el.getBoundingClientRect();
            const label = el.querySelector('[data-chat-provider-model-picker-label="true"]');
            const fontSize = label ? Number.parseFloat(getComputedStyle(label).fontSize) : 0;
            return { height: rect.height, fontSize };
          });
          NodeAssert.ok(
            m72Metrics.height <= 28 && m72Metrics.fontSize > 0 && m72Metrics.fontSize <= 12.5,
            `Expected compact composer trigger (<=28px height, <=12.5px font), got ${JSON.stringify(m72Metrics)}`,
          );
          const quotaCount = await popup.locator("[data-model-quota-indicator]").count();
          NodeAssert.equal(
            quotaCount,
            0,
            "Expected zero quota indicators in VS3 Code model picker",
          );
          const effortHeaderSpans = await popup
            .locator("[data-model-picker-effort] .border-b > span")
            .count();
          NodeAssert.equal(
            effortHeaderSpans,
            1,
            "Expected Thinking Level header to omit redundant selected-model label",
          );
          const providerBtnWidth = await popup
            .locator("[data-model-picker-provider] button")
            .first()
            .evaluate((el) => el.getBoundingClientRect().width);
          NodeAssert.ok(
            providerBtnWidth >= 28,
            `Expected provider button width >= 28px, got ${providerBtnWidth}`,
          );
        }
        const bounds = await popup.evaluate((element) => {
          const { top, right, bottom, left, width, height } = element.getBoundingClientRect();
          const content = element.querySelector("[data-slot=popover-viewport]");
          return {
            top,
            right,
            bottom,
            left,
            width,
            height,
            viewportWidth: innerWidth,
            viewportHeight: innerHeight,
            clipped: content.scrollHeight - content.clientHeight,
          };
        });
        NodeAssert.ok(
          bounds.top >= -1 &&
            bounds.left >= -1 &&
            bounds.right <= bounds.viewportWidth + 1 &&
            bounds.bottom <= bounds.viewportHeight + 1 &&
            bounds.clipped <= 2,
          JSON.stringify(bounds),
        );
        const search = popup.getByRole("combobox");
        await search.waitFor();
        const replay = popup.getByRole("button", { name: /Replay fixture/ });
        await replay.click();
        await search.fill("Multi turn");
        await popup.getByRole("option", { name: /Multi turn/ }).waitFor();
        await search.press("Enter");
        await trigger.filter({ hasText: "Multi turn" }).waitFor();
        if (!(await popup.isVisible())) await trigger.press("Enter");
        await search.fill("");
        const antigravity = popup.getByRole("button", { name: /Antigravity/ });
        await antigravity.click();
        await search.fill("Gemini Test High");
        const result = popup.getByRole("option", { name: /Gemini Test High/ });
        await result.waitFor();
        if (width === 400 && height === 900) {
          const addFavorite = result.locator('button[aria-label="Add to favorites"]');
          await addFavorite.click();
          const removeFavorite = result.locator('button[aria-label="Remove from favorites"]');
          await removeFavorite.waitFor();
          await search.fill("");
          await popup.getByRole("button", { name: "Favorites", exact: true }).click();
          await result.waitFor();
          await removeFavorite.click();
          await search.fill("Gemini Test High");
        }
        await result.waitFor();
        if ((await result.getAttribute("data-highlighted")) === null)
          await search.press("ArrowDown");
        await result.and(popup.locator("[data-highlighted]")).waitFor();
        if (width === 400 && height === 900) await screenshot(page, "06-model-search");
        await search.press("Enter");
        const effort = popup.locator("[data-model-picker-effort]");
        await effort.locator("[data-effort-row]").first().waitFor();
        if (height === 900 && (width === 280 || width === 320 || width === 400 || width === 600)) {
          await screenshot(page, `picker-${width}px`);
        }
        const high = effort.locator('[data-effort-level="High"]');
        const low = effort.locator('[data-effort-level="Low"]');
        const unselected = (await high.getAttribute("aria-checked")) === "true" ? low : high;
        await unselected.click();
        if (!(await popup.isVisible())) await trigger.press("Enter");
        if (width === 400 && height === 900) await screenshot(page, "07-reasoning-effort");
        const permissions = popup.getByRole("button", { name: /^Permissions:/ });
        if (await permissions.count()) await permissions.waitFor({ state: "visible" });
        if ([300, 400, 600].includes(width) && height === 900) {
          await search.fill("");
          await screenshot(page, `model-picker-${width}px`);
        }
        await search.focus();
        await search.press("Escape");
        await popup.waitFor({ state: "hidden" });
        await trigger.and(sidebar.locator(":focus")).waitFor();
        await checkComposer(sidebar);
        metrics.push({ requestedWidth: width, requestedHeight: height, ...bounds });
        console.log(`[vs3-install] Picker passed at ${width}px, workbench height ${height}px`);
      } catch (error) {
        failures.push(new Error(`Picker failed at ${width}px × ${height}px`, { cause: error }));
        await screenshot(page, `picker-failure-${width}px-${height}px`);
        await page.keyboard.press("Escape");
      }
    }
  }
  await NodeFSP.writeFile(
    NodePath.join(evidenceDir, "picker-viewport-metrics.json"),
    JSON.stringify(metrics, null, 2),
  );
  if (failures.length) throw new AggregateError(failures, "Responsive picker checks");
}

async function selectModel(sidebar, name) {
  const picker = sidebar.locator('[data-chat-provider-model-picker="true"]').first();
  await picker.click();
  const search = sidebar.getByRole("combobox").last();
  await search.fill(name);
  await search.press("Enter");
  await picker.filter({ hasText: name }).waitFor();
  await picker.press("Escape");
}

async function verifyFreshInstall() {
  install(vsixPath);
  for (const [theme, file] of [
    ["Light Modern", "14-light-theme"],
    ["Dark Modern", "15-dark-theme"],
    ["Default High Contrast", "16-high-contrast"],
  ]) {
    await writeUserSettings(theme);
    const session = await launchInstalledVsCode({
      targetWorkspace: workspaceDir,
      disableTrust: true,
    });
    try {
      const sidebar = await openSidebar(session.page);
      await checkComposer(sidebar);
      const html = sidebar.locator("html");
      if (theme === "Default High Contrast") await sidebar.locator("html.vs3-hc").waitFor();
      const colors = await html.evaluate(() => {
        const style = getComputedStyle(document.body);
        return {
          sidebar: style.getPropertyValue("--vscode-sideBar-background").trim(),
          canvas: style.getPropertyValue("--background").trim(),
        };
      });
      NodeAssert.ok(colors.sidebar, "VS Code supplied a sidebar color");
      NodeAssert.equal(colors.canvas, colors.sidebar);
      await screenshot(session.page, file);
    } finally {
      await closeVsCode(session);
    }
  }
  const restricted = await launchInstalledVsCode({
    targetWorkspace: untrustedWorkspaceDir,
    disableTrust: false,
  });
  try {
    await restricted.page
      .getByText("VS3 Code: Restricted", { exact: false })
      .first()
      .waitFor({ timeout: 30_000 });
    await screenshot(restricted.page, "restricted-mode");
  } finally {
    await closeVsCode(restricted);
  }
  console.log(
    "[vs3-install] Fresh VSIX install, Light/Dark/High Contrast, and Restricted Mode passed",
  );
}

async function verifyInstalledHandoff(page, sidebar) {
  const title = "Native project-default thread";
  const database = new NodeSqlite.DatabaseSync(
    NodePath.join(stateDir, "userdata", "statev2.sqlite"),
    {
      readOnly: true,
    },
  );
  const thread = database
    .prepare("SELECT thread_id FROM orchestration_v2_projection_threads WHERE title = ?")
    .get(title);
  NodeAssert.ok(thread);
  const runs = database.prepare(
    "SELECT ordinal, status FROM orchestration_v2_projection_runs WHERE thread_id = ? ORDER BY ordinal",
  );
  const handoffs = database.prepare(
    "SELECT strategy FROM orchestration_v2_projection_context_handoffs WHERE thread_id = ?",
  );
  const targets = [
    ["Replay fixture", "Installed handoff starts with marker VS3-17."],
    ["Second replay fixture", "Continue this same thread with the second provider."],
    ["Replay fixture", "Resume with the first provider."],
  ];
  try {
    await page.keyboard.press("Escape");
    for (const [index, [provider, message]] of targets.entries()) {
      const picker = sidebar.locator('[data-chat-provider-model-picker="true"]').first();
      await picker.click();
      const popup = sidebar.locator("[data-vs3-model-picker]");
      await popup.getByRole("button", { name: provider, exact: true }).click();
      const search = popup.getByRole("combobox");
      await search.fill("Multi turn");
      await popup
        .getByRole("option", { name: /Multi turn/i })
        .filter({ has: sidebar.getByText(`, ${provider}`, { exact: true }) })
        .click();
      if (await popup.isVisible()) await search.press("Escape");
      const composer = composerIn(sidebar);
      await composer.fill(message);
      await composer.press("Enter");
      await expectFileSetting(
        () => runs.all(thread.thread_id)[index]?.status === "completed",
        `handoff replay turn ${index + 1}`,
      );
    }
    const transfers = handoffs.all(thread.thread_id);
    NodeAssert.equal(transfers.length, 2);
    NodeAssert.ok(transfers.some((handoff) => handoff.strategy === "full_thread_summary"));
    await screenshot(page, "bidirectional-handoff");
    console.log(
      "[vs3-install] Bidirectional Context Handoff completed three installed fixture turns",
    );
  } finally {
    database.close();
  }
}

async function verifyProjectSettings() {
  install(vsixPath);
  const secondWorkspace = NodePath.join(tempRoot, "second-project");
  await NodeFSP.mkdir(secondWorkspace);
  NodeChildProcess.execFileSync("git", ["init", "-q", secondWorkspace]);
  NodeChildProcess.execFileSync("git", [
    "-C",
    secondWorkspace,
    "-c",
    "user.name=VS3 Test",
    "-c",
    "user.email=fixture@example.invalid",
    "commit",
    "--allow-empty",
    "--no-gpg-sign",
    "-qm",
    "Second project fixture",
  ]);
  const workspaceFile = NodePath.join(tempRoot, "project-settings.code-workspace");
  await NodeFSP.writeFile(
    workspaceFile,
    JSON.stringify({ folders: [{ path: workspaceDir }, { path: secondWorkspace }] }),
  );
  const readSettings = () => JSON.parse(NodeFS.readFileSync(serverSettingsPath, "utf8"));
  const initial = readSettings();
  await NodeFSP.writeFile(
    serverSettingsPath,
    JSON.stringify({
      ...initial,
      providerInstances: {
        ...initial.providerInstances,
        replayFixture: replayInstance,
        ...(process.env.VS3CODE_E2E_HANDOFF === "1"
          ? { handoffFixture: { ...replayInstance, displayName: "Second replay fixture" } }
          : {}),
      },
      defaultModelSelection: { provider: "replayFixture", model: "multi-turn" },
    }),
  );
  const launch = (targetWorkspace) =>
    launchInstalledVsCode({ targetWorkspace, disableTrust: true });
  const register = async (target) => {
    const session = await launch(target);
    try {
      await openSidebar(session.page);
      await runCommandPalette(session.page, "VS3 Code: Register Current Workspace as Project");
      await session.page.getByText("VS3 Code:", { exact: false }).first().waitFor();
    } finally {
      await closeVsCode(session);
    }
  };
  await register(workspaceDir);
  await register(secondWorkspace);
  const settingsFor = async (page) => {
    await openSidebar(page);
    await runCommandPalette(page, "VS3 Code: Open Settings");
    const settings = page.frameLocator("iframe.webview").nth(1).frameLocator("iframe#active-frame");
    await settings.getByText("Threads", { exact: true }).first().click();
    return settings;
  };
  const selectScope = async (settings, name) => {
    await settings.getByRole("button", { name: /^Project scope:/ }).click();
    await settings.getByRole("menuitemradio", { name: new RegExp(name, "i") }).click();
  };
  const assertPermission = async (settings, label) => {
    await settings
      .getByRole("combobox", { name: "Default permissions" })
      .getByText(label, { exact: true })
      .waitFor();
  };
  const session = await launch(workspaceFile);
  let projectId;
  try {
    const settings = await settingsFor(session.page);
    await assertPermission(settings, "Supervised");
    await selectScope(settings, "clean-workspace");
    await assertPermission(settings, "Supervised");
    await settings.getByRole("combobox", { name: "Default permissions" }).click();
    await settings.getByRole("option", { name: /^Auto-accept edits/ }).click();
    await expectFileSetting(() => {
      const current = readSettings();
      const matches = Object.entries(current.projectSettingsOverrides ?? {}).filter(
        ([, override]) => override.defaultRuntimeMode === "auto-accept-edits",
      );
      projectId = matches.length === 1 ? matches[0][0] : undefined;
      return projectId !== undefined && current.defaultRuntimeMode === "approval-required";
    }, "a single scoped permissions override");
    await assertPermission(settings, "Auto-accept edits");
    await screenshot(session.page, "a-project-override");
    await selectScope(settings, "second-project");
    await assertPermission(settings, "Supervised");
    await screenshot(session.page, "a-other-project-inherits");
    const sidebar = sidebarIn(session.page);
    const draftProject = sidebar.locator("[data-draft-project-trigger]");
    for (const [name, permission] of [
      ["clean-workspace", "Auto-accept edits"],
      ["second-project", "Supervised"],
    ]) {
      await sidebar.locator('[data-vs3-action="new-conversation"]').click();
      if (!(await draftProject.innerText()).includes(name)) {
        await draftProject.click();
        await sidebar.getByRole("option", { name: new RegExp(name, "i") }).click();
      }
      await sidebar
        .getByRole("button", { name: `Permissions: ${permission}` })
        .first()
        .waitFor();
      console.log(`[vs3-install] Draft for ${name} used ${permission}`);
    }
    await screenshot(session.page, "a-project-default-in-composer");

    await runCommandPalette(session.page, "VS3 Code: Create Thread");
    const titleInput = session.page.locator(
      '.quick-input-widget input.input[placeholder="e.g., Investigate build failure"]',
    );
    await titleInput.fill("Native project-default thread");
    await titleInput.press("Enter");
    await sidebar.locator('[data-vs3-action="history"]').click();
    const nativeThreadSearch = sidebar.getByRole("combobox", { name: "Search threads" });
    await nativeThreadSearch.fill("Native project-default thread");
    await sidebar.getByRole("option", { name: /Native project-default thread/ }).click();
    const database = new NodeSqlite.DatabaseSync(
      NodePath.join(stateDir, "userdata", "statev2.sqlite"),
      {
        readOnly: true,
      },
    );
    try {
      const row = database
        .prepare(
          "SELECT project_id, runtime_mode, default_provider, payload_json FROM orchestration_v2_projection_threads WHERE title = ?",
        )
        .get("Native project-default thread");
      NodeAssert.equal(row?.project_id, projectId);
      NodeAssert.equal(row?.runtime_mode, "auto-accept-edits");
      NodeAssert.equal(row?.default_provider, "replayFixture");
      NodeAssert.equal(JSON.parse(row.payload_json).modelSelection.model, "multi-turn");
    } finally {
      database.close();
    }
    await screenshot(session.page, "native-thread-project-defaults");
    console.log(
      "[vs3-install] Native Create Thread used the configured Replay model and project permission default",
    );

    const composer = composerIn(sidebar);
    await composer.click();
    await session.page.keyboard.insertText("@hello");
    await sidebar
      .locator("[data-composer-item-id]")
      .filter({ hasText: /hello\.ts/ })
      .first()
      .waitFor();
    await screenshot(session.page, "workspace-file-mention");
    console.log(
      "[vs3-install] Composer file suggestions found an entry from the associated workspace",
    );
    if (process.env.VS3CODE_E2E_HANDOFF === "1") {
      await verifyInstalledHandoff(session.page, sidebar);
    }
  } finally {
    await closeVsCode(session);
  }
  const restart = await launch(workspaceFile);
  try {
    const settings = await settingsFor(restart.page);
    await selectScope(settings, "clean-workspace");
    await assertPermission(settings, "Auto-accept edits");
    const permissionRow = settings.locator('[data-slot="settings-row"]').filter({
      has: settings.getByRole("combobox", { name: "Default permissions" }),
    });
    const inherit = permissionRow.getByRole("button", { name: /reset permissions to default/i });
    await inherit.click();
    await expectFileSetting(
      () => readSettings().projectSettingsOverrides?.[projectId]?.defaultRuntimeMode === undefined,
      "removal of the scoped permissions override",
    );
    await assertPermission(settings, "Supervised");
    await screenshot(restart.page, "a-project-inheritance-restored");
  } finally {
    await closeVsCode(restart);
  }
  console.log("[vs3-install] Two-project Settings save, isolation, restart and inheritance passed");
}

if (process.env.VS3CODE_E2E_PROJECT_SETTINGS === "1") {
  try {
    await verifyProjectSettings();
  } finally {
    NodeFS.rmSync(tempRoot, { recursive: true, force: true });
  }
  process.exit(0);
}

if (process.env.VS3CODE_E2E_CLEAN === "1") {
  try {
    await verifyFreshInstall();
  } finally {
    NodeFS.rmSync(tempRoot, { recursive: true, force: true });
  }
  process.exit(0);
}

const verificationFailures = [];
try {
  // Start the previous installed extension, complete a free fixture turn and retain its data.
  if (previousExtensionDir) {
    const baseline = JSON.parse(
      NodeFS.readFileSync(NodePath.join(previousExtensionDir, "package.json"), "utf8"),
    );
    NodeAssert.equal(baseline.publisher, "kubasforever");
    NodeAssert.equal(baseline.name, "vs3-code");
    NodeAssert.equal(baseline.version, previousVersion);
    NodeFS.cpSync(
      previousExtensionDir,
      NodePath.join(extensionsDir, `kubasforever.vs3-code-${previousVersion}`),
      { recursive: true },
    );
    console.log("[vs3-install] Copied the installed baseline extension to the isolated profile");
  } else {
    console.log("[vs3-install] Installing the baseline VSIX in the isolated profile");
    install(previousVsixPath);
  }
  const originalSettings = JSON.parse(await NodeFSP.readFile(serverSettingsPath, "utf8"));
  await NodeFSP.writeFile(
    serverSettingsPath,
    JSON.stringify({
      ...originalSettings,
      providerInstances: { ...originalSettings.providerInstances, replayFixture: replayInstance },
      defaultModelSelection: { provider: "replayFixture", model: "multi-turn" },
    }),
  );
  const before = await launchInstalledVsCode({
    targetWorkspace: workspaceDir,
    openFile: sampleFile,
    disableTrust: true,
  });
  try {
    const sidebar = await openSidebar(before.page);
    console.log("[vs3-install] Baseline sidebar ready");
    await sidebar
      .locator('[data-chat-provider-model-picker="true"]')
      .first()
      .waitFor({ timeout: 32_000 });
    const composer = composerIn(sidebar);
    await selectModel(sidebar, "Multi turn");
    if (!(await composer.isVisible()))
      await sidebar.getByRole("button", { name: "Expand composer" }).click();
    await composer.fill(testConversation);
    await composer.press("Enter");
    await sidebar
      .getByText(/first fixture turn complete/i)
      .last()
      .waitFor({ timeout: 35_000 });
    await sidebar.locator('[data-chat-provider-model-picker="true"]').first().click();
    await sidebar.getByRole("combobox").last().waitFor();
    await screenshot(before.page, "baseline-upgrade-model-picker");
    await before.page.keyboard.press("Escape");
    await runCommandPalette(before.page, "VS3 Code: Open Settings");
    const previousSettings = before.page
      .frameLocator("iframe.webview")
      .nth(1)
      .frameLocator("iframe#active-frame");
    const oldPage = previousVersion === "0.1.0-alpha.5" ? "Appearance" : "Chat";
    await previousSettings.getByText(oldPage, { exact: true }).first().click();
    const renderMath = previousSettings.getByRole("switch", { name: "Render math", exact: true });
    await renderMath.waitFor();
    if ((await renderMath.getAttribute("aria-checked")) === "true") {
      await renderMath.click();
    } else {
      await renderMath.click();
      await renderMath.click();
    }
    NodeAssert.equal(await renderMath.getAttribute("aria-checked"), "false");
    await previousSettings.locator("body").evaluate(() => {
      const raw = localStorage.getItem("t3code:client-settings:v1");
      if (JSON.parse(raw ?? "{}").mathRenderingEnabled !== false) {
        throw new Error("The baseline did not persist the explicit math opt-out");
      }
    });
  } catch (error) {
    await screenshot(before.page, "alpha5-upgrade-fixture-failure").catch(() => undefined);
    throw error;
  } finally {
    await closeVsCode(before);
  }
  install(vsixPath);
  const installed = runVsCodeCli([
    "--user-data-dir",
    profileDir,
    "--extensions-dir",
    extensionsDir,
    "--list-extensions",
    "--show-versions",
  ]);
  NodeAssert.ok(installed.split(/\r?\n/).includes(`kubasforever.vs3-code@${candidateVersion}`));
  const savedSettings = JSON.parse(await NodeFSP.readFile(serverSettingsPath, "utf8"));
  await NodeFSP.writeFile(
    serverSettingsPath,
    JSON.stringify({
      ...savedSettings,
      providerInstances: {
        ...savedSettings.providerInstances,
        replayFixture: { ...replayInstance, enabled: false },
      },
    }),
  );
  // 2. Trusted launch with Explorer (left), hello.ts (center), VS3 Code Secondary Side Bar (right).
  console.log("[vs3-install] Launching the installed candidate in trusted workspace...");
  let beforeRestart;
  let previousProcesses;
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

    await sidebarFrame
      .locator("[data-vs3-sidebar-header]")
      .getByText(testConversation, { exact: true })
      .waitFor();
    await screenshot(session1.page, "02-completed-conversation");
    await sidebarFrame.locator('[data-vs3-action="overflow-menu"]').click();
    await sidebarFrame.getByRole("menuitem", { name: "Archive" }).waitFor();
    await screenshot(session1.page, "11-persisted-conversation-menu");
    await session1.page.keyboard.press("Escape");
    await sidebarFrame.locator('[data-vs3-action="new-conversation"]').click();
    await resizeSidebar(session1.page, 300);
    await checkComposer(sidebarFrame);
    const setup = await sidebarFrame.locator("[data-chat-provider-unavailable]").boundingBox();
    const attach = await sidebarFrame.locator("[data-composer-attach]").boundingBox();
    NodeAssert.ok(
      setup && attach && attach.x + attach.width <= setup.x,
      "setup must clear attachment",
    );
    await screenshot(session1.page, "08-zero-provider");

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
      "[vs3-install] 01-default-workbench.png captured (Explorer + Editor + Secondary Side Bar)",
    );

    // Open overflow menu and capture screenshot.
    await sidebarFrame.locator('[data-vs3-action="overflow-menu"]').click();
    await sidebarFrame
      .locator("[data-vs3-overflow-popup]")
      .waitFor({ state: "visible", timeout: 10_000 });
    NodeAssert.equal(
      await sidebarFrame
        .locator("[data-vs3-overflow-popup]")
        .getByRole("menuitem", { name: /^Split$/i })
        .count(),
      0,
      "Expected Split to be removed from VS3 Code conversation overflow menu",
    );
    await session1.page.screenshot({
      path: NodePath.join(evidenceDir, "02-overflow-menu.png"),
    });
    console.log("[vs3-install] 02-overflow-menu.png captured");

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
    console.log(
      "[vs3-install] 03-settings-and-sidebar.png captured (Settings center + Chat right)",
    );

    await settingsFrame.getByText("Chat", { exact: true }).first().click();
    const renderMath = settingsFrame.getByRole("switch", { name: "Render math", exact: true });
    await renderMath.waitFor();
    NodeAssert.equal(
      await renderMath.getAttribute("aria-checked"),
      "false",
      "preserved the explicit Alpha 19 math opt-out",
    );
    console.log("[vs3-install] Relocated Render math preference survived the upgrade");
    console.log(
      "[vs3-install] Settings session",
      await settingsFrame.locator("body").evaluate(() =>
        fetch("https://vs3.vscode.invalid/api/auth/session")
          .then((response) => response.json())
          .then(({ auth, permissions }) => ({ policy: auth.policy, permissions })),
      ),
    );
    await settingsFrame.getByText("Providers", { exact: true }).first().click();
    await settingsFrame.getByText("Add provider", { exact: false }).first().waitFor();
    NodeAssert.equal(
      await settingsFrame.getByText("Limited permissions", { exact: true }).count(),
      0,
    );
    await screenshot(session1.page, "09-provider-settings");
    const selectCodexBtn = settingsFrame.getByRole("button", { name: /^Select Codex$/i }).first();
    if (await selectCodexBtn.isVisible().catch(() => false)) {
      await selectCodexBtn.click();
      await new Promise((r) => setTimeout(r, 1_500));
      NodeAssert.equal(
        await settingsFrame
          .getByText(/This operation is unavailable in this VS3 Code panel/i)
          .count(),
        0,
        "Expected Codex Settings to have zero 'unavailable in this VS3 Code panel' errors",
      );
      NodeAssert.equal(
        await settingsFrame.getByRole("button", { name: /Retry setup status/i }).count(),
        0,
        "Expected Codex Runtime setup status to resolve without 'Retry setup status'",
      );
      NodeAssert.equal(
        await settingsFrame.getByText(/Checking Codex\./i).count(),
        0,
        "Expected Codex Runtime not to remain stuck in 'Checking Codex.'",
      );
      await screenshot(session1.page, "codex-settings");
    }
    // The pinned first-class driver is normally disabled until the owner enables it.
    await settingsFrame
      .getByRole("button", { name: /Add provider/i })
      .first()
      .click();
    const wizard = settingsFrame.getByRole("dialog", { name: "Add provider", exact: true });
    const antigravityChoice = wizard.getByText("Antigravity", { exact: true });
    if (!(await antigravityChoice.isVisible())) {
      await wizard.getByRole("button", { name: "Show more" }).click();
    }
    await antigravityChoice.click();
    await wizard.getByRole("button", { name: "Next", exact: true }).click();
    await wizard.getByLabel("Instance ID").fill("antigravityFixture");
    await wizard.getByRole("button", { name: "Next", exact: true }).click();
    await wizard.getByRole("textbox", { name: "Binary path", exact: true }).fill(fixtureBinary);
    await wizard.getByRole("button", { name: "Add instance", exact: true }).click();
    await expectFileSetting(() => {
      const fixture = JSON.parse(NodeFS.readFileSync(serverSettingsPath, "utf8")).providerInstances
        ?.antigravityFixture;
      return (
        fixture?.driver === "antigravity" &&
        fixture.enabled === true &&
        fixture.config?.binaryPath === fixtureBinary
      );
    }, "new Antigravity instance and binary path");
    await wizard.waitFor({ state: "hidden" });
    await settingsFrame.getByRole("button", { name: /Refresh provider status/i }).click();
    await settingsFrame
      .locator("[data-provider-detail]")
      .getByText(/^Authenticated(?: · .*)?$/)
      .first()
      .waitFor({ timeout: 35_000 });
    console.log(
      "[vs3-install] Persisted Antigravity instance became ready through the pinned ACP adapter",
    );
    await screenshot(session1.page, "10-antigravity");
    await screenshot(session1.page, "13-settings-and-sidebar");
    await settingsFrame.getByRole("switch", { name: "Enable Replay fixture", exact: true }).click();
    await expectFileSetting(
      () =>
        JSON.parse(NodeFS.readFileSync(serverSettingsPath, "utf8")).providerInstances?.replayFixture
          ?.enabled === true,
      "second provider enablement",
    );

    // M7: Open Provider Usage overview via native command and capture evidence
    await runCommandPalette(session1.page, "VS3 Code: Show Provider Usage");
    await session1.page
      .locator(".tab")
      .filter({ hasText: "VS3 Code Provider Usage" })
      .first()
      .waitFor({ state: "visible", timeout: 15_000 });
    await session1.page.waitForFunction(
      () => document.querySelectorAll("iframe.webview").length >= 3,
      undefined,
      { timeout: 15_000 },
    );
    const usageFrame = session1.page
      .frameLocator("iframe.webview")
      .nth(2)
      .frameLocator("iframe#active-frame");
    await usageFrame
      .locator("[data-vs3-usage-editor]")
      .waitFor({ state: "visible", timeout: 25_000 });
    await sidebarFrame.locator("[data-vs3-sidebar-header]").click();
    await new Promise((r) => setTimeout(r, 300));
    NodeAssert.equal(
      await usageFrame.locator("[data-vs3-usage-editor]").isVisible(),
      true,
      "Expected Provider Usage editor to stay visible after clicking in VS3 Code chat",
    );
    await screenshot(session1.page, "14-provider-usage");
    console.log("[vs3-install] 14-provider-usage.png captured (M7 Provider Usage overview)");
    await session1.page
      .locator(".tab")
      .filter({ hasText: "VS3 Code Provider Usage" })
      .first()
      .click();
    await session1.page.keyboard.press("Meta+w");

    await sidebarFrame.locator('[data-vs3-action="history"]').click();
    const historySearch = sidebarFrame.getByRole("combobox", { name: "Search threads" });
    await historySearch.waitFor();
    NodeAssert.equal(
      await sidebarFrame.locator('[data-sidebar="footer"]').count(),
      0,
      "Expected standalone sidebar footer to be removed from History/Search",
    );
    await screenshot(session1.page, "04-history-drawer");
    await historySearch.fill("first fixture turn complete");
    const matchingThread = sidebarFrame
      .getByRole("option", { name: new RegExp(testConversation, "i") })
      .filter({ hasText: /first fixture turn complete/i });
    await matchingThread.click();
    await historySearch.waitFor({ state: "hidden" });
    await sidebarFrame
      .getByText(/first fixture turn complete/i)
      .filter({ visible: true })
      .first()
      .waitFor();
    await screenshot(session1.page, "settings-and-active-chat");
    console.log(
      "[vs3-install] Message search in history reopened the conversation created before upgrade",
    );
    await sidebarFrame.locator('[data-vs3-action="search"]').click();
    const finder = sidebarFrame.locator("[data-thread-find-bar]");
    await finder
      .getByRole("searchbox", { name: "Find in thread" })
      .fill("first fixture turn complete");
    await finder
      .locator('span[aria-live="polite"]')
      .filter({ hasText: /^1\s*\/\s*1$/ })
      .waitFor();
    await screenshot(session1.page, "find-in-conversation");
    await finder.getByRole("button", { name: /close/i }).click();
    console.log("[vs3-install] In-thread search found the replay response");

    // Click + New conversation in right sidebar and verify restored draft BranchToolbar controls.
    await sidebarFrame.locator('[data-vs3-action="new-conversation"]').click();
    await sidebarFrame
      .getByText("What should we build?", { exact: false })
      .waitFor({ state: "visible", timeout: 10_000 });
    await sidebarFrame
      .locator('[contenteditable="true"]')
      .first()
      .waitFor({ state: "visible", timeout: 10_000 });
    await sidebarFrame
      .locator("[data-composer-context-control]")
      .filter({ visible: true })
      .first()
      .waitFor({ timeout: 10_000 });
    await session1.page.screenshot({
      path: NodePath.join(evidenceDir, "05-new-conversation.png"),
    });
    console.log(
      "[vs3-install] 05-new-conversation.png captured (with Current checkout + ref + permissions)",
    );

    try {
      await checkPicker(session1.page, sidebarFrame);
      console.log("[vs3-install] Picker passed 12 workbench width and height combinations");
    } catch (error) {
      verificationFailures.push(error);
    }

    // B10: Slash command menu listing
    try {
      const composer = sidebarFrame.locator('[contenteditable="true"]').first();
      await composer.click();
      await composer.fill("/");
      await sidebarFrame.getByText("/model", { exact: false }).first().waitFor({ timeout: 5_000 });
      await composer.fill("");
      console.log("[vs3-install] B10 slash command menu listed built-in commands");
    } catch (error) {
      verificationFailures.push(new Error("B10 slash command menu", { cause: error }));
    }

    // B09 (Task A): PNG attachment upload in installed draft + preview + remove
    try {
      const probePngPath = NodePath.join(tempRoot, "probe-attach.png");
      NodeFS.writeFileSync(
        probePngPath,
        Buffer.from(
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=",
          "base64",
        ),
      );
      await sidebarFrame.locator('input[type="file"]').first().setInputFiles(probePngPath);
      await sidebarFrame
        .locator('img[src^="data:"], img[src^="blob:"]')
        .first()
        .waitFor({ timeout: 10_000 });
      await new Promise((r) => setTimeout(r, 1_500));
      const uploadFailedCount = await sidebarFrame.getByText(/upload failed/i).count();
      NodeAssert.equal(
        uploadFailedCount,
        0,
        "Expected PNG attachment upload to succeed without 'upload failed'",
      );
      await screenshot(session1.page, "attachment-uploaded");
      const removeBtn = sidebarFrame.getByRole("button", { name: /Remove/i }).first();
      if (await removeBtn.isVisible().catch(() => false)) {
        await removeBtn.click();
        const confirmBtn = sidebarFrame.getByRole("button", { name: /^Confirm$/i }).first();
        if (await confirmBtn.isVisible().catch(() => false)) {
          await confirmBtn.click();
        }
      }
      console.log("[vs3-install] B09 installed PNG attachment upload & preview verified");
    } catch (error) {
      verificationFailures.push(new Error("B09 PNG attachment upload", { cause: error }));
    }
    try {
      await sidebarFrame
        .locator("[data-composer-context-control]")
        .filter({ visible: true })
        .first()
        .click();
      await sidebarFrame.getByText("New worktree", { exact: true }).last().click();
      await selectModel(sidebarFrame, "Write approval");
      await sidebarFrame.locator('[data-chat-provider-model-picker="true"]').first().press("Enter");
      await sidebarFrame
        .locator("[data-vs3-model-picker]")
        .getByRole("button", { name: /^Permissions:/ })
        .click();
      await sidebarFrame.getByRole("menuitemradio", { name: "Supervised", exact: true }).click();
      await session1.page.keyboard.press("Escape");
      const composer = composerIn(sidebarFrame);
      await composer.fill(approvalPrompt);
      await composer.press("Enter");
      await sidebarFrame.getByText(approvalPrompt, { exact: true }).waitFor();
      const approve = sidebarFrame.getByRole("button", { name: "Approve", exact: true }).first();
      await approve.waitFor({ timeout: 25_000 });
      await checkComposer(sidebarFrame);
      await screenshot(session1.page, "approval-pending");
      // Modify a file in the active worktree while approval is pending so the checkpoint records 1 changed file for native diff.
      const pendingWtRaw = NodeChildProcess.execFileSync(
        "git",
        ["-C", workspaceDir, "worktree", "list", "--porcelain"],
        { encoding: "utf8" },
      );
      const pendingRealWs = NodeFS.realpathSync(workspaceDir);
      const pendingWtMatch = pendingWtRaw
        .split(/\r?\n\r?\n/)
        .map((block) => block.match(/^worktree (.+)$/m)?.[1])
        .find((p) => p && NodeFS.realpathSync(p) !== pendingRealWs);
      if (pendingWtMatch) {
        NodeFS.writeFileSync(
          NodePath.join(NodePath.resolve(pendingWtMatch), "hello.ts"),
          "export function greet(): string {\n  return 'CHANGED_DURING_TURN';\n}\n",
          "utf8",
        );
      }
      await approve.click();
      await sidebarFrame
        .getByText("Created the requested probe file.", { exact: true })
        .last()
        .waitFor({ timeout: 25_000 });

      // Installed Checkpoint Rollback validation on isolated worktree of disposable workspaceDir.
      const worktreesRaw = NodeChildProcess.execFileSync(
        "git",
        ["-C", workspaceDir, "worktree", "list", "--porcelain"],
        { encoding: "utf8" },
      );
      const realWorkspaceDir = NodeFS.realpathSync(workspaceDir);
      const wtMatch = worktreesRaw
        .split(/\r?\n\r?\n/)
        .map((block) => block.match(/^worktree (.+)$/m)?.[1])
        .find((p) => p && NodeFS.realpathSync(p) !== realWorkspaceDir);
      NodeAssert.ok(wtMatch, `Expected an isolated worktree in:\n${worktreesRaw}`);
      const wtDir = NodePath.resolve(wtMatch);
      const wtHelloFile = NodePath.join(wtDir, "hello.ts");
      const originalHello = NodeFS.readFileSync(wtHelloFile, "utf8");
      const modifiedHello =
        "export function greet(): string {\n  return 'MODIFIED_FOR_ROLLBACK';\n}\n";
      NodeFS.writeFileSync(wtHelloFile, modifiedHello, "utf8");
      NodeChildProcess.execFileSync("git", ["-C", wtDir, "add", "hello.ts"]);
      NodeChildProcess.execFileSync("git", ["-C", wtDir, "commit", "-qm", "Post-checkpoint edit"]);

      // Open VS3 Code Checkpoints TreeView directly.
      await runCommandPalette(session1.page, "VS3 Code: Focus on Checkpoints View");
      const checkpointRow = session1.page
        .locator(".monaco-list-row")
        .filter({ hasText: /file\(s\)/ })
        .first();
      await checkpointRow.waitFor({ timeout: 20_000 });
      const triggerRestoreCheckpoint = async () => {
        await checkpointRow.hover();
        await checkpointRow.locator('[aria-label*="Restore Checkpoint"]').first().click();
      };

      // 1) Dirty editor buffer rejection (close root editors, open worktree hello.ts, and mark dirty).
      await sidebarFrame.locator('[data-vs3-action="new-conversation"]').click();
      const ctxBtn = sidebarFrame
        .locator("[data-composer-context-control]")
        .filter({ visible: true })
        .first();
      if (await ctxBtn.isVisible().catch(() => false)) {
        const ctxText = await ctxBtn.innerText().catch(() => "");
        if (!/Current checkout/i.test(ctxText)) {
          await ctxBtn.click();
          const checkoutOpt = sidebarFrame.getByText("Current checkout", { exact: true }).last();
          if (await checkoutOpt.isVisible().catch(() => false)) {
            await checkoutOpt.click();
          }
        }
      }
      await runCommandPalette(session1.page, "View: Close All Editors");
      runVsCodeCli(["--user-data-dir", profileDir, "--extensions-dir", extensionsDir, wtHelloFile]);
      await session1.page.locator(".tab").filter({ hasText: "hello.ts" }).first().waitFor();
      await session1.page.locator(".monaco-editor .view-lines").first().click();
      await session1.page.keyboard.type("// dirty-uncommitted\n");
      await session1.page.locator(".tab.dirty").first().waitFor({ timeout: 10_000 });
      await triggerRestoreCheckpoint();
      await session1.page
        .getByText(/unsaved editor file/i)
        .first()
        .waitFor({ timeout: 15_000 });
      NodeAssert.equal(NodeFS.readFileSync(wtHelloFile, "utf8"), modifiedHello);
      await runCommandPalette(session1.page, "File: Revert File");

      // 2) Untracked file collision protection.
      const untrackedCollisionPath = NodePath.join(wtDir, "untracked-collision.txt");
      NodeFS.writeFileSync(untrackedCollisionPath, "keep-untracked\n", "utf8");
      await triggerRestoreCheckpoint();
      await session1.page
        .getByText(/uncommitted or untracked change/i)
        .first()
        .waitFor({ timeout: 15_000 });
      NodeAssert.equal(NodeFS.readFileSync(untrackedCollisionPath, "utf8"), "keep-untracked\n");
      NodeFS.rmSync(untrackedCollisionPath, { force: true });

      // 3) Cancellation without mutation.
      await triggerRestoreCheckpoint();
      await session1.page
        .getByText(/Restore checkpoint/i)
        .first()
        .waitFor({ timeout: 15_000 });
      await session1.page.getByRole("button", { name: "Cancel", exact: true }).click();
      NodeAssert.equal(NodeFS.readFileSync(wtHelloFile, "utf8"), modifiedHello);

      // 4) Authorized rollback + gitignored preservation + exact restored file contents + root isolation.
      const ignoredPath = NodePath.join(wtDir, "ignored.log");
      NodeFS.writeFileSync(ignoredPath, "preserve-ignored-user-data\n", "utf8");
      await triggerRestoreCheckpoint();
      await session1.page.getByRole("button", { name: "Restore Checkpoint", exact: true }).click();
      for (
        let i = 0;
        i < 40 && NodeFS.readFileSync(wtHelloFile, "utf8") !== originalHello;
        i += 1
      ) {
        await new Promise((r) => setTimeout(r, 250));
      }
      NodeAssert.equal(NodeFS.readFileSync(wtHelloFile, "utf8"), originalHello);
      NodeAssert.equal(NodeFS.readFileSync(ignoredPath, "utf8"), "preserve-ignored-user-data\n");
      NodeAssert.equal(
        NodeFS.readFileSync(sampleFile, "utf8"),
        "export function greet(name: string): string {\n  return `Hello, ${name} from VS3 Code!`;\n}\n",
      );
      console.log("[vs3-install] Installed checkpoint rollback checks PASS");
      if (process.env.VS3CODE_E2E_NATIVE_DIFF === "1") {
        await checkpointRow.hover();
        await checkpointRow.locator('[aria-label*="Compare Checkpoint Changes"]').first().click();
        await session1.page
          .locator(".monaco-diff-editor")
          .filter({ visible: true })
          .first()
          .waitFor();
        await screenshot(session1.page, "native-diff-and-sidebar");
        console.log(
          "[vs3-install] Checkpoint comparison opened the native diff editor next to chat",
        );
      }
    } catch (error) {
      await screenshot(session1.page, "approval-timeout-debug").catch(() => undefined);
      console.error("[vs3-install] Installed approval/rollback error:", error);
      verificationFailures.push(new Error("Installed approval flow", { cause: error }));
    }

    // B07 + B08: Reasoning, tool timeline, and KaTeX math rendering via Showcase fixture
    try {
      await sidebarFrame.locator('[data-vs3-action="new-conversation"]').click();
      await sidebarFrame
        .locator('[contenteditable="true"]')
        .first()
        .waitFor({ state: "visible", timeout: 10_000 });
      const b07Ctx = sidebarFrame
        .locator("[data-composer-context-control]")
        .filter({ visible: true })
        .first();
      if (await b07Ctx.isVisible().catch(() => false)) {
        const ctxText = await b07Ctx.innerText().catch(() => "");
        if (!/Current checkout/i.test(ctxText)) {
          await b07Ctx.click();
          const checkoutOpt = sidebarFrame.getByText("Current checkout", { exact: true }).last();
          if (await checkoutOpt.isVisible().catch(() => false)) {
            await checkoutOpt.click();
          }
        }
      }
      await sidebarFrame.locator("body").evaluate(() => {
        const key = "t3code:client-settings:v1";
        const settings = JSON.parse(localStorage.getItem(key) ?? "{}");
        delete settings.mathRenderingEnabled;
        localStorage.setItem(key, JSON.stringify(settings));
        window.dispatchEvent(new StorageEvent("storage", { key }));
      });
      await selectModel(sidebarFrame, "Showcase");
      const composer = sidebarFrame.locator('[contenteditable="true"]').first();
      await composer.click();
      await composer.fill(showcasePrompt);
      await composer.press("Enter");
      const approve = sidebarFrame.getByRole("button", { name: "Approve", exact: true }).first();
      await approve.waitFor({ state: "visible", timeout: 20_000 });
      await approve.click();
      await sidebarFrame
        .getByText(/This turn is a replay/i)
        .first()
        .waitFor({ timeout: 25_000 });
      await sidebarFrame
        .getByText(/I added/i)
        .first()
        .waitFor({ timeout: 10_000 });
      await expectShowcaseRendering(sidebarFrame);
      await screenshot(session1.page, "showcase-reasoning-tools-math");
      console.log("[vs3-install] Showcase tools and default Markdown and KaTeX rendering passed");
    } catch (error) {
      await screenshot(session1.page, "showcase-rendering-failure").catch(() => undefined);
      console.error("[vs3-install] Showcase rendering check failed", error);
      verificationFailures.push(new Error("B07/B08 showcase flow", { cause: error }));
    }

    await runCommandPalette(session1.page, "View: Close All Editors");
    runVsCodeCli(["--user-data-dir", profileDir, "--extensions-dir", extensionsDir, sampleFile]);
    await session1.page
      .locator(".tab")
      .filter({ hasText: "hello.ts" })
      .first()
      .waitFor({ timeout: 10_000 });
    await session1.page.locator(".tab").filter({ hasText: "hello.ts" }).first().click();
    await runCommandPalette(session1.page, "VS3 Code: Add Current File to Context");
    await sidebarFrame.getByText("hello.ts", { exact: false }).first().waitFor();
    await screenshot(session1.page, "editor-context");

    // M8.4: Conversation-native Orchestrator UX, zero legacy leakage, collapsible plan, real timeline activity, and cancel/consecutive workflows
    try {
      NodeFS.writeFileSync(
        NodePath.join(workspaceDir, "math.test.mjs"),
        'import test from "node:test";\nimport assert from "node:assert/strict";\ntest("adds numbers", () => { assert.equal(1 + 2, 3); });\n',
      );
      NodeFS.writeFileSync(
        NodePath.join(workspaceDir, "package.json"),
        JSON.stringify({ name: "clean-workspace", scripts: { test: "node --test math.test.mjs" } }),
      );
      await sidebarFrame.locator('[data-vs3-action="orchestrator-mode"]').click();
      await sidebarFrame.locator("[data-vs3-mode-menu]").waitFor({ timeout: 10_000 });
      await sidebarFrame
        .locator("[data-vs3-mode-menu]")
        .getByRole("menuitem", { name: /Orchestrator · Balanced/i })
        .click();
      // Empty Orchestrator conversation must NOT show workflow cards or leak legacy cancelled workflows
      if (
        await sidebarFrame
          .locator("[data-vs3-orchestrator-panel]")
          .isVisible()
          .catch(() => false)
      ) {
        throw new Error("Empty Orchestrator thread leaked an orchestration panel.");
      }
      await screenshot(session1.page, "orchestrator-empty");

      const task1 = workflowTask;
      const composer = sidebarFrame.locator('[contenteditable="true"]').first();
      await composer.click();
      await composer.fill(task1);
      await composer.press("Enter");
      await sidebarFrame
        .locator("[data-vs3-orchestrator-panel]")
        .first()
        .waitFor({ timeout: 10_000 });
      await sidebarFrame.getByText(task1, { exact: true }).waitFor({ timeout: 10_000 });
      await screenshot(session1.page, "orchestrator-plan-expanded");

      // Test collapse & expand
      const planToggle = sidebarFrame.locator("[data-vs3-plan-toggle]").first();
      await planToggle.click();
      await screenshot(session1.page, "orchestrator-plan-collapsed");
      await planToggle.click();

      // Open details to verify budget editor, then assign Showcase and approve
      await sidebarFrame.locator("[data-vs3-orchestrator-panel] details summary").first().click();
      await sidebarFrame.locator("[data-vs3-budget-editor]").first().waitFor({ timeout: 10_000 });
      const assignButtons = sidebarFrame.locator("[data-vs3-assign-step]");
      const assignCount = await assignButtons.count();
      for (let i = 0; i < assignCount; i++) {
        await assignButtons.nth(i).click();
        await sidebarFrame
          .getByRole("menuitem", { name: /Showcase/i })
          .first()
          .click();
      }
      await sidebarFrame.getByRole("button", { name: /Approve & Run/i }).click();
      await sidebarFrame
        .getByText(/No provider has verified workspace restrictions/i)
        .first()
        .waitFor({ timeout: 10_000 });
      await screenshot(session1.page, "orchestrator-blocked");

      // Consecutive workflow in same thread -> cancel
      await composer.click();
      await composer.fill(cancelledWorkflowTask);
      await composer.press("Enter");
      await sidebarFrame
        .getByText(cancelledWorkflowTask, { exact: true })
        .waitFor({ timeout: 10_000 });
      await sidebarFrame
        .getByRole("button", { name: /Cancel/i })
        .first()
        .click();
      await sidebarFrame
        .getByText(/Execution plan cancelled/i)
        .first()
        .waitFor({ timeout: 10_000 });
      await screenshot(session1.page, "orchestrator-cancelled");
      const cancelledCard = sidebarFrame
        .locator("[data-vs3-workflow-card]")
        .filter({ hasText: /Cancelled/i });
      if (await cancelledCard.isVisible()) {
        await cancelledCard.getByRole("button", { name: "Dismiss execution plan summary" }).click();
      }
      await cancelledCard.waitFor({ state: "hidden", timeout: 10_000 });
      await sidebarFrame
        .getByText(/No provider has verified workspace restrictions/i)
        .first()
        .waitFor();

      // New thread in Orchestrator mode must start clean & workspace-native (no project onboarding)
      await sidebarFrame.locator('[data-vs3-action="new-conversation"]').first().click();
      await sidebarFrame
        .locator("[data-vs3-orchestrator-panel]")
        .waitFor({ state: "hidden", timeout: 10_000 });
      const bodyText = await sidebarFrame.locator("body").innerText();
      if (
        /Add a project to start|Choose a project above to start a thread|Unknown request tag: projects\.ensureScratch/i.test(
          bodyText,
        )
      ) {
        throw new Error(
          `Unexpected standalone project onboarding in VS3 Code: ${bodyText.slice(0, 300)}`,
        );
      }
      await screenshot(session1.page, "orchestrator-new-thread-clean");

      // Switch back to Single Agent
      await sidebarFrame.locator('[data-vs3-action="orchestrator-mode"]').click();
      await sidebarFrame
        .locator("[data-vs3-mode-menu]")
        .getByRole("menuitem", { name: /^Single Agent$/i })
        .click();
      console.log(
        "[vs3-install] M8.5.2 conversation-native Orchestrator blocks unverified execution",
      );
    } catch (error) {
      await screenshot(session1.page, "orchestrator-failed").catch(() => {});
      console.error("[vs3-install] Orchestrator flow failed", error);
      verificationFailures.push(
        new Error("M8.5.2 installed Orchestrator execution boundary", { cause: error }),
      );
      if (
        await sidebarFrame
          .locator("[data-vs3-orchestrator-panel]")
          .isVisible()
          .catch(() => false)
      ) {
        await sidebarFrame
          .locator('[data-vs3-action="orchestrator-mode"]')
          .click()
          .catch(() => undefined);
        await sidebarFrame
          .locator("[data-vs3-mode-menu]")
          .getByRole("menuitem", { name: /^Single Agent$/i })
          .click()
          .catch(() => undefined);
      }
    }

    NodeAssert.ok(
      NodeFS.existsSync(NodePath.join(stateDir, "userdata", "statev2.sqlite")),
      "Expected isolated userdata/statev2.sqlite to exist",
    );
    beforeRestart = readRestartSnapshot();
    previousProcesses = managedProcesses(session1);
    await NodeFSP.writeFile(
      NodePath.join(evidenceDir, "restart-before.json"),
      JSON.stringify({ processes: previousProcesses, history: beforeRestart }, null, 2),
    );
  } catch (error) {
    await screenshot(session1.page, "failure").catch(() => undefined);
    throw error;
  } finally {
    await closeVsCode(session1);
  }

  NodeAssert.ok(beforeRestart && previousProcesses);
  await expectFileSetting(
    () => Object.values(previousProcesses).every((pid) => !isProcessRunning(pid)),
    "VS Code, extension host, supervisor, and managed runtime stopped",
  );

  // 3. Light theme + restart persistence check.
  console.log("[vs3-install] Testing Light theme + restart persistence...");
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
    const afterRestart = readRestartSnapshot();
    NodeAssert.deepEqual(
      afterRestart,
      beforeRestart,
      "persisted conversation and workflow records",
    );
    const replacementProcesses = managedProcesses(session2);
    NodeAssert.notEqual(replacementProcesses.vscode, previousProcesses.vscode);
    NodeAssert.notEqual(replacementProcesses.server, previousProcesses.server);
    NodeAssert.notEqual(replacementProcesses.extensionHost, previousProcesses.extensionHost);
    await NodeFSP.writeFile(
      NodePath.join(evidenceDir, "restart-after.json"),
      JSON.stringify({ processes: replacementProcesses, history: afterRestart }, null, 2),
    );

    for (const [index, conversation] of afterRestart.conversations.entries()) {
      await sidebarFrame.locator('[data-vs3-action="history"]').first().click();
      const search = sidebarFrame.getByRole("combobox", { name: "Search threads" });
      await search.fill(conversation.thread.title);
      await sidebarFrame
        .getByRole("option", { name: conversation.thread.title, exact: false })
        .click();
      await search.waitFor({ state: "hidden" });
      for (const message of conversation.messages.filter((entry) => entry.role === "user")) {
        await sidebarFrame
          .getByText(message.payload.text.trim(), { exact: true })
          .first()
          .waitFor({ timeout: 10_000 });
      }
      if (conversation.messages.some((message) => message.payload.text === showcasePrompt)) {
        await expectShowcaseRendering(sidebarFrame);
      } else {
        const response = conversation.messages.findLast((entry) => entry.role === "assistant");
        NodeAssert.ok(response);
        await sidebarFrame
          .getByText(response.payload.text.trim(), { exact: true })
          .first()
          .waitFor({ timeout: 10_000 });
      }
      if (
        afterRestart.workflows.some(
          (workflow) => workflow.threadId === conversation.thread.thread_id,
        )
      ) {
        await sidebarFrame.getByText(workflowTask, { exact: true }).first().waitFor();
        await sidebarFrame
          .getByText(/Blocked/i)
          .first()
          .waitFor();
      }
      await screenshot(session2.page, `restored-conversation-${index + 1}`);
    }
    await runCommandPalette(session2.page, "VS3 Code: Open Settings");
    const settings = session2.page
      .frameLocator("iframe.webview")
      .nth(1)
      .frameLocator("iframe#active-frame");
    await settings.getByText("Providers", { exact: true }).first().click();
    await settings
      .getByRole("switch", { name: "Enable Antigravity" })
      .filter({ visible: true })
      .waitFor();
    await expectFileSetting(() => {
      const fixture = JSON.parse(NodeFS.readFileSync(serverSettingsPath, "utf8")).providerInstances
        ?.antigravityFixture;
      return fixture?.enabled === true && fixture.config?.binaryPath === fixtureBinary;
    }, "Antigravity configuration after restart");
    console.log("[vs3-install] Light theme and provider settings restart persistence passed");
  } finally {
    await closeVsCode(session2);
  }

  // 4. Restricted Mode in untrusted workspace.
  console.log("[vs3-install] Testing Restricted Mode...");
  await writeUserSettings("Dark Modern");

  const legacyGlobalStorageDir = NodePath.join(
    profileDir,
    "User",
    "globalStorage",
    "kubasforever.vs3-code",
  );
  NodeFS.mkdirSync(legacyGlobalStorageDir, { recursive: true });
  NodeFS.writeFileSync(
    NodePath.join(legacyGlobalStorageDir, "orchestration-workflows.json"),
    JSON.stringify({
      version: 1,
      workflows: [
        {
          workflowId: "wf-legacy-cancelled-1",
          workspaceRoot: workspaceDir,
          environmentId: "local",
          originalTask: "Historical Alpha 15 cancelled task that must not leak",
          complexity: "complex",
          policy: "balanced",
          permissionPolicy: "write",
          budget: {
            maxAgentRuns: 6,
            maxSteps: 8,
            maxRetries: 1,
            maxParallelAgents: 2,
            maxDurationMs: 900000,
            quotaReservePercent: 10,
          },
          steps: [
            {
              id: "verify",
              title: "Run deterministic verification",
              role: "test_executor",
              kind: "deterministic",
              dependsOn: [],
              permissionScope: "read",
              requiredCapabilities: {},
              command: "git status --short",
              expectedOutputs: [],
              verificationCriteria: [],
              status: "cancelled",
              retryCount: 0,
            },
          ],
          status: "cancelled",
          createdAt: "2026-12-01T00:00:00.000Z",
          updatedAt: "2026-12-01T00:01:00.000Z",
          usedAgentRuns: 0,
          usedDeterministicOps: 0,
          usedRetries: 0,
        },
      ],
    }),
  );
  const session3 = await launchInstalledVsCode({
    targetWorkspace: untrustedWorkspaceDir,
    disableTrust: false,
  });
  try {
    await session3.page
      .getByText("VS3 Code: Restricted", { exact: false })
      .first()
      .waitFor({ timeout: 30_000 });
    console.log("[vs3-install] Restricted Mode PASS");
  } finally {
    await closeVsCode(session3);
  }

  // 5. Clean uninstall.
  console.log("[vs3-install] Testing clean uninstall...");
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
  if (verificationFailures.length) throw new AggregateError(verificationFailures);
  console.log(
    "[vs3-install] Installed upgrade, responsive picker, approvals, and Settings checks passed",
  );
} finally {
  NodeFS.rmSync(tempRoot, { recursive: true, force: true });
}
