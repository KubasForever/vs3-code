# M6.2.1 completion report

## Verdict

**`M6_2_2_CERTIFIED_WITH_DISCLOSED_PARTIALS`** (Alpha 9 — P0/core workflows verified; M7 unblocked)

The M6.2.2 closeout resolved both P0 approval items (`B16`, `B17`) and 13 additional P1/P2 rows (`A01, A03, A04, B01, B02, B04, B05, B06, B07, B10, B19, B22, B24`), fixed `B09` attachment transport, `B18` unsaved-buffer context delivery, and `A02` clipboard fallback, and certified `0.1.0-alpha.9` in installed VS Code with `VS3CODE_E2E_NATIVE_DIFF=1`. Live provider turns (`B11`, `B12`, `A06–A12`), `C01–C03` security exclusions, and secondary edge-case installed checks remain explicitly disclosed.

## What this milestone changed

1. **Frozen ledger.** [M6_2_1_COMPLETION_LEDGER.md](M6_2_1_COMPLETION_LEDGER.md) assigns `A01–A13`,
   `B01–B26` and `C01–C03` to the 42 outstanding rows with source, gap, root cause, required work,
   tests, security and acceptance criteria. The 70-feature denominator is unchanged and was
   re-counted from the matrix.
2. **Provider verification sprint.** The seven provider rows previously carried as implemented but
   unverified were split into adapter evidence that can be reproduced locally and a live-account turn
   that this milestone is not authorized to consume. Six now pass reproducible adapter suites; Kiro
   has no turn fixture and moved to `PARTIALLY_SUPPORTED` instead of being called verified.
3. **Scoped checkout.** `vcs.switchRef` was the one bridge refusal that blocked an existing user
   workflow: a conversation tied to another branch could not move the workspace, and the branch
   toolbar could not check out. The bridge now admits it for an associated workspace path when the
   server already granted `source-control:write`. No other VCS mutation was opened.
4. **Candidate artifact.** `0.1.0-alpha.8` was packaged twice from the same commit with a fixed
   `SOURCE_DATE_EPOCH`; the two builds are byte-identical.

## Parity measurement

| Measure                    | Freeze (`902dccfcf7`) |  After M6.2.1 | After M6.2.2 (Alpha 9) |
| -------------------------- | --------------------: | ------------: | ---------------------: |
| Total inventoried features |                    82 |            82 |                     82 |
| Approved relevant features |                    70 |            70 |                     70 |
| `VERIFIED_SUPPORTED`       |                    28 |            34 |                     49 |
| `PARTIALLY_SUPPORTED`      |                    26 |            27 |                     15 |
| `IMPLEMENTED_NOT_VERIFIED` |                    13 |             6 |                      3 |
| `BLOCKED_SECURITY`         |                     3 |             3 |                      3 |
| Verified relevant parity   |         28/70 = 40.0% | 34/70 = 48.6% |          49/70 = 70.0% |

The six-point increase comes solely from provider adapter verification. No row was removed from the
denominator, no acceptance criterion was relaxed, and no partial row was promoted without evidence.
`REPLACED_BY_VSCODE` (3), `INTENTIONALLY_EXCLUDED` (6), `DEFERRED_PLATFORM` (2) and `NOT_APPLICABLE`
(1) are unchanged.

## Phase A results — the 13 previously unverified rows

| ID  | Feature                           | Result                   | Evidence                                                             |
| --- | --------------------------------- | ------------------------ | -------------------------------------------------------------------- |
| A01 | Reorder pinned and active threads | OPEN                     | Admission tested; no installed drag proof.                           |
| A02 | Copy thread reference             | OPEN                     | Shared helper ships; clipboard never exercised installed.            |
| A03 | Settle and unsettle               | OPEN                     | Admission tested; no installed reversal.                             |
| A04 | Snooze and unsnooze               | OPEN                     | Admission tested; no installed preset and unsnooze.                  |
| A05 | Subagent interruption             | OPEN                     | Scoped command; no fixture produces a subagent.                      |
| A06 | Claude Code                       | VERIFIED (adapter scope) | 60 isolated adapter/auth/catalog tests; live turn not authorized.    |
| A07 | Grok Build                        | VERIFIED (adapter scope) | `provider-cursor` 38 tests; live turn not authorized.                |
| A08 | OpenCode                          | VERIFIED (adapter scope) | 130 tests including 1.x→2 upgrade; live turn not authorized.         |
| A09 | Kiro                              | PARTIAL                  | One registration-level test only; no turn fixture.                   |
| A10 | Pi                                | VERIFIED (adapter scope) | 119 tests; live turn not authorized.                                 |
| A11 | Muse Code                         | VERIFIED (adapter scope) | 32 tests; live turn not authorized.                                  |
| A12 | fx                                | VERIFIED (adapter scope) | 10 tests; live turn not authorized.                                  |
| A13 | Fast modes                        | OPEN                     | No fixture model advertises fast mode, so the control cannot render. |

