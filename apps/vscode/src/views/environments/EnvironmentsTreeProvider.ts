import type { EnvironmentId, OrchestrationProjectShell, ProjectId } from "@t3tools/contracts";
import * as vscode from "vscode";

import type { EnvironmentSummary, ViewStateStore } from "../../state/ViewStateStore.ts";
import type { WorkspaceSync } from "../../workspace/WorkspaceSync.ts";
import { iconForEnvironmentStatus } from "../common/TreeIcons.ts";

export type EnvironmentTreeNode =
  | {
      readonly kind: "environment";
      readonly summary: EnvironmentSummary;
    }
  | {
      readonly kind: "project";
      readonly environmentId: EnvironmentId;
      readonly project: OrchestrationProjectShell;
      readonly activeWorkspace: boolean;
    };

export class EnvironmentsTreeProvider implements vscode.TreeDataProvider<EnvironmentTreeNode> {
  readonly #store: ViewStateStore;
  readonly #workspaceSync: WorkspaceSync;
  readonly #onDidChangeTreeData = new vscode.EventEmitter<EnvironmentTreeNode | undefined>();
  readonly #storeSub: { dispose(): void };
  readonly #workspaceSub: { dispose(): void };

  readonly onDidChangeTreeData = this.#onDidChangeTreeData.event;

  constructor(store: ViewStateStore, workspaceSync: WorkspaceSync) {
    this.#store = store;
    this.#workspaceSync = workspaceSync;
    this.#storeSub = store.onDidChange((domains) => {
      if (domains.has("environments")) {
        this.#onDidChangeTreeData.fire(undefined);
      }
    });
    this.#workspaceSub = workspaceSync.onDidChange(() => {
      this.#onDidChangeTreeData.fire(undefined);
    });
  }

  refresh(): void {
    this.#onDidChangeTreeData.fire(undefined);
  }

  getTreeItem(element: EnvironmentTreeNode): vscode.TreeItem {
    if (element.kind === "environment") {
      const { summary } = element;
      const item = new vscode.TreeItem(
        summary.label,
        summary.projectCount > 0
          ? vscode.TreeItemCollapsibleState.Expanded
          : vscode.TreeItemCollapsibleState.Collapsed,
      );
      item.id = `env:${summary.environmentId}`;
      item.description = `${summary.connectionStatus} (${summary.kind})`;
      item.iconPath = iconForEnvironmentStatus(summary.connectionStatus);
      item.contextValue =
        summary.connectionStatus === "ready"
          ? "vs3code.environment.connected"
          : "vs3code.environment.disconnected";
      item.tooltip = new vscode.MarkdownString(
        [
          `**${summary.label}**`,
          `- Status: \`${summary.connectionStatus}\`${summary.stale ? " (stale)" : ""}`,
          `- Type: \`${summary.kind}\``,
          `- Projects: ${summary.projectCount}`,
          `- Threads: ${summary.threadCount}`,
        ].join("\n"),
      );
      return item;
    }

    const { project, activeWorkspace } = element;
    const item = new vscode.TreeItem(project.title, vscode.TreeItemCollapsibleState.None);
    item.id = `proj:${element.environmentId}:${project.id}`;
    item.description = activeWorkspace
      ? `Active Workspace: ${project.workspaceRoot}`
      : project.workspaceRoot;
    item.iconPath = new vscode.ThemeIcon(activeWorkspace ? "folder-active" : "folder");
    item.contextValue = activeWorkspace ? "vs3code.project.active" : "vs3code.project";
    item.tooltip = new vscode.MarkdownString(
      [
        `**${project.title}**`,
        `- Path: \`${project.workspaceRoot}\``,
        `- Workspace: ${activeWorkspace ? "Associated with active VS Code window" : "Not open in current window"}`,
      ].join("\n"),
    );
    return item;
  }

  getChildren(element?: EnvironmentTreeNode): EnvironmentTreeNode[] {
    if (!element) {
      return this.#store.getEnvironments().map((summary) => ({
        kind: "environment",
        summary,
      }));
    }
    if (element.kind === "environment") {
      const envId = element.summary.environmentId;
      const associatedIds: ReadonlySet<ProjectId> =
        this.#workspaceSync.getAssociatedProjectIds(envId);
      return this.#store.getProjects(envId).map((project) => ({
        kind: "project",
        environmentId: envId,
        project,
        activeWorkspace: associatedIds.has(project.id),
      }));
    }
    return [];
  }

  dispose(): void {
    this.#storeSub.dispose();
    this.#workspaceSub.dispose();
    this.#onDidChangeTreeData.dispose();
  }
}
