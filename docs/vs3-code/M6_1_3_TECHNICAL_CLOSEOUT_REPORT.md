# VS3 Code M6.1.3 technical closeout

Alpha 6 is the accepted baseline. This milestone closes the two technical gaps that left it
`M6_1_3_PARTIALLY_READY`: project-scoped Settings writes the extension bridge refused, and a
provider test suite that read the host's real Antigravity install. The pinned upstream revision is
`886f8e20d2c706867ec29f0a7a21ccdd1f0765f8`; the work starts from checkpoint `3177978fe8`.

The accepted Alpha 6 appearance and the eight Settings categories are unchanged. No Settings panel,
control, token or layout was redesigned in this milestone.

## H01 — every affected project-scoped setting is identified

The Alpha 6 report said "some project-scoped controls depend on mutations outside the bridge" without
naming them. The inventory below is the answer, read from the pinned source.

Project-scoped configuration has exactly two write paths in T3 Code:

| Path                                | Contract                                                                                            | Alpha 6 behaviour | Cause                                                                                                                                  |
| ----------------------------------- | --------------------------------------------------------------------------------------------------- | ----------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Project configuration overrides     | `WS_METHODS.serverUpdateSettings` with `projectSettingsOverrides: Record<ProjectId, entry \| null>` | Refused           | `SETTINGS_KEYS` in the bridge did not list `projectSettingsOverrides`, so `panelSettingsScopes` returned `null` and every save denied. |
| Project identity and folder actions | `WS_METHODS.projectsMutate` with `project.update` / `project.delete`                                | Refused           | `projectsMutate` was not in `SETTINGS_RPC_METHODS` at all, so the request never reached the server.                                    |

The read side was also wrong, which matters because an override is written as a **whole entry**:
`publicSettings` projected only `defaultModelSelection` and `providerInstances` out of each stored
override. Saving one control therefore rebuilt the entry from a trimmed copy and erased every other
key the panel had not seen. That is a latent data-loss defect in the Alpha 6 bridge, not a policy
choice.

`PROJECT_SCOPED_SERVER_SETTING_KEYS` (contracts) defines 29 keys that a project can override. No
other RPC writes project-scoped configuration: `ProjectMutation` carries no settings, and
`ProviderInstanceMutation` is environment-scoped with no project field.

Not an RPC allowlist problem alone: `projectSettingsOverrides` was absent from the allowlist **and**
the read projection was lossy **and** `projectsMutate` was outside the settings session. All three
are fixed.

## H02 — supported project-scoped reads and writes work

`apps/vscode/src/webview/rpcPolicy.ts`

- `projectSettingsOverrides` joins `SETTINGS_KEYS`, so the server's own
  `requiredScopesForServerSettingsPatch` decides the scopes: `settings:write` for the patch,
  `orchestration:operate` when it carries `defaultProjectScripts`, `providers:manage` when it carries
  project MCP servers.
- `reviewedProjectOverrides(patch, settings, permitsProject)` validates before forwarding. Null
  rejects the whole write.
- `publicSettings` projects reviewed fields and provider enablement metadata for workspace projects. The host retains withheld fields, including across a `null` reset.
- `projectMutationScopes` admits `project.update` for workspace projects. Project deletion, creation, root moves, and new favicon file paths remain outside the Settings bridge.
- `SETTINGS_RPC_METHODS` gains `WS.projectsMutate`; `projectsMutate` stays out of
  `PANEL_RPC_METHODS`, so only the Settings surface (never the conversation sidebar) can call it.

`apps/vscode/src/webview/rpcSession.ts` reads the authoritative settings once per affected save,
reviews the entry, and forwards the reviewed patch. The stored provider-instance override, the MCP
servers, the skill switches and the browser/device/voice switches are carried from storage and are
never taken from the webview.

Security properties of the reviewed write:

