import { describe, expect, it, vi } from "vite-plus/test";

import {
  isVs3ExtensionWebview,
  isVs3SearchItemAllowed,
  resolveVs3SettingsRedirect,
  VS3_ALLOWED_SETTINGS_PATHS,
  VS3_EXCLUDED_KEYBINDING_COMMANDS,
  VS3_RELOCATED_SEARCH_ROUTES,
  VS3_SETTINGS_NAV_GROUPS,
} from "./vs3ExtensionCapabilities";

describe("vs3ExtensionCapabilities", () => {
  it("keeps standalone T3 Code behavior unchanged when VS3CODE_WEBVIEW is unset", () => {
    expect(isVs3ExtensionWebview()).toBe(false);
    expect(resolveVs3SettingsRedirect("/settings/appearance")).toBeNull();
    expect(isVs3SearchItemAllowed({ id: "theme", to: "/settings/appearance" })).toBe(true);
  });

  it("enforces the 8-category IA and blocks Appearance/standalone pages when VS3CODE_WEBVIEW is enabled", () => {
    vi.stubEnv("VS3CODE_WEBVIEW", "true");
    try {
      expect(isVs3ExtensionWebview()).toBe(true);
      expect(VS3_SETTINGS_NAV_GROUPS.flatMap((g) => g.paths)).toEqual([
        "/settings/general",
        "/settings/chat",
        "/settings/providers",
        "/settings/threads",
        "/settings/projects",
        "/settings/source-control",
        "/settings/worktrees",
        "/settings/connections",
      ]);

      expect(resolveVs3SettingsRedirect("/settings/appearance")).toBe("/settings/general");
      expect(resolveVs3SettingsRedirect("/settings/keybindings")).toBe("/settings/general");
      expect(resolveVs3SettingsRedirect("/settings/snap-shot")).toBe("/settings/general");
      expect(resolveVs3SettingsRedirect("/settings/browser")).toBe("/settings/general");
      expect(resolveVs3SettingsRedirect("/settings/devices")).toBe("/settings/general");
      expect(resolveVs3SettingsRedirect("/settings/scheduled-tasks")).toBe("/settings/general");
      expect(resolveVs3SettingsRedirect("/settings/voice")).toBe("/settings/general");
      expect(resolveVs3SettingsRedirect("/settings/access")).toBe("/settings/general");
      expect(resolveVs3SettingsRedirect("/settings/diffs")).toBe("/settings/source-control");
      expect(resolveVs3SettingsRedirect("/settings/maintenance")).toBe("/settings/connections");
      expect(resolveVs3SettingsRedirect("/settings/about")).toBe("/settings/connections");

      expect(resolveVs3SettingsRedirect("/settings/diagnostics")).toBe("/settings/connections");
      expect(isVs3SearchItemAllowed({ id: "new-upstream-row", to: "/settings/general" })).toBe(
        false,
      );
      expect(isVs3SearchItemAllowed({ id: "issue-trackers", to: "/settings/source-control" })).toBe(
        false,
      );
      expect(
        isVs3SearchItemAllowed({ id: "storage-delete-now", to: "/settings/maintenance" }),
      ).toBe(false);
      expect(isVs3SearchItemAllowed({ id: "send-shortcut", to: "/settings/chat" })).toBe(true);
      for (const allowed of VS3_ALLOWED_SETTINGS_PATHS) {
        expect(resolveVs3SettingsRedirect(allowed)).toBeNull();
      }

      expect(isVs3SearchItemAllowed({ id: "theme", to: "/settings/appearance" })).toBe(false);
      expect(isVs3SearchItemAllowed({ id: "color-scheme", to: "/settings/appearance" })).toBe(
        false,
      );
      expect(
        isVs3SearchItemAllowed({ id: "keybinding-theme.select", to: "/settings/keybindings" }),
      ).toBe(false);
      expect(isVs3SearchItemAllowed({ id: "composer-context", to: "/settings/appearance" })).toBe(
        true,
      );
      expect(VS3_RELOCATED_SEARCH_ROUTES["composer-context"]).toBe("/settings/chat");
      expect(VS3_RELOCATED_SEARCH_ROUTES["thread-details-items"]).toBe("/settings/threads");
      expect(VS3_RELOCATED_SEARCH_ROUTES["diff-layout"]).toBe("/settings/source-control");
      expect(VS3_EXCLUDED_KEYBINDING_COMMANDS.has("theme.select")).toBe(true);
      expect(VS3_EXCLUDED_KEYBINDING_COMMANDS.has("appearance.cycle")).toBe(true);
      expect(VS3_EXCLUDED_KEYBINDING_COMMANDS.has("themeEditor.toggle")).toBe(true);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
