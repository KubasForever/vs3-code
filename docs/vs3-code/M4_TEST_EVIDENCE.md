# M4 Test Evidence

**Branch:** `feat/vscode-foundation`  
**Platform:** macOS ARM64 (`VS Code 1.148.0`, `VS Code 1.96.0`, Node `26.13.1`)

## Automated Suites

| Command                                                                                          | Scope                                                      | Result                             |
| ------------------------------------------------------------------------------------------------ | ---------------------------------------------------------- | ---------------------------------- |
| `cd apps/vscode && vp run typecheck`                                                             | Extension + M4 IDE + tests                                 | PASS (`effect-tsgo tsrs --noEmit`) |
| `cd apps/vscode && vp run test`                                                                  | Unit (9 files, 41 tests) + Integration (3 files, 12 tests) | PASS (53/53 tests, 12 files)       |
| `vp lint apps/vscode/src apps/vscode/test apps/vscode/webview apps/web/src/editorPreferences.ts` | Lint & formatting rules                                    | PASS (0 warnings, 0 errors)        |
| `cd apps/web && vp run typecheck`                                                                | Upstream web app                                           | PASS                               |
| `vp run i18n:check`                                                                              | Web, Mobile, Desktop catalogs                              | PASS                               |
| `git diff --check`                                                                               | Whitespace / conflict markers                              | PASS                               |

## Real VS Code Extension Host E2E

- **VS Code `1.148.0` (`VS3CODE_E2E_FULL=1`):**
  - `mode: "trusted-m4-workbench"`, `passed: true`, `registeredCommandCount: 34`
  - `m4FileNavVerified: true` (opened `src/m4-demo.ts` at line 1 col 8; rejected `../../etc/passwd`)
  - `m4TerminalVerified: true` (opened `m4-e2e-term` via `terminalOpen` + `terminalAttach`, verified active tracking & clean disposal)
  - `gitRepositoryCount: 1` (via `vscode.git`)
  - Editor context attachment (`vs3code.addSelectionToContext`) rendered `m4-demo.ts` chip in upstream composer without auto-sending (`docs/vs3-code/evidence/m4/workbench/1.148.0/m4-editor-context.png`).
  - Real Git checkpoints discovered (10 rows visible in Checkpoints view).
- **VS Code `1.96.0`:** PASS (`workbench.mjs`).
- **Restricted Mode (`1.148.0`, `VS3CODE_E2E_MODE=restricted`):** PASS (`agentPanelDenied: true`).
