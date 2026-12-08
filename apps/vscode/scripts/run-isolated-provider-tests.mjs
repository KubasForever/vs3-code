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
const DEFAULT_TARGETS = ["src/provider/Drivers/AntigravityDriver.test.ts"];

/** Provider homes, credentials and MCP configuration a hosted test must never read. */
const SCRUBBED_ENVIRONMENT = [
  "GEMINI_HOME",
  "GEMINI_API_KEY",
  "GOOGLE_API_KEY",
  "GOOGLE_APPLICATION_CREDENTIALS",
  "GOOGLE_GENAI_USE_VERTEXAI",
  "AGY_ACP_FORCE_FILE_STORAGE",
  "AGY_CLI_DISABLE_AUTO_UPDATE",
  "CLAUDE_CONFIG_DIR",
  "CLAUDE_CODE_OAUTH_TOKEN",
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "CODEX_HOME",
  "OPENAI_API_KEY",
  "OPENAI_BASE_URL",
  "CURSOR_AGENT_HOME",
  "CURSOR_API_KEY",
  "MCP_CONFIG_PATH",
  "T3_MCP_CONFIG_PATH",
];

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
  for (const name of SCRUBBED_ENVIRONMENT) delete env[name];
  for (const name of Object.keys(env)) {
    if (name.startsWith("VSCODE_") || name.startsWith("ELECTRON_")) delete env[name];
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
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    remove(root);
    process.exit(130);
  });
}
try {
  const { env, directories } = isolatedEnvironment(root);
  for (const directory of directories) NodeFS.mkdirSync(directory, { recursive: true });
  console.log(`[isolated] HOME=${env.HOME}`);
  console.log(`[isolated] targets=${targets.join(" ")}`);
  const result = NodeChildProcess.spawnSync("vp", ["test", "run", ...targets], {
    cwd: serverRoot,
    env,
    stdio: "inherit",
  });
  if (result.error) {
    console.error(`[isolated] could not start the test runner: ${result.error.message}`);
  }
  status = result.status ?? 1;
} finally {
  if (process.env.VS3CODE_KEEP_ISOLATED_HOME === "1") {
    console.log(`[isolated] kept ${root}`);
  } else {
    remove(root);
  }
}
process.exit(status);
