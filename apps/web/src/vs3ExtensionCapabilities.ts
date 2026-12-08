import { msg } from "gt-react";

export function isVs3ExtensionWebview(): boolean {
  return Boolean(import.meta.env.VS3CODE_WEBVIEW);
}

/**
 * The 8 top-level Settings routes + 1 detail subpage (/settings/diagnostics)
 * supported in the native VS3 Code extension presentation.
 */
export const VS3_ALLOWED_SETTINGS_PATHS = new Set([
  "/settings/general",
  "/settings/chat",
  "/settings/providers",
  "/settings/threads",
  "/settings/projects",
  "/settings/source-control",
  "/settings/worktrees",
  "/settings/connections",
  "/settings/diagnostics",
]);

export const VS3_SETTINGS_NAV_GROUPS = [
  {
    heading: msg("Preferences"),
    headingHidden: true,
    paths: ["/settings/general", "/settings/chat"],
  },
  {
    heading: msg("Agents"),
    headingHidden: false,
    paths: ["/settings/providers", "/settings/threads"],
  },
  {
    heading: msg("Code"),
    headingHidden: false,
    paths: ["/settings/projects", "/settings/source-control", "/settings/worktrees"],
  },
  {
    heading: msg("System"),
    headingHidden: false,
    paths: ["/settings/connections"],
  },
] as const;

export const VS3_SETTINGS_LABEL_OVERRIDES: Readonly<Record<string, string>> = {
  "/settings/source-control": msg("Git & pull requests"),
  "/settings/connections": msg("Runtime"),
};

/**
 * Redirects any removed/consolidated/unsupported Settings path when running
 * inside VS3 Code webview so direct URLs or deep links land safely.
 */
export function resolveVs3SettingsRedirect(pathname: string): string | null {
  if (!isVs3ExtensionWebview()) return null;
  if (VS3_ALLOWED_SETTINGS_PATHS.has(pathname)) return null;
  if (pathname === "/settings/diffs") return "/settings/source-control";
  if (
    pathname === "/settings/maintenance" ||
    pathname === "/settings/storage" ||
    pathname === "/settings/about" ||
    pathname === "/settings/open-source-licenses"
  ) {
    return "/settings/connections";
  }
  if (pathname.startsWith("/settings/")) {
    return "/settings/general";
  }
  return null;
}

/** Relocates retained search items to their consolidated extension routes. */
export const VS3_RELOCATED_SEARCH_ROUTES: Readonly<Record<string, string>> = {
  "composer-context": "/settings/chat",
  "math-rendering": "/settings/chat",
  "chat-width": "/settings/chat",
  "html-preview-width": "/settings/chat",
  "word-wrap": "/settings/chat",
  "effort-display": "/settings/chat",
  "thread-details-items": "/settings/threads",
  "sidebar-row-layout": "/settings/threads",
  "diff-color-scheme": "/settings/source-control",
  "hide-whitespace-changes": "/settings/source-control",
  "default-diff-file-state": "/settings/source-control",
  "diff-layout": "/settings/source-control",
  "proactive-panels": "/settings/source-control",
  "pull-request-links-open-in-app": "/settings/source-control",
  "provider-update-checks": "/settings/connections",
  "continue-threads-after-server-update": "/settings/connections",
  "keep-awake-while-agents-work": "/settings/connections",
  "background-activity": "/settings/connections",
  "git-fetch-interval": "/settings/connections",
  diagnostics: "/settings/connections",
  "storage-delete-now": "/settings/connections",
  "storage-artifacts": "/settings/connections",
  "app-version": "/settings/connections",
  "privacy-policy": "/settings/connections",
};

/** Explicitly removed/hidden search item IDs in VS3 Code extension mode. */
export const VS3_EXCLUDED_SEARCH_IDS = new Set([
  // Appearance (theme / standalone visual chrome)
  "color-scheme",
  "theme",
  "setting-appearance-contrast",
  "setting-glass-opacity",
  "environment-identification",
  "interface-font",
  "prompt-font",
  "code-font",
  "terminal-font",
  "separate-fonts",
  "font-smoothing",
  "panel-animations",
  // General standalone-only
  "navigation-entries",
  "quit-confirmation",
  // Threads standalone project-additions
  "add-project-starts-in",
  "ghq-clone-layout",
  // Standalone About/Desktop items
  "update-track",
  "cli-command",
  "mobile-app",
  "welcome-page",
  "open-source-licenses",
  // Standalone / unsupported Connections & Sharing
  "environment-icon",
  "local-environment",
  "network-access",
  "tailscale-https",
  "wsl-backend",
  "t3-connect",
  "mcp-url",
  "connect-device-approval",
  "hold-webhooks-while-offline",
  "publish-agent-activity",
  "preview-tunnel",
  "connections-environment",
  "linked-environments",
  "remote-environments",
  "load-balancing",
  "pull-request-routing",
  "secret-providers",
  "secret-providers-add",
  // Standalone Keybindings (replaced by native VS Code Keyboard Shortcuts)
  "keybindings",
]);

export const VS3_EXCLUDED_KEYBINDING_COMMANDS = new Set([
  "theme.select",
  "appearance.cycle",
  "themeEditor.toggle",
]);

export function isVs3SearchItemAllowed(item: {
  readonly id: string;
  readonly to: string;
}): boolean {
  if (!isVs3ExtensionWebview()) return true;
  if (VS3_EXCLUDED_SEARCH_IDS.has(item.id)) return false;
  if (item.id.startsWith("keybinding-")) return false;
  if (item.id.startsWith("source-control-host-")) return false;
  const targetRoute = VS3_RELOCATED_SEARCH_ROUTES[item.id] ?? item.to;
  return VS3_ALLOWED_SETTINGS_PATHS.has(targetRoute);
}