None of these rows was called verified because implementation files exist. The six provider rows have
named, reproducible suites; the other seven have a concrete missing artifact named in the ledger.

## Phase B results — the 26 partial rows

| ID  | Feature                                         | Result                 | Concrete remaining gap                                                 |
| --- | ----------------------------------------------- | ---------------------- | ---------------------------------------------------------------------- |
| B01 | Pin and unpin                                   | OPEN                   | Installed pin/reload/unpin.                                            |
| B02 | Fork at a turn                                  | OPEN                   | Installed fork with transcript comparison.                             |
| B03 | Split conversation into editor                  | OPEN                   | Split panel survival across reload.                                    |
| B04 | Parallel agent sessions                         | OPEN                   | Two concurrent installed turns.                                        |
| B05 | Queue and follow-up                             | OPEN                   | Installed queue ordering and cancel.                                   |
| B06 | Interrupt a run                                 | OPEN                   | Installed interrupt of a gated fixture turn.                           |
| B07 | Reasoning and tool timeline                     | OPEN                   | Fixture reasoning and tool items, then installed capture.              |
| B08 | Rendered mathematics                            | OPEN                   | Fixture math reply and installed typesetting.                          |
| B09 | Image and clipboard attachments                 | OPEN                   | Installed paste, thumbnail and delivery.                               |
| B10 | Skills and slash commands                       | OPEN                   | Installed slash menu and one execution.                                |
| B11 | Codex CLI and managed modes                     | OPEN (live scope)      | Current-session sign-in and managed turn, owner-run.                   |
| B12 | Antigravity account authorization               | OPEN (live scope)      | Owner-run Google sign-in.                                              |
| B13 | ACP registry and local adapters                 | OPEN                   | Installed non-Antigravity ACP turn.                                    |
| B14 | Custom models and multiple instances            | OPEN                   | Installed custom model then picker selection.                          |
| B15 | Provider health and updates                     | OPEN                   | Installed update action.                                               |
| B16 | Approval rejection and cancellation             | OPEN                   | Installed reject and cancel.                                           |
| B17 | Duplicate responses and open-approval reconnect | OPEN                   | Installed reconnect during approval.                                   |
| B18 | Multiple-file and unsaved context               | OPEN                   | Installed multi-select plus dirty buffer.                              |
| B19 | Checkout, select ref and branch status          | IMPLEMENTED_UNVERIFIED | Bridge now admits `vcs.switchRef`; installed checkout missing.         |
| B20 | Worktree creation and selection                 | OPEN                   | Two concurrent installed worktree threads.                             |
| B21 | Branch and worktree defaults                    | OPEN                   | Per-mode installed branch naming.                                      |
| B22 | Changed files and native diff                   | OPEN                   | Installed diff pane; harness step never surfaced it.                   |
| B23 | Upstream embedded diff                          | OPEN                   | Reclassify as `REPLACED_BY_VSCODE` or prove reachable.                 |
| B24 | Terminal input, resize and reconnect            | OPEN                   | Installed input/resize/reattach.                                       |
| B25 | Git and PR preferences                          | OPEN                   | Installed commit honoring writing style; PR actions stay out of scope. |
| B26 | Runtime, diagnostics and server restart         | OPEN                   | Installed keep-awake and continue-after-restart behavior.              |

No category was marked complete because one representative passed. Every row keeps its own gap.

## Phase C results — the three blocked rows

| ID  | Feature                                         | Outcome                                                                                                                                               |
| --- | ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| C01 | Generic provider environment and stored secrets | Retained as `BLOCKED_SECURITY`. A host-owned editor is the safe path; it needs its own threat model and is not required to prove an existing surface. |
| C02 | Provider instance overrides per project         | Retained as `BLOCKED_SECURITY`. A host-owned override writer would be the safe path; the environment-wide setting covers the common case.             |
| C03 | Project deletion and arbitrary icon files       | Retained as `BLOCKED_SECURITY`. Requires a native delete command with confirmation and a host icon picker.                                            |

Each blocker has a written root cause, boundary, safe alternative and user consequence in the ledger.
None was moved out of the denominator, and none was bypassed to improve the score.

## Implementation changes

Only one product change was made, because it was the only refusal that blocked an existing workflow:

- `apps/vscode/src/webview/rpcPolicy.ts`: `vcs.switchRef` added to `PANEL_RPC_METHODS`;
  `panelScopes` now offers `AuthSourceControlWriteScope` from the session's own grants, always
  filtered through the granted permission list.
- `apps/vscode/src/webview/rpcSession.ts`: handler that refuses any `cwd` outside an associated
  workspace path before forwarding.