| Requirement                       | Enforcement                                                                                                                                                      |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Authoritative contract            | Upstream `serverUpdateSettings` / `projectsMutate`; no new wire contract, no proxy.                                                                              |
| Project and environment identity  | `policy.permitsProject` (workspace-associated project ids) and the session's single environment; the active environment is rechecked per RPC.                    |
| Global vs project semantics       | Global keys write environment defaults. Resetting a project removes reviewed keys and retains withheld keys.                                                     |
| Authenticated permissions         | `panelScopes` (exact granted permissions, `desktop-managed-local` only) plus the server's own `RpcAuthorization` layer.                                          |
| Workspace Trust                   | `settingsConnection()` requires `trust.classify().kind === "trusted-local"`, and `assertCanInvokeRpc` runs per request.                                          |
| Argument validation               | Each entry decodes as `keepUnknownOverrideKeys(ProjectSettingsOverrides)`; a value that does not decode rejects the write.                                       |
| Credential isolation              | Provider config remains redacted. The read projection omits MCP and other withheld configuration, and provider-instance override writes stay outside the bridge. |
| Cross-project / cross-environment | A payload naming any project outside the workspace is rejected whole; one session serves one environment.                                                        |
| No unrestricted filesystem        | `workspaceRoot` changes are rejected; tracked, added and untracked folders must resolve inside an open workspace folder.                                         |
| No blanket administration         | `project.create` rejected; `enablePreviewTunnel`, theme defaults, secrets, MCP servers, skills and provider config keep their existing denials.                  |

Withheld on purpose (documented, not silently broken):

- **Project provider-instance overrides.** `panelDescriptor` keeps
  `projectProviderInstanceOverrides: false`, so the Provider panel hides the per-project switch. The
  bridge preserves any stored value and refuses client changes.
- **Project MCP servers, disabled skills, browser/device/voice switches.** These stay with their own
  hosts (Tools, Device and Voice surfaces are not part of the accepted IA). Stored values survive
  every save.

## H03 — override isolation and inheritance verified

The write path is verified at three layers, because a save has to succeed in all three:

| Layer                                       | Evidence                                                                                                                                                                                                                                                         | Result     |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| Settings bridge (the fix)                   | `apps/vscode/test/unit/WebviewProtocol.test.ts` — override entry review, cross-project refusal, malformed refusal, unreviewed-key preservation, emptied-entry inheritance, reviewed read projection                                                              | 19/19 pass |
| Panel planning (upstream, unchanged)        | `apps/web/src/components/settings/scopedSettings.test.ts` — writes one override per member, keeps each project's other rules, clears and removes an emptied entry, refuses environment-wide and client-only keys at project scope, replanning across rapid saves | 21/21 pass |
| Server apply, persistence and authorization | `apps/server/src/serverSettings.test.ts` (42), `apps/server/src/auth/RpcAuthorization.test.ts` (25), `packages/shared/src/projectSettings.test.ts` (16)                                                                                                          | 83/83 pass |

Mapping to the nine required demonstrations:

| #   | Demonstration                              | How it is established                                                                                                                                                                                                                                                                             |
| --- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Global config applies without overrides    | `resolveProjectSettings` returns the environment value and source `environment` when no entry exists (`projectSettings.test.ts`).                                                                                                                                                                 |
| 2   | A project override can be saved            | Panel planner builds the entry (`scopedSettings.test.ts`); bridge reviews and forwards it (new unit tests); server applies and persists it (`serverSettings.test.ts`).                                                                                                                            |
| 3   | The override affects only that project     | Bridge refuses any project outside the workspace and preserves other projects' entries; server keeps other entries (`serverSettings.test.ts`, `RpcAuthorization.test.ts`).                                                                                                                        |
| 4   | Runtime behaviour respects the override    | Every consumer (thread launch defaults, worktree cleanup, auto-settle, source-control writing, text generation) reads `resolveProjectSettings(settings, projectId)`; `projectSettings.test.ts` covers resolution per project, and the source column is recorded per key in the capability matrix. |
| 5   | The override survives restart              | Settings are persisted through the settings service (`serverSettings.test.ts`: persistence, symlinked file, external edits, legacy fold).                                                                                                                                                         |
| 6   | Removing the override restores inheritance | `null` removes the entry; an entry left with no keys becomes `null` (new unit test + `clearProjectSettingsOverrides` coverage in `scopedSettings.test.ts`).                                                                                                                                       |
| 7   | Unauthorized and malformed writes rejected | Bridge denial tests plus server `RpcAuthorization` tests (wrong scope, script authority, provider authority).                                                                                                                                                                                     |
| 8   | Restricted Mode remains enforced           | `settingsConnection()` requires trusted-local classification; `TrustGuard` suite and Alpha 6 installed Restricted Mode evidence remain in force.                                                                                                                                                  |
| 9   | Switching projects shows the right config  | `scopedSettings.test.ts` resolves each member's effective settings and source; the editor's scope picker drives the same resolver.                                                                                                                                                                |

