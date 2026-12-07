import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodeModule from "node:module";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const { chromium } = NodeModule.createRequire(
  new URL("../../../web/package.json", import.meta.url),
)("playwright");
const extension = NodeURL.fileURLToPath(new URL("../../", import.meta.url));
const root = NodePath.resolve(extension, "../..");
const executable =
  process.env.VS3CODE_VSCODE_EXECUTABLE ||
  "/Applications/Visual Studio Code.app/Contents/MacOS/Code";
const restricted = process.env.VS3CODE_E2E_MODE === "restricted";
const temporary = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "vs3-m3-"));
const workspace = NodePath.join(temporary, "M3 Replay Fixture");
const profile = NodePath.join(temporary, "profile");
const state = NodePath.join(temporary, "state");
const done = NodePath.join(temporary, "workbench.done");
const reload = NodePath.join(temporary, "workbench.reload");
const m4ContextMarker = NodePath.join(temporary, "workbench.m4context");
const pinnedMarker = NodePath.join(temporary, "workbench.pinned");
const results = NodePath.join(temporary, "results.json");
const evidence = NodePath.resolve(process.env.VS3CODE_EVIDENCE_DIR || temporary);

await Promise.all([
  NodeFSP.mkdir(workspace),
  NodeFSP.mkdir(NodePath.join(profile, "User"), { recursive: true }),
  NodeFSP.mkdir(NodePath.join(state, "userdata"), { recursive: true }),
  NodeFSP.mkdir(evidence, { recursive: true }),
]);
NodeChildProcess.execFileSync("git", ["init", "-q", workspace]);
NodeChildProcess.execFileSync("git", [
  "-C",
  workspace,
  "-c",
  "user.name=Replay fixture",
  "-c",
  "user.email=fixture@example.invalid",
  "commit",
  "--allow-empty",
  "-qm",
  "Baseline",
]);
await NodeFSP.writeFile(
  NodePath.join(profile, "User", "settings.json"),
  JSON.stringify({
    "security.workspace.trust.startupPrompt": "never",
    "workbench.colorTheme": "Dark Modern",
    "workbench.startupEditor": "none",
    "workbench.secondarySideBar.defaultVisibility": "hidden",
    "update.mode": "none",
    "telemetry.telemetryLevel": "off",
    "workbench.enableExperiments": false,
  }),
);
// These are the only unconfigured instances enabled by default by this server revision.
await NodeFSP.writeFile(
  NodePath.join(state, "userdata", "settings.json"),
  JSON.stringify({
    defaultRuntimeMode: "approval-required",
    providerInstances: {
      codex: { driver: "codex", enabled: false },
      claudeAgent: { driver: "claudeAgent", enabled: false },
    },
  }),
);
const env = Object.fromEntries(
  Object.entries(process.env).filter(
    ([key]) =>
      key !== "ELECTRON_RUN_AS_NODE" &&
      !/^(ANTHROPIC_|CLAUDE_|CODEX_|OPENAI_|CURSOR_|GROK_|T3CODE_)/.test(key),
  ),
);
const child = NodeChildProcess.spawn(
  executable,
  [
    workspace,
    "--user-data-dir",
    profile,
    "--extensions-dir",
    NodePath.join(temporary, "extensions"),
    "--disable-extensions",
    "--disable-telemetry",
    "--skip-welcome",
    "--skip-release-notes",
    ...(restricted ? [] : ["--disable-workspace-trust"]),
    "--remote-debugging-address=127.0.0.1",
    "--remote-debugging-port=0",
    `--extensionDevelopmentPath=${extension}`,
    `--extensionTestsPath=${NodePath.join(extension, "dist", "test", "extension-host-suite.cjs")}`,
  ],
  {
    env: {
      ...env,
      CODEX_HOME: NodePath.join(temporary, "codex-home"),
      CLAUDE_CONFIG_DIR: NodePath.join(temporary, "claude-home"),
      VS3CODE_E2E_RESULTS_FILE: results,
      VS3CODE_E2E_WEBVIEW_DONE: done,
      VS3CODE_E2E_WEBVIEW_RELOAD: reload,
      ...(process.env.VS3CODE_E2E_FULL === "1"
        ? {
            VS3CODE_E2E_M4_CONTEXT: m4ContextMarker,
            VS3CODE_E2E_WEBVIEW_PINNED: pinnedMarker,
          }
        : {}),
      VS3CODE_NODE_PATH: process.execPath,
      VS3CODE_STATE_DIR: state,
      VS3CODE_SERVER_ENTRY_PATH: NodePath.join(root, "apps/server/dist/bin.mjs"),
      VS3CODE_REPLAY_AGENT_PATH: NodePath.join(root, "apps/server/scripts/dev-replay-agent.ts"),
    },
    stdio: ["ignore", "inherit", "pipe"],
  },
);
const exited = new Promise((resolve) => child.once("exit", resolve));
async function waitForSuiteResult() {
  const events = NodeFSP.watch(temporary, { signal: AbortSignal.timeout(30_000) });
  await NodeFSP.writeFile(done, "success");
  try {
    const existing = await NodeFSP.readFile(results, "utf8").catch(() => "");
    if (existing) {
      const result = JSON.parse(existing);
      if (result.agentPanelDenied === true || result.passed === true) return existing;
    }
    for await (const event of events) {
      if (event.filename !== "results.json") continue;
      const contents = await NodeFSP.readFile(results, "utf8").catch(() => "");
      if (!contents) continue;
      const result = JSON.parse(contents);
      if (result.passed !== true && result.agentPanelDenied !== true) {
        throw new Error("Extension Host reported a workbench test failure");
      }
      return contents;
    }
  } finally {
    await events.return();
  }
  throw new Error("Extension Host left no workbench test result");
}

