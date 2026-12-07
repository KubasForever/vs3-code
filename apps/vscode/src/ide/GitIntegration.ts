import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as vscode from "vscode";

import type { ViewStateStore } from "../state/ViewStateStore.ts";
import { isWithinRoot } from "./WorkspacePathGuard.ts";

interface VsCodeGitRepository {
  readonly rootUri: vscode.Uri;
  readonly state: {
    readonly HEAD?: { readonly name?: string };
    readonly workingTreeChanges: ReadonlyArray<unknown>;
    readonly indexChanges: ReadonlyArray<unknown>;
  };
  status(): Promise<void>;
}

interface VsCodeGitApi {
  readonly repositories: ReadonlyArray<VsCodeGitRepository>;
}

interface VsCodeGitExtension {
  getAPI(version: 1): VsCodeGitApi;
}

export interface GitRepositorySummary {
  readonly rootPath: string;
  readonly branch: string | null;
  readonly workingTreeChangeCount: number;
  readonly indexChangeCount: number;
}

export class GitIntegration implements vscode.Disposable {
  readonly #disposables: Array<vscode.Disposable> = [];
  #refreshTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(store: ViewStateStore) {
    this.#disposables.push(
      store.onDidChange((domains) => {
        if (domains.has("checkpoints") || domains.has("threads")) {
          this.schedulePassiveRefresh();
        }
      }),
    );
  }

  #getApi(): VsCodeGitApi | null {
    try {
      const ext = vscode.extensions.getExtension<VsCodeGitExtension>("vscode.git");
      if (!ext || !ext.isActive) return null;
      return ext.exports.getAPI(1);
    } catch {
      return null;
    }
  }

  listRepositories(): ReadonlyArray<GitRepositorySummary> {
    const api = this.#getApi();
    if (!api) return [];
    return api.repositories.map((repo) => ({
      rootPath: repo.rootUri.fsPath,
      branch: repo.state.HEAD?.name ?? null,
      workingTreeChangeCount: repo.state.workingTreeChanges.length,
      indexChangeCount: repo.state.indexChanges.length,
    }));
  }

  schedulePassiveRefresh(targetRoot?: string): void {
    if (this.#refreshTimer !== undefined) {
      clearTimeout(this.#refreshTimer);
    }
    this.#refreshTimer = setTimeout(() => {
      this.#refreshTimer = undefined;
      void this.refreshRepositories(targetRoot);
    }, 250);
  }

  async refreshRepositories(targetRoot?: string): Promise<void> {
    const api = this.#getApi();
    if (!api) return;
    for (const repo of api.repositories) {
      const repoRoot = repo.rootUri.fsPath;
      if (
        targetRoot &&
        !isWithinRoot(targetRoot, repoRoot) &&
        !isWithinRoot(repoRoot, targetRoot)
      ) {
        continue;
      }
      const indexLock = NodePath.join(repoRoot, ".git", "index.lock");
      if (NodeFS.existsSync(indexLock)) {
        continue;
      }
      await repo.status().catch(() => undefined);
    }
  }

  dispose(): void {
    if (this.#refreshTimer !== undefined) {
      clearTimeout(this.#refreshTimer);
      this.#refreshTimer = undefined;
    }
    for (const disposable of this.#disposables) {
      disposable.dispose();
    }
    this.#disposables.length = 0;
  }
}
