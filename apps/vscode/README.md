# VS3 Code (macOS ARM64 Private Alpha)

VS3 Code is an unofficial open-source Visual Studio Code extension fork based on [T3 Code](https://github.com/pingdotgg/t3code), bringing T3 Code's multi-agent orchestration server, native IDE integrations, and React orchestration webview directly into VS Code.

## Requirements (Private Alpha)

- **OS / Arch:** macOS Apple Silicon (`darwin-arm64`)
- **VS Code:** `1.96.0` or newer
- **Node.js:** `26.x` or newer (required by the bundled managed server; configure `vs3code.nodePath` if not on default `PATH`)

## Features

- Native **Environments**, **Threads**, and **Checkpoints** views in the VS3 Code Activity Bar
- Full upstream T3 Code orchestration UI inside a CSP-hardened VS Code webview (`connect-src 'none'`, typed `postMessage` bridge)
- Isolated state directory (`globalStorage` or `vs3code.stateDir`, never touching `~/.t3/userdata`)
- Lease-supervised multi-window server coordination (`shared` or `isolated`)
- Native file navigation, editor context attachment, immutable `vs3-checkpoint:` diffs, fail-closed checkpoint restore, managed terminals, and passive Git synchronization

## Known Alpha Limitations

- Certified on **macOS ARM64 (`darwin-arm64`)** only. Linux, Windows, Remote-SSH, Dev Containers, and WSL hosts are unverified (`vs3code.experimental.allowRemoteHost` defaults to `false`).
- Requires external Node.js `>= 26` on the host machine.

## License

MIT License — see [LICENSE](./LICENSE). Preserves upstream copyright notices (`Copyright (c) 2026 T3 Tools Inc.`).
