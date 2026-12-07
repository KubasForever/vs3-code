# M3 test evidence

Source pin `886f8e20d2c706867ec29f0a7a21ccdd1f0765f8`. Accepted M2 head `2348e3a100`. The test platform was macOS ARM64, with Node 26.13.1 for the managed server and VS Code 1.96.0 and 1.148.0 for Extension Host verification.

## Independent M2 verification

The untouched accepted M2 checkout passed 35 extension tests across 10 files in 49.16 seconds. The bundled Extension Host suite on VS Code 1.148.0 verified command registration, native sidebar activation, project association, thread creation and rename, archive/restore, read-only details, a real Replay turn with 21 streamed items, reconnect, projection persistence and server teardown. A standard real-host run on VS Code 1.96.0 initially used the system's Node 24 and failed its server runtime check. It passed under the repository's Node 26 Vite+ launcher. The historical 2,062-test report was read as context. This turn exercised targeted suites.

The M3 tests extend native reconciliation evidence. A valid update at the same sequence as another row reaches the store, and replaying that row preserves a single native entry. A new subscription generation prevents a cancelled shell or checkpoint fetch from updating a replacement subscription's state. Native views and the main panel are visible together in the workbench captures.

## Commands and outcomes

Run the following from the owning package unless a path is absolute or the command is listed as repository-root.

