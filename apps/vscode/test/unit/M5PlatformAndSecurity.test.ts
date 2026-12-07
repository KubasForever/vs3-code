import * as Option from "effect/Option";
import { describe, expect, it } from "vite-plus/test";

import {
  InMemorySecretStorage,
  SecretStorageAdapter,
} from "../../src/auth/SecretStorageAdapter.ts";
import { SecretRedactor } from "../../src/diagnostics/Redactor.ts";
import { isWithinRoot, parseFileReference } from "../../src/ide/WorkspacePathGuard.ts";
import { TrustGuard } from "../../src/security/TrustGuard.ts";
import { decodePanelMessage, decodeRpcFrame } from "../../src/webview/protocol.ts";
import { buildHostWorkspaceIdentity } from "../../src/workspace/WorkspaceIdentity.ts";

describe("M5 Remote environments, cross-platform paths, and adversarial security", () => {
  it("prevents workspace identity collisions across local, SSH, WSL, and container hosts", () => {
    const local = buildHostWorkspaceIdentity({
      canonicalPath: "/workspace/app",
      platform: "linux",
      arch: "x64",
      hostname: "devbox",
    });
    const sshA = buildHostWorkspaceIdentity({
      canonicalPath: "/workspace/app",
      remoteName: "ssh-remote",
      authority: "ssh-remote+prod-1",
      platform: "linux",
      arch: "x64",
      hostname: "prod-1",
    });
    const sshB = buildHostWorkspaceIdentity({
      canonicalPath: "/workspace/app",
      remoteName: "ssh-remote",
      authority: "ssh-remote+prod-2",
      platform: "linux",
      arch: "x64",
      hostname: "prod-2",
    });
    const wsl = buildHostWorkspaceIdentity({
      canonicalPath: "/workspace/app",
      remoteName: "wsl",
      authority: "wsl+Ubuntu",
      platform: "linux",
      arch: "x64",
      hostname: "win-host",
    });

    const ids = new Set([local.id, sshA.id, sshB.id, wsl.id]);
    expect(ids.size).toBe(4);
    expect(local.remoteName).toBeNull();
    expect(sshA.remoteName).toBe("ssh-remote");
    expect(wsl.remoteName).toBe("wsl");
  });

  it("classifies trusted-remote workspaces separately from trusted-local, untrusted, and virtual", () => {
    const remoteGuard = new TrustGuard({
      isTrusted: true,
      remoteName: "ssh-remote",
      workspaceFolders: [{ name: "app", scheme: "file", fsPath: "/home/dev/app" }],
      onDidGrantWorkspaceTrust: () => ({ dispose: () => undefined }),
    });
    expect(remoteGuard.classify()).toEqual({
      kind: "trusted-remote",
      remoteName: "ssh-remote",
      roots: ["/home/dev/app"],
      multiRoot: false,
    });
    expect(() => remoteGuard.assertCanStartManagedServer()).toThrow(/unverified in this alpha/);
    expect(() => remoteGuard.assertCanRunWorkspaceWrite("checkpointRestore")).toThrow(
      /mutations are blocked/,
    );
    remoteGuard.dispose();

    const optedInRemoteGuard = new TrustGuard({
      isTrusted: true,
      remoteName: "ssh-remote",
      allowRemoteHost: true,
      workspaceFolders: [{ name: "app", scheme: "file", fsPath: "/home/dev/app" }],
      onDidGrantWorkspaceTrust: () => ({ dispose: () => undefined }),
    });
    expect(() => optedInRemoteGuard.assertCanStartManagedServer()).not.toThrow();
    expect(() => optedInRemoteGuard.assertCanRunWorkspaceWrite("checkpointRestore")).not.toThrow();
    optedInRemoteGuard.dispose();

    const virtualGuard = new TrustGuard({
      isTrusted: true,
      workspaceFolders: [{ name: "vfs", scheme: "vscode-vfs", fsPath: "/repo" }],
      onDidGrantWorkspaceTrust: () => ({ dispose: () => undefined }),
    });
    expect(virtualGuard.classify().kind).toBe("unsupported-virtual");
    expect(() => virtualGuard.assertCanStartManagedServer()).toThrow(/Blocked/);
    virtualGuard.dispose();
  });

  it("parses Windows drive-letter paths and enforces case-insensitive containment on win32", () => {
    expect(parseFileReference("C:\\Users\\dev\\repo\\src\\main.ts:42:7")).toEqual({
      rawPath: "C:\\Users\\dev\\repo\\src\\main.ts",
      line: 42,
      column: 7,
    });
    expect(parseFileReference("D:/work/app/index.ts#L10")).toEqual({
      rawPath: "D:/work/app/index.ts",
      line: 10,
    });
    expect(isWithinRoot("/repo/SRC/app.ts", "/repo/src", true)).toBe(true);
    expect(isWithinRoot("/repo/SRC/app.ts", "/repo/src", false)).toBe(false);
    expect(isWithinRoot("/repo/../escape/app.ts", "/repo", true)).toBe(false);
  });

  it("isolates stored server secrets across distinct state directories", async () => {
    const backing = new InMemorySecretStorage();
    const adapter = new SecretStorageAdapter(backing, new SecretRedactor());

    const secretsA = await adapter.getOrCreateServerSecrets("/remote/host-a/state");
    const secretsB = await adapter.getOrCreateServerSecrets("/remote/host-b/state");
    expect(secretsA.bootstrapSecret).not.toBe(secretsB.bootstrapSecret);
    expect(secretsA.readinessSecret).not.toBe(secretsB.readinessSecret);
    expect(backing.keys().length).toBe(2);
  });

  it("rejects adversarial oversized bridge frames, forged RPC tags, and null-byte file paths", () => {
    expect(
      Option.isNone(
        decodePanelMessage({
          type: "frame",
          id: 1,
          data: "x".repeat(25 * 1024 * 1024),
        }),
      ),
    ).toBe(true);
    expect(
      Option.isNone(
        decodeRpcFrame({
          _tag: "Request",
          id: "1",
          tag: "t".repeat(200),
          payload: {},
        }),
      ),
    ).toBe(true);
    expect(parseFileReference("src/app.ts\0.png")).toBeNull();
  });
});