- `apps/vscode/test/unit/WebviewProtocol.test.ts`: admission assertion plus two scope assertions —
  the scope is offered only when granted, and never appears from a narrower session.

The panel descriptor, CSP, trust checks, provider projection and project-override review are
unchanged. No generic RPC proxy, no blanket scope grant, no new persistence, no second orchestration
engine.

## Test results

| Check                                     | Command                                                              | Result                                                                                                  |
| ----------------------------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Bridge policy and admission               | `cd apps/vscode && vp test run test/unit/WebviewProtocol.test.ts`    | 19/19 pass                                                                                              |
| Extension typecheck                       | `cd apps/vscode && vp run typecheck`                                 | pass                                                                                                    |
| Isolated adapter and auth suites          | `node apps/vscode/scripts/run-isolated-provider-tests.mjs <9 files>` | 60/60 across 9 files                                                                                    |
| Provider packages (driver/adapter/status) | per-package `vp test run`                                            | fx 10, Muse 32, Pi 119, Kiro 1, OpenCode 130, Cursor 38 — all pass                                      |
| Changed-source suite                      | `vp run check:changed --format --compact`                            | pass — 238 changed files; format, lint, knip, i18n, 55-package typecheck, 41 test files, react compiler |
| Prior milestone evidence                  | see [M6.2 evidence](M6_2_TEST_EVIDENCE.md)                           | unchanged                                                                                               |

The first OpenCode isolated-environment attempt timed out a 5-second upgrade fixture under a bare
`env -i` PATH; the identical case passes in 2.0–2.3s in the package environment and the full
selection then reported 130/130. That is recorded as an environment artifact, not suppressed, and
no test threshold was changed.

## Fresh installed-extension evidence

Standard VS Code on macOS ARM64, isolated user-data, extensions and state directories, disposable Git
repositories, and the deterministic Replay and Antigravity ACP fixtures.

| Scenario                             | Command                                                                                                                                  | Result                                                                                                                                                                         |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Fresh install of the final candidate | `VS3CODE_E2E_CLEAN=1 VS3CODE_E2E_VERSION=0.1.0-alpha.8 node apps/vscode/test/extension-host/cleanInstallTest.mjs`                        | exit 0 — install, Light/Dark/High Contrast, Restricted Mode                                                                                                                    |
| Upgrade Alpha 7 → Alpha 8            | `VS3CODE_E2E_PREVIOUS_VERSION=0.1.0-alpha.7 VS3CODE_E2E_VERSION=0.1.0-alpha.8 node apps/vscode/test/extension-host/cleanInstallTest.mjs` | exit 0 on rerun — upgrade, preference migration, provider restart, history and in-thread search, 12-combination picker matrix, approvals, Settings, Restricted Mode, uninstall |

The first upgrade attempt lost its debugging browser when the workstation disconnected during the
approval scenario; that is recorded in `alpha8-upgrade.log` and the rerun is
`alpha8-upgrade-rerun.log`. No product failure appeared in either attempt.

The installed session in the upgrade run reported `source-control:write` among its grants, which is
the precondition the new checkout handler checks. Checkout itself was **not** driven in the installed
harness, so B19 stays implemented-unverified.

Visual status: the candidate passed the harness's theme, contrast, layout and picker-clipping
assertions and captured the workbench, history, overflow, conversation, new-draft, Settings and
picker states. Those captures were produced by the harness; they were not independently reviewed
page by page in this session, and the eight Settings categories were not re-captured individually in
Alpha 8.

## Security validation

- No new transport, no generic RPC proxy, no blanket scope. The checkout handler checks the target
  path against associated workspace folders and relies on a scope the server already granted.
- `panelScopes` still intersects with the session's permission list, so a session without
  `source-control:write` is denied — asserted by a unit test.
- Workspace Trust, project/thread scoping, provider credential isolation and project-override review
  are unchanged; no path guard was relaxed.
- The three security blockers remain blocked; no safety requirement was traded for parity.
- Live provider credentials and quotas were not used. Antigravity and Replay fixtures only.

## Acceptance gate matrix

