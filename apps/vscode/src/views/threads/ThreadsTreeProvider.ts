import * as vscode from "vscode";

import type { ThreadViewModel } from "../../state/OrchestrationProjection.ts";
import type { ViewStateStore } from "../../state/ViewStateStore.ts";
import { iconForThreadStatus, labelForThreadStatus } from "../common/TreeIcons.ts";

export type ThreadTreeNode =
  | {
      readonly kind: "group";
      readonly group: "active" | "archived";
      readonly count: number;
    }
  | {
      readonly kind: "thread";
      readonly thread: ThreadViewModel;
    };

const MAX_RENDERED_THREADS_PER_GROUP = 250;

export class ThreadsTreeProvider implements vscode.TreeDataProvider<ThreadTreeNode> {
  readonly #store: ViewStateStore;
  readonly #onDidChangeTreeData = new vscode.EventEmitter<ThreadTreeNode | undefined>();
  readonly #storeSub: { dispose(): void };

  readonly onDidChangeTreeData = this.#onDidChangeTreeData.event;

  constructor(store: ViewStateStore) {
    this.#store = store;
    this.#storeSub = store.onDidChange((domains) => {
      if (domains.has("threads")) {
        this.#onDidChangeTreeData.fire(undefined);
      }
    });
  }

  refresh(): void {
    this.#onDidChangeTreeData.fire(undefined);
  }

  getTreeItem(element: ThreadTreeNode): vscode.TreeItem {
    if (element.kind === "group") {
      const label = element.group === "active" ? "Active Threads" : "Archived Threads";
      const item = new vscode.TreeItem(
        label,
        element.group === "active"
          ? vscode.TreeItemCollapsibleState.Expanded
          : vscode.TreeItemCollapsibleState.Collapsed,
      );
      item.id = `thread-group:${element.group}`;
      item.description = String(element.count);
      item.iconPath = new vscode.ThemeIcon(element.group === "active" ? "list-tree" : "archive");
      item.contextValue = `vs3code.threadGroup.${element.group}`;
      return item;
    }

    const { thread } = element;
    const item = new vscode.TreeItem(thread.title, vscode.TreeItemCollapsibleState.None);
    item.id = `thread:${thread.environmentId}:${thread.id}`;
    item.description = `${labelForThreadStatus(thread.displayStatus)} · ${thread.providerInstanceId}/${thread.model}`;
    item.iconPath = iconForThreadStatus(thread.displayStatus);
    item.contextValue = thread.archived
      ? "vs3code.thread.archived"
      : thread.displayStatus === "running" || thread.displayStatus === "awaiting_approval"
        ? "vs3code.thread.running"
        : "vs3code.thread.active";
    item.command = {
      command: "vs3code.openAgent",
      title: "Open Agent Thread",
      arguments: [element],
    };
    item.tooltip = new vscode.MarkdownString(
      [
        `**${thread.title}**`,
        `- Status: \`${labelForThreadStatus(thread.displayStatus)}\` (raw: \`${thread.rawStatus}\`)`,
        `- Provider / Model: \`${thread.providerInstanceId}\` / \`${thread.model}\``,
        `- Project: \`${thread.projectId}\``,
        `- Updated: ${thread.updatedAt}`,
        ...(thread.activeRunId ? [`- Active Run: \`${thread.activeRunId}\``] : []),
      ].join("\n"),
    );
    return item;
  }

  getParent(element: ThreadTreeNode): ThreadTreeNode | undefined {
    if (element.kind !== "thread") return;
    return this.getChildren().find(
      (group) =>
        group.kind === "group" && group.group === (element.thread.archived ? "archived" : "active"),
    );
  }

  getChildren(element?: ThreadTreeNode): ThreadTreeNode[] {
    const allThreads = this.#store.getThreads({ includeArchived: true });
    if (allThreads.length === 0) {
      return [];
    }

    if (!element) {
      const activeCount = allThreads.filter((t) => !t.archived).length;
      const archivedCount = allThreads.length - activeCount;
      const groups: ThreadTreeNode[] = [];
      if (activeCount > 0) {
        groups.push({ kind: "group", group: "active", count: activeCount });
      }
      if (archivedCount > 0) {
        groups.push({ kind: "group", group: "archived", count: archivedCount });
      }
      return groups;
    }

    if (element.kind === "group") {
      const wantArchived = element.group === "archived";
      return allThreads
        .filter((t) => t.archived === wantArchived)
        .slice(0, MAX_RENDERED_THREADS_PER_GROUP)
        .map((thread) => ({ kind: "thread", thread }));
    }

    return [];
  }

  dispose(): void {
    this.#storeSub.dispose();
    this.#onDidChangeTreeData.dispose();
  }
}
