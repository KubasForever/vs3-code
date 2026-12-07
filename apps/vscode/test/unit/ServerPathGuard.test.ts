import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { describe, expect, it } from "vite-plus/test";

import {
  UnsafeStateDirectoryError,
  validateIsolatedStateDir,
} from "../../src/server/ServerPathGuard.ts";

describe("ServerPathGuard", () => {
  it("allows isolated state directories outside ~/.t3", () => {
    const tmpHome = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "vs3-home-"));
    try {
      const isolated = NodePath.join(tmpHome, ".vs3-code", "state");
      expect(validateIsolatedStateDir(isolated, tmpHome)).toContain(".vs3-code");
    } finally {
      NodeFS.rmSync(tmpHome, { recursive: true, force: true });
    }
  });

  it("rejects ~/.t3 and ~/.t3/userdata", () => {
    const tmpHome = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "vs3-home-"));
    try {
      expect(() => validateIsolatedStateDir(NodePath.join(tmpHome, ".t3"), tmpHome)).toThrow(
        UnsafeStateDirectoryError,
      );
      expect(() =>
        validateIsolatedStateDir(NodePath.join(tmpHome, ".t3", "userdata"), tmpHome),
      ).toThrow(UnsafeStateDirectoryError);
    } finally {
      NodeFS.rmSync(tmpHome, { recursive: true, force: true });
    }
  });

  it("rejects symlinks resolving into ~/.t3/userdata", () => {
    const tmpHome = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "vs3-home-"));
    try {
      const t3Userdata = NodePath.join(tmpHome, ".t3", "userdata");
      NodeFS.mkdirSync(t3Userdata, { recursive: true });
      const symlinkPath = NodePath.join(tmpHome, "disguised-state");
      NodeFS.symlinkSync(t3Userdata, symlinkPath);
      expect(() => validateIsolatedStateDir(symlinkPath, tmpHome)).toThrow(
        UnsafeStateDirectoryError,
      );
    } finally {
      NodeFS.rmSync(tmpHome, { recursive: true, force: true });
    }
  });

  it("rejects empty state directory", () => {
    expect(() => validateIsolatedStateDir("   ")).toThrow(UnsafeStateDirectoryError);
  });
});
