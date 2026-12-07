import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { describe, expect, it } from "vite-plus/test";

import {
  NodeRuntimeError,
  discoverNodeRuntime,
  parseNodeMajor,
} from "../../src/server/NodeRuntimeDiscovery.ts";

describe("NodeRuntimeDiscovery", () => {
  it("parses standard Node semver strings", () => {
    expect(parseNodeMajor("v26.13.1")).toBe(26);
    expect(parseNodeMajor("26.0.0")).toBe(26);
    expect(parseNodeMajor("v24.22.1\n")).toBe(24);
    expect(parseNodeMajor("invalid")).toBeNull();
  });

  it("accepts a compatible Node >=26 runtime from explicit setting", async () => {
    const result = await discoverNodeRuntime({
      configuredPath: process.execPath,
      probe: async () => "v26.13.1",
    });
    expect(result.executablePath).toBe(process.execPath);
    expect(result.major).toBe(26);
    expect(result.source).toBe("setting");
  });

  it("rejects missing explicit Node runtime", async () => {
    await expect(
      discoverNodeRuntime({
        configuredPath: "/nonexistent/path/to/node",
      }),
    ).rejects.toMatchObject({
      name: "NodeRuntimeError",
      kind: "missing",
    });
  });

  it("rejects incompatible Node runtime (e.g. VS Code Electron Node 24)", async () => {
    await expect(
      discoverNodeRuntime({
        configuredPath: process.execPath,
        probe: async () => "v24.22.1",
      }),
    ).rejects.toMatchObject({
      name: "NodeRuntimeError",
      kind: "incompatible",
    });
  });

  it("rejects unexecutable or failing Node probe", async () => {
    await expect(
      discoverNodeRuntime({
        configuredPath: process.execPath,
        probe: async () => {
          throw new Error("EACCES");
        },
      }),
    ).rejects.toMatchObject({
      name: "NodeRuntimeError",
      kind: "unexecutable",
    });
  });

  it("reports missing when PATH and home contain no compatible Node binary", async () => {
    const emptyDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "vs3-node-empty-"));
    try {
      await expect(
        discoverNodeRuntime({
          homeDir: emptyDir,
          systemPath: emptyDir,
        }),
      ).rejects.toBeInstanceOf(NodeRuntimeError);
    } finally {
      NodeFS.rmSync(emptyDir, { recursive: true, force: true });
    }
  });
});
