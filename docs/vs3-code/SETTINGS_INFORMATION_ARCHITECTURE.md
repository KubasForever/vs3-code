# VS3 Code — Settings Information Architecture (`0.1.0-alpha.6`)

## Target Navigation Structure

In `VS3CODE_WEBVIEW` (`apps/web/src/vs3ExtensionCapabilities.ts`), Settings navigation is governed by a single centralized capability policy and presents **8 top-level categories** (plus `/settings/diagnostics` as a detail subpage of **Runtime**):

| Group           | Category                | Route                      | Source Panel                                                                              | Notes                                                                                                                                                              |
| --------------- | ----------------------- | -------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| _(Preferences)_ | **General**             | `/settings/general`        | `GeneralSettingsPanel`                                                                    | Notifications, confirmations, grouping, language, time format.                                                                                                     |
| _(Preferences)_ | **Chat**                | `/settings/chat`           | `ChatSettingsPanel`                                                                       | Composer, follow-ups, tool calls, screen reader, + relocated `Composer context`, `Render math`, `Chat width`, `HTML preview width`, `Word wrap`, `Effort display`. |
| **Agents**      | **Providers**           | `/settings/providers`      | `ProviderSettingsPanel`                                                                   | Full provider setup, auth, models, reasoning, usage access, idle compaction.                                                                                       |
| **Agents**      | **Threads**             | `/settings/threads`        | `ThreadsSettingsPanel`                                                                    | Thread defaults, snooze, usage limits, auto-settle, text generation, + relocated `Thread details`, `Sidebar thread rows`.                                          |
| **Code**        | **Projects**            | `/settings/projects`       | `ProjectsSettings`                                                                        | Project overview, per-project defaults, actions, tracked folders, worktree layout.                                                                                 |
| **Code**        | **Git & pull requests** | `/settings/source-control` | `SourceControlSettingsPanel` + `DiffsSettingsSection`                                     | Consolidated diff preferences, commit/PR writing, merge policy, review guides.                                                                                     |
| **Code**        | **Worktrees**           | `/settings/worktrees`      | `WorktreesSettingsPanel`                                                                  | Worktree directory, branch naming, submodules, automatic cleanup.                                                                                                  |
| **System**      | **Runtime**             | `/settings/connections`    | `RuntimeSettingsPanel` (reuses `MaintenanceSettingsPanel` + `About` + `Diagnostics` link) | Local managed server status, background activity, log/artifact cleanup, diagnostics, version.                                                                      |

## Route & Search Redirects in Extension Mode

- `/settings/appearance` → `/settings/general` (Appearance completely removed; host theme governs)
- `/settings/diffs` → `/settings/source-control` (consolidated into **Git & pull requests**)
- `/settings/maintenance`, `/settings/about`, `/settings/diagnostics` → **Runtime** (`/settings/connections`, with `/settings/diagnostics` kept accessible as Runtime detail subpage)
- `/settings/keybindings` → `/settings/general` (replaced by native VS Code Keyboard Shortcuts)
- `/settings/snap-shot`, `/settings/browser`, `/settings/tools`, `/settings/devices`, `/settings/scheduled-tasks`, `/settings/voice`, `/settings/access`, `/settings/secrets`, `/settings/labs`, `/settings/archived` → `/settings/general`
- Standalone T3 Code (`!import.meta.env.VS3CODE_WEBVIEW`) retains **100%** of the original 24-path Settings IA unchanged.