| Command                                                                                                                                                                                                                   | Outcome                                                                                                                                                                                                                                                                         |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cd apps/vscode && vp run test` before M3                                                                                                                                                                                 | PASS, 35 tests in 10 files, 49.16 s                                                                                                                                                                                                                                             |
| `cd apps/vscode && vp run test` after the initial bridge tests                                                                                                                                                            | PASS, 41 tests in 11 files, 51.22 s                                                                                                                                                                                                                                             |
| `cd apps/vscode && vp run test` (final M3)                                                                                                                                                                                | PASS, 49 tests in 11 files (37 unit, 12 integration), 29.90 s                                                                                                                                                                                                                   |
| `cd apps/vscode && vp run test:unit` (final M3)                                                                                                                                                                           | PASS, 37 tests in 8 files (including 14 in `WebviewProtocol.test.ts`), 1.60 s                                                                                                                                                                                                   |
| `cd apps/vscode && vp run typecheck`                                                                                                                                                                                      | PASS, extension and test driver TypeScript                                                                                                                                                                                                                                      |
| `cd apps/vscode && vp run build`                                                                                                                                                                                          | PASS, Extension Host and local Vite assets                                                                                                                                                                                                                                      |
| `cd apps/web && vp run build`                                                                                                                                                                                             | PASS, original production build, 41.43 s. Vite reported existing dependency externalization, chunk size and third-party eval warnings.                                                                                                                                          |
| `cd apps/web && vp run typecheck`                                                                                                                                                                                         | PASS, existing Effect suggestions                                                                                                                                                                                                                                               |
| `cd apps/web && vp test run --project unit src/components/chat/MessagesTimeline.logic.test.ts src/components/chat/ProviderModelPicker.logic.test.ts src/connection/platform.test.ts`                                      | PASS, 85 tests from the two matching files, 8.49 s                                                                                                                                                                                                                              |
| `cd apps/web && vp test run --project browser src/components/ChatMarkdown.browser.test.tsx src/components/chat/ComposerModelEffort.browser.test.tsx src/components/chat/ProviderModelPicker.composition.browser.test.tsx` | PASS, 39 tests in 3 files, 9.98 s                                                                                                                                                                                                                                               |
| `vp run i18n:check` at repository root                                                                                                                                                                                    | PASS, Web, Mobile and Desktop catalogs match source                                                                                                                                                                                                                             |
| `vp lint` on changed source and test files and `git diff --check`                                                                                                                                                         | PASS                                                                                                                                                                                                                                                                            |
| `cd apps/vscode && vp run test:extension-host` and the same command with the 1.96.0 executable                                                                                                                            | PASS on both. The initial attempt on 1.96.0 using ambient Node 24 was retried with Node 26.                                                                                                                                                                                     |
| `cd apps/vscode && VS3CODE_E2E_FULL=1 vp exec node test/extension-host/workbench.mjs` (1.148.0) and standard run on 1.96.0                                                                                                | PASS on both. Verified multi-turn Replay, model picker, notification-free captures, reload/restoration, dark mode, Supervised Write approval (`Approve`), active-turn `Stop` cancellation, live Markdown XSS sanitization, and pinned beside panel (`vs3code.openAgentBeside`). |
| `cd apps/vscode && VS3CODE_E2E_MODE=restricted vp exec node test/extension-host/workbench.mjs`                                                                                                                            | PASS on 1.148.0. Workspace Trust enabled, panel startup denied, no managed server. Screenshot retained.                                                                                                                                                                         |

The browser tests used the repository's Playwright configuration. The test-t3-app skill's preview tools were unavailable, and the unified browser reported that its browser access host was unavailable. The workbench tests use the actual Electron renderer via Playwright. They do not substitute a browser-hosted copy of the extension UI.

## Workbench evidence and scenarios

- **A, core conversation:** The native workspace association and first Replay turn are seeded via managed-server APIs. The actual workbench composer submitted the second turn and displayed the deterministic response. The suite read the response back from the server. Both versions verified webview reload with the persisted reply. A separate 1.148.0 run opened a new draft in the upstream sidebar, selected the Replay Write approval model, and created the persisted thread from the real composer. The initial approval fixture completed automatically, so that run does not prove a pending approval response.
- **B, native synchronization:** Native thread state, rename, and the boundary from a native open command to the original-style panel were exercised. Integrated multiple-pinned-panel and web-to-native selection sequences remain open.
- **C, approvals and cancellation:** The bridge allowlist covers these actions. The Full access workbench run completed the Replay tool turn without a user approval. The Supervised probe timed out waiting for the runtime mode option. Accept, reject and cancel remain open.
- **D, failure recovery:** Native connection interruption, stale marking, reconnect and snapshot reconciliation passed. An interrupted webview stream and automatic recovery during a turn are still open.
- **E, security:** Restricted Mode denial is demonstrated in the real workbench. Unit tests cover message shapes and correlation controls, header stripping, unsafe links, command allowlists and provider settings projection. Full in-renderer malicious output and cross-panel scenarios remain open.
- **F, visual:** The [fidelity report](M3_VISUAL_FIDELITY_REPORT.md) lists the paired captures and outstanding visual states.

The trusted harness runs with a temporary VS Code profile and uses VS Code's trusted mode flag. The Restricted Mode probe omits that flag. Neither test launches the managed server against the developer's live userdata.

### Git checkpoint evidence

Each completed two-turn run used an isolated Git repository with an initial commit. The native Checkpoints view showed checkpoint metadata in the 1.148.0 full workbench capture. The early suite refresh reported zero rows before the second turn. After both turns, a read-only query of each fixture's `orchestration_v2_projection_checkpoints` found three records. The `ref` field of each record resolved as a commit with `git -C <fixture> cat-file -t <ref>`. No restore or diff was exercised.

### Development retries and provider incident

Early workbench attempts exposed a custom VS Code origin mismatch, outdated Node selection in one launcher, and mismatched stream acknowledgement windows. The local adapter now supplies a synthetic transport origin and advertises a one-chunk window across postMessage while preserving the server socket's own negotiation.

Two early follow-ups reached the Codex adapter because the original composer fell back when the bridge removed configured provider instance identities. Codex reported 34,766 and 34,752 total tokens respectively. Billing was not checked. The bridge now preserves safe model eligibility fields while removing driver secrets and paths. The current workbench harness disables the two upstream default providers in isolated server settings, strips inherited provider auth environment variables, and fails before sending if the editor's visible model is not Replay Multi turn.

## Baseline reproduction

From a clean checkout of the pinned revision, run the app with its own local state.

```sh
vp i
mkdir -p .t3
vp run dev --home-dir "$PWD/.t3" --no-seed
```

In another terminal, create an isolated Git fixture. Use the actual pair link emitted by that dev instance. Capture application content at 1280 × 800 dark and 720 × 800 light for Showcase, or at 1082 × 799 light for the paired Multi turn comparison. Open the thread returned by the CLI and send the second prompt through the real composer only after the control shows Replay Multi turn.

```sh
fixture="$PWD/.t3/M3 Replay Fixture"
git init "$fixture"
git -C "$fixture" -c user.name='Replay fixture' -c user.email=fixture@example.invalid \
  commit --allow-empty -m 'Baseline'
vp exec node apps/server/src/bin.ts project add --base-dir .t3 --title 'M3 Replay Fixture' "$fixture"
vp exec node apps/server/src/bin.ts thread start --base-dir .t3 --provider devReplay \
  --model multi-turn --title 'VS3 Code M1 Replay Proof' --json "$fixture" \
  'Run deterministic replay proof for VS3 Code M1.'
```

The next prompt is `VS3 Code workbench second turn`. The paired comparison crops the full VS Code screenshot to editor coordinates `(353, 68)–(1435, 867)` and joins it to the unmodified upstream content capture. Exact scroll and settled state remain subject to timing and the first prompt authors differ between the CLI and native harness.
