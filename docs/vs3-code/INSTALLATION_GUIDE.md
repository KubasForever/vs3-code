# VS3 Code — Installation Guide (macOS ARM64 Private Alpha)

## Prerequisites

1. **macOS Apple Silicon (`darwin-arm64`)**
2. **Visual Studio Code `>= 1.96.0`**
3. **Node.js `>= 26.0.0`** (verify with `node -v`; if installed via nvm/fnm/Vite+ and not on GUI `PATH`, set `"vs3code.nodePath"` in VS Code Settings).

## Install from VSIX

```sh
# 1. Verify checksum
shasum -a 256 -c release/vs3-code-0.1.0-alpha.1-darwin-arm64.vsix.sha256

# 2. Install extension
code --install-extension release/vs3-code-0.1.0-alpha.1-darwin-arm64.vsix --force
```

## First Launch

1. Open a trusted local Git folder in VS Code.
2. Click the **VS3 Code (`V3`)** icon in the Activity Bar.
3. Run **VS3 Code: Start Server** from the Command Palette (or enable `vs3code.autoStart`).
4. Run **VS3 Code: Open Agent** to open the T3 Code webview.

## Uninstall

```sh
code --uninstall-extension kubasforever.vs3-code
```
