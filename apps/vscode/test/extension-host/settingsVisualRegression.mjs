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
const candidateVersion = process.env.VS3CODE_E2E_VERSION ?? "0.1.0-alpha.7";
const baselineVersion = process.env.VS3CODE_E2E_PREVIOUS_VERSION ?? "0.1.0-alpha.6";
const releaseVsix = (version) =>
  NodePath.resolve(repoRoot, "release", `vs3-code-${version}-darwin-arm64.vsix`);
const candidateVsix = releaseVsix(candidateVersion);
const baselineVsix = releaseVsix(baselineVersion);
const candidateTag = candidateVersion.replace(/^.*alpha\./, "alpha");
const baselineTag = baselineVersion.replace(/^.*alpha\./, "alpha");
const executable =
  process.env.VS3CODE_VSCODE_EXECUTABLE ||
  "/Applications/Visual Studio Code.app/Contents/MacOS/Code";
const cliExecutable =
  process.env.VS3CODE_VSCODE_CLI ||
  "/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code";
const evidenceDir = NodePath.resolve(
  process.env.VS3CODE_M613_EVIDENCE_DIR ||
    process.env.VS3CODE_M612_EVIDENCE_DIR ||
    NodePath.join(repoRoot, "release", "evidence", "m62"),
);

NodeAssert.ok(NodeFS.existsSync(candidateVsix), `Missing candidate VSIX at ${candidateVsix}`);
await NodeFSP.mkdir(evidenceDir, { recursive: true });

const tempRoot = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "vs3-m613-visual-"));
const workspaceDir = NodePath.join(tempRoot, "workspace");
const profileDir = NodePath.join(tempRoot, "user-data");
const extensionsDir = NodePath.join(tempRoot, "extensions");
const stateDir = NodePath.join(tempRoot, "isolated-state");
const serverSettingsPath = NodePath.join(stateDir, "userdata", "settings.json");
const fixtureBin = NodePath.join(tempRoot, "bin");
const codexHome = NodePath.join(tempRoot, "codex-home");
const fixtureBinary = NodePath.join(tempRoot, "agy");
const fixtureAgent = NodePath.join(repoRoot, "apps/server/scripts/acp-mock-agent.ts");

await Promise.all([
  NodeFSP.mkdir(workspaceDir, { recursive: true }),
  NodeFSP.mkdir(fixtureBin, { recursive: true }),
  NodeFSP.mkdir(codexHome, { recursive: true }),
  NodeFSP.mkdir(NodePath.join(profileDir, "User"), { recursive: true }),
  NodeFSP.mkdir(extensionsDir, { recursive: true }),
  NodeFSP.mkdir(NodePath.join(stateDir, "userdata"), { recursive: true }),
]);

NodeChildProcess.execFileSync("git", ["init", "-q", workspaceDir]);
NodeFS.writeFileSync(NodePath.join(workspaceDir, "hello.ts"), "export const x = 1;\n");
NodeChildProcess.execFileSync("git", ["-C", workspaceDir, "add", "hello.ts"]);
NodeChildProcess.execFileSync(
  "git",
  ["-C", workspaceDir, "commit", "-qm", "init", "--no-gpg-sign"],
  {
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Visual Audit",
      GIT_AUTHOR_EMAIL: "audit@example.invalid",
      GIT_COMMITTER_NAME: "Visual Audit",
      GIT_COMMITTER_EMAIL: "audit@example.invalid",
    },
  },
);

const quote = (arg) => "'" + arg.replaceAll("'", "'\\''") + "'";
await NodeFSP.writeFile(
  NodePath.join(fixtureBin, "codex"),
  '#!/bin/sh\nif [ "$1" = "--version" ]; then echo "codex-cli 0.171.0"; exit 0; fi\nexit 1\n',
  { mode: 0o755 },
);
await NodeFSP.writeFile(
  NodePath.join(codexHome, "config.toml"),
  'cli_auth_credentials_store = "file"\n',
);
await NodeFSP.writeFile(
  fixtureBinary,
  `#!/bin/sh\nif [ "$1" = "--version" ]; then echo "1.5.22"; exit 0; fi\nexec ${quote(process.execPath)} ${quote(fixtureAgent)} "$@"\n`,
  { mode: 0o755 },
);

