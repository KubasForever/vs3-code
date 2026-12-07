# VS3 Code — Upgrade & Recovery Guide

## Upgrading the VSIX

Re-installing a newer `.vsix` over an existing installation (`code --install-extension <new.vsix> --force`) preserves:

- Isolated state database (`userdata/statev2.sqlite` inside `globalStorage` or `vs3code.stateDir`).
- VS Code `SecretStorage` bootstrap/readiness secrets keyed by `stateDirHash`.

If a previous server lease is still active during upgrade, reload the VS Code window (`Developer: Reload Window`) so the new `server/dist/bin.mjs` starts cleanly.

## Recovery

- **Stale lock / PID files:** `MultiWindowCoordinator` validates PID ownership and lease timestamps before recovering stale locks without killing unrelated processes.
- **Corrupted or stuck server:** Run **VS3 Code: Stop Server** followed by **VS3 Code: Start Server** (or **VS3 Code: Restart Server**).
- **Clean reset:** Stop VS3 Code, back up `statev2.sqlite` from your `globalStorage` / `vs3code.stateDir` directory, and restart. Never point `vs3code.stateDir` at `~/.t3/userdata`.
