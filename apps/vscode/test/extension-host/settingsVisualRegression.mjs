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
const alpha5VsixPath = NodePath.resolve(
  repoRoot,
  "release",
  "vs3-code-0.1.0-alpha.6-darwin-arm64.vsix",
);
const alpha3VsixPath = NodePath.resolve(
  repoRoot,
  "release",
  "vs3-code-0.1.0-alpha.3-darwin-arm64.vsix",
);
const executable =
  process.env.VS3CODE_VSCODE_EXECUTABLE ||
  "/Applications/Visual Studio Code.app/Contents/MacOS/Code";
const cliExecutable =
  process.env.VS3CODE_VSCODE_CLI ||
  "/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code";
const evidenceDir = NodePath.resolve(
  process.env.VS3CODE_M613_EVIDENCE_DIR ||
    process.env.VS3CODE_M612_EVIDENCE_DIR ||
    NodePath.join(repoRoot, "release", "evidence", "m613"),
);

NodeAssert.ok(NodeFS.existsSync(alpha5VsixPath), `Missing Alpha 5 VSIX at ${alpha5VsixPath}`);
await NodeFSP.mkdir(evidenceDir, { recursive: true });

const tempRoot = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "vs3-m612-visual-"));
const workspaceDir = NodePath.join(tempRoot, "workspace");
const profileDir = NodePath.join(tempRoot, "user-data");
const extensionsDir = NodePath.join(tempRoot, "extensions");
const stateDir = NodePath.join(tempRoot, "isolated-state");
const serverSettingsPath = NodePath.join(stateDir, "userdata", "settings.json");
const fixtureBinary = NodePath.join(tempRoot, "agy");
const fixtureAgent = NodePath.join(repoRoot, "apps/server/scripts/acp-mock-agent.ts");

await Promise.all([
  NodeFSP.mkdir(workspaceDir, { recursive: true }),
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
      codex: { driver: "codex", enabled: true },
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
    { env: cleanEnv, stdio: ["ignore", "pipe", "pipe"] },
  );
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
  await session.browser.close().catch(() => {});
  session.child.kill("SIGTERM");
  await new Promise((r) => setTimeout(r, 1000));
}

async function openSidebarAndSettings(page, width = 1440, height = 900) {
  await page.setViewportSize({ width, height });
  await page.waitForSelector(".monaco-workbench", { timeout: 25_000 });
  await page.waitForTimeout(1200);
  await page.keyboard.press("F1");
  await page.waitForSelector(".quick-input-box input", { timeout: 10_000 });
  await page.keyboard.type("VS3 Code: Open Agent", { delay: 10 });
  await page.keyboard.press("Enter");
  await page.waitForSelector("iframe.webview", { timeout: 25_000 });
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
      },
    };
  });
}

const results = { themes: {}, pages: [], responsive: [] };