let page;
try {
  const debuggerUrl = await new Promise((resolve, reject) => {
    let startupLog = "";
    let connected = false;
    const timeout = setTimeout(
      () => reject(new Error("VS Code did not start its test debugger")),
      20_000,
    );
    child.once("error", reject);
    child.once("exit", () => reject(new Error("VS Code exited before debugger startup")));
    child.stderr.on("data", (chunk) => {
      process.stderr.write(chunk);
      if (connected) return;
      startupLog += chunk.toString();
      const url = startupLog.match(/DevTools listening on (ws:\/\/127\.0\.0\.1:[^\s]+)/)?.[1];
      if (url) {
        connected = true;
        clearTimeout(timeout);
        resolve(url);
      }
    });
  });
  const browser = await chromium.connectOverCDP(debuggerUrl);
  const context = browser.contexts()[0];
  page =
    context.pages().find((candidate) => candidate.url().includes("workbench")) ??
    (await context.waitForEvent("page", { timeout: 20_000 }));
  await page.waitForURL(/workbench\.html/);
  page.on("pageerror", (error) => console.error("Workbench renderer", error.message));

  if (restricted) {
    await page.getByText("Workspace is in Restricted Mode", { exact: false }).first().waitFor();
    if (await page.locator("iframe.webview").count()) {
      throw new Error("Restricted Mode opened a VS3 Code webview");
    }
    await page.screenshot({ path: NodePath.join(evidence, "restricted-mode.png") });
  } else {
    const panel = page.frameLocator("iframe.webview").frameLocator("iframe#active-frame");
    const composer = panel.locator('[contenteditable="true"]').first();
    const picker = panel.locator('[data-chat-provider-model-picker="true"]').first();
    await composer.waitFor({ timeout: 90_000 });
    await picker.filter({ hasText: /multi.turn/i }).waitFor({ timeout: 20_000 });
    if (!/multi.turn/i.test(await picker.innerText())) {
      throw new Error("Replay model was unavailable. No prompt was sent.");
    }
    await page.screenshot({ path: NodePath.join(evidence, "conversation-before.png") });
    await picker.focus();
    await picker.press("Enter");
    await panel.getByRole("dialog").first().waitFor();
    await page.screenshot({
      path: NodePath.join(evidence, "model-picker.png"),
      animations: "disabled",
    });
    await page.keyboard.press("Escape");
    const text = "VS3 Code workbench second turn";
    await composer.fill(text);
    await composer.press("Enter");
    await panel.getByText(text, { exact: true }).last().waitFor();
    await panel
      .getByText(/second fixture turn complete/i)
      .last()
      .waitFor();
    await page.screenshot({ path: NodePath.join(evidence, "conversation-completed.png") });

    const previousDocument = await panel.locator("html").elementHandle();
    const previousFrame = await previousDocument.ownerFrame();
    const detached = page.waitForEvent("framedetached", {
      predicate: (frame) => frame === previousFrame,
      timeout: 20_000,
    });
    await NodeFSP.writeFile(reload, "reload");
    await detached;
    await panel
      .getByText(/second fixture turn complete/i)
      .last()
      .waitFor();
    await page.screenshot({ path: NodePath.join(evidence, "conversation-restored.png") });
    await page.emulateMedia({ colorScheme: "dark" });
    await panel.locator("html.dark").waitFor();
    await page.screenshot({ path: NodePath.join(evidence, "conversation-dark.png") });

    if (process.env.VS3CODE_E2E_FULL === "1") {
      // M3.1: High-contrast theme usability & capture
      await page.emulateMedia({ forcedColors: "active", colorScheme: "dark" });
      await composer.waitFor();
      await page.screenshot({
        path: NodePath.join(evidence, "high-contrast.png"),
        animations: "disabled",
      });
      await page.emulateMedia({ forcedColors: "none", colorScheme: "dark" });

      // M3.1: Narrow editor-group responsive layout
      await page.setViewportSize({ width: 900, height: 700 });
      await composer.waitFor();
      await page.screenshot({
        path: NodePath.join(evidence, "narrow-editor.png"),
        animations: "disabled",
      });
      await page.setViewportSize({ width: 1440, height: 900 });
    }

    if (process.env.VS3CODE_E2E_FULL === "1" || process.env.VS3CODE_E2E_NEW_THREAD === "1") {
      // Scenario C: Supervised Approval (Accept)
      const newThread = panel.getByRole("button", { name: /^New thread/i }).first();
      await newThread.click();
      await composer.waitFor();
      await picker.focus();
      await picker.press("Enter");
      const modelSearch = panel.getByRole("combobox").last();
      await modelSearch.fill("Write approval");
      await modelSearch.press("Enter");
      await panel
        .getByRole("dialog")
        .waitFor({ state: "detached", timeout: 10_000 })
        .catch(() => undefined);
      await picker.filter({ hasText: /Write approval/ }).waitFor();

      // Switch permissions to Supervised via the draft/composer permissions trigger
      const permButton = panel
        .getByRole("button", { name: /Permissions: Full access|Full access/i })
        .first();
      if (await permButton.isVisible().catch(() => false)) {
        await permButton.click();
        const supervisedRadio = panel.getByRole("menuitemradio", { name: "Supervised" }).first();
        await supervisedRadio.waitFor({ timeout: 10_000 });
        await supervisedRadio.click();
        await panel.getByText("Supervised", { exact: true }).first().waitFor({ timeout: 10_000 });
      }

      await composer.fill("Show the write approval");
      await composer.press("Enter");
      await panel.getByText("Show the write approval", { exact: true }).last().waitFor();
      const approveBtn = panel.getByRole("button", { name: "Approve", exact: true }).first();
      await approveBtn.waitFor({ timeout: 25_000 });
      await page.screenshot({
        path: NodePath.join(evidence, "approval-pending.png"),
        animations: "disabled",
      });
      await approveBtn.click();
      await panel.getByText("Created the requested probe file.", { exact: true }).last().waitFor({
        timeout: 25_000,
      });
      await page.screenshot({
        path: NodePath.join(evidence, "approval-completed.png"),
        animations: "disabled",
      });

      // M3.1: Supervised Approval Rejection (Decline) & duplicate-response protection
      if (process.env.VS3CODE_E2E_FULL === "1") {
        await newThread.click();
        await composer.waitFor();
        await picker.focus();
        await picker.press("Enter");
        const modelSearchReject = panel.getByRole("combobox").last();
        await modelSearchReject.fill("Write approval");
        await modelSearchReject.press("Enter");
        await panel
          .getByRole("dialog")
          .waitFor({ state: "detached", timeout: 10_000 })
          .catch(() => undefined);
        await picker.filter({ hasText: /Write approval/ }).waitFor();
        const permButtonReject = panel
          .getByRole("button", { name: /Permissions: Full access|Full access/i })
          .first();
        if (await permButtonReject.isVisible().catch(() => false)) {
          await permButtonReject.click();
          const supervisedRadioReject = panel
            .getByRole("menuitemradio", { name: "Supervised" })
            .first();
          await supervisedRadioReject.waitFor({ timeout: 10_000 });
          await supervisedRadioReject.click();
          await panel.getByText("Supervised", { exact: true }).first().waitFor({ timeout: 10_000 });
        }
        await composer.fill("Decline the write approval");
        await composer.press("Enter");
        await panel.getByText("Decline the write approval", { exact: true }).last().waitFor();
        const declineBtn = panel.getByRole("button", { name: "Decline", exact: true }).first();
        await declineBtn.waitFor({ timeout: 25_000 });
        await declineBtn.click();
        await declineBtn.waitFor({ state: "detached", timeout: 15_000 });
        await page.screenshot({
          path: NodePath.join(evidence, "approval-rejected.png"),
          animations: "disabled",
        });
      }
    }

    if (process.env.VS3CODE_E2E_FULL === "1") {
      // Scenario C2: Cancellation via Stop button on Long stream
      const newThread = panel.getByRole("button", { name: /^New thread/i }).first();
      await newThread.click();
      await composer.waitFor();
      await picker.focus();
      await picker.press("Enter");
      const modelSearch = panel.getByRole("combobox").last();
      await modelSearch.fill("Long stream");
      await modelSearch.press("Enter");
      await picker.filter({ hasText: /Long stream/ }).waitFor();
      await composer.fill("Stream until stopped");
      await composer.press("Enter");
      const stopBtn = panel.getByRole("button", { name: /^Stop/i }).first();
      await stopBtn.waitFor({ timeout: 20_000 });
      await stopBtn.click();
      await stopBtn.waitFor({ state: "detached", timeout: 15_000 });

      // Scenario E: Malicious Markdown XSS sanitization in live webview
      await newThread.click();
      await composer.waitFor();
      await picker.focus();
      await picker.press("Enter");
      const modelSearchXss = panel.getByRole("combobox").last();
      await modelSearchXss.fill("Multi turn");
      await modelSearchXss.press("Enter");
      await picker.filter({ hasText: /Multi turn/ }).waitFor();
      const xssPrompt =
        '<script>window.__vs3xss=1</script> <img src=x onerror="window.__vs3xss=2"> [xss](javascript:alert(1))';
      await composer.fill(xssPrompt);
      await composer.press("Enter");
      await panel.getByText("first fixture turn complete", { exact: false }).last().waitFor({
        timeout: 20_000,
      });
      const unsafeLinks = await panel.locator('a[href^="javascript:"]').count();
      if (unsafeLinks > 0) {
        throw new Error(`Unsafe javascript: link rendered in webview (${unsafeLinks})`);
      }
      const xssGlobal = await panel.locator("body").evaluate(() => window.__vs3xss ?? null);
      if (xssGlobal !== null) {
        throw new Error(`XSS payload executed in webview: ${String(xssGlobal)}`);
      }

      // M4 Scenario A: Native Editor Selection -> Composer Context Attachment (never auto-sent)
      await NodeFSP.writeFile(m4ContextMarker, "context");
      await panel
        .getByText(/m4-demo\.ts/, { exact: false })
        .first()
        .waitFor({ timeout: 20_000 });
      await page.screenshot({
        path: NodePath.join(evidence, "m4-editor-context.png"),
        animations: "disabled",
      });

      // Scenario B: Pinned beside panel
      await NodeFSP.writeFile(pinnedMarker, "pinned");
      await page.waitForFunction(
        () => document.querySelectorAll("iframe.webview").length >= 2,
        null,
        {
          timeout: 20_000,
        },
      );
      await page.screenshot({
        path: NodePath.join(evidence, "pinned-beside.png"),
        animations: "disabled",
      });
    }
  }
  const result = await waitForSuiteResult();
  console.log(result);
  await browser.close();
  if (child.exitCode === null) child.kill("SIGTERM");
  await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 5_000))]);
  if (child.exitCode === null) child.kill("SIGKILL");
} catch (error) {
  if (page && !page.isClosed()) {
    await page
      .screenshot({ path: NodePath.join(temporary, "failed-workbench.png") })
      .catch(() => undefined);
  }
  child.kill("SIGTERM");
  console.error(`Workbench evidence: ${temporary}`);
  throw error;
}