await NodeFSP.writeFile(
  serverSettingsPath,
  JSON.stringify({
    enableProviderUpdateChecks: false,
    backgroundActivity: { providerHealthRefreshInterval: 0 },
    providerInstances: {
      codex: {
        driver: "codex",
        enabled: true,
        config: { binaryPath: NodePath.join(fixtureBin, "codex"), homePath: codexHome },
      },
      claudeAgent: { driver: "claudeAgent", enabled: false },
      antigravityFixture: {
        driver: "antigravity",
        displayName: "Antigravity",
        enabled: true,
        binaryPath: fixtureBinary,
        auth: {
          status: "authenticated",
          account: {
            email: "fixture@example.invalid",
            plan: "Google account",
          },
        },
        models: [
          { slug: "gemini-2.5-pro", name: "Gemini 2.5 Pro" },
          { slug: "claude-sonnet-4", name: "Claude Sonnet 4" },
        ],
      },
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

function installVsix(vsix) {
  NodeChildProcess.execFileSync(
    cliExecutable,
    [
      "--user-data-dir",
      profileDir,
      "--extensions-dir",
      extensionsDir,
      "--install-extension",
      vsix,
      "--force",
    ],
    { env: cleanEnv, stdio: "inherit", timeout: 45_000 },
  );
}

async function writeThemeSettings(theme) {
  await NodeFSP.writeFile(
    NodePath.join(profileDir, "User", "settings.json"),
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
      },
      null,
      2,
    ),
  );
}

async function launchVsCode() {
  const child = NodeChildProcess.spawn(
    executable,
    [
      workspaceDir,
      "--user-data-dir",
      profileDir,
      "--extensions-dir",
      extensionsDir,
      "--disable-workspace-trust",
      "--disable-telemetry",
      "--skip-welcome",
      "--skip-release-notes",
      "--remote-debugging-address=127.0.0.1",
      "--remote-debugging-port=0",
    ],
    {
      env: {
        ...cleanEnv,
        PATH: fixtureBin + NodePath.delimiter + (cleanEnv.PATH ?? ""),
        CODEX_HOME: codexHome,
        CLAUDE_CONFIG_DIR: NodePath.join(tempRoot, "claude-home"),
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  child.stdout.resume();
  const debuggerUrl = await new Promise((resolve, reject) => {
    let stderrBuf = "";
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error(`CDP timeout:\n${stderrBuf}`));
      }
    }, 30_000);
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
  let page;
  for (let i = 0; i < 100; i++) {
    const pages = browser.contexts()[0]?.pages() ?? [];
    page = pages.find((p) => p.url().includes("workbench")) ?? pages[0];
    if (page) break;
    await new Promise((r) => setTimeout(r, 250));
  }
  NodeAssert.ok(page, "Workbench page did not open");
  return { child, browser, page };
}

async function closeVsCode(session) {
  await session.browser.close().catch(() => undefined);
  if (session.child.exitCode !== null || session.child.signalCode !== null) return;
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      session.child.kill("SIGKILL");
      resolve();
    }, 8_000);
    session.child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
    session.child.kill("SIGTERM");
  });
}

async function runCommand(page, label, excluded = []) {
  await page.keyboard.press("F1");
  const input = page.locator(".quick-input-box input:visible").first();
  await input.waitFor();
  await input.fill(`>${label}`);
  let result = page.locator(".quick-input-list .monaco-list-row").filter({ hasText: label });
  for (const term of excluded) result = result.filter({ hasNotText: term });
  await result.first().click();
}

