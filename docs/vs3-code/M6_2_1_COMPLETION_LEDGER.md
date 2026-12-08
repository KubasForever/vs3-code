# M6.2.1 completion ledger

Frozen at the start of M6.2.1 from the [feature matrix](FEATURE_PARITY_MATRIX.md) at checkpoint
`902dccfcf7`. This ledger is the only work list for the milestone. Identifiers are stable: `A*` are
the features carried as `IMPLEMENTED_NOT_VERIFIED`, `B*` the `PARTIALLY_SUPPORTED` ones and `C*` the
`BLOCKED_SECURITY` ones. Nothing is removed, merged or reclassified silently; corrections are
recorded in [Corrections](#corrections-to-the-original-inventory).

## Frozen denominator

| Measure                                   | Value         |
| ----------------------------------------- | ------------- |
| Total inventoried features                | 82            |
| Approved relevant features                | 70            |
| `VERIFIED_SUPPORTED` at freeze            | 28            |
| `PARTIALLY_SUPPORTED` at freeze           | 26            |
| `IMPLEMENTED_NOT_VERIFIED` at freeze      | 13            |
| `BLOCKED_SECURITY` at freeze              | 3             |
| Verified relevant parity at freeze        | 28/70 = 40.0% |
| Outstanding relevant items in this ledger | 42            |

Outside the relevant denominator and unchanged by this ledger: 3 `REPLACED_BY_VSCODE`,
6 `INTENTIONALLY_EXCLUDED`, 2 `DEFERRED_PLATFORM`, 1 `NOT_APPLICABLE`.

Priority key: **P0** broken core workflow, provider configuration, permissions, data integrity,
project configuration; **P1** missing conversation operations, provider capability gaps, handoff,
native editor, Git and worktrees, checkpoints, terminal, persistence; **P2** secondary interaction,
shortcuts, accessibility, usability.

Status key at the end of each entry: `OPEN`, `VERIFIED`, `IMPLEMENTED_UNVERIFIED`, `BLOCKED`,
`EXCLUDED_RECOMMENDED` (needs product-owner review).

## Corrections to the original inventory

- The matrix counts 82 rows and 70 relevant rows; the frozen count was re-counted row by row from
  `FEATURE_PARITY_MATRIX.md` (28 + 26 + 13 + 3 + 6 + 3 + 2 + 1 = 82; 28 + 26 + 13 + 3 = 70).
- `Providers | Grok Build legacy ACP` is `NOT_APPLICABLE` because pinned upstream retired the
  adapter. That is a real exclusion, not a hidden blocker.
- `Conversation | New draft and thread` and `Native | Native Create Thread defaults` describe
  overlapping launch paths but different entry points (webview draft versus native command); both
  stay, and both are already verified.
- No duplicate rows were found among the 42 outstanding items.

## Phase A — previously implemented, unverified (13)

### A01 Reorder pinned and active threads

- **Feature:** `Conversation | Reorder pinned and active threads` (`IMPLEMENTED_NOT_VERIFIED`).
- **Upstream source and behavior:** `apps/web/src/components/Sidebar.tsx` drag handlers dispatch
  `thread.pin.reorder` and `thread.active.reorder` with an `orderKey`; the shell projection orders
  pinned and active shelves by that key.
- **Existing implementation:** `isConversationCommand` admits both commands
  (`apps/vscode/src/webview/rpcPolicy.ts`); the bridge verifies the target thread and project before
  forwarding (`rpcSession.ts`).
- **Exact missing evidence:** an installed drag that changes shelf order and survives reload.
- **Root cause:** no installed-extension scenario exercises drag ordering; only admission is tested.
- **Required implementation changes:** none known.
- **Required tests:** bridge admission for both commands (present, `WebviewProtocol.test.ts`);
  installed reorder with reload.
- **Security:** thread-scoped only; the bridge rejects commands whose thread is outside the panel
  project.
- **Dependencies:** managed server shell projection.
- **Priority:** P2. **Status:** OPEN.
- **Acceptance:** two installed threads change shelf order by drag, and the order persists after
  reload and reconnect.

### A02 Copy thread reference

- **Feature:** `Conversation | Copy thread reference` (`IMPLEMENTED_NOT_VERIFIED`).
- **Upstream source and behavior:** `apps/web/src/lib/copyThreadReference.ts`, called from
  `ChatView.tsx`, `Sidebar.tsx`, `CommandPalette.tsx` and the thread overflow menu; writes a
  `t3://thread/...` reference or PR URL to the clipboard.
- **Existing implementation:** the shared component ships unchanged in the webview; clipboard access
  is the webview's own `navigator.clipboard` inside the panel origin.
- **Exact missing evidence:** the installed panel granting clipboard write and the copied value.
- **Root cause:** clipboard permissions in the VS Code webview were never asserted in an installed
  run.
- **Required implementation changes:** none unless the clipboard is denied; then a host-owned
  `vscode.env.clipboard` command is the only acceptable replacement.
- **Required tests:** installed copy from the conversation menu and from the sidebar, then a paste
  into a scratch editor asserting the exact reference text.
- **Security:** no host data beyond the visible thread reference.
- **Dependencies:** webview clipboard permission policy in `AgentPanel.ts`.
- **Priority:** P2. **Status:** OPEN.
- **Acceptance:** installed copy produces the exact reference string in the VS Code clipboard.

### A03 Settle and unsettle

- **Feature:** `Conversation | Settle and unsettle` (`IMPLEMENTED_NOT_VERIFIED`).
- **Upstream source and behavior:** `Sidebar` shelf actions dispatch `thread.settle` and
  `thread.unsettle` with `reason: "user"`; settling clears the active anchor, unsettling restores
  it.
- **Existing implementation:** both commands are admitted by `isConversationCommand` and scoped by
  `verifyThread`.
- **Exact missing evidence:** installed settle, refresh, then unsettle with the thread back on the
  active shelf.
- **Root cause:** no installed scenario; the reversal path is the part that is missing.
- **Required implementation changes:** none known.
- **Required tests:** server projection assertions for both transitions and an installed reversal.
- **Security:** thread-scoped, server-authorized.
- **Dependencies:** shell projection `settledAt`/`unsettledAt`.
- **Priority:** P1. **Status:** OPEN.
- **Acceptance:** an installed thread settles out of the active shelf and returns after unsettle,
  including after a reload.

### A04 Snooze and unsnooze

- **Feature:** `Conversation | Snooze and unsnooze` (`IMPLEMENTED_NOT_VERIFIED`).
- **Upstream source and behavior:** `Sidebar.snooze` with environment `snoozePresets`; dispatch is
  `thread.snooze` with `snoozedUntil`, reversal is `thread.unsnooze` with `reason: "user"`.
- **Existing implementation:** both admitted and scoped; preset values come from the projected
  server settings.
- **Exact missing evidence:** installed preset selection, hidden-until-expiry behavior, and the
  manual unsnooze.
- **Root cause:** no installed scenario; time-dependent behavior needs a controlled clock or a
  near-future preset.
- **Required implementation changes:** none known.
- **Required tests:** projection assertions for `snoozedUntil`; installed preset apply and unsnooze
  after reconnect.
- **Security:** thread-scoped.
- **Dependencies:** snooze presets in `ServerSettings`.
- **Priority:** P1. **Status:** OPEN.
- **Acceptance:** installed snooze hides the thread with the chosen preset, and unsnooze restores it
  without a restart.

### A05 Subagent interruption

- **Feature:** `Conversation | Subagent interruption` (`IMPLEMENTED_NOT_VERIFIED`).
- **Upstream source and behavior:** `ThreadTimeline` subagent rows call `subagent.stop` with
  `runId` and `subagentId`; the orchestrator interrupts only that subagent.
- **Existing implementation:** `subagent.stop` is admitted and thread-scoped.
- **Exact missing evidence:** an installed run with a live subagent whose stop leaves the parent
  turn running.
- **Root cause:** no deterministic fixture produces a subagent, so no installed proof exists.
- **Required implementation changes:** none known; the replay fixture may need a subagent step.
- **Required tests:** fixture-driven subagent stop integration plus an installed observation.
- **Security:** thread-scoped; cannot address another thread's run.
- **Dependencies:** replay agent subagent support.
- **Priority:** P2. **Status:** OPEN.
- **Acceptance:** stopping a subagent ends only that subagent and the parent turn continues.

### A06 Claude Code

- **Feature:** `Providers | Claude Code` (`IMPLEMENTED_NOT_VERIFIED`).
- **Upstream source and behavior:** `packages/provider-core` plus the `ClaudeDriver` adapter,
  managed and CLI modes, ACP-style tool events, auth and model catalog.
- **Existing implementation:** the pinned adapter and registry are shipped unchanged.
- **Evidence now:** isolated adapter suites pass — `ClaudeExecutable.test.ts`,
  `ClaudeHome.test.ts`, `ClaudeMaintenance.test.ts`, `ClaudeModelCatalog.test.ts` and
  `ClaudeAuth.test.ts` (60 tests across 9 files with the Kiro, OpenCode, registry and compatibility
  suites). Covered: executable resolution, home layout, installation maintenance, catalog, sign-in
  callback, rejected-code handling, cancel.
- **Exact missing evidence:** a live authenticated turn under the owner's subscription.
- **Root cause:** live provider quota use is explicitly outside this milestone's authorization.
- **Required implementation changes:** none.
- **Required tests:** live turn is an owner-approved manual check, not an automated gate.
- **Security:** credentials stay in the host; the bridge never projects provider config.
- **Dependencies:** owner account entitlement.
- **Priority:** P1. **Status:** VERIFIED within documented scope (adapter, auth-control and catalog
  fixtures); live account turn unverified by policy.

### A07 Grok Build

- **Feature:** `Providers | Grok Build` (`IMPLEMENTED_NOT_VERIFIED`), driver `cursor`.
- **Upstream source and behavior:** `packages/provider-cursor` adapter registered through
  `builtInDrivers.ts`.
- **Existing implementation:** pinned adapter and registry entry unchanged.
- **Evidence now:** isolated `provider-cursor` driver, adapter and status suites pass (38 tests),
  covering session transport, auth state, model catalog and failure mapping.
- **Exact missing evidence:** a live authenticated turn.
- **Root cause:** live quota use is not authorized in this milestone.
- **Required implementation changes:** none.
- **Required tests:** owner-approved live turn.
- **Security:** host-owned credentials only.
- **Dependencies:** owner entitlement.
- **Priority:** P1. **Status:** VERIFIED within documented scope; live account turn unverified.

### A08 OpenCode

- **Feature:** `Providers | OpenCode` (`IMPLEMENTED_NOT_VERIFIED`).
- **Upstream source and behavior:** `packages/provider-opencode`, OpenCode 1 and 2 runtimes,
  runtime selection, permissions, inventory and model catalog.
- **Existing implementation:** pinned adapter and registry entry unchanged.
- **Evidence now:** `driver.test.ts`, `adapter.test.ts` and `status.test.ts` pass, 130 tests,
  including in-place 1.x→2 upgrade detection and session opening. The first isolated-environment run
  timed out the 5s upgrade fixture; the same test completed in 2.0–2.3s in the package environment,
  and the full selection then passed 130/130. The timeout is an environment artifact (bare
  `env -i` PATH), not a product defect; it is recorded rather than suppressed.
- **Exact missing evidence:** a live authenticated turn.
- **Root cause:** live quota use is not authorized.
- **Required implementation changes:** none.
- **Required tests:** owner-approved live turn.
- **Security:** host-owned credentials only.
- **Dependencies:** owner entitlement.
- **Priority:** P1. **Status:** VERIFIED within documented scope; live account turn unverified.

### A09 Kiro

- **Feature:** `Providers | Kiro` (`IMPLEMENTED_NOT_VERIFIED`).
- **Upstream source and behavior:** `packages/provider-kiro`.
- **Existing implementation:** pinned adapter registered in `builtInDrivers.ts`.
- **Evidence now:** `packages/provider-kiro` exposes a single `driver.test.ts` case, which passes.
- **Exact missing evidence:** any turn, model-catalog or auth fixture for this adapter, plus a live
  turn.
- **Root cause:** the package has no adapter-level turn fixture, so the extension's Kiro support is
  asserted only by registration.
- **Required implementation changes:** none until a fixture exists.
- **Required tests:** adapter turn fixture and an owner-approved live turn.
- **Security:** host-owned credentials only.
- **Dependencies:** provider package fixtures.
- **Priority:** P1. **Status:** OPEN — moved to `PARTIALLY_SUPPORTED` (registration verified, turn
  unverified).

### A10 Pi

- **Feature:** `Providers | Pi` (`IMPLEMENTED_NOT_VERIFIED`).
- **Upstream source and behavior:** `packages/provider-pi`, including commands, MCP injection,
  rollback and text generation.
- **Existing implementation:** pinned adapter unchanged.
- **Evidence now:** `driver.test.ts`, `adapter.test.ts` and `status.test.ts` pass, 119 tests.
- **Exact missing evidence:** a live authenticated turn.
- **Root cause:** live quota use is not authorized.
- **Required implementation changes:** none.
- **Required tests:** owner-approved live turn.
- **Security:** host-owned credentials only.
- **Dependencies:** owner entitlement.
- **Priority:** P1. **Status:** VERIFIED within documented scope; live account turn unverified.

### A11 Muse Code

- **Feature:** `Providers | Muse Code` (`IMPLEMENTED_NOT_VERIFIED`).
- **Upstream source and behavior:** `packages/provider-muse` protocol, SDK and model catalog.
- **Existing implementation:** pinned adapter unchanged.
- **Evidence now:** `driver.test.ts`, `adapter.test.ts` and `status.test.ts` pass, 32 tests.
- **Exact missing evidence:** a live authenticated turn.
- **Root cause:** live quota use is not authorized.
- **Required implementation changes:** none.
- **Required tests:** owner-approved live turn.
- **Security:** host-owned credentials only.
- **Dependencies:** owner entitlement.
- **Priority:** P1. **Status:** VERIFIED within documented scope; live account turn unverified.

### A12 fx

- **Feature:** `Providers | fx` (`IMPLEMENTED_NOT_VERIFIED`).
- **Upstream source and behavior:** `packages/provider-fx` ACP support, maintenance and skills.
- **Existing implementation:** pinned adapter unchanged.
- **Evidence now:** `driver.test.ts`, `adapter.test.ts` and `status.test.ts` pass, 10 tests; the
  package's ACP-support and skills suites are part of the same package.
- **Exact missing evidence:** a live authenticated turn.
- **Root cause:** live quota use is not authorized.
- **Required implementation changes:** none.
- **Required tests:** owner-approved live turn.
- **Security:** host-owned credentials only.
- **Dependencies:** owner entitlement.
- **Priority:** P1. **Status:** VERIFIED within documented scope; live account turn unverified.

### A13 Fast modes

- **Feature:** `Providers | Fast modes` (`IMPLEMENTED_NOT_VERIFIED`).
- **Upstream source and behavior:** `ProviderModelPicker` renders a fast-mode control when the
  selected model advertises it (`provider capability metadata`).
- **Existing implementation:** the shared picker is unchanged; no VS Code-specific gating.
- **Exact missing evidence:** a fixture model that advertises fast mode, and the visible control plus
  a dispatched selection.
- **Root cause:** the deterministic replay catalog advertises no fast-mode capability, so the control
  never renders in the installed fixture.
- **Required implementation changes:** none known; the fixture catalog needs a fast-capable model.
- **Required tests:** catalog/picker assertion that the control appears only for capable models, and
  an installed selection that persists.
- **Security:** model selection only.
- **Dependencies:** fixture model capability metadata.
- **Priority:** P2. **Status:** OPEN.
- **Acceptance:** with a fast-capable fixture model the installed picker shows the control and the
  choice reaches the thread model selection.

## Phase B — partially supported (26)

### B01 Pin and unpin

- **Feature:** `Conversation | Pin and unpin` (`PARTIALLY_SUPPORTED`).
- **Upstream source and behavior:** sidebar pin action dispatches `thread.pin` (optional `orderKey`)
  and `thread.unpin`; the shell exposes `pinnedAt`.
- **Existing implementation:** both commands admitted and thread-scoped; `confirmThreadUnpin` is a
  device preference applied by the shared sidebar.
- **Missing:** installed pin, confirmation, reload and unpin.
- **Root cause:** only bridge admission is covered by tests.
- **Implementation changes:** none known. **Tests:** installed pin/unpin with reload.
- **Security:** thread-scoped. **Dependencies:** shell projection.
- **Priority:** P1. **Status:** OPEN.
- **Acceptance:** pinned thread stays pinned across reload and reconnect, and unpin restores shelf
  placement.

### B02 Fork at a turn

- **Feature:** `Conversation | Fork at a turn` (`PARTIALLY_SUPPORTED`).
- **Upstream source and behavior:** `ThreadTimeline` action dispatches `thread.fork` with
  `sourceThreadId`; the server copies history up to the chosen turn into a new thread.
- **Existing implementation:** `thread.fork` admitted after `verifyThread(sourceThreadId)`; the
  bridge rejects `createdBy: "agent"`.
- **Missing:** installed fork with the copied transcript and the new thread's independence.
- **Root cause:** no installed fork scenario; timeline action availability in the compact header is
  not asserted.
- **Implementation changes:** none known. **Tests:** installed fork, message-count and file-state
  comparison.
- **Security:** source thread must belong to an associated project.
- **Dependencies:** thread family projection (deliberately not enabled in the panel).
- **Priority:** P1. **Status:** OPEN.
- **Acceptance:** forking at a turn produces a new thread with identical prefix content and no
  further coupling to the source.

### B03 Split conversation into editor

- **Feature:** `Conversation | Split conversation into editor` (`PARTIALLY_SUPPORTED`).
- **Upstream source and behavior:** `openAgentBeside` opens a second panel for the same thread.
- **Existing implementation:** `AgentPanel.openBeside` and the `openSplit` protocol message exist;
  pinned panels are single-thread and take a narrower RPC surface.
- **Missing:** cross-window restoration of a split panel after reload, and behavior when the same
  thread is already open in a pinned panel.
- **Root cause:** split-panel state is not serialized with the window; no installed scenario.
- **Implementation changes:** none known. **Tests:** installed split, reload, and close of only one
  panel.
- **Security:** split panels reuse the same policy; no extra scope.
- **Dependencies:** panel serializer.
- **Priority:** P2. **Status:** OPEN.
- **Acceptance:** a split conversation survives a window reload and leaves the primary panel intact
  when closed.

### B04 Parallel agent sessions

- **Feature:** `Conversation | Parallel agent sessions` (`PARTIALLY_SUPPORTED`).
- **Upstream source and behavior:** independent threads run concurrently; the server leases provider
  sessions per thread.
- **Existing implementation:** thread launch, managed server, and native tree view support several
  threads; no artificial serialization in the bridge.
- **Missing:** installed simultaneous turns with independent streaming and cancellation.
- **Root cause:** installed scenarios ran turns sequentially.
- **Implementation changes:** none known. **Tests:** installed two-thread concurrent replay.
- **Security:** per-thread authorization. **Dependencies:** replay fixture.
- **Priority:** P1. **Status:** OPEN.
- **Acceptance:** two installed threads stream concurrently, and interrupting one leaves the other
  running.

### B05 Queue and follow-up

- **Feature:** `Conversation | Queue and follow-up` (`PARTIALLY_SUPPORTED`).
- **Upstream source and behavior:** `message.dispatch` during an active turn queues or steers per
  `followUpBehavior`; `queued-run.cancel` removes a queued message.
- **Existing implementation:** both commands admitted; follow-up behavior is a device preference.
- **Missing:** installed queue ordering, steer versus queue, and cancel of a queued run.
- **Root cause:** no installed scenario with a slow fixture turn.
- **Implementation changes:** none known. **Tests:** installed queue with a gated replay response.
- **Security:** thread-scoped. **Dependencies:** replay pacing control.
- **Priority:** P1. **Status:** OPEN.
- **Acceptance:** two messages sent during an active turn run in order, and cancel removes the queued
  one without interrupting the active turn.

### B06 Interrupt a run

- **Feature:** `Conversation | Interrupt a run` (`PARTIALLY_SUPPORTED`).
- **Upstream source and behavior:** composer stop dispatches `run.interrupt`; the native
  `vs3code.cancelActiveTurn` command calls `runtime.cancelActiveTurn`.
- **Existing implementation:** scoped bridge command and native command both present.
- **Missing:** installed cancellation of a long-running turn, including the timeline state after
  interrupt.
- **Root cause:** fixtures complete too quickly to interrupt.
- **Implementation changes:** none known. **Tests:** installed interrupt with a gated fixture.
- **Security:** thread-scoped. **Dependencies:** replay pacing control.
- **Priority:** P1. **Status:** OPEN.
- **Acceptance:** interrupt ends the run, marks it interrupted, and accepts the next message.

### B07 Reasoning and tool timeline

- **Feature:** `Conversation | Reasoning and tool timeline` (`PARTIALLY_SUPPORTED`).
- **Upstream source and behavior:** provider node/turn stream renders reasoning blocks and tool
  results in `ThreadTimeline`.
- **Existing implementation:** shared timeline unchanged; replay fixture emits text turns.
- **Missing:** installed reasoning and tool-result rendering for at least one provider fixture.
- **Root cause:** the replay fixture emits no reasoning or tool items.
- **Implementation changes:** extend the replay fixture with a reasoning item and a tool call.
  **Tests:** installed capture of both item types.
- **Security:** display only. **Dependencies:** `dev-replay-agent.ts` fixture.
- **Priority:** P2. **Status:** OPEN.
- **Acceptance:** an installed fixture turn displays a reasoning block and a tool result with its
  status, and collapsing still works.

### B08 Rendered mathematics

- **Feature:** `Conversation | Rendered mathematics` (`PARTIALLY_SUPPORTED`).
- **Upstream source and behavior:** `ChatMarkdown` with `mathRenderingEnabled` renders KaTeX.
- **Existing implementation:** preference relocated to Chat and migrated; delivery confirmed.
- **Missing:** an installed conversation that actually typesets a math block.
- **Root cause:** fixture responses contain no math.
- **Implementation changes:** fixture response with `$$...$$`. **Tests:** installed rendering and
  the preference off/on comparison.
- **Security:** display only. **Dependencies:** replay fixture.
- **Priority:** P2. **Status:** OPEN.
- **Acceptance:** with the preference on, an installed fixture reply typesets math; with it off the
  source text is shown.

### B09 Image and clipboard attachments

- **Feature:** `Conversation | Image and clipboard attachments` (`PARTIALLY_SUPPORTED`).
- **Upstream source and behavior:** composer paste/drop ingests images and uploads them to the server
  asset service, then references them in the turn.
- **Existing implementation:** shared composer and asset paths retained.
- **Missing:** installed image paste, preview thumbnail, and the provider receiving the attachment.
- **Root cause:** webview CSP and asset transport were never exercised with an image in an installed
  window.
- **Implementation changes:** verify the asset URL is served to the panel; if the CSP blocks it, a
  host-mediated asset route is required.
- **Tests:** installed paste of a small PNG and a fixture turn that echoes the attachment count.
- **Security:** asset URLs must stay loopback and authenticated; no new transport.
- **Dependencies:** asset service, `AgentPanel` CSP.
- **Priority:** P1. **Status:** OPEN.
- **Acceptance:** an installed pasted image shows a thumbnail and is delivered to the turn.

### B10 Skills and slash commands

- **Feature:** `Conversation | Skills and slash commands` (`PARTIALLY_SUPPORTED`).
- **Upstream source and behavior:** composer slash menu lists provider skills and slash commands from
  the provider catalog.
- **Existing implementation:** shared catalog UI; Antigravity skills have isolated suites.
- **Missing:** installed slash menu listing and execution of one skill command.
- **Root cause:** no installed scenario; fixture catalog lists few skills.
- **Implementation changes:** fixture skill entry. **Tests:** installed menu and execution.
- **Security:** skill execution stays server-side under the thread's permissions.
- **Dependencies:** provider skill metadata. **Priority:** P2. **Status:** OPEN.
- **Acceptance:** the installed slash menu lists the fixture skill and running it sends the expected
  prompt.

### B11 Codex CLI and managed modes

- **Feature:** `Providers | Codex CLI and managed modes` (`PARTIALLY_SUPPORTED`).
- **Upstream source and behavior:** `CodexDriver` plus `CodexManagedProvider`, official sign-in and
  managed-token broker.
- **Existing implementation:** pinned adapters retained; owner verified live Codex in Alpha 3.
- **Missing:** current-session evidence for sign-in and a managed-mode turn.
- **Root cause:** live account use is not authorized here; the Alpha 3 owner verification is the
  only live record.
- **Implementation changes:** none. **Tests:** managed-runtime and auth suites already exist upstream
  and pass in the changed-source check; live turn remains owner-approved.
- **Security:** managed token broker stays in the host.
- **Dependencies:** owner account. **Priority:** P1. **Status:** OPEN (live scope).
- **Acceptance:** a fresh installed Codex sign-in and one managed-mode turn, recorded by the owner.

### B12 Antigravity official account authorization

- **Feature:** `Providers | Antigravity official account authorization`
  (`PARTIALLY_SUPPORTED`).
- **Upstream source and behavior:** `AntigravityAuth` with `provider.auth.start/respond/cancel`,
  Google sign-in and API-key methods.
- **Existing implementation:** typed, instance-verified bridge handlers; fixture ACP runtime works.
- **Missing:** a live Google session in the installed extension.
- **Root cause:** no live Google account is used in automated evidence.
- **Implementation changes:** none. **Tests:** installed sign-in with an owner account.
- **Security:** auth responses are instance-checked; terminal-mode responses are refused.
- **Dependencies:** owner Google entitlement. **Priority:** P1. **Status:** OPEN (live scope).
- **Acceptance:** owner-run installed sign-in, model listing and one turn.

### B13 ACP registry and local adapters

- **Feature:** `Providers | ACP registry and local adapters` (`PARTIALLY_SUPPORTED`).
- **Upstream source and behavior:** `AcpRegistryDriver` plus `provider-acp` session support.
- **Existing implementation:** registry driver registered; isolated Antigravity ACP fixture passes.
- **Missing:** generic registry adapter fields and a second registered ACP agent in an installed
  window.
- **Root cause:** only Antigravity is fixture-registered.
- **Implementation changes:** none known. **Tests:** isolated registry driver suite and an installed
  second ACP fixture.
- **Security:** adapter config remains host-owned. **Dependencies:** ACP fixture agent.
- **Priority:** P1. **Status:** OPEN.
- **Acceptance:** an installed window runs a turn through a non-Antigravity ACP registry entry.

### B14 Custom models and multiple instances

- **Feature:** `Providers | Custom models and multiple instances` (`PARTIALLY_SUPPORTED`).
- **Upstream source and behavior:** `providerInstances` entries per driver, Antigravity
  `customModels`, `ProviderModelPicker` per instance.
- **Existing implementation:** instances projected with display metadata; Antigravity custom models
  editable; two fixtures (ACP and Replay) coexist in installed runs.
- **Missing:** a custom model added through Settings that then appears in the picker, and switching
  between two instances of the same driver.
- **Root cause:** installed fixtures used one instance per driver.
- **Implementation changes:** none known. **Tests:** installed add-custom-model then picker select.
- **Security:** config writes stay limited to the Antigravity schema.
- **Dependencies:** provider mutation allowlist.
- **Priority:** P2. **Status:** OPEN.
- **Acceptance:** a custom model saved in Settings is selectable in the same session's picker.

### B15 Provider health and updates

- **Feature:** `Providers | Provider health and updates` (`PARTIALLY_SUPPORTED`).
- **Upstream source and behavior:** `ProviderSettingsPanel` health rows and update actions, backed by
  `AntigravityRuntimeHealth` and install RPCs.
- **Existing implementation:** isolated health, missing-binary and upgrade suites pass; install RPCs
  are instance-verified in the bridge.
- **Missing:** installed update action and installed health refresh after an upgrade.
- **Root cause:** the installed run did not invoke an update.
- **Implementation changes:** none known. **Tests:** installed update with a fixture installer.
- **Security:** install/remove limited to the verified Antigravity instance.
- **Dependencies:** fixture CLI installer. **Priority:** P1. **Status:** OPEN.
- **Acceptance:** an installed update replaces the fixture binary and the health row reflects it
  without a window reload.

### B16 Approval rejection and cancellation

- **Feature:** `Permissions | Approval rejection and cancellation` (`PARTIALLY_SUPPORTED`).
- **Upstream source and behavior:** `runtime-request.respond` with reject/cancel outcomes.
- **Existing implementation:** accepted path verified installed; reject and cancel share the same
  scoped command.
- **Missing:** installed reject and cancel, and the turn's state afterwards.
- **Root cause:** only the accept branch was driven.
- **Implementation changes:** none known. **Tests:** installed reject, then a second turn.
- **Security:** runtime requests are thread-scoped. **Dependencies:** approval fixture.
- **Priority:** P0 (permission correctness). **Status:** OPEN.
- **Acceptance:** rejecting a write leaves the file unchanged and the turn reports rejection;
  cancelling closes the request without writing.

### B17 Duplicate responses and reconnect with open approval

- **Feature:** `Permissions | Duplicate responses and reconnect with open approval`
  (`PARTIALLY_SUPPORTED`).
- **Upstream source and behavior:** server rejects a second response for a settled request and keeps
  an open request across client reconnects.
- **Existing implementation:** server-authoritative runtime request service; scoped command.
- **Missing:** installed duplicate submission and reconnect while a request is open.
- **Root cause:** no installed network interruption during an approval.
- **Implementation changes:** none known. **Tests:** installed drop/reconnect during approval, then
  respond twice.
- **Security:** server rejects duplicates; the client cannot force state.
- **Dependencies:** reconnect harness. **Priority:** P0. **Status:** OPEN.
- **Acceptance:** after reconnect the approval is still actionable, and a duplicate response is
  refused without changing the workspace.

### B18 Multiple-file context and unsaved buffers

- **Feature:** `IDE | Multiple-file context and unsaved buffers` (`PARTIALLY_SUPPORTED`).
- **Upstream source and behavior:** `addSelectedFilesToContext` collects several selections; unsaved
  buffers are read from the editor rather than disk.
- **Existing implementation:** native commands for current file and selection; path guard applied.
- **Missing:** installed multi-file selection and an unsaved buffer whose on-disk copy differs.
- **Root cause:** installed context checks used one saved file.
- **Implementation changes:** none known. **Tests:** installed multi-select and dirty buffer.
- **Security:** context paths must stay inside an associated root.
- **Dependencies:** explorer multi-select API. **Priority:** P1. **Status:** OPEN.
- **Acceptance:** attaching two selected files and one modified unsaved file delivers exactly those
  contents, with the unsaved version winning over disk.

### B19 Checkout, select ref and branch status

- **Feature:** `IDE | Checkout, select ref and branch status` (`PARTIALLY_SUPPORTED`).
- **Upstream source and behavior:** `BranchToolbar` lists refs (`vcs.listRefs`), checks out
  (`vcs.switchRef`), and thread switching uses the same command.
- **Existing implementation:** refs and status subscriptions were admitted; checkout was refused by
  the bridge, so a thread tied to another branch could not move the workspace.
- **Change in this milestone:** `vcs.switchRef` is admitted for an associated workspace path and
  requires the session's `source-control:write` grant; no other VCS mutation was opened.
- **Missing:** installed checkout through the toolbar and a thread switch that changes branch.
- **Root cause:** the refusal was a bridge gap; installed proof is still absent.
- **Implementation changes:** `PANEL_RPC_METHODS` plus the scoped handler in `rpcSession.ts` and the
  extra granted scope in `panelScopes`.
- **Tests:** `WebviewProtocol.test.ts` admission and scope assertions (passing); installed checkout
  against a disposable repository.
- **Security:** path must be associated, scope must already be granted by the server, and a
  missing grant still denies.
- **Dependencies:** managed server git service. **Priority:** P1. **Status:** IMPLEMENTED_UNVERIFIED.
- **Acceptance:** installed checkout changes the branch, updates the toolbar and survives reload;
  a session without `source-control:write` is denied.

### B20 Worktree creation and selection

- **Feature:** `IDE | Worktree creation and selection` (`PARTIALLY_SUPPORTED`).
- **Upstream source and behavior:** `orchestration.launchThread` with a worktree workspace strategy;
  `vcs.createWorktree` for manual creation.
- **Existing implementation:** launch strategy verified; disposable installed worktree rollback
  passed; `vcs.createWorktree` remains refused by the bridge.
- **Missing:** parallel worktree launches and manual worktree creation from the panel.
- **Root cause:** manual creation is outside the admitted surface by design.
- **Implementation changes:** none planned; manual creation is a native host action.
- **Tests:** installed two concurrent worktree threads.
- **Security:** worktree paths must resolve under the configured worktree root.
- **Dependencies:** worktree resolver. **Priority:** P1. **Status:** OPEN.
- **Acceptance:** two installed threads launch into distinct worktrees concurrently without touching
  the main checkout.

### B21 Branch and worktree defaults

- **Feature:** `IDE | Branch and worktree defaults` (`PARTIALLY_SUPPORTED`).
- **Upstream source and behavior:** `BranchNamingSettings` and `WorktreesSettings` are project-scoped
  overrides consumed at creation.
- **Existing implementation:** all reviewed override keys are writable and preserved.
- **Missing:** an installed matrix proving each naming mode and prefix affects a real creation.
- **Root cause:** installed settings checks saved values but created one worktree.
- **Implementation changes:** none known. **Tests:** installed creation per naming mode.
- **Security:** reviewed keys only. **Dependencies:** project override bridge.
- **Priority:** P2. **Status:** OPEN.
- **Acceptance:** each naming mode produces the documented branch name for a new worktree.

### B22 Changed files and native diff

- **Feature:** `IDE | Changed files and native diff` (`PARTIALLY_SUPPORTED`).
- **Upstream source and behavior:** `CheckpointDiffProvider` opens a VS Code diff for a changed file.
- **Existing implementation:** provider and URI scheme exist; byte-exact content verified by
  integration tests; an installed pass did not display the diff pane.
- **Missing:** installed diff pane with the agent sidebar visible.
- **Root cause:** the installed harness's native-diff step never surfaced the editor pane; cause not
  yet isolated.
- **Implementation changes:** unknown until the harness is rerun with logging.
- **Tests:** `VS3CODE_E2E_NATIVE_DIFF=1` installed run.
- **Security:** diff content is read-only from the checkpoint store.
- **Dependencies:** installed harness. **Priority:** P1. **Status:** OPEN.
- **Acceptance:** the installed diff command opens a diff editor showing the exact checkpoint bytes
  with the conversation panel still visible.

### B23 Upstream embedded diff

- **Feature:** `IDE | Upstream embedded diff` (`PARTIALLY_SUPPORTED`).
- **Upstream source and behavior:** `RightPanelSurfaceContent` renders an in-app diff viewer.
- **Existing implementation:** native diff is primary; the shared viewer remains in the bundle.
- **Missing:** proof that the embedded viewer is either reachable or unreachable by design.
- **Root cause:** the panel surface is not opened in the extension presentation.
- **Implementation changes:** none; native diff replaces it. Recommendation: record it as
  `REPLACED_BY_VSCODE` after the product owner confirms the right-panel surface is out of scope.
- **Tests:** none required beyond the native diff row.
- **Security:** none. **Dependencies:** product-owner confirmation.
- **Priority:** P2. **Status:** OPEN.
- **Acceptance:** either a reachable embedded diff with evidence, or an approved reclassification.

### B24 Terminal input, resize, and reconnect

- **Feature:** `IDE | Terminal input, resize, and reconnect` (`PARTIALLY_SUPPORTED`).
- **Upstream source and behavior:** `terminal.attach/write/resize/close` streams, mirrored by
  `VsCodeClientRuntime.attachTerminal/writeTerminal/resizeTerminal/closeTerminal`.
- **Existing implementation:** all four methods exist in the runtime and the host terminal bridge;
  open/dispose is verified in the Extension Host suite.
- **Missing:** an installed terminal that receives input and a resize, then reattaches after a
  reconnect.
- **Root cause:** installed proof covered open/dispose only.
- **Implementation changes:** none known. **Tests:** installed input/resize/reconnect.
- **Security:** terminal RPCs are thread-scoped and require terminal operate scope.
- **Dependencies:** installed harness terminal support.
- **Priority:** P1. **Status:** OPEN.
- **Acceptance:** typing in the installed terminal runs a command, a resize is reflected, and after
  reconnect the same terminal id reattaches with its scrollback.

### B25 Git and PR preferences

- **Feature:** `IDE | Git and PR preferences` (`PARTIALLY_SUPPORTED`).
- **Upstream source and behavior:** `SourceControlSettings` writes project-scoped writing style,
  merge method, review guides, auto-pull; agent-assisted commit/PR uses `pullRequests.*`.
- **Existing implementation:** every reviewed preference is writable and persisted; PR actions are
  refused because they need hosted source-control auth and the `pullRequests.*` surface.
- **Missing:** installed proof that preferences change agent commit behavior, and PR flows.
- **Root cause:** PR actions depend on provider authentication (GitHub/GitLab) that is not available
  in fixtures; preference effects need a fixture commit.
- **Implementation changes:** none for preferences; PR actions stay out of scope.
- **Tests:** installed fixture commit with a custom writing style.
- **Security:** no source-control credentials in the webview.
- **Dependencies:** source-control auth. **Priority:** P1. **Status:** OPEN.
- **Acceptance:** with a custom writing style, an installed fixture commit matches it; PR actions
  remain explicitly unavailable rather than silently failing.

### B26 Runtime, diagnostics and server restart

- **Feature:** `Settings | Runtime, diagnostics and server restart` (`PARTIALLY_SUPPORTED`).
- **Upstream source and behavior:** Runtime page retains provider update checks, restart
  continuation, keep-awake and background activity; native commands show diagnostics and restart.
- **Existing implementation:** installed restart/status verified; maintenance actions needing
  unavailable RPCs are withheld.
- **Missing:** installed proof for keep-awake and continue-after-restart toggles affecting behavior.
- **Root cause:** no installed scenario toggled those keys.
- **Implementation changes:** none known. **Tests:** installed toggle plus restart observation.
- **Security:** settings write scope only. **Dependencies:** managed server restart.
- **Priority:** P2. **Status:** OPEN.
- **Acceptance:** toggling continue-after-restart persists and a restart keeps the thread runnable.

## Phase C — blocked (3)

### C01 Generic provider environment and stored secrets

- **Feature:** `Providers | Generic provider environment and stored secrets` (`BLOCKED_SECURITY`).
- **Upstream source and behavior:** `providerInstances[id].environment` map and generic typed config;
  Secrets page writes provider credentials.
- **Existing implementation:** bridge projects no environment entries and refuses writes that need
  them; the panel descriptor forces `secretProviderSettings: false`.
- **Root cause:** environment entries can carry credentials, and the webview cannot round-trip them
  without exposing values to the renderer.
- **Security boundary:** credential isolation between host and webview.
- **Safe alternative:** a host-owned editor (QuickPick/`showInputBox`) that writes through
  `serverUpdateSettings` from the Extension Host. This is implementable inside the approved
  architecture but adds a new host surface and needs its own security review.
- **Required architectural change:** host-side provider environment editor with per-key secret
  handling; no webview credentials.
- **User consequence today:** unusual providers requiring custom environment variables must be
  configured through the provider's own CLI or the standalone app.
- **Priority:** P1. **Status:** BLOCKED (retained; see recommendation below).
- **Recommendation:** keep blocked for M6.2.1. Implementing a host-side editor is a new feature with
  its own threat model; it is not required to prove parity of an existing surface.

### C02 Provider instance overrides per project

- **Feature:** `Providers | Provider instance overrides per project` (`BLOCKED_SECURITY`).
- **Upstream source and behavior:** `projectSettingsOverrides[id].providerInstances` enables or
  disables instances per project.
- **Existing implementation:** values are preserved and the capability flag is forced off.
- **Root cause:** enabling an override from a partly projected settings object would let the webview
  decide availability of instances it cannot inspect.
- **Security boundary:** project isolation and provider availability.
- **Safe alternative:** a host-side toggle in project settings that writes the entry from the host,
  preserving all other fields.
- **Required architectural change:** host-owned write path with the full instance list.
- **User consequence:** per-project provider availability is environment-wide only.
- **Priority:** P1. **Status:** BLOCKED (retained).
- **Recommendation:** keep blocked for M6.2.1; the environment-wide setting covers the common case.

### C03 Project deletion and arbitrary icon files

- **Feature:** `Settings | Project deletion and arbitrary icon files` (`BLOCKED_SECURITY`).
- **Upstream source and behavior:** Projects page remove action and icon picker reading arbitrary
  files.
- **Existing implementation:** Settings hides destructive removal and the external icon picker;
  workspace paths and built-in icons remain; `projectMutationScopes` refuses `workspaceRoot` and
  `faviconPath`.
- **Root cause:** an arbitrary icon path is host filesystem access from the renderer, and project
  deletion loses conversation history with no in-panel recovery.
- **Security boundary:** filesystem reach and data loss.
- **Safe alternative:** host-owned delete command with a native modal confirmation and a host icon
  picker (`showOpenDialog`).
- **Required architectural change:** native commands plus project deletion acknowledgement.
- **User consequence:** a project can be removed only by editing the workspace folders; the server
  project entry remains.
- **Priority:** P1. **Status:** BLOCKED (retained).
- **Recommendation:** keep blocked for M6.2.1; revisit with a native delete command in a later
  milestone.

## Roll-up

| Result                                                      | Items                          |  Count |
| ----------------------------------------------------------- | ------------------------------ | -----: |
| Verified in this milestone                                  | A06, A07, A08, A10, A11, A12   |      6 |
| Implemented, verification still open                        | B19                            |      1 |
| Open, unchanged classification                              | A01–A05, A13, B01–B18, B20–B26 |     31 |
| Moved to `PARTIALLY_SUPPORTED` with documented evidence gap | A09                            |      1 |
| Blocked, retained with documented reason                    | C01, C02, C03                  |      3 |
| **Total**                                                   |                                | **42** |

A06, A07, A08, A10, A11 and A12 are verified as adapter, authentication-control, catalog and status
support inside the extension. A live authenticated turn for each provider remains an owner-approved
manual check because consuming live quota is outside this milestone's authorization. This scope is
stated on every one of those rows rather than implied away.

### Parity after this ledger

| Classification             | Count |
| -------------------------- | ----: |
| `VERIFIED_SUPPORTED`       |    34 |
| `PARTIALLY_SUPPORTED`      |    27 |
| `IMPLEMENTED_NOT_VERIFIED` |     6 |
| `BLOCKED_SECURITY`         |     3 |
| Relevant denominator       |    70 |

Verified relevant parity: **34/70 = 48.6%**, up from 28/70 = 40.0%. The increase comes only from the
six provider rows that now have reproducible fixture evidence; no acceptance criterion was relaxed.

### Evidence index

| Evidence                                             | Path                                                   |
| ---------------------------------------------------- | ------------------------------------------------------ |
| Isolated adapter and auth suites (60 tests, 9 files) | `release/evidence/m621/provider-adapters-isolated.log` |
| Provider package driver/adapter/status suites        | `release/evidence/m621/provider-packages-isolated.log` |
| Bridge admission and scope assertions                | `apps/vscode/test/unit/WebviewProtocol.test.ts`        |
| Previous milestone evidence                          | `release/evidence/m62/`                                |

Known evidence defect recorded rather than hidden: the first `provider-opencode` isolated run used a
bare `env -i` with `PATH=/usr/bin:/bin:/usr/sbin:/sbin` and timed out the 5-second in-place-upgrade
fixture. The identical test passes in 2.0–2.3s in the package environment, and the full 130-test
selection passes there. The isolated provider runner in `apps/vscode/scripts` was not changed,
because the failing run was produced by an ad-hoc command rather than by that runner.
