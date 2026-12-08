# VS3 Code — Installation Guide (macOS ARM64 Private Alpha)

## Prerequisites

1. **macOS Apple Silicon (`darwin-arm64`)**
2. **Visual Studio Code `>= 1.106.0`** (required for `contributes.viewsContainers.secondarySidebar`)
3. **Node.js `>= 26.0.0`** (verify with `node -v`; if installed via nvm/fnm/Vite+ and not on the GUI `PATH`, set `"vs3code.nodePath"` in VS Code Settings).

## Install from VSIX

```sh
# 1. Verify checksum
shasum -a 256 -c release/vs3-code-0.1.0-alpha.8-darwin-arm64.vsix.sha256

# 2. Install extension (works even if `code` is not on your shell PATH)
"/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code" \
  --install-extension release/vs3-code-0.1.0-alpha.8-darwin-arm64.vsix \
  --force
```

Alternatively, install directly in the VS Code UI:

1. Open VS Code and press `Cmd+Shift+P`.
2. Run **Extensions: Install from VSIX...**
3. Select `release/vs3-code-0.1.0-alpha.8-darwin-arm64.vsix`.

_(Optional: add `code` to your shell `PATH` via `Cmd+Shift+P` → **Shell Command: Install 'code' command in PATH**.)_

## First Launch

1. Open a trusted local Git folder in VS Code.
2. Open the **VS3 Code** view in the **Secondary Side Bar** (right sidebar) — or run **VS3 Code: Open Agent** (`Cmd+Shift+P`).
3. Use the compact conversation header to switch history, search, rename, pin, archive, split, start a new conversation (`+`), or open **Settings** (`...` → **Settings**).
4. **Settings** opens in a dedicated central **VS3 Code Settings** editor tab alongside your code and right sidebar. Enable a provider under **Agents → Providers** to start chatting.
5. Need the full standalone layout? Run **VS3 Code: Open Agent (Expanded Editor)** from the Command Palette or choose **Split** from the conversation overflow menu.

## Upgrading from `0.1.0-alpha.7`

Install `release/vs3-code-0.1.0-alpha.8-darwin-arm64.vsix` with `--force` (or via **Extensions: Install from VSIX...**) and reload the VS Code window. Existing workspace associations, threads, and local server data are preserved. Alpha 8 changes only the webview bridge: a workspace associated with the current window may now check out a branch (`vcs.switchRef`) when the server session already grants `source-control:write`.

## Native Settings and shortcuts

VS3 Code follows the current VS Code color theme. Use **Preferences: Color Theme** in the Command Palette to change it. Open **Preferences: Open Keyboard Shortcuts** and search for `@ext:kubasforever.vs3-code` to configure the extension commands. Recreate any wanted T3 Code mappings there. The extension does not edit your VS Code keybindings or erase your previous T3 Code preferences.

Use **VS3 Code: Show Server Status**, **VS3 Code: Show Diagnostics**, and **VS3 Code: Restart Server** in the Command Palette for lifecycle and troubleshooting. The Runtime page holds background and retention preferences.

## Set up Antigravity

1. Open a trusted local folder and open **VS3 Code Settings** from the conversation menu. Select **Providers**, then **Add provider → Antigravity**.
2. Choose a label and instance ID. For automatic discovery, leave **Binary path** empty. To use an existing Antigravity CLI, enter the path to its `agy` executable. Upstream requires version 1.5.1 or later and recommends 1.5.22 or later. See [T3 Code’s Antigravity guide](../user/providers-antigravity.md).
3. Add the instance, select it in **Providers**, and finish setup. If prompted, install the upstream-managed runtime or configure your existing CLI. Sign in using the provider’s supported browser flow. Credentials are stored by the managed server or provider profile.
4. Refresh provider status if needed. Confirm **Ready** and check the available models. Start a new thread, open the model picker, select Antigravity, and verify that the catalog and any advertised reasoning levels match your account. Send a short message only if you intend to use your provider quota.
5. Reload VS Code and reopen **Providers** to verify that the instance and binary path persisted.

## Uninstall

```sh
"/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code" \
  --uninstall-extension kubasforever.vs3-code
```