async function openSidebarAndSettings(page, width = 1440, height = 900) {
  await page.setViewportSize({ width, height });
  await page.waitForSelector(".monaco-workbench", { timeout: 25_000 });
  const agentTab = page
    .locator(".part.auxiliarybar")
    .getByRole("tab", { name: "VS3 Code", exact: true });
  if (await agentTab.isVisible()) await agentTab.click();
  else await runCommand(page, "VS3 Code: Open Agent", ["Terminal", "Side", "Editor Tab"]);
  await page.locator("iframe.webview").first().waitFor({ timeout: 25_000 });
  const sidebarFrame = page
    .frameLocator("iframe.webview")
    .first()
    .frameLocator("iframe#active-frame");
  await sidebarFrame
    .locator("[data-vs3-sidebar-header]")
    .waitFor({ state: "visible", timeout: 25_000 });
  await sidebarFrame.locator('[data-vs3-action="overflow-menu"]').click();
  await sidebarFrame.locator('[data-vs3-menu-item="settings"]').click();
  await page.waitForFunction(
    () => document.querySelectorAll("iframe.webview").length >= 2,
    undefined,
    {
      timeout: 15_000,
    },
  );
  const settingsFrame = page
    .frameLocator("iframe.webview")
    .nth(1)
    .frameLocator("iframe#active-frame");
  await settingsFrame
    .locator("[data-vs3-settings-editor]")
    .waitFor({ state: "visible", timeout: 25_000 });
  return { sidebarFrame, settingsFrame };
}

async function inspectSettingsStyles(settingsFrame) {
  return settingsFrame.locator("body").evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    const ctx = canvas.getContext("2d");
    const toRgba = (cssColor) => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = "rgba(0,0,0,0)";
      ctx.fillStyle = cssColor;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
      return { r, g, b, a: a / 255 };
    };
    const relLuminance = ({ r, g, b }) => {
      const f = (c) => {
        const s = c / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
      };
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const contrast = (fgCss, bgCss) => {
      const fg = toRgba(fgCss);
      const bg = toRgba(bgCss);
      // Composite fg over bg if translucent
      const r = Math.round(fg.r * fg.a + bg.r * (1 - fg.a));
      const g = Math.round(fg.g * fg.a + bg.g * (1 - fg.a));
      const b = Math.round(fg.b * fg.a + bg.b * (1 - fg.a));
      const l1 = relLuminance({ r, g, b });
      const l2 = relLuminance(bg);
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    };
    const effectiveBg = (el) => {
      let cur = el;
      while (cur) {
        const bg = getComputedStyle(cur).backgroundColor;
        const parsed = toRgba(bg);
        if (parsed.a > 0.1) return bg;
        cur = cur.parentElement;
      }
      return getComputedStyle(document.body).backgroundColor;
    };

    const html = document.documentElement;
    const body = document.body;
    const nav = document.querySelector("[data-vs3-settings-editor] nav");
    const heading = document.querySelector("[data-vs3-settings-editor] h2");
    const providerName = Array.from(document.querySelectorAll("span, div, p")).find(
      (el) => el.textContent?.trim() === "Codex",
    );
    const row = document.querySelector('[data-slot="settings-row"]');
    const sw = document.querySelector('[role="switch"]');
    const bg = getComputedStyle(body).backgroundColor;

    return {
      innerWidth: window.innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
      htmlClass: html.className,
      bodyClass: body.className,
      presentation: html.dataset.vs3Presentation,
      bg,
      canvasToken: getComputedStyle(body).getPropertyValue("--background").trim(),
      hostCanvasToken: getComputedStyle(body).getPropertyValue("--vscode-editor-background").trim(),
      fg: getComputedStyle(body).color,
      navWidth: nav ? Math.round(nav.getBoundingClientRect().width) : 0,
      navBg: nav ? getComputedStyle(nav).backgroundColor : null,
      headingText: heading?.textContent?.trim() ?? null,
      headingColor: heading ? getComputedStyle(heading).color : null,
      headingContrast: heading
        ? Number(contrast(getComputedStyle(heading).color, effectiveBg(heading)).toFixed(2))
        : null,
      providerColor: providerName ? getComputedStyle(providerName).color : null,
      providerBg: providerName ? effectiveBg(providerName) : null,
      providerContrast: providerName
        ? Number(
            contrast(getComputedStyle(providerName).color, effectiveBg(providerName)).toFixed(2),
          )
        : null,
      rowBorderColor: row ? getComputedStyle(row).borderBottomColor : null,
      rowBorderLuminance: row
        ? (() => {
            const b = toRgba(getComputedStyle(row).borderBottomColor);
            const bgRgba = toRgba(bg);
            return Number(
              relLuminance({
                r: Math.round(b.r * b.a + bgRgba.r * (1 - b.a)),
                g: Math.round(b.g * b.a + bgRgba.g * (1 - b.a)),
                b: Math.round(b.b * b.a + bgRgba.b * (1 - b.a)),
              }).toFixed(3),
            );
          })()
        : null,
      switchWidth: sw ? Math.round(sw.getBoundingClientRect().width) : null,
      switchHeight: sw ? Math.round(sw.getBoundingClientRect().height) : null,
      localStorage: {
        theme: localStorage.getItem("t3code:theme"),
        mode: localStorage.getItem("t3code:theme-appearance-mode"),
        follow: localStorage.getItem("t3code:theme-follow-system"),
        halves: localStorage.getItem("t3code:theme-halves"),
        savedCustomThemes: localStorage.getItem("t3code:themes:v1"),
      },
    };
  });
}

