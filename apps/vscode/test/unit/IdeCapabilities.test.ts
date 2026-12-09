import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as Option from "effect/Option";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { parseCheckpointUri } from "../../src/ide/CheckpointUri.ts";
import {
  parseFileReference,
  resolveAuthorizedWorkspacePath,
} from "../../src/ide/WorkspacePathGuard.ts";
import { decodePanelMessage } from "../../src/webview/protocol.ts";

const tempDirs: Array<string> = [];

function makeTempDir(prefix: string): string {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      NodeFS.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("M4 IDE path security and URI validation", () => {
  it("parses relative, absolute, file://, line/column, spaces, and Unicode references", () => {
    expect(parseFileReference("src/app.ts:42:7")).toEqual({
      rawPath: "src/app.ts",
      line: 42,
      column: 7,
    });
    expect(parseFileReference("docs/český soubor/notes.md#L10C2-L14C9")).toEqual({
      rawPath: "docs/český soubor/notes.md",
      line: 10,
      column: 2,
      endLine: 14,
      endColumn: 9,
    });
    expect(parseFileReference("file:///tmp/demo%20space/index.ts#L5")).toEqual({
      rawPath: "/tmp/demo space/index.ts",
      line: 5,
    });
    expect(parseFileReference("javascript:alert(1)")).toBeNull();
    expect(parseFileReference("command:workbench.action.reloadWindow")).toBeNull();
    expect(parseFileReference("vscode:file/tmp/x")).toBeNull();
  });

  it("blocks path traversal and symlink escapes outside authorized workspace/worktree", () => {
    const root = makeTempDir("vs3-ws-");
    const outside = makeTempDir("vs3-outside-");
    const insideFile = NodePath.join(root, "src", "český soubor", "main.ts");
    const outsideFile = NodePath.join(outside, "secret.txt");

    NodeFS.mkdirSync(NodePath.dirname(insideFile), { recursive: true });
    NodeFS.writeFileSync(insideFile, "export const ok = true;\n");
    NodeFS.writeFileSync(outsideFile, "TOP_SECRET\n");

    const escapeLink = NodePath.join(root, "escape-link.txt");
    NodeFS.symlinkSync(outsideFile, escapeLink);

    const valid = resolveAuthorizedWorkspacePath("src/český soubor/main.ts:1:1", [root]);
    expect(valid).not.toBeNull();
    expect(valid?.exists).toBe(true);
    expect(valid?.relativePath).toBe(NodePath.join("src", "český soubor", "main.ts"));

    expect(resolveAuthorizedWorkspacePath("../outside/secret.txt", [root])).toBeNull();
    expect(resolveAuthorizedWorkspacePath(outsideFile, [root])).toBeNull();
    expect(resolveAuthorizedWorkspacePath(escapeLink, [root])).toBeNull();
  });

  it("validates immutable vs3-checkpoint URIs and rejects traversal", () => {
    expect(
      parseCheckpointUri({
        scheme: "vs3-checkpoint",
        path: "/env-1/thread-1/cp-1/src/%C4%8Desk%C3%BD%20soubor/app.ts",
        query: "side=before",
      }),
    ).toEqual({
      environmentId: "env-1",
      threadId: "thread-1",
      checkpointId: "cp-1",
      side: "before",
      relativePath: "src/český soubor/app.ts",
    });

    expect(
      parseCheckpointUri({
        scheme: "vs3-checkpoint",
        path: "/env-1/thread-1/cp-1/..%2F..%2Fetc%2Fpasswd",
        query: "side=before",
      }),
    ).toBeNull();
    expect(
      parseCheckpointUri({
        scheme: "file",
        path: "/env-1/thread-1/cp-1/app.ts",
        query: "side=before",
      }),
    ).toBeNull();
  });

  it("validates M4 webview bridge messages with Effect Schema", () => {
    expect(
      Option.isSome(
        decodePanelMessage({
          type: "openFile",
          path: "src/index.ts",
          threadId: "thread-1",
          line: 12,
          column: 4,
        }),
      ),
    ).toBe(true);
    expect(
      Option.isNone(
        decodePanelMessage({
          type: "openFile",
          path: "src/index.ts",
          line: 0,
        }),
      ),
    ).toBe(true);
    expect(
      Option.isSome(
        decodePanelMessage({
          type: "openDiff",
          threadId: "thread-1",
          checkpointId: "cp-1",
          path: "src/index.ts",
          mode: "checkpoint-to-working-tree",
        }),
      ),
    ).toBe(true);
    expect(
      Option.isSome(
        decodePanelMessage({
          type: "openTerminal",
          threadId: "thread-1",
          terminalId: "term-1",
        }),
      ),
    ).toBe(true);
    expect(
      Option.isSome(
        decodePanelMessage({
          type: "openUsage",
        }),
      ),
    ).toBe(true);
    expect(
      Option.isSome(
        decodePanelMessage({
          type: "copyText",
          text: "t3://thread/123",
        }),
      ),
    ).toBe(true);
    expect(
      Option.isSome(
        decodePanelMessage({
          type: "assetHttpRequest",
          requestId: "asset-1",
          method: "POST",
          path: "/api/attachments/upload/att-1",
          contentType: "image/png",
          bodyBase64: "iVBORw0KGgo=",
        }),
      ),
    ).toBe(true);
    expect(
      Option.isNone(
        decodePanelMessage({
          type: "assetHttpRequest",
          requestId: "asset-2",
          method: "DELETE",
          path: "/attachments/att-1",
        }),
      ),
    ).toBe(true);
  });
});
