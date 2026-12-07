# Platform Compatibility Matrix

| Target               | Extension Host                   | Managed Server / Node >= 26 | Status                               | Evidence                                                             |
| -------------------- | -------------------------------- | --------------------------- | ------------------------------------ | -------------------------------------------------------------------- |
| macOS ARM64 (local)  | Verified (`1.96.0`, `1.148.0`)   | Verified (`Node 26.13.1`)   | **SUPPORTED & VERIFIED**             | Real Extension Host E2E, `workbench.mjs`, 60/60 `apps/vscode` tests  |
| macOS x64 (local)    | Same Darwin architecture         | Same Node/POSIX paths       | **UNVERIFIED**                       | Not run on x64 hardware                                              |
| Linux x64 (local)    | Portable (`workspace` kind)      | POSIX discovery implemented | **BLOCKED (unverified)**             | Linux x64 host unavailable in sandbox                                |
| Linux ARM64 (local)  | Portable (`workspace` kind)      | POSIX discovery implemented | **UNVERIFIED**                       | Linux ARM64 host unavailable                                         |
| Windows x64 (local)  | `node.exe` + drive/UNC guards    | `windowsHide: true`         | **BLOCKED (unit-tested paths only)** | Windows host unavailable in sandbox; `WorkspacePathGuard` tested     |
| Remote SSH           | `"extensionKind": ["workspace"]` | Runs on SSH host loopback   | **BLOCKED (arch/unit only)**         | SSH host unavailable; `TrustGuard` & `WorkspaceIdentity` unit-tested |
| Dev Containers       | `"extensionKind": ["workspace"]` | Runs inside container       | **BLOCKED (arch/unit only)**         | Docker/Dev Containers unavailable in sandbox                         |
| WSL                  | `"extensionKind": ["workspace"]` | Runs inside WSL distro      | **BLOCKED (arch/unit only)**         | Windows/WSL unavailable in sandbox                                   |
| Browser-only VS Code | Out of scope                     | Out of scope                | **UNSUPPORTED**                      | Requires Node >= 26 Extension Host                                   |
