# Webview bridge architecture

```mermaid
flowchart LR
  A[Upstream React routes and client-runtime atoms] --> B[Webview transport adapter]
  B <-->|VS Code postMessage| C[AgentPanels and Effect RPC server]
  C --> D[Existing Extension Host client runtime]
  D <-->|Authenticated WebSocket| E[Managed T3 Code server]
  D --> F[Native environment, thread and checkpoint views]
```

The renderer accepts a host-provided environment descriptor and limited session view. It owns normal rendering and upstream navigation. The panel state stores a route and whether the panel was opened as a pinned thread. Credentials, connection profiles, and access to SecretStorage reside in the Extension Host.

The incoming envelope has Effect schemas for initialization requests, socket lifecycle, transport frames, route selection and HTTP link intents. The bridge recognizes only Effect request, acknowledgement, interrupt and ping frames. The host supplies headers and selects the existing environment session. The limited RPC group uses upstream schemas for payloads, result encoding and stream chunks. Request IDs and stream acknowledgements correlate operations inside one panel socket. Closing a panel interrupts the socket scope and outstanding bridge requests. An explicit run interrupt remains a separate orchestration command.

Workspace Trust and active environment checks run on the host. Project access follows canonical workspace associations. The main panel sees the associated workspace project threads. Pinned panels may read and operate only on their pinned thread. The shell subscription filters projects and thread rows before sending them. Thread-specific handlers check the server's thread-to-project association. Requests that create threads may specify root workspace strategy for an associated project. Conversation commands exclude project administration, checkpoint restoration, terminal control and arbitrary host commands. The trusted managed Settings panel has a separate allowlist for reviewed project updates, scoped overrides, and supported provider management. The native host retains workspace and checkpoint commands.

The panel CSP allows packaged scripts and other local resource URIs. The entry script carries a nonce. Inline styles are enabled for upstream dynamic styles and CSS variables. `connect-src 'none'` prohibits document network requests. The renderer supplies only the descriptor and session bootstrap responses locally. The upstream Markdown sanitizer still handles content. Panel navigation routes HTTP links through an explicit host capability.

Subscription recovery relies on fresh socket snapshots. The bridge currently starts shell and detail reads without a resume cursor, avoiding projection gaps when a webview reloads or the host replaces its session. Persistent history comes from the same server database that feeds native views. See [M3 test evidence](M3_TEST_EVIDENCE.md) for what has been exercised.
