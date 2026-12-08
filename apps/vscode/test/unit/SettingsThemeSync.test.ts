import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

const extensionRoot = NodePath.resolve(import.meta.dirname, "../..");
const webviewMainSource = NodeFS.readFileSync(
  NodePath.join(extensionRoot, "webview/main.ts"),
  "utf8",
);
const sidebarCssSource = NodeFS.readFileSync(
  NodePath.join(extensionRoot, "webview/sidebar.css"),
  "utf8",
);
const useThemeSource = NodeFS.readFileSync(
  NodePath.resolve(extensionRoot, "../web/src/hooks/useTheme.ts"),
  "utf8",
);

describe("VS3 Code webview theme & presentation boundaries", () => {
  it("syncVsCodeTheme clears stale appearance-mode and halves overrides and notifies listeners", () => {
    expect(webviewMainSource).toContain(
      'window.localStorage.setItem("t3code:theme-appearance-mode", mode)',
    );
    expect(webviewMainSource).toContain('window.localStorage.removeItem("t3code:theme-halves")');
    expect(webviewMainSource).toContain('new StorageEvent("storage", { key: "t3code:theme" })');
  });

  it("useTheme locks VS3CODE_WEBVIEW appearance to VS Code host body classes", () => {
    expect(useThemeSource).toContain("readVsCodeHostAppearance");
    expect(useThemeSource).toContain('cls.contains("vscode-high-contrast-light")');
    expect(useThemeSource).toContain("VSCODE_DARK_SNAPSHOT");
    expect(useThemeSource).toContain("VSCODE_LIGHT_SNAPSHOT");
  });

  it("defines VS Code semantic tokens on html and body for sidebar and settings without leaking HC borders", () => {
    expect(sidebarCssSource).toMatch(
      /html:is\(\[data-vs3-presentation="sidebar"\],\s*\[data-vs3-presentation="settings"\]\) body\s*\{\s*--background:/,
    );
    expect(sidebarCssSource).toContain(
      'html.vs3-hc:is([data-vs3-presentation="sidebar"], [data-vs3-presentation="settings"])',
    );
    expect(sidebarCssSource).toContain(
      '[data-vs3-settings-editor] [data-slot="switch"][data-size="default"]',
    );
  });

  it("keeps sidebar density overrides strictly scoped to sidebar presentation", () => {
    expect(sidebarCssSource).toContain(
      'html[data-vs3-presentation="sidebar"] [data-chat-composer-body]',
    );
    expect(sidebarCssSource).not.toContain(
      'html[data-vs3-presentation="settings"] [data-chat-composer-body]',
    );
  });
});
