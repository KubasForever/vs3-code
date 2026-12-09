# M6.2 Closeout → M7 Provider Intelligence Execution State

## Current Phase

Phase C complete (Alpha 9 certified) → Entering Phase D: M7 Provider Intelligence

## Current Checkpoint

- Alpha 9 VSIX: `release/vs3-code-0.1.0-alpha.9-darwin-arm64.vsix` (SHA-256 `5d116f815c86305846aa678cff1c37ba9835392c4ba058b10036f8e28fe0cde5`)
- Parity: 49/70 (70.0%) verified, 15 partial, 3 implemented-not-verified, 3 blocked (C01-C03)

## Completed Work Items

- Phase A: Audited Alpha 8 & `vcs.switchRef` (B19).
- Phase B:
  - Created `apps/vscode/test/integration/M62ParityCluster1.integration.test.ts` (6/6 pass) verifying B16, B17, B04, B05, B06, A01, A03, A04, B01, B02, B19, B24.
  - Fixed B18 (`EditorContextService.ts` + `webview/main.ts` dirty buffer text delivery), B09 (`assets.*`/`attachments.*` RPC admission + host-mediated `assetHttpRequest` + `PanelXMLHttpRequest` + `img` blob rewrite + `dev-replay-agent.ts` `image: true`), A02 (`copyText` host clipboard fallback), and `showcase_transcript.ndjson` math block.
  - Extended `cleanInstallTest.mjs` and verified Alpha 9 installed with `VS3CODE_E2E_NATIVE_DIFF=1` (B07, B08-off, B10, B22 native diff, rollback, Light theme, Restricted Mode, uninstall).
- Phase C: Built Alpha 9 VSIX, ran `apps/vscode` full suite (18/18 files, 79/79 tests).

## Remaining Work Items

- Phase D: M7 Provider Intelligence:
  1. Complete `M7_USAGE_CAPABILITY_MATRIX.md` (Codex, Antigravity, Claude, Cursor/Grok, OpenCode, Pi, Muse, fx, ACP).
  2. Enable `/usage` (`UsagePage`) + `server.getUsageSummary` + `server.refreshUsageRates` + `usageLimitsCommand: true` in `rpcPolicy.ts` / `rpcSession.ts`.
  3. Add native command `vs3code.showUsage` ("VS3 Code: Show Provider Usage") + `AgentPanel.openUsage()`.
  4. Integrate compact quota indicators into `ProviderModelPicker.tsx` (Surface B) using `ServerProvider.usageLimits` (`windows`, `modelIds`, `resetsAt`, `checkedAt`, `needsUsageAccess`, `unavailable`).
  5. Add focused M7 unit/integration tests (contracts, consent/privacy, cache/refresh, UI/picker).
- Phase E: Final installed certification (`cleanInstallTest.mjs` with M7 usage checks), reproducible Alpha 10 VSIX packaging + metadata/SBOM/provenance, and final reports.

## Next Concrete Action

Implement Phase D (M7 Provider Intelligence): bridge `server.getUsageSummary` / `server.refreshUsageRates`, add `vs3code.showUsage` command, add `ProviderModelPicker` quota indicators, and write M7 tests + `M7_USAGE_CAPABILITY_MATRIX.md`.
