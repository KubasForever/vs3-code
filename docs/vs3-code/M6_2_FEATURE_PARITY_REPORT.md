# M6.2 relevant feature parity

> This report records the M6.2 state at `902dccfcf7`. M6.2.1 superseded it with provider adapter
> verification, one scoped checkout bridge change and a frozen ledger; see the
> [M6.2.1 completion report](M6_2_1_COMPLETION_REPORT.md). The verdict below is historical.

## Verdict

**`M6_2_PARTIALLY_READY`**

The relevant scope is inventoried and measurable, the assigned Phase A defects are closed, and most relevant rows run on the upstream contracts. Partially supported and implemented-not-verified rows remain in the denominator, so M7 stays gated.

## Scope and implementation

The local macOS ARM64 extension retains the Alpha 6 layout, eight Settings categories, upstream components, and managed-server boundary. The scope includes conversations, providers, project settings, permissions, native IDE flows, Git, worktrees, checkpoints, and managed terminals. The [feature matrix](FEATURE_PARITY_MATRIX.md) classifies native replacements, product exclusions, security restrictions, and deferred platforms separately. A verified row requires an operation with supporting evidence. The denominator includes partial, missing, unverified, and security-blocked rows within that scope.

Phase A closed at `e04990e7b7`, with its installed verification follow-up at `f2fedeabc7`. The bridge projects only supported local project fields and merges edits without replacing hidden upstream configuration. An installed fixture demonstrated project A's saved permission default, project B's inherited default, actual composer selection, restart, and reset. The isolated provider runner reproduced two consecutive 26-test passes. See the [technical closeout](M6_1_3_TECHNICAL_CLOSEOUT_REPORT.md).

Phase B adds scoped content search in history, find within a thread, workspace file suggestions, and guarded thread lifecycle mutations. The bridge validates the active workspace, project, thread, or canonical filesystem target before calling the existing upstream methods. Pinned panels cannot run broad history or file discovery. The native Create Thread command resolves configured model and permission defaults from the associated project and the live provider catalog.

## Measured parity

**28/70 relevant rows verified (40.0%)** across 82 inventoried features. The remaining relevant rows comprise 26 partial, 13 implemented with open verification, 3 security-blocked and 0 classified as missing. Native replacements, explicit exclusions, deferred platforms, and the retired legacy adapter are outside the relevant denominator.

## Provider evidence

The owner previously verified live Codex and Antigravity authentication, model visibility and completed responses in Alpha 3, including Antigravity-to-Codex handoff in an existing conversation. Alpha 7 evidence covers isolated Antigravity ACP and Replay, settings persistence, picker controls, and the isolated upstream driver suite. Live account checks were not repeated with the owner's credentials. [Alpha 3 owner verification](M6_1_1_TECHNICAL_CLOSEOUT_REPORT.md#11-product-owner-live-verification-010-alpha3-daily-use-vs-code)

## Acceptance gates

| Gate                                         | Result  | Evidence or open condition                                                                                                                                                                            |
| -------------------------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| G01 Technical closeout                       | Pass    | H01–H09 in the Phase A report.                                                                                                                                                                        |
| G02 Complete source-backed feature inventory | Partial | The matrix inventories the audited surfaces. Installed evidence is incomplete for provider-specific dynamic workflows.                                                                                |
| G03 Explicit relevant scope                  | Pass    | Matrix scope and denominator include unverified and security-blocked relevant paths.                                                                                                                  |
| G04 Agent conversations                      | Partial | Replay, restoration, rename and archive have evidence. Fork, simultaneous runs, queue order and other lifecycle reversals still need installed verification.                                          |
| G05 Providers                                | Partial | Pinned Antigravity ACP and Replay were exercised with fixtures. The remaining live authentication, account and adapter-specific workflows are unverified.                                             |
| G06 Context Handoff                          | Pass    | Installed Alpha 7 completed three turns in one conversation across two fixture providers and recorded both handoffs. The real-server integration verifies the transferred prompt content.             |
| G07 Permissions and approvals                | Partial | Server and bridge authorization tests pass. Installed fixture approval accepted a worktree write. Reject, cancel and reconnect during approval require installed proof.                               |
| G08 Global and project settings              | Pass    | Two-project installed test covers inheritance, runtime defaults, save, restart and reset. Project and server authorization suites cover denied writes.                                                |
| G09 Native editor integration                | Partial | Installed editor context and file suggestions passed, along with Extension Host file/line navigation. Multi-file and unsaved-buffer context coverage remains partial.                                 |
| G10 Git and worktrees                        | Partial | Disposable Git fixture and native Git tests cover core controls. Agent-assisted PR and parallel worktree flows remain open.                                                                           |
| G11 Checkpoint safety                        | Pass    | Installed approval fixture created a checkpoint in a disposable worktree. Rollback rejected unsaved buffers and untracked collisions, honored cancellation and preserved ignored data and root files. |
| G12 Managed terminal lifecycle               | Partial | Host integration covers attachment/disposal. Input, resize and reconnect in the installed workbench remain open.                                                                                      |
| G13 Commands and shortcuts                   | Partial | The installed visual harness verified default and customized shortcut dispatch. Individual workbench commands remain to be exercised across contexts.                                                 |
| G14 Persistence and recovery                 | Partial | Project settings and Alpha 6 replay data survived the installed upgrade and restart flows. Run recovery, pending approval reconnect and cleanup still need scenario-level evidence.                   |
| G15 Security boundaries                      | Pass    | Local bridge/project policy suites, RPC permission tests and canonical path checks. No transport expansion or provider credentials exposed to the webview.                                            |
| G16 Alpha 6 appearance                       | Partial | Six-theme Settings and live switching passed. Side-by-side review covers the installed Settings baseline, with the larger requested paired conversation evidence incomplete.                          |
| G17 Original upstream behavior               | Partial | Isolated standalone startup and original web/browser tests passed. Full standalone desktop and mobile walkthroughs were outside the available evidence.                                               |
| G18 Relevant regression suite                | Partial | Automated suites and reruns are recorded in the evidence report. Full installed scenario coverage remains open.                                                                                       |
| G19 Installed Alpha 6 upgrade                | Pass    | Final installed rerun reopened the existing conversation by message text, preserved the math preference, and validated fixture provider configuration after restart.                                  |
| G20 Accurate parity measurement              | Pass    | The matrix reports the denominator, distribution and verified ratio.                                                                                                                                  |

## Release decision

Alpha 7 is a local private-alpha checkpoint at `release/vs3-code-0.1.0-alpha.7-darwin-arm64.vsix` (SHA-256 `629e72566357547e863475fa1cf96fdbd9d3f2cb53de20f68a02065054c829dc`, built from source `325f2b72e8`). Nothing was pushed and no release was published.

**Verdict: `M6_2_PARTIALLY_READY`.** The remaining installed scenarios and feature-specific verification prevent a full parity verdict. Keep M7 gated. Cross-platform certification, remote environments, and the intentional exclusions in the matrix remain open or deferred.

See the [test evidence](M6_2_TEST_EVIDENCE.md) and [installation guide](INSTALLATION_GUIDE.md).
