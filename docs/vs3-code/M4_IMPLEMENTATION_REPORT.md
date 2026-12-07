# M4 Implementation Report — Deep Native IDE Integration

**Branch:** `feat/vscode-foundation`  
**M3.1 Checkpoint:** `e4726f40c2`  
**Upstream Pin:** `886f8e20d2c706867ec29f0a7a21ccdd1f0765f8`

## 1. Summary

M4 integrates native Visual Studio Code IDE capabilities with the embedded upstream T3 Code React UI while keeping `apps/server` authoritative for orchestration, checkpoints, terminals, and Git mutations. Only one additional upstream file (`apps/web/src/editorPreferences.ts`, +11/-0 lines behind `import.meta.env.VS3CODE_WEBVIEW`) was modified so upstream file links and "Open in editor" actions route natively to VS Code without altering upstream browser or Electron builds.

## 2. M4 Acceptance Gates (G01–G24)

| Gate | Requirement                                      | Status | Concrete Evidence                                                                                                                                                     |
| ---- | ------------------------------------------------ | ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| G01  | M3.1 validation complete                         | PASS   | `docs/vs3-code/M3_1_VALIDATION_REPORT.md`, committed at `e4726f40c2`.                                                                                                 |
| G02  | Secure typed native IDE capability layer         | PASS   | `apps/vscode/src/ide/*`, Effect Schema `PanelMessage` (`openFile`, `openDiff`, `openTerminal`), `TrustGuard` + `WorktreeResolver`.                                    |
| G03  | Native file and line navigation                  | PASS   | `FileNavigationService.ts`, `IdeCapabilities.test.ts` (line/col, spaces, Unicode, `file://`, traversal/symlink block), real workbench `m4FileNavVerified: true`.      |
| G04  | Current file context integration                 | PASS   | `vs3code.addCurrentFileToContext` + `editor/context` menu -> upstream `ReviewCommentContext` chip without auto-sending.                                               |
| G05  | Selection and multi-file context integration     | PASS   | `vs3code.addSelectionToContext`, `vs3code.askAgentAboutSelection`, `vs3code.addSelectedFilesToContext` + real workbench capture `m4-editor-context.png`.              |
| G06  | Safe unsaved-document handling                   | PASS   | `EditorContextService` records `isDirty` + `documentVersion`; `CheckpointRestoreService` blocks restoration when dirty buffers exist in the target checkout.          |
| G07  | Native diff editor integration                   | PASS   | `NativeDiffService.ts` uses `vscode.diff` with read-only `vs3-checkpoint:` URIs and dirty-buffer labeling.                                                            |
| G08  | Immutable historical content provider            | PASS   | `CheckpointContentProvider.ts` + `CheckpointUri.ts` (`vs3-checkpoint:` scheme reading `git show <ref>` with 2 MiB & binary guards).                                   |
| G09  | Real Git checkpoint discovery                    | PASS   | Real Git fixture + `m4-editor-context.png` shows 10 real checkpoints discovered in native Checkpoints view.                                                           |
| G10  | Actual checkpoint comparison                     | PASS   | `vs3code.compareCheckpointFile` & `vs3code.compareCheckpointWithWorkingTree` via `NativeDiffService` + `CheckpointContentProvider`.                                   |
| G11  | Safe checkpoint restoration                      | PASS   | `CheckpointRestoreService.ts` uses authoritative `checkpoint.rollback` (`dispatchCommand`) with modal preview confirmation and pre-flight checks.                     |
| G12  | Restoration cancellation and conflict protection | PASS   | Pre-flight blocks active runs, concurrent threads in same checkout, `.git/index.lock`, and dirty editor buffers; revalidates immediately before mutation.             |
| G13  | Native managed-terminal integration              | PASS   | `TerminalBridge.ts` implements `vscode.Pseudoterminal` over `terminalOpen`, `terminalAttach`, `terminalWrite`, `terminalResize`.                                      |
| G14  | Terminal lifecycle and resource cleanup          | PASS   | Closing terminal view detaches stream without killing server process; `terminateAgentTerminal` invokes `terminalClose`; E2E `m4TerminalVerified: true`.               |
| G15  | Passive native Git synchronization               | PASS   | `GitIntegration.ts` uses `vscode.git` API (graceful fallback if absent), passively refreshes status, `gitRepositoryCount: 1` in E2E.                                  |
| G16  | Correct worktree identity                        | PASS   | `OrchestrationProjection.ts` (`worktreePath`), `WorktreeResolver.ts` distinguishes primary root vs isolated worktree and never substitutes primary root.              |
| G17  | Multi-agent worktree isolation                   | PASS   | `WorktreeResolver.getAuthorizedRoots(envId, threadId)` scopes file/diff/context/terminal strictly to the thread's `activeRoot`.                                       |
| G18  | Workspace Trust enforcement                      | PASS   | All IDE services call `TrustGuard.assertCanStartManagedServer()` / `assertCanRunWorkspaceWrite()`; Restricted Mode E2E passed.                                        |
| G19  | Path and capability security                     | PASS   | `WorkspacePathGuard.ts` + `IdeCapabilities.test.ts` verify canonical realpath, symlink escape blocking, `..` traversal rejection, scheme allowlist.                   |
| G20  | Original T3 Code UI preservation                 | PASS   | Context chips use upstream `ReviewCommentContext` (`useComposerDraftStore.addReviewComment`); zero custom chat/diff UI components created.                            |
| G21  | Visual regression validation                     | PASS   | `m4-editor-context.png` + M3/M3.1 upstream-paired captures verified.                                                                                                  |
| G22  | Real Extension Host E2E on both versions         | PASS   | Real VS Code `1.148.0` (`trusted-m4-workbench`, `VS3CODE_E2E_FULL=1`), VS Code `1.96.0`, and Restricted Mode all passed.                                              |
| G23  | Complete regression suite                        | PASS   | `apps/vscode`: 53/53 tests (12 files), `typecheck`, `vp lint`; `apps/web`: `typecheck`, `build`, Chromium tests; `i18n:check`; `contracts`/`client-runtime`/`server`. |
| G24  | Licensing, provenance and reproducibility        | PASS   | MIT `LICENSE` and `TRADEMARK.md` preserved; reproducible commands documented in `M4_TEST_EVIDENCE.md`.                                                                |