The installed Alpha 7 candidate opened two disposable Git projects in one standard VS Code workspace. Threads Settings stored Auto-accept edits for the first project while the second inherited Supervised. New drafts showed those effective permissions. The override survived a new VS Code process, and resetting it restored Supervised. The bridge tests cover malformed and foreign project requests separately. [Installed test log](../../release/evidence/m62/project-settings-final.log) · [Project override](../../release/evidence/m62/a-project-override.png) · [Other project](../../release/evidence/m62/a-other-project-inherits.png)

## H04 — unsupported settings are accurately restricted

- Project-scoped keys the bridge does not review keep their stored value; the UI cannot create or
  change them.
- `project.create` is refused, matching the accepted IA where workspace folders own project addition.
- Provider project overrides stay off through the existing descriptor capability.
- Hidden categories (Voice, SnapShots, Browser, Tools, Devices, Scheduled tasks, Sharing, Secrets,
  Labs) keep both the route/search policy and the bridge denial; no new denial was needed.

## H05 — Antigravity tests run reproducibly in an isolated environment

Reproduced the two documented failures unchanged at `3177978fe8`: 21 tests, 2 failed, 133 s
(`release/evidence/m62/antigravity-host-home-repro.log`).

Root cause is now identified rather than described as "host configuration leaked". `AntigravityDriver`
treats these as CLI candidates:

- `$HOME/.local/bin/agy` and the real user home's `.local/bin/agy`
  (`AntigravityDriver.ts`, `candidatePaths`), plus any `agy` on `PATH`;
- the profile directory derived from the home, where `~/.gemini` and `~/.antigravity` hold the real
  install's state.

This host has `/Users/kubasforever/.local/bin/agy`, `~/.gemini` and `~/.antigravity`. The suite
builds its instance `PATH` as `fixture-bin:$PATH:$HOME/.local/bin`, so with the inherited `HOME` the
real CLI answers the probe instead of the fixture stub: `supportsTextGeneration` comes back `false`
(the real CLI reports a different capability set) and the catalog probe waits on a real runtime until
the 120 s test timeout. With an empty `HOME`, the only candidate is the fixture stub, and both tests
pass in ~15 s.

Mechanism: `apps/vscode/scripts/run-isolated-provider-tests.mjs` (`vp run --filter vs3-code
test:isolated-providers`, or `node apps/vscode/scripts/run-isolated-provider-tests.mjs`).

- Creates a temporary root with `home`, `config`, `cache`, `data`, `state` and `tmp`.
- Points `HOME`/`USERPROFILE` and `XDG_*` there, so no provider profile, token directory, MCP
  configuration or global config is reachable.
- Scrubs provider credentials and home overrides (`GEMINI_HOME`, `GEMINI_API_KEY`,
  `GOOGLE_APPLICATION_CREDENTIALS`, `AGY_*`, `CODEX_HOME`, `OPENAI_*`, `ANTHROPIC_*`,
  `CLAUDE_*`, `CURSOR_*`, MCP config paths, inherited `VSCODE_*`/`ELECTRON_*`).
- Drops any `PATH` entry that can answer `agy`, so a system-wide vendor install cannot shadow the
  fixture either.
- Runs the suite in `apps/server`, forwards the child's exit status, and removes the temporary root in
  a `finally` block and on `SIGINT`/`SIGTERM` (`VS3CODE_KEEP_ISOLATED_HOME=1` keeps it for debugging).
- Changes nothing global: the developer's `HOME`, provider authentication and runtime are untouched,
  and the suites' own fixtures remain the only provider identity.

The previous driver-only runs passed 21/21 three times. The revised runner uses the repository-local Vite+ package through the current Node executable, avoiding a global launcher bootstrap under the blank home. The CI validation workflow invokes the same wrapper. Both driver and runtime-health suites passed 26/26 in two consecutive runs. The inherited non-isolated runtime-health test read the host installation and failed; its isolated reruns passed. [Run 1](../../release/evidence/m62/isolated-closeout.log) · [Run 2](../../release/evidence/m62/isolated-rerun.log)

