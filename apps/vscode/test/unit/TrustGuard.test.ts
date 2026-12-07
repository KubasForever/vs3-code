import { WS_METHODS } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  TrustGuard,
  UnsupportedWorkspaceError,
  WorkspaceUntrustedError,
  type WorkspaceFolderSnapshot,
} from "../../src/security/TrustGuard.ts";

function makeFakeTrustProvider(initial: {
  isTrusted: boolean;
  folders: WorkspaceFolderSnapshot[];
}) {
  let isTrusted = initial.isTrusted;
  const listeners = new Set<() => void>();
  return {
    provider: {
      get isTrusted() {
        return isTrusted;
      },
      get workspaceFolders() {
        return initial.folders;
      },
      onDidGrantWorkspaceTrust(listener: () => void) {
        listeners.add(listener);
        return { dispose: () => listeners.delete(listener) };
      },
    },
    grantTrust() {
      isTrusted = true;
      for (const listener of listeners) {
        listener();
      }
    },
  };
}

describe("TrustGuard", () => {
  it("allows managed server and writes in trusted local and multi-root workspaces", () => {
    const { provider } = makeFakeTrustProvider({
      isTrusted: true,
      folders: [
        { name: "repo-a", scheme: "file", fsPath: "/tmp/repo-a" },
        { name: "repo-b", scheme: "file", fsPath: "/tmp/repo-b" },
      ],
    });
    const guard = new TrustGuard(provider);
    expect(guard.classify()).toEqual({
      kind: "trusted-local",
      roots: ["/tmp/repo-a", "/tmp/repo-b"],
      multiRoot: true,
    });
    expect(() => guard.assertCanStartManagedServer()).not.toThrow();
    expect(() => guard.assertCanRunWorkspaceWrite("writeFile")).not.toThrow();
    expect(() => guard.assertCanInvokeRpc(WS_METHODS.projectsMutate)).not.toThrow();
    guard.dispose();
  });

  it("blocks server startup, writes, and privileged RPCs in Restricted Mode", () => {
    const { provider } = makeFakeTrustProvider({
      isTrusted: false,
      folders: [{ name: "untrusted", scheme: "file", fsPath: "/tmp/untrusted" }],
    });
    const guard = new TrustGuard(provider);
    expect(guard.classify()).toEqual({ kind: "untrusted" });
    expect(() => guard.assertCanStartManagedServer()).toThrow(WorkspaceUntrustedError);
    expect(() => guard.assertCanRunWorkspaceWrite("launchAgent")).toThrow(WorkspaceUntrustedError);
    expect(() => guard.assertCanInvokeRpc(WS_METHODS.projectsMutate)).toThrow(
      WorkspaceUntrustedError,
    );
    expect(() => guard.assertCanInvokeRpc(WS_METHODS.serverUpdateSettings)).toThrow(
      WorkspaceUntrustedError,
    );
    guard.dispose();
  });

  it("emits trust transition and unlocks operations when workspace trust is granted", () => {
    const { provider, grantTrust } = makeFakeTrustProvider({
      isTrusted: false,
      folders: [{ name: "repo", scheme: "file", fsPath: "/tmp/repo" }],
    });
    const guard = new TrustGuard(provider);
    const transitions: string[] = [];
    guard.onDidChangeTrust((next) => transitions.push(next.kind));

    expect(() => guard.assertCanStartManagedServer()).toThrow(WorkspaceUntrustedError);
    grantTrust();
    expect(transitions).toEqual(["trusted-local"]);
    expect(() => guard.assertCanStartManagedServer()).not.toThrow();
    guard.dispose();
  });

  it("rejects virtual workspaces and empty windows by default", () => {
    const virtual = makeFakeTrustProvider({
      isTrusted: true,
      folders: [{ name: "vfs", scheme: "vscode-vfs", fsPath: "/vfs/repo" }],
    });
    const virtualGuard = new TrustGuard(virtual.provider);
    expect(virtualGuard.classify()).toEqual({
      kind: "unsupported-virtual",
      unsupportedSchemes: ["vscode-vfs"],
    });
    expect(() => virtualGuard.assertCanStartManagedServer()).toThrow(UnsupportedWorkspaceError);
    expect(() => virtualGuard.assertCanRunWorkspaceWrite("op")).toThrow(UnsupportedWorkspaceError);
    virtualGuard.dispose();

    const empty = makeFakeTrustProvider({ isTrusted: true, folders: [] });
    const emptyGuard = new TrustGuard(empty.provider);
    expect(emptyGuard.classify()).toEqual({ kind: "trusted-empty" });
    expect(() => emptyGuard.assertCanStartManagedServer()).toThrow(UnsupportedWorkspaceError);
    expect(() => emptyGuard.assertCanStartManagedServer({ allowEmptyWindow: true })).not.toThrow();
    emptyGuard.dispose();
  });
});
