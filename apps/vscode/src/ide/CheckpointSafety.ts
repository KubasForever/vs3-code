import * as NodeChildProcess from "node:child_process";
import * as NodePath from "node:path";

export function verifyGitCommitRef(cwd: string, ref: string): Promise<boolean> {
  if (!ref || ref.startsWith("-") || /[\s\0~^:?*[\\]/.test(ref)) {
    return Promise.resolve(false);
  }
  return new Promise((resolve) => {
    NodeChildProcess.execFile(
      "git",
      ["-C", cwd, "rev-parse", "--verify", "--quiet", `${ref}^{commit}`],
      (error) => resolve(error === null),
    );
  });
}

export function resolveGitIndexLockPath(cwd: string): Promise<string | null> {
  return new Promise((resolve) => {
    NodeChildProcess.execFile(
      "git",
      ["-C", cwd, "rev-parse", "--git-path", "index.lock"],
      { encoding: "utf8" },
      (error, stdout) => {
        if (error) {
          resolve(NodePath.join(cwd, ".git", "index.lock"));
          return;
        }
        const trimmed = stdout.trim();
        if (!trimmed) {
          resolve(null);
          return;
        }
        resolve(NodePath.isAbsolute(trimmed) ? trimmed : NodePath.resolve(cwd, trimmed));
      },
    );
  });
}

// Upstream restoreCheckpoint runs `git clean -fd`, which deletes untracked non-ignored files.
// Use `--untracked-files=normal` so untracked files fail closed while `.gitignore`d files stay preserved.
export function listDirtyWorkingTreeFiles(cwd: string): Promise<ReadonlyArray<string>> {
  return new Promise((resolve) => {
    NodeChildProcess.execFile(
      "git",
      ["-C", cwd, "status", "--porcelain", "--untracked-files=normal"],
      { encoding: "utf8" },
      (error, stdout) => {
        if (error) {
          resolve([]);
          return;
        }
        const files = stdout
          .split("\n")
          .map((line) => line.trimEnd())
          .filter((line) => line.length > 3)
          .map((line) => line.slice(3).trim());
        resolve(files);
      },
    );
  });
}
