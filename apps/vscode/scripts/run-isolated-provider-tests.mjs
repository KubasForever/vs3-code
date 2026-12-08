// Runs the provider driver suites whose fixtures must not resolve a host CLI. Antigravity's driver
// treats `$HOME/.local/bin/agy` and every PATH `agy` as candidates, so a real install makes the
// stub unreachable: the suite then reports a real catalog probe instead of the fixture's.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const extensionRoot = NodePath.resolve(
  NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)),
  "..",
);
const serverRoot = NodePath.resolve(extensionRoot, "..", "server");
const testRunner = NodePath.resolve(serverRoot, "node_modules/vite-plus/bin/vp");
const DEFAULT_TARGETS = [
  "src/provider/Drivers/AntigravityDriver.test.ts",
  "src/provider/Drivers/AntigravityRuntimeHealth.test.ts",
];
const PROVIDER_OR_HOST_ENV =
  /^(?:AGY_|ANTIGRAVITY_|ANTHROPIC_|CLAUDE_|CLOUDSDK_|CODEX_|CURSOR_|ELECTRON_|GEMINI_|GOOGLE_|GROK_|MCP_|OPENAI_|T3(?:CODE)?_|VSCODE_)/;

/** A directory that can answer `agy` would let the driver skip the fixture's stub. */
function withoutVendorExecutables(entries) {
  return entries.filter((entry) => {
    try {
      return !NodeFS.existsSync(NodePath.join(entry, "agy"));
    } catch {
      return true;
    }
  });
}

function isolatedEnvironment(root) {
  const home = NodePath.join(root, "home");
  const env = { ...process.env };
  for (const name of Object.keys(env)) {
    if (PROVIDER_OR_HOST_ENV.test(name)) delete env[name];
  }
  return {
    env: {
      ...env,
      HOME: home,
      USERPROFILE: home,
      XDG_CONFIG_HOME: NodePath.join(root, "config"),
      XDG_CACHE_HOME: NodePath.join(root, "cache"),
      XDG_DATA_HOME: NodePath.join(root, "data"),
      XDG_STATE_HOME: NodePath.join(root, "state"),
      TMPDIR: NodePath.join(root, "tmp"),
      TMP: NodePath.join(root, "tmp"),
      TEMP: NodePath.join(root, "tmp"),
      PATH: withoutVendorExecutables((process.env.PATH ?? "").split(NodePath.delimiter))
        .filter(Boolean)
        .join(NodePath.delimiter),
    },
    directories: ["home", "config", "cache", "data", "state", "tmp"].map((name) =>
      NodePath.join(root, name),
    ),
  };
}

function remove(root) {
  try {
    NodeFS.rmSync(root, { recursive: true, force: true });
  } catch {
    // A left-behind temporary directory must not fail an otherwise passing run.
  }
}

const targets = process.argv.slice(2).length > 0 ? process.argv.slice(2) : DEFAULT_TARGETS;
const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "vs3code-isolated-home-"));
let status = 1;
try {
  const { env, directories } = isolatedEnvironment(root);
  for (const directory of directories) NodeFS.mkdirSync(directory, { recursive: true });
  console.log(`[isolated] targets=${targets.join(" ")}`);
  const child = NodeChildProcess.spawn(process.execPath, [testRunner, "test", "run", ...targets], {
    cwd: serverRoot,
    env,
    stdio: "inherit",
  });
  const interrupt = () => child.kill("SIGINT");
  const terminate = () => child.kill("SIGTERM");
  process.on("SIGINT", interrupt);
  process.on("SIGTERM", terminate);
  try {
    status = await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("close", (code) => resolve(code ?? 130));
    });
  } finally {
    process.off("SIGINT", interrupt);
    process.off("SIGTERM", terminate);
  }
} finally {
  if (process.env.VS3CODE_KEEP_ISOLATED_HOME === "1") {
    console.log(`[isolated] kept ${root}`);
  } else {
    remove(root);
  }
}
process.exit(status);