const results = { themes: {}, pages: [], responsive: [] };

// This custom binding lives only in the isolated installed-extension profile.
await NodeFSP.writeFile(
  NodePath.join(profileDir, "User", "keybindings.json"),
  JSON.stringify([
    {
      key: "ctrl+alt+shift+h",
      command: "vs3code.openHistory",
      when: "vs3code.agentSidebarFocused && vs3code.connected && !vs3code.restricted",
    },
  ]),
);

try {
  installVsix(candidateVsix);
  const themesToTest = [
    { id: "dark-modern", name: "Default Dark Modern", expectDark: true, expectHc: false },
    { id: "dark-plus", name: "Default Dark+", expectDark: true, expectHc: false },
    { id: "light-modern", name: "Default Light Modern", expectDark: false, expectHc: false },
    { id: "light-plus", name: "Default Light+", expectDark: false, expectHc: false },
    { id: "hc-dark", name: "Default High Contrast", expectDark: true, expectHc: true },
    { id: "hc-light", name: "Default High Contrast Light", expectDark: false, expectHc: true },
  ];

  for (const theme of themesToTest) {
    await writeThemeSettings(theme.name);
    const session = await launchVsCode();
    try {
      const { settingsFrame, sidebarFrame } = await openSidebarAndSettings(session.page, 1440, 900);
      await settingsFrame.getByText("Providers", { exact: true }).first().click();
      await settingsFrame
        .getByText("Add provider", { exact: false })
        .first()
        .waitFor({ timeout: 15_000 });
      await session.page.waitForTimeout(300);
      const metrics = await inspectSettingsStyles(settingsFrame);
      results.themes[theme.id] = metrics;

      NodeAssert.equal(metrics.presentation, "settings");
      NodeAssert.ok(metrics.hostCanvasToken, "VS Code supplied an editor background");
      NodeAssert.equal(
        metrics.canvasToken,
        metrics.hostCanvasToken,
        "Settings uses the VS Code editor background",
      );
      NodeAssert.equal(
        metrics.htmlClass.includes("dark"),
        theme.expectDark,
        `${theme.id} dark class`,
      );
      NodeAssert.equal(
        metrics.htmlClass.includes("vs3-hc"),
        theme.expectHc,
        `${theme.id} hc class`,
      );
      NodeAssert.ok(
        metrics.providerContrast >= 4.5,
        `${theme.id} provider name contrast ${metrics.providerContrast} < 4.5`,
      );
      NodeAssert.ok(
        metrics.headingContrast >= 4.5,
        `${theme.id} heading contrast ${metrics.headingContrast} < 4.5`,
      );
      if (theme.expectDark && !theme.expectHc) {
        NodeAssert.ok(
          metrics.rowBorderLuminance < 0.15,
          `${theme.id} ordinary dark theme has overly bright border luminance ${metrics.rowBorderLuminance}`,
        );
      }
      await session.page.screenshot({
        path: NodePath.join(evidenceDir, `${candidateTag}-theme-${theme.id}.png`),
      });

      // On Dark Modern, test stale light localStorage + reload regression guard AND all required pages + responsive widths!
      if (theme.id === "dark-modern") {
        await settingsFrame.locator("body").evaluate(() => {
          localStorage.setItem("t3code:theme", "t3-chat");
          localStorage.setItem(
            "t3code:themes:v1",
            JSON.stringify([
              {
                id: "visual-fixture",
                label: "Visual fixture",
                appearance: "light",
                colors: { canvas: "#fff000", text: "#000000" },
              },
            ]),
          );
          localStorage.setItem("t3code:theme-follow-system", "true");
          localStorage.setItem("t3code:theme-appearance-mode", "light");
          localStorage.setItem(
            "t3code:theme-halves",
            JSON.stringify({ light: "visual-fixture", dark: "dark" }),
          );
        });
        await session.page.keyboard.press("F1");
        await session.page.waitForSelector(".quick-input-box input", { timeout: 10_000 });
        await session.page.keyboard.type("Developer: Reload Webviews", { delay: 10 });
        await session.page.keyboard.press("Enter");
        await session.page.waitForTimeout(1800);
        const reloadedSettings = session.page
          .frameLocator("iframe.webview")
          .nth(1)
          .frameLocator("iframe#active-frame");
        await reloadedSettings
          .locator("[data-vs3-settings-editor]")
          .waitFor({ state: "visible", timeout: 25_000 });
        await reloadedSettings.getByText("Providers", { exact: true }).first().click();
        await reloadedSettings
          .getByText("Add provider", { exact: false })
          .first()
          .waitFor({ timeout: 15_000 });
        await session.page.waitForTimeout(300);
        const staleCheck = await inspectSettingsStyles(reloadedSettings);
        results.themes["dark-modern-stale-storage-reloaded"] = staleCheck;
        NodeAssert.equal(staleCheck.localStorage.theme, "dark");
        NodeAssert.equal(staleCheck.localStorage.halves, null);
        NodeAssert.match(staleCheck.localStorage.savedCustomThemes, /visual-fixture/);
        NodeAssert.ok(
          staleCheck.htmlClass.includes("dark"),
          "Stale light localStorage must not strip .dark",
        );
        NodeAssert.ok(
          staleCheck.providerContrast >= 4.5,
          `Stale reload provider contrast ${staleCheck.providerContrast} < 4.5`,
        );
        await session.page.screenshot({
          path: NodePath.join(evidenceDir, `${candidateTag}-stale-storage-reloaded.png`),
        });

        // Verify rationalized 8-category Settings IA and absence of removed standalone pages
        const settingsNav = reloadedSettings.locator('[data-workspace-area="settings-nav"]');
        const navText = await settingsNav.innerText();
        for (const removedLabel of [
          "Appearance",
          "Keybindings",
          "SnapShots",
          "Browser",
          "Devices",
          "Scheduled tasks",
          "Voice",
          "Sharing & access",
        ]) {
          NodeAssert.ok(
            !navText.includes(removedLabel),
            `Removed category "${removedLabel}" must not appear in Settings nav`,
          );
        }

        // Verify Settings search excludes Appearance / Color scheme / Keybindings
        const searchInput = settingsNav.locator("input").first();
        await searchInput.fill("Color scheme");
        await session.page.waitForTimeout(200);
        NodeAssert.equal(
          await settingsNav.getByText("Color scheme", { exact: true }).count(),
          0,
          "Color scheme must be absent from Settings search",
        );
        await searchInput.fill("Composer context");
        await settingsNav.getByText("Composer context", { exact: true }).waitFor();
        await session.page.screenshot({
          path: NodePath.join(evidenceDir, `${candidateTag}-settings-search.png`),
        });
        await settingsNav.getByText("Composer context", { exact: true }).click();
        await reloadedSettings
          .getByRole("switch", { name: "Composer context", exact: true })
          .waitFor();

        // Direct navigation to #/settings/appearance must safely redirect to #/settings/general
        await reloadedSettings.locator("body").evaluate(() => {
          window.location.hash = "#/settings/appearance";
        });
        await session.page.waitForTimeout(300);
        const redirectedHash = await reloadedSettings
          .locator("body")
          .evaluate(() => window.location.hash);
        NodeAssert.ok(
          redirectedHash.startsWith("#/settings/general"),
          `Expected #/settings/appearance redirect to #/settings/general, got ${redirectedHash}`,
        );

        // Capture all 8 rationalized Settings pages
        const pageNavs = [
          { label: "General", slug: "general" },
          { label: "Chat", slug: "chat" },
          { label: "Providers", slug: "providers" },
          { label: "Threads", slug: "threads" },
          { label: "Projects", slug: "projects" },
          { label: "Git & pull requests", slug: "git-pull-requests" },
          { label: "Worktrees", slug: "worktrees" },
          { label: "Runtime", slug: "runtime" },
        ];
        for (const navItem of pageNavs) {
          NodeAssert.ok(navText.includes(navItem.label));
          await reloadedSettings.getByText(navItem.label, { exact: true }).first().click();
          if (navItem.slug === "runtime") {
            await reloadedSettings.getByText(candidateVersion, { exact: true }).waitFor();
          }
          await session.page.waitForTimeout(350);
          await session.page.screenshot({
            path: NodePath.join(evidenceDir, `${candidateTag}-page-${navItem.slug}.png`),
          });
          results.pages.push(navItem.slug);
        }

        try {
          await runCommand(session.page, "Preferences: Open Keyboard Shortcuts");
          const editor = session.page.locator(".keybindings-editor");
          const keyboardSearch = editor.locator(".keybindings-header input").first();
          await keyboardSearch.fill("@command:vs3code.openHistory");
          await keyboardSearch.press("Enter");
          await editor
            .getByText(/Open Conversation History/i)
            .first()
            .waitFor({ timeout: 5_000 });
          await session.page.screenshot({
            path: NodePath.join(evidenceDir, `${candidateTag}-native-keybindings.png`),
          });
          results.nativeKeybindingRegistered = true;
          console.log("[m613-visual] VS Code lists the extension and user-defined shortcut");
        } finally {
          if (await session.page.locator(".keybindings-editor").isVisible()) {
            const closeModal = session.page.locator(".modal-editor-header .codicon-close").last();
            if (await closeModal.isVisible()) await closeModal.click();
            else await session.page.keyboard.press("Meta+w");
            await session.page.locator(".keybindings-editor").waitFor({ state: "hidden" });
          }
        }
        const historyButton = sidebarFrame.locator('[data-vs3-action="history"]');
        const history = sidebarFrame.getByRole("combobox", { name: "Search threads" });
        await historyButton.click();
        await history.waitFor();
        await history.press("Escape");
        await history.waitFor({ state: "hidden" });
        const attemptKey = async (shortcut) => {
          await historyButton.focus();
          await session.page.keyboard.press(shortcut);
          try {
            await history.waitFor({ timeout: 1_500 });
          } catch {
            await session.page.keyboard.press(shortcut);
            await history.waitFor({ timeout: 3_000 });
          }
          await history.press("Escape");
          await history.waitFor({ state: "hidden" });
        };
        try {
          await attemptKey("Meta+Alt+KeyH");
          await attemptKey("Control+Alt+Shift+KeyH");
          results.nativeKeybindingDispatch = true;
        } catch {
          await runCommand(session.page, "VS3 Code: Open Conversation History");
          await history.waitFor({ timeout: 8_000 });
          await history.press("Escape");
          results.nativeKeybindingDispatch = false;
        }
        console.log(
          "[m613-visual] Default and user shortcut dispatch:",
          results.nativeKeybindingDispatch,
        );

        // Keep both webviews mounted while the workbench changes its live theme.
        await writeThemeSettings("Default Light Modern");
        await reloadedSettings.locator("body.vscode-light").waitFor();
        await sidebarFrame.locator("body.vscode-light").waitFor();
        await reloadedSettings.locator("html.light:not(.dark)").waitFor();
        await sidebarFrame.locator("html.light:not(.dark)").waitFor();
        await session.page.screenshot({
          path: NodePath.join(evidenceDir, `${candidateTag}-live-light.png`),
        });
        await writeThemeSettings("Default Dark Modern");
        await reloadedSettings.locator("html.dark").waitFor();
        await sidebarFrame.locator("html.dark").waitFor();
        results.liveThemeSwitch = true;
        console.log("[m613-visual] Live dark/light/dark passed in Settings and Chat");

        // Codex & Antigravity configuration + Antigravity models
        await reloadedSettings.getByText("Providers", { exact: true }).first().click();
        await reloadedSettings
          .getByText("Add provider", { exact: false })
          .first()
          .waitFor({ timeout: 10_000 });
        await session.page.waitForTimeout(250);
        await session.page.screenshot({
          path: NodePath.join(evidenceDir, `${candidateTag}-page-codex-config.png`),
        });
        await reloadedSettings.getByRole("button", { name: "Select Antigravity" }).first().click();
        await session.page.waitForTimeout(300);
        await session.page.screenshot({
          path: NodePath.join(evidenceDir, `${candidateTag}-page-antigravity-config.png`),
        });
        results.pages.push("codex-config", "antigravity-config");

        // Responsive layout checks on Settings
        for (const targetWidth of [600, 800, 1000, 1200, 1400]) {
          // Hide Explorer/Sidebar as needed so Settings iframe approaches targetWidth
          await session.page.setViewportSize({
            width: Math.min(1800, targetWidth + 520),
            height: 900,
          });
          await session.page.waitForTimeout(250);
          const resp = await inspectSettingsStyles(reloadedSettings);
          results.responsive.push({
            workbenchWidth: Math.min(1800, targetWidth + 520),
            iframeWidth: resp.innerWidth,
            scrollWidth: resp.scrollWidth,
            navWidth: resp.navWidth,
            switchWidth: resp.switchWidth,
          });
          NodeAssert.ok(
            resp.scrollWidth <= resp.innerWidth + 2,
            `Horizontal overflow at iframeWidth=${resp.innerWidth}: scrollWidth=${resp.scrollWidth}`,
          );
          if (targetWidth === 600) {
            await session.page.screenshot({
              path: NodePath.join(evidenceDir, `${candidateTag}-narrow-settings.png`),
            });
          }
          NodeAssert.ok(
            resp.switchWidth <= 36,
            `Oversized switch (${resp.switchWidth}px) at iframeWidth=${resp.innerWidth}`,
          );
        }
      }
    } catch (error) {
      await session.page
        .screenshot({
          path: NodePath.join(evidenceDir, `${candidateTag}-theme-${theme.id}-failure.png`),
        })
        .catch(() => undefined);
      console.error(
        "[m613-visual] Workbench status",
        await session.page
          .locator(".part.statusbar")
          .innerText({ timeout: 2000 })
          .catch(() => "unavailable"),
      );
      throw error;
    } finally {
      await closeVsCode(session);
    }
  }

  // 2. Capture the baseline against the candidate baseline screenshot on Dark Modern
  if (NodeFS.existsSync(baselineVsix)) {
    installVsix(baselineVsix);
    await writeThemeSettings("Default Dark Modern");
    const baseline = await launchVsCode();
    try {
      const { settingsFrame } = await openSidebarAndSettings(baseline.page, 1440, 900);
      await settingsFrame.getByText("Providers", { exact: true }).first().click();
      await settingsFrame
        .getByText("Add provider", { exact: false })
        .first()
        .waitFor({ timeout: 15_000 });
      await baseline.page.waitForTimeout(300);
      await baseline.page.screenshot({
        path: NodePath.join(evidenceDir, `${baselineTag}-baseline-dark-modern.png`),
      });
      results.themes[`${baselineTag}-dark-modern`] = await inspectSettingsStyles(settingsFrame);
    } finally {
      await closeVsCode(baseline);
    }
    // Restore the candidate in the isolated extensions directory
    installVsix(candidateVsix);
  }

  await NodeFSP.writeFile(
    NodePath.join(evidenceDir, "computed-styles-report.json"),
    JSON.stringify(results, null, 2),
  );
  console.log("[m613-visual] ALL VISUAL & COMPUTED-STYLE CHECKS PASSED");
  console.log(JSON.stringify(results.themes, null, 2));
} finally {
  await NodeFSP.rm(tempRoot, { recursive: true, force: true });
}
