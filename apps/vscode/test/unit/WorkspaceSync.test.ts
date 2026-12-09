import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { EnvironmentId, ProjectId, type OrchestrationProjectShell } from "@t3tools/contracts";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { OutputLogger } from "../../src/diagnostics/OutputLogger.ts";
import { scopeShellStream } from "../../src/webview/rpcPolicy.ts";
import { SecretRedactor } from "../../src/diagnostics/Redactor.ts";
import {
  TrustGuard,
  WorkspaceUntrustedError,
  type WorkspaceFolderSnapshot,
} from "../../src/security/TrustGuard.ts";
import { WorkspaceSync } from "../../src/workspace/WorkspaceSync.ts";

function makeProject(id: string, title: string, workspaceRoot: string): OrchestrationProjectShell {
  return {
    id: ProjectId.make(id),
    title,
    workspaceRoot,
    defaultModelSelection: null,
    scripts: [],
    createdAt: "2026-12-07T00:00:00.000Z" as OrchestrationProjectShell["createdAt"],
    updatedAt: "2026-12-07T00:00:00.000Z" as OrchestrationProjectShell["updatedAt"],
  };
}

describe("WorkspaceSync", () => {
  const tempDirs: string[] = [];

  const mkDir = (prefix: string) => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  };

  afterEach(() => {
    for (const d of tempDirs.splice(0)) {
      NodeFS.rmSync(d, { recursive: true, force: true });
    }
  });

  function makeHarness(initialFolders: WorkspaceFolderSnapshot[], initialTrusted = true) {
    let folders = initialFolders;
    let trusted = initialTrusted;
    const folderListeners = new Set<() => void>();
    const trustListeners = new Set<() => void>();

    const logger = new OutputLogger(
      { appendLine: () => undefined, show: () => undefined, dispose: () => undefined },
      new SecretRedactor(),
    );
    const trustGuard = new TrustGuard({
      get isTrusted() {
        return trusted;
      },
      get workspaceFolders() {
        return folders;
      },
      onDidGrantWorkspaceTrust(l) {
        trustListeners.add(l);
        return { dispose: () => trustListeners.delete(l) };
      },
    });
    const sync = new WorkspaceSync(
      {
        getWorkspaceFolders: () => folders,
        onDidChangeWorkspaceFolders: (l) => {
          folderListeners.add(l);
          return { dispose: () => folderListeners.delete(l) };
        },
      },
      trustGuard,
      logger,
    );

    return {
      sync,
      trustGuard,
      setFolders(next: WorkspaceFolderSnapshot[]) {
        folders = next;
        for (const l of folderListeners) l();
      },
      grantTrust() {
        trusted = true;
        for (const l of trustListeners) l();
      },
      dispose() {
        sync.dispose();
        trustGuard.dispose();
      },
    };
  }

  it("associates single-folder, multi-root, and symlinked folders deterministically", () => {
    const rootA = mkDir("vs3-ws-a-");
    const rootB = mkDir("vs3-ws-b-");
    const symlinkToA = NodePath.join(mkDir("vs3-ws-link-"), "alias-a");
    NodeFS.symlinkSync(rootA, symlinkToA);

    const envId = EnvironmentId.make("env-1");
    const h = makeHarness([
      { name: "alias-a", scheme: "file", fsPath: symlinkToA },
      { name: "dup-a", scheme: "file", fsPath: rootA },
      { name: "repo-b", scheme: "file", fsPath: rootB },
    ]);

    try {
      h.sync.updateEnvironmentProjects(envId, [
        makeProject("proj-a", "Repo A", rootA),
        makeProject("proj-b", "Repo B", rootB),
      ]);

      // Symlink + original path deduplicated to canonical rootA; both projects associated
      expect(h.sync.snapshot.localFolders.length).toBe(2);
      const ids = h.sync.getAssociatedProjectIds(envId);
      expect(ids.has(ProjectId.make("proj-a"))).toBe(true);
      expect(ids.has(ProjectId.make("proj-b"))).toBe(true);
    } finally {
      h.dispose();
    }
  });

  it("handles workspace folder changes without deleting server projects and tracks missing folders", () => {
    const rootA = mkDir("vs3-ws-change-a-");
    const missing = NodePath.join(rootA, "does-not-exist");
    const envId = EnvironmentId.make("env-1");

    const h = makeHarness([{ name: "repo-a", scheme: "file", fsPath: rootA }]);
    try {
      h.sync.updateEnvironmentProjects(envId, [makeProject("proj-a", "Repo A", rootA)]);
      expect(h.sync.getAssociatedProjectIds(envId).size).toBe(1);

      // Remove folder A and add a missing folder -> association updates cleanly
      h.setFolders([{ name: "missing", scheme: "file", fsPath: missing }]);
      expect(h.sync.getAssociatedProjectIds(envId).size).toBe(0);
      expect(h.sync.snapshot.associationsByEnv.get(envId)?.missingFolders.length).toBe(1);
    } finally {
      h.dispose();
    }
  });

  it("requires explicit registration, prevents duplicates, and blocks untrusted or virtual workspaces", async () => {
    const root = mkDir("vs3-ws-reg-");
    const envId = EnvironmentId.make("env-1");
    const h = makeHarness([{ name: "repo", scheme: "file", fsPath: root }], false);

    try {
      // Untrusted: no associations and explicit registration denied
      h.sync.updateEnvironmentProjects(envId, []);
      expect(h.sync.snapshot.associationsByEnv.size).toBe(0);
      await expect(
        h.sync.registerExplicitFolder(envId, h.sync.snapshot.localFolders[0]!, async () =>
          ProjectId.make("p1"),
        ),
      ).rejects.toThrow(WorkspaceUntrustedError);

      // Grant trust -> explicit registration succeeds once
      h.grantTrust();
      let createCalls = 0;
      const createdId = await h.sync.registerExplicitFolder(
        envId,
        h.sync.snapshot.localFolders[0]!,
        async () => {
          createCalls += 1;
          return ProjectId.make("p1");
        },
      );
      expect(createdId).toBe(ProjectId.make("p1"));
      expect(createCalls).toBe(1);

      // Once project exists in server snapshot, re-registering returns existing ID without creating duplicate
      h.sync.updateEnvironmentProjects(envId, [makeProject("p1", "repo", root)]);
      const reused = await h.sync.registerExplicitFolder(
        envId,
        h.sync.snapshot.localFolders[0]!,
        async () => {
          createCalls += 1;
          return ProjectId.make("p2");
        },
      );
      expect(reused).toBe(ProjectId.make("p1"));
      expect(createCalls).toBe(1);

      // Virtual workspace folders are never associated
      h.setFolders([{ name: "vfs", scheme: "vscode-vfs", fsPath: "/vfs/repo" }]);
      expect(h.sync.snapshot.unsupportedSchemes).toEqual(["vscode-vfs"]);
      expect(h.sync.snapshot.associationsByEnv.size).toBe(0);
    } finally {
      h.dispose();
    }
  });

  it("permits newly registered workspace projects in scopeShellStream without race while isolating other roots", () => {
    const allowedRoot = "/workspace/open-folder";
    const mapItem = scopeShellStream(
      () => false,
      undefined,
      (root) => root === allowedRoot,
    );

    const allowedProj = makeProject("p-open", "open-folder", allowedRoot);
    const foreignProj = makeProject("p-other", "other-folder", "/workspace/other-folder");

    const allowedEvent = mapItem({ kind: "project.updated", project: allowedProj } as never);
    expect(allowedEvent).toEqual({ kind: "project.updated", project: allowedProj });

    const foreignEvent = mapItem({ kind: "project.updated", project: foreignProj } as never);
    expect((foreignEvent as { kind: string }).kind).not.toBe("project.updated");
  });
});
