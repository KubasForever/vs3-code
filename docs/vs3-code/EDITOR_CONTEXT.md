# Editor Context Integration

Commands:

- `vs3code.addCurrentFileToContext` (Command Palette + `editor/context`)
- `vs3code.addSelectionToContext` (Command Palette + `editor/context`)
- `vs3code.addSelectedFilesToContext` (Explorer `explorer/context`)
- `vs3code.askAgentAboutSelection` (Command Palette + `editor/context`, focuses composer without auto-sending)
- `vs3code.openActiveThread` (Command Palette)

Context is validated by `EditorContextService` against `WorktreeResolver` + `WorkspacePathGuard`, bounded to 64 KiB for selections and 1 MiB for files (binary files rejected), tagged with `(unsaved vN)` when `document.isDirty`, and attached in `apps/vscode/webview/main.ts` via upstream `useComposerDraftStore.getState().addReviewComment(...)` so users can inspect or remove context before submission.
