# Upstream UI architecture

M3 targets T3 Code source revision `886f8e20d2c706867ec29f0a7a21ccdd1f0765f8`. The branch history places the accepted M1 and M2 commits directly on that revision. The application sources were identical before the M3 work.

| Approach                                              | Decision        | Reason                                                                                                                                                                            |
| ----------------------------------------------------- | --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A. Bundle the web app with a VS Code platform adapter | Selected        | Keeps the production route tree, shell, editor, styles, keyboard behavior and projection consumers together. The adapter supplies a scoped transport through the Extension Host.  |
| B. Mount just the shell and conversation components   | Rejected        | Shell, sidebar, composer, and timeline depend on context and atoms initialized by the application. Mounting a separate tree would duplicate startup services and route behavior.  |
| C. Extract shared UI modules                          | Rejected for M3 | Extracting these route-level components would move style and state dependencies across packages. It would also require revalidating their existing web and Electron entry points. |

`apps/vscode/webview/vite.config.ts` extends the existing web build, including TanStack Router, the React compiler, Tailwind, and the notice generator. The renderer entry installs the adapter before dynamically importing `apps/web/src/main.tsx`. Vite emits relative imports and local assets. The extension resolves the module entry through the build manifest. The WebviewPanel has no remote document dependency.

The VS Code build enables hash history because the workbench owns the frame URL. It bypasses web onboarding because the Extension Host already owns workspace registration and server authentication. The primary target uses a synthetic origin for Effect's HTTP and WebSocket adapters. The origin is handled in the renderer and never dialed. Other builds continue to use their existing startup behavior.

The native Activity Bar views remain available for server lifecycle, environment and workspace registration, thread access, and read-only checkpoints. The main panel can follow any thread in the associated workspace. A panel opened to the side is pinned to one environment and thread. The upstream route drives selection and restoration. Host commands provide initial or subsequent thread routes.

Source components are inventoried in [UI component provenance](UI_COMPONENT_PROVENANCE.md). The host boundary is described in [Webview bridge architecture](WEBVIEW_BRIDGE_ARCHITECTURE.md).