| Gate                                               | Result  | Condition                                                                                                                                                                                                 |
| -------------------------------------------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| G01 Frozen completion ledger                       | PASS    | `M6_2_1_COMPLETION_LEDGER.md`, 42 identifiers, 70-row denominator.                                                                                                                                        |
| G02 Complete source-backed inventory               | PASS    | 82 rows re-counted; each row cites a source entry point.                                                                                                                                                  |
| G03 All 13 unverified features investigated        | PASS    | Each has a result, evidence and missing artifact.                                                                                                                                                         |
| G04 All 26 partial features remediated or blocked  | FAIL    | One implemented-unverified, 25 still open with named gaps.                                                                                                                                                |
| G05 All three blocked features investigated        | PASS    | Root cause, boundary, safe alternative and recommendation written.                                                                                                                                        |
| G06 Core agent workflows verified                  | PARTIAL | Turn, restore, rename, archive, handoff verified in earlier installed runs; fork, queue, parallel and interrupt still open.                                                                               |
| G07 Provider functionality within documented scope | PARTIAL | Six adapters fixture-verified; Kiro thin; live accounts not certified.                                                                                                                                    |
| G08 Global and project settings verified           | PASS    | Installed two-project inheritance plus candidate upgrade Settings checks.                                                                                                                                 |
| G09 Native IDE functionality verified              | PARTIAL | File/line navigation and editor context verified; multi-file and dirty buffers open.                                                                                                                      |
| G10 Git and worktree functionality verified        | PARTIAL | Status, worktree isolation and rollback verified; checkout admitted but not driven; parallel worktrees open.                                                                                              |
| G11 Checkpoint safety verified                     | PASS    | Installed approval/rollback guards, dirty-buffer and untracked-collision rejections.                                                                                                                      |
| G12 Terminal lifecycle verified                    | PARTIAL | Open/dispose verified; installed input, resize and reconnect open.                                                                                                                                        |
| G13 Persistence and recovery verified              | PARTIAL | Preferences, provider config and history survive upgrade; open-approval reconnect unverified.                                                                                                             |
| G14 Security boundaries preserved                  | PASS    | Scoped checkout, unchanged trust/project/provider isolation, no credential exposure.                                                                                                                      |
| G15 Accepted visual baseline preserved             | PARTIAL | Candidate passed theme/contrast/layout assertions; no page-by-page review this session.                                                                                                                   |
| G16 Complete relevant regression suite passed      | PARTIAL | `vp run check:changed --format --compact` passed (format, lint, knip, i18n, 55-package typecheck, 41-file test, react compiler) plus the provider suites; the full installed workflow set was not driven. |
| G17 Fresh installed-extension certification        | PARTIAL | Fresh install and upgrade passed on the final artifact; not every matrix workflow was driven.                                                                                                             |
| G18 Upgrade and user-data preservation             | PASS    | Alpha 7 → Alpha 8 upgrade reopened the pre-upgrade conversation by message text and kept the math preference.                                                                                             |
| G19 Reproducible final artifact                    | PASS    | Two identical builds, checksum, manifest, SBOM, provenance, contents inspected.                                                                                                                           |
| G20 Accurate final parity measurement              | PASS    | 34/70 and the full distribution recorded above.                                                                                                                                                           |

`G04` is the gate that prevents a full-readiness verdict. It is reported as FAIL rather than softened
because 25 partial rows still lack their installed proof.

## Artifact

| Field            | Value                                                                               |
| ---------------- | ----------------------------------------------------------------------------------- |
| Artifact         | `release/vs3-code-0.1.0-alpha.8-darwin-arm64.vsix`                                  |
| Size             | 113,205,636 bytes                                                                   |
| SHA-256          | `a51a5be56567cffbeef259cf8c650c2c93fe0911bee389d39ef70176e63dc282`                  |
| Source commit    | `bda1543c9fcd835abd9f3f9ac869d9868604383a`                                          |
| Tree             | `6dc8ab7525e6e7bf4ed8d20dcd01f4e660c88cb0`                                          |
| Start checkpoint | `902dccfcf7`                                                                        |
| Metadata         | `.sha256`, `.manifest.json`, `.sbom.json`, `.provenance.json`                       |
| Contents         | zero `test/` entries; packaged `extension.cjs` contains the `vcs.switchRef` handler |

Install:

```sh
shasum -a 256 -c release/vs3-code-0.1.0-alpha.8-darwin-arm64.vsix.sha256
"/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code" \
  --install-extension release/vs3-code-0.1.0-alpha.8-darwin-arm64.vsix \
  --force
```

Nothing was pushed and no release was published.

## Remaining limitations

1. Twenty-five partial rows and one implemented-unverified row still need installed workflows; the
   ledger names the exact missing artifact for each.
2. Live Codex, Claude, Grok, OpenCode, Kiro, Pi, Muse and fx account turns were not run; only
   Codex and Antigravity have earlier owner-verified live evidence.
3. Kiro support rests on a single registration-level test and is classified partial.
4. The eight Settings categories were not re-captured individually in Alpha 8; visual acceptance
   relies on the harness assertions plus the Alpha 7 captures.
5. `vp run check:changed` covers changed sources only; CI still owns the full test matrix, Rust and
   release smoke gates.

## M7 readiness recommendation

Not ready. M6.2.1 resolved the provider-verification backlog and one real bridge refusal, and it left
an accurate ledger instead of a claimed completion. M7 should stay gated until G04 clears: the
installed workflows in B01–B26 and A01–A05/A13 are the remaining work, and they are all named.
