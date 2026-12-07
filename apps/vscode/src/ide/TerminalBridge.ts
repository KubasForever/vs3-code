import * as NodeCrypto from "node:crypto";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import * as vscode from "vscode";

import type { VsCodeClientRuntime } from "../runtime/VsCodeClientRuntime.ts";
import type { TrustGuard } from "../security/TrustGuard.ts";
import type { WorktreeResolver } from "./WorktreeResolver.ts";

interface ManagedTerminalHandle {
  readonly key: string;
  readonly threadId: ThreadId;
  readonly terminalId: string;
  readonly terminal: vscode.Terminal;
}

export class TerminalBridge implements vscode.Disposable {
  readonly #trust: TrustGuard;
  readonly #runtime: VsCodeClientRuntime;
  readonly #worktrees: WorktreeResolver;
  readonly #activeTerminals = new Map<string, ManagedTerminalHandle>();
  readonly #disposables: Array<vscode.Disposable> = [];

  constructor(trust: TrustGuard, runtime: VsCodeClientRuntime, worktrees: WorktreeResolver) {
    this.#trust = trust;
    this.#runtime = runtime;
    this.#worktrees = worktrees;
    this.#disposables.push(
      vscode.window.onDidCloseTerminal((closed) => {
        for (const [key, entry] of this.#activeTerminals.entries()) {
          if (entry.terminal === closed) {
            this.#activeTerminals.delete(key);
          }
        }
      }),
    );
  }

  async openAgentTerminal(params: {
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
    readonly terminalId?: string;
    readonly title?: string;
  }): Promise<vscode.Terminal> {
    this.#trust.assertCanStartManagedServer();
    const workspace = this.#worktrees.resolveThreadWorkspace(params.environmentId, params.threadId);
    if (!workspace) {
      throw new Error("Thread workspace is outside the authorized VS Code workspace.");
    }

    const terminalId = params.terminalId ?? `vs3-term-${NodeCrypto.randomUUID().slice(0, 8)}`;
    const key = `${params.threadId}:${terminalId}`;
    const existing = this.#activeTerminals.get(key);
    if (existing) {
      existing.terminal.show(true);
      return existing.terminal;
    }

    await this.#runtime.openTerminal({
      threadId: params.threadId,
      terminalId,
      cwd: workspace.activeRoot,
      worktreePath: workspace.worktreePath,
    });

    const writeEmitter = new vscode.EventEmitter<string>();
    const closeEmitter = new vscode.EventEmitter<number | void>();
    let streamHandle: { dispose(): Promise<void> } | undefined;
    let disposed = false;

    const pty: vscode.Pseudoterminal = {
      onDidWrite: writeEmitter.event,
      onDidClose: closeEmitter.event,
      open: (initialDimensions) => {
        if (disposed) return;
        streamHandle = this.#runtime.attachTerminal({
          threadId: params.threadId,
          terminalId,
          cwd: workspace.activeRoot,
          worktreePath: workspace.worktreePath,
          ...(initialDimensions
            ? { cols: initialDimensions.columns, rows: initialDimensions.rows }
            : {}),
          onEvent: (event) => {
            if (disposed) return;
            switch (event.type) {
              case "snapshot":
                if (event.snapshot.history) {
                  writeEmitter.fire(event.snapshot.history);
                }
                break;
              case "output":
                writeEmitter.fire(event.data);
                break;
              case "cleared":
                writeEmitter.fire("\x1bc");
                break;
              case "exited":
                writeEmitter.fire(
                  `\r\n\x1b[90m[Process exited with code ${event.exitCode ?? 0}]\x1b[0m\r\n`,
                );
                break;
              case "closed":
                closeEmitter.fire();
                break;
              case "error":
                writeEmitter.fire(`\r\n\x1b[31m[Terminal error: ${event.message}]\x1b[0m\r\n`);
                break;
            }
          },
          onError: (error) => {
            if (!disposed) {
              const message = error instanceof Error ? error.message : String(error);
              writeEmitter.fire(`\r\n\x1b[31m[Terminal disconnected: ${message}]\x1b[0m\r\n`);
            }
          },
        });
      },
      // Closing the VS Code terminal view detaches the stream without killing the server-owned process.
      close: () => {
        disposed = true;
        this.#activeTerminals.delete(key);
        void streamHandle?.dispose();
        writeEmitter.dispose();
        closeEmitter.dispose();
      },
      handleInput: (data) => {
        if (disposed) return;
        void this.#runtime.writeTerminal({
          threadId: params.threadId,
          terminalId,
          data,
        });
      },
      setDimensions: (dimensions) => {
        if (disposed) return;
        void this.#runtime.resizeTerminal({
          threadId: params.threadId,
          terminalId,
          cols: dimensions.columns,
          rows: dimensions.rows,
        });
      },
    };

    const terminal = vscode.window.createTerminal({
      name: params.title ?? `VS3 Agent (${terminalId.slice(0, 12)})`,
      pty,
    });
    this.#activeTerminals.set(key, {
      key,
      threadId: params.threadId,
      terminalId,
      terminal,
    });
    terminal.show(true);
    return terminal;
  }

  async terminateAgentTerminal(threadId: ThreadId, terminalId: string): Promise<void> {
    this.#trust.assertCanStartManagedServer();
    const key = `${threadId}:${terminalId}`;
    const existing = this.#activeTerminals.get(key);
    if (existing) {
      this.#activeTerminals.delete(key);
      existing.terminal.dispose();
    }
    await this.#runtime.closeTerminal({ threadId, terminalId });
  }

  getActiveTerminals(): ReadonlyArray<{
    readonly threadId: ThreadId;
    readonly terminalId: string;
  }> {
    return [...this.#activeTerminals.values()].map(({ threadId, terminalId }) => ({
      threadId,
      terminalId,
    }));
  }

  dispose(): void {
    for (const entry of this.#activeTerminals.values()) {
      entry.terminal.dispose();
    }
    this.#activeTerminals.clear();
    for (const disposable of this.#disposables) {
      disposable.dispose();
    }
    this.#disposables.length = 0;
  }
}
