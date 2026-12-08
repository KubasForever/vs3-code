import { msg } from "gt-react";

export function isVs3ExtensionWebview(): boolean {
  return Boolean(import.meta.env.VS3CODE_WEBVIEW);
}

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

export const VS3_ALLOWED_SETTINGS_PATHS = new Set<string>(
  VS3_SETTINGS_NAV_GROUPS.flatMap(({ paths }) => [...paths]),
);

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
    pathname === "/settings/diagnostics" ||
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
  "provider-update-checks": "/settings/connections",
  "continue-threads-after-server-update": "/settings/connections",
  "keep-awake-while-agents-work": "/settings/connections",
  "background-activity": "/settings/connections",
  "git-fetch-interval": "/settings/connections",
  "storage-artifacts": "/settings/connections",
  "app-version": "/settings/connections",
};

const VS3_RETAINED_SEARCH_IDS = new Set([
  // General and Chat
  "project-grouping",
  "project-order",
  "working-shelf",
  "thread-notifications",
  "in-app-notifications",
  "language",
  "time-format",
  "unpin-confirmation",
  "archive-confirmation",
  "delete-confirmation",
  "terminal-close-confirmation",
  "tool-call-visibility",
  "screen-reader-announcements",
  "screen-reader-window-title",
  "skills-in-slash-menu",
  "composer-rich-text",
  "send-shortcut",
  "follow-up-behavior",
  "side-thread-open-target",
  // Providers, Threads and Projects
  "compact-idle-threads",
  "providers",
  "usage-providers",
  "text-generators",
  "provider-health-check-interval",
  "project-defaults",
  "default-model",
  "fallback-model",
  "default-permissions",
  "snooze-options",
  "snooze-limited-threads",
  "auto-resume-limited-threads",
  "auto-settle-inactive-threads",
  "auto-settle-merged-threads",
  "keep-threads-with-pull-requests",
  "days-before-auto-settle",
  "response-streaming",
  "new-threads",
  "text-generation-model",
  "thread-title-instructions",
  "project-overview",
  "project-actions",
  "project-repositories",
  // Git and Worktrees
  "automatic-pull",
  "remove-agent-credits-on-merge",
  "pull-request-merge-method",
  "source-control",
  "source-control-writing-style",
  "follow-change-request-templates",
  "source-control-writer-model",
  "review-guides",
  "review-guide-model",
  "review-guide-instructions",
  "storage-worktree-keep-when",
  "storage-worktrees",
  "storage-worktrees-location",
  "worktree-submodules",
  "start-from-origin",
  "worktree-branch-naming",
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
  const relocated = VS3_RELOCATED_SEARCH_ROUTES[item.id];
  return (
    relocated !== undefined ||
    (VS3_RETAINED_SEARCH_IDS.has(item.id) && VS3_ALLOWED_SETTINGS_PATHS.has(item.to))
  );
}