// 1. Verify Alpha 5 across all required themes + stale localStorage regression guard
installVsix(alpha5VsixPath);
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
    const { settingsFrame } = await openSidebarAndSettings(session.page, 1440, 900);
    await settingsFrame.getByText("Providers", { exact: true }).first().click();
    await settingsFrame
      .getByText("Add provider", { exact: false })
      .first()
      .waitFor({ timeout: 15_000 });
    await session.page.waitForTimeout(300);
    const metrics = await inspectSettingsStyles(settingsFrame);
    results.themes[theme.id] = metrics;

    NodeAssert.equal(metrics.presentation, "settings");
    NodeAssert.equal(
      metrics.htmlClass.includes("dark"),
      theme.expectDark,
      `${theme.id} dark class`,
    );
    NodeAssert.equal(metrics.htmlClass.includes("vs3-hc"), theme.expectHc, `${theme.id} hc class`);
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
      path: NodePath.join(evidenceDir, `alpha5-theme-${theme.id}.png`),
    });

    // On Dark Modern, test stale light localStorage + reload regression guard AND all required pages + responsive widths!
    if (theme.id === "dark-modern") {
      await settingsFrame.locator("body").evaluate(() => {
        localStorage.setItem("t3code:theme-appearance-mode", "light");
        localStorage.setItem(
          "t3code:theme-halves",
          JSON.stringify({ light: "light", dark: "dark" }),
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
      NodeAssert.ok(
        staleCheck.htmlClass.includes("dark"),
        "Stale light localStorage must not strip .dark",
      );
      NodeAssert.ok(
        staleCheck.providerContrast >= 4.5,
        `Stale reload provider contrast ${staleCheck.providerContrast} < 4.5`,
      );
      await session.page.screenshot({
        path: NodePath.join(evidenceDir, "alpha5-stale-storage-reloaded.png"),
      });

      // Verify rationalized 8-category Settings IA and absence of removed standalone pages
      const navText = await reloadedSettings.locator("[data-vs3-settings-editor] nav").innerText();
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
      await reloadedSettings.getByText("Search", { exact: true }).first().click();
      const searchInput = reloadedSettings.locator("[data-vs3-settings-editor] nav input").first();
      await searchInput.fill("Color scheme");
      await session.page.waitForTimeout(200);
      NodeAssert.equal(
        await reloadedSettings
          .locator("[data-vs3-settings-editor] nav")
          .getByText("Color scheme", { exact: true })
          .count(),
        0,
        "Color scheme must be absent from Settings search",
      );
      await searchInput.fill("Composer context");
      await session.page.waitForTimeout(200);
      await session.page.screenshot({
        path: NodePath.join(evidenceDir, "alpha6-settings-search.png"),
      });
      await searchInput.fill("");
      await session.page.keyboard.press("Escape");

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
        await reloadedSettings.getByText(navItem.label, { exact: true }).first().click();
        await session.page.waitForTimeout(350);
        await session.page.screenshot({
          path: NodePath.join(evidenceDir, `alpha6-page-${navItem.slug}.png`),
        });
        results.pages.push(navItem.slug);
      }

      // Codex & Antigravity configuration + Antigravity models
      await reloadedSettings.getByText("Providers", { exact: true }).first().click();
      await reloadedSettings
        .getByText("Add provider", { exact: false })
        .first()
        .waitFor({ timeout: 10_000 });
      await session.page.waitForTimeout(250);
      await session.page.screenshot({
        path: NodePath.join(evidenceDir, "alpha5-page-codex-config.png"),
      });
      await reloadedSettings.getByRole("button", { name: "Select Antigravity" }).first().click();
      await session.page.waitForTimeout(300);
      await session.page.screenshot({
        path: NodePath.join(evidenceDir, "alpha5-page-antigravity-config.png"),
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
        NodeAssert.ok(
          resp.switchWidth <= 36,
          `Oversized switch (${resp.switchWidth}px) at iframeWidth=${resp.innerWidth}`,
        );
      }
    }
  } finally {
    await closeVsCode(session);
  }
}

// 2. Capture Alpha 3 vs Alpha 5 baseline screenshot on Dark Modern
if (NodeFS.existsSync(alpha3VsixPath)) {
  installVsix(alpha3VsixPath);
  await writeThemeSettings("Default Dark Modern");
  const s3 = await launchVsCode();
  try {
    const { settingsFrame } = await openSidebarAndSettings(s3.page, 1440, 900);
    await settingsFrame.getByText("Providers", { exact: true }).first().click();
    await settingsFrame
      .getByText("Add provider", { exact: false })
      .first()
      .waitFor({ timeout: 15_000 });
    await s3.page.waitForTimeout(300);
    await s3.page.screenshot({
      path: NodePath.join(evidenceDir, "alpha3-baseline-dark-modern.png"),
    });
    results.themes["alpha3-dark-modern"] = await inspectSettingsStyles(settingsFrame);
  } finally {
    await closeVsCode(s3);
  }
  // Reinstall Alpha 5 after Alpha 3 capture
  installVsix(alpha5VsixPath);
}

await NodeFSP.writeFile(
  NodePath.join(evidenceDir, "computed-styles-report.json"),
  JSON.stringify(results, null, 2),
);
console.log("[m612-visual] ALL VISUAL & COMPUTED-STYLE CHECKS PASSED");
console.log(JSON.stringify(results.themes, null, 2));
await NodeFSP.rm(tempRoot, { recursive: true, force: true }).catch(() => {});
