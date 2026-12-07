# VS3 Code M6.1.1 release verification

Alpha 3 was built for macOS ARM64 from the local `feat/vscode-foundation` branch, based on Alpha 2 checkpoint `279ccd294a`. The package provenance records the source tree, toolchain, commands, lockfile, and artifact digest. Verification used the installed VSIX in a separate standard VS Code profile and a temporary server state. The live user profile and conversation database were kept separate from the fixtures.

## Provider authorization and Antigravity

The two Alpha 2 messages converge on the same permission. `WelcomePage` checks `canManageProviders` before showing “This connection cannot manage agents.” `ProviderSettingsPanel` uses `resolveRemoteOperateAccess` to decide whether to render “Limited permissions” and disable management controls. Both require `providers:manage` on the selected environment.

The extension already authenticated its loopback desktop-mode server through the same desktop-bootstrap exchange used by upstream `DesktopLocalEnvironmentAuth`. The bearer stayed in the Extension Host with credentials managed by `SecretStorageAdapter`. `allowSettingsWrite: true` opened a typed RPC route in the Settings webview and projected `settings:write`. The missing `providers:manage` caused the normal UI path to stop before dispatch. Separately, upstream `RpcAuthorization` requires `providers:manage` for `server.updateSettings` provider instance mutations and install/authentication methods. A successful general settings write therefore did not establish provider authority.

Alpha 3 queries the authenticated session and intersects its exact permissions with the webview’s allowed scopes. The updated Settings bridge grants provider management only for the active desktop-managed loopback environment in a trusted local workspace. It consumes the canonical server `permissions` response, since the wire-compatible `scopes` list omits newer permissions. Provider settings use the existing typed RPC and server transaction. The Extension Host validates allowed patch keys and Antigravity settings, projects redacted instance fields in snapshots and mutation replies, and retains server-side authorization. The conversation surface has a narrow exception for model favorites. Its provider RPCs remain read-only, with local branch status and workspace-scoped reads. Restricted Mode and cross-environment checks remain in force. The bearer and existing provider credential values stay host-side.

The pinned source contains a first-class Antigravity driver, its upstream install/discovery service, provider setup and authentication RPCs, and an ACP adapter. VS3 Code uses those directly. The wizard adds the instance and lets the user configure the CLI binary path. The adapter checks for executable files named `agy` or `antigravity`, probes the runtime, and uses the provider’s ACP model catalog and supported options. The external Google sign-in and account entitlements need live verification on the owner’s account. [Manual setup and live verification](INSTALLATION_GUIDE.md#set-up-antigravity)

## Native presentation

- `ChatView` uses the ordinary timeline and anchored composer in the sidebar for both drafts and persisted threads. It retains the upstream timeline’s measured composer inset and autoscroll. The draft heading is smaller and lives in the timeline area.
- Alpha 2’s webview HTML loaded the entry script but omitted its extracted CSS. Its background override also referred to itself as a fallback and tried to read VS Code tokens above the element that owns them. Alpha 3 loads the Vite entry stylesheet and maps host variables on `body` so they reach portaled menus. The sidebar uses the host sidebar background and Settings uses the editor background.
- Alpha 2’s docked picker stacked fixed-height model and effort panes at narrow widths. The inner panes could overflow the capped floating viewport and scroll independently. The VS3 variant keeps model and effort panes side by side, places provider choices in a horizontal toolbar, and constrains the popup and scrollable model list to the positioning primitive’s available dimensions. It keeps the upstream combobox, virtualized model list, effort controls, footer, and Base UI focus behavior.
- The zero-provider action can shrink within the composer toolbar without colliding with attachments or send. Header actions keep their order and the title can truncate. The overflow menu omits the former “New Branch Thread” item, which opened a blank draft. The upstream per-turn fork remains in the timeline.

The presentation rules apply to VS3 Code builds only. Standalone T3 Code, Electron, and mobile keep their existing presentation. This milestone changes the VS Code bridge and shared web component presentation. It carries no server, provider-driver, or wire-contract source changes.

## Reproduce the build

    vp install --frozen-lockfile
    vp run --filter t3 build:bundle
    SOURCE_DATE_EPOCH="$(git log -1 --format=%ct)" vp run --filter vs3-code package:vsix
    node apps/vscode/scripts/write-release-metadata.mjs release/vs3-code-0.1.0-alpha.3-darwin-arm64.vsix
    shasum -a 256 -c release/vs3-code-0.1.0-alpha.3-darwin-arm64.vsix.sha256

The provenance is a local build record. VSCE uses the checkpoint time for reproducible ZIP metadata. [Installation command](INSTALLATION_GUIDE.md#install-from-vsix)

## Comparison and regression results

The comparison uses screenshots captured from the shipped Alpha 2 VSIX in the same isolated workbench. The product owner’s screenshot files were unavailable in this run. [Alpha 2 provider restriction](../../release/evidence/m611-before/alpha2-provider-permissions.png) · [Alpha 2 picker](../../release/evidence/m611/alpha2-model-picker.png) · [Alpha 3 provider settings](../../release/evidence/m611/09-provider-settings.png) · [Alpha 3 zero-provider composer at 300px](../../release/evidence/m611/08-zero-provider.png)

- VS3 Code unit and integration suite passed 65 tests in 15 files. It covers shared-server lifecycle, concurrent startup, cross-environment and workspace guards, native context and checkpoint safety, and the new scope projection and settings redaction tests.
- The upstream RPC and environment authorization suites passed 46 tests. Antigravity installation and authentication suites passed 35 tests. Picker composition and provider settings logic passed 7 tests. VS3 Code and web typechecking, changed-file lint, and translation catalog checks passed.
- The VS Code Extension Host suite on 1.148.0 passed native file navigation, terminal integration, thread rename and archive/restore, replay streaming, reconnect, persistence, and cleanup. [Captured proof](../../release/evidence/m611/extension-host-results.json)
- The broader upstream provider/authorization run passed 89 of 91 tests. Two tests in the unchanged Antigravity driver suite failed. The “refreshes the selected executable and limits form capabilities to chat” test observed `supportsTextGeneration = false` where it expected `true`. “Keeps catalog default thinking levels when a chat session selects another level” timed out at 120 seconds. [Pinned driver tests](../../apps/server/src/provider/Drivers/AntigravityDriver.test.ts)

Remote workspaces continue to use their existing restrictions. VS3 Code limits the Settings bridge to supported mutations. Arbitrary provider environment variables and server secret-reference administration are outside that bridge. Two standard VS Code windows running the installed VSIX shared one server and supervisor. Closing the first window left the second connected. Closing the final window removed the client leases and server instance record. The integration suite exercised checkpoint safety. Restoring a real checkpoint in the installed workbench remains unverified. [Multi-window results](../../release/evidence/m611/installed-multi-window.log)

[Release acceptance matrix and visual evidence](../../release/evidence/m611/ACCEPTANCE.md)

Implementation references include the [webview permissions policy](../../apps/vscode/src/webview/rpcPolicy.ts), [RPC bridge](../../apps/vscode/src/webview/rpcSession.ts), [original model picker](../../apps/web/src/components/chat/ProviderModelPicker.tsx), [VS3 Code presentation styles](../../apps/vscode/webview/sidebar.css), and [installed-workbench test](../../apps/vscode/test/extension-host/cleanInstallTest.mjs).