Classification:

| Question                  | Answer                                                                                                                             |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Upstream defect?          | No. The driver's home-based candidate list is deliberate; the suite asserts fixture behaviour the host can override.               |
| Test-isolation failure?   | Yes. The suite is correct only when the home directory holds no Antigravity install.                                               |
| Environmental limitation? | Only in the sense that a developer machine with the real CLI installed cannot run the suite as-is; the fix removes the dependence. |
| VS3 Code regression?      | No. Both failures reproduce identically in the pinned upstream checkout and predate Alpha 4.                                       |

## H06 — Settings inventory complete

[SETTINGS_CAPABILITY_MATRIX.md](SETTINGS_CAPABILITY_MATRIX.md) now records, for every retained
category and every project-scoped key: source, configuration key, scope, default, consumer, read
capability, write capability, persistence, authorization, evidence and disposition. Dynamically
generated controls (provider instances and their per-driver configuration) are documented by
authoritative schema, capability rules and representative field families instead of an invented
fixed field list.

## H07 — Alpha 6 appearance preserved

The eight Settings categories, shell, composer and theme remain unchanged. The draft project trigger sits above the timeline loading overlay so it can receive pointer input. Projects hides removal and the unsupported arbitrary icon-file picker. The regular icon picker remains available.

## H08 — existing security boundaries preserved

All Alpha 6 denials remain: no `project.create`, no preview tunnel, no theme defaults, no secret
provider or generic provider-environment writes, no non-Antigravity install/auth RPCs, no MCP
server writes, no terminal or checkpoint RPCs in the panel, `connect-src 'none'` in the webview CSP,
and SecretStorage alone holding credentials. The two added surfaces are narrower than the settings
write the extension already had.

## H09 — relevant regression tests pass

| Check                                  | Command                                                                                      | Result                  |
| -------------------------------------- | -------------------------------------------------------------------------------------------- | ----------------------- |
| VS3 Code unit + integration            | `cd apps/vscode && vp test run test/unit test/integration`                                   | 73/73 pass              |
| VS3 Code typecheck                     | `cd apps/vscode && vp run typecheck`                                                         | clean                   |
| Antigravity driver, isolated           | `node apps/vscode/scripts/run-isolated-provider-tests.mjs`                                   | 26/26 × 2 closeout runs |
| Panel project-override planning        | `cd apps/web && vp test run src/components/settings/scopedSettings.test.ts`                  | 21/21 pass              |
| Project-override resolution            | `cd packages/shared && vp test run src/projectSettings.test.ts`                              | 16/16 pass              |
| Settings persistence and authorization | `cd apps/server && vp test run src/serverSettings.test.ts src/auth/RpcAuthorization.test.ts` | 67/67 pass              |

## Gate summary

| Gate | Result | Note                                                                          |
| ---- | ------ | ----------------------------------------------------------------------------- |
| H01  | Pass   | Two write paths plus one lossy read identified.                               |
| H02  | Pass   | Reviewed override writes and project identity edits implemented.              |
| H03  | Pass   | Installed two-project settings and composer proof.                            |
| H04  | Pass   | Unreviewed keys preserved, unsupported operations refused.                    |
| H05  | Pass   | 26/26 twice in the revised isolated runner.                                   |
| H06  | Pass   | Matrix records every retained setting and dynamic control family.             |
| H07  | Pass   | No rendered surface changed.                                                  |
| H08  | Pass   | Scoped settings checks, reset preservation and hidden configuration coverage. |
| H09  | Pass   | See table above.                                                              |

## Limitations

- **Project scripts stay a command-execution surface.** `defaultProjectScripts` overrides are
  reachable for workspace projects because the accepted Projects panel exposes project scripts; the
  server requires `settings:write` **and** `orchestration:operate`, and the extension only reaches
  the server from a trusted-local Settings panel.
- **Real provider installs are still found by the driver.** The isolation mechanism fixes the test
  pipeline; a developer who launches the product with a real Antigravity install continues to get the
  real CLI, which is correct product behaviour.
- VS3 Settings hides project and checkout removal. The upstream delete operation cascades to threads. Repository files and server project records stay in place when a folder is removed from the VS Code workspace.
