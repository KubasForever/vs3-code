import * as vscode from "vscode";

import type { CheckpointViewModel } from "../../state/OrchestrationProjection.ts";
import type { ViewStateStore } from "../../state/ViewStateStore.ts";
import { iconForCheckpointStatus } from "../common/TreeIcons.ts";

export interface CheckpointTreeNode {
  readonly kind: "checkpoint";
  readonly checkpoint: CheckpointViewModel;
}

const MAX_RENDERED_CHECKPOINTS = 250;

export class CheckpointsTreeProvider implements vscode.TreeDataProvider<CheckpointTreeNode> {
  readonly #store: ViewStateStore;
  readonly #onDidChangeTreeData = new vscode.EventEmitter<CheckpointTreeNode | undefined>();
  readonly #storeSub: { dispose(): void };

  readonly onDidChangeTreeData = this.#onDidChangeTreeData.event;

  constructor(store: ViewStateStore) {
    this.#store = store;
    this.#storeSub = store.onDidChange((domains) => {
      if (domains.has("checkpoints")) {
        this.#onDidChangeTreeData.fire(undefined);
      }
    });
  }

  refresh(): void {
    this.#onDidChangeTreeData.fire(undefined);
  }

  getTreeItem(element: CheckpointTreeNode): vscode.TreeItem {
    const { checkpoint } = element;
    const item = new vscode.TreeItem(checkpoint.label, vscode.TreeItemCollapsibleState.None);
    item.id = `checkpoint:${checkpoint.environmentId}:${checkpoint.threadId}:${checkpoint.id}`;
    item.description = `${checkpoint.threadTitle} · ${checkpoint.changedFileCount} file(s) (+${checkpoint.additions}/-${checkpoint.deletions})`;
    item.iconPath = iconForCheckpointStatus(checkpoint.status);
    item.contextValue = "vs3code.checkpoint";
    item.command = {
      command: "vs3code.openCheckpointDetails",
      title: "Open Checkpoint Details",
      arguments: [element],
    };
    item.tooltip = new vscode.MarkdownString(
      [
        `**${checkpoint.label}** (read-only)`,
        `- Thread: ${checkpoint.threadTitle} (\`${checkpoint.threadId}\`)`,
        `- Status: \`${checkpoint.status}\``,
        `- Captured: ${checkpoint.capturedAt}`,
        `- Changed files: ${checkpoint.changedFileCount} (+${checkpoint.additions} / -${checkpoint.deletions})`,
        ...(checkpoint.runId ? [`- Run: \`${checkpoint.runId}\``] : []),
      ].join("\n"),
    );
    return item;
  }

  getChildren(element?: CheckpointTreeNode): CheckpointTreeNode[] {
    if (element) {
      return [];
    }
    return this.#store
      .getCheckpoints()
      .slice(0, MAX_RENDERED_CHECKPOINTS)
      .map((checkpoint) => ({ kind: "checkpoint", checkpoint }));
  }

  dispose(): void {
    this.#storeSub.dispose();
    this.#onDidChangeTreeData.dispose();
  }
}
