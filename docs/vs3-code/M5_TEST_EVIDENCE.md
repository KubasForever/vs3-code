# M5 Test Evidence

**Date:** 2026-12-07  
**Branch:** `feat/vscode-foundation`  
**Host:** macOS ARM64 (`VS Code 1.148.0`, Node `26.13.1`)

## Executed Checks

| Command                                        | Scope                                                                                                                                                                                                                                                                                                                | Result                      |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| `cd apps/vscode && vp lint src test webview`   | 62 files, 206 rules                                                                                                                                                                                                                                                                                                  | PASS (0 warnings, 0 errors) |
| `cd apps/vscode && vp run typecheck`           | `effect-tsgo tsrs --noEmit`                                                                                                                                                                                                                                                                                          | PASS                        |
| `cd apps/vscode && vp run test`                | 14 files (11 unit, 3 integration): `M5PlatformAndSecurity.test.ts` (5), `IdeCapabilities.test.ts` (4), `WebviewProtocol.test.ts` (14), `M4Hardening.integration.test.ts` (2), `ServerManager.integration.test.ts` (7), `MultiWindowHardening.integration.test.ts` (3), `ClientRuntime.integration.test.ts` (2), etc. | PASS (60/60 tests)          |
| `cd apps/vscode && vp run test:extension-host` | Real VS Code `1.148.0` Extension Host E2E (34 commands, M4 file nav, terminal attach/dispose, `vscode.git`, `devReplay`, reconnect, PID teardown)                                                                                                                                                                    | PASS                        |

## Unavailable Environments (Marked BLOCKED)

- Linux x64 local Extension Host (`G16`): BLOCKED — Linux x64 host unavailable.
- Windows x64 local Extension Host (`G17`): BLOCKED — Windows x64 host unavailable.
- Remote SSH (`G18`), Dev Containers (`G19`), WSL (`G20`): BLOCKED — remote/container/WSL hosts unavailable in sandbox.
