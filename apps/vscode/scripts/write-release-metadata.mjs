import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

const root = NodePath.resolve(import.meta.dirname, "../../..");
const artifact = NodePath.resolve(process.argv[2] ?? "");
const stem = artifact.replace(/\.vsix$/, "");
const run = (command, args) =>
  NodeChildProcess.execFileSync(command, args, {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 8 * 1024 * 1024,
  }).trim();
const git = (...args) => run("git", args);
const readJson = (member) => JSON.parse(run("unzip", ["-p", artifact, member]));
const writeJson = (name, value) => NodeFSP.writeFile(name, JSON.stringify(value, null, 2) + "\n");
const sha256 = async (path) => {
  const hash = NodeCrypto.createHash("sha256");
  for await (const chunk of NodeFS.createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
};

const manifest = readJson("extension/package.json");
const files = run("unzip", ["-Z1", artifact]).split("\n");
const server = readJson("extension/server/package.json");
const notices = readJson("extension/webview-dist/third-party-licenses.json");
const timestamp = new Date().toISOString();
const checksum = await sha256(artifact);
const checkpoint = git(
  "rev-parse",
  "--short=10",
  "--verify",
  "--end-of-options",
  `${process.argv[3] ?? "279ccd294a"}^{commit}`,
);
const source = { commit: git("rev-parse", "HEAD"), tree: git("rev-parse", "HEAD^{tree}") };
if (git("status", "--porcelain", "--untracked-files=no")) {
  throw new Error("Commit the release sources before attesting the package.");
}

const components = new Map();
function addComponent({ name, version, license }, origin) {
  if (!name || !version) return;
  const ref = `pkg:npm/${name.replace(/^@/, "%40")}@${version}`;
  const existing = components.get(ref);
  if (existing) {
    existing.properties.push({ name: "vs3-code:inventory-source", value: origin });
    return;
  }
  components.set(ref, {
    type: "library",
    "bom-ref": ref,
    name,
    version,
    purl: ref,
    ...(license ? { licenses: [{ license: { name: license } }] } : {}),
    properties: [{ name: "vs3-code:inventory-source", value: origin }],
  });
}
for (const name of files.filter((file) =>
  /^extension\/server\/node_modules\/(?:@[^/]+\/)?[^/]+\/package\.json$/.test(file),
)) {
  addComponent(readJson(name), name);
}
for (const notice of notices.entries) {
  if (
    notice.kind === "package" &&
    notice.bundles.some((bundle) => bundle === "web" || bundle === "server")
  ) {
    addComponent(notice, `upstream third-party inventory (${notice.bundles.join(", ")})`);
  }
}
const bomComponent = {
  type: "application",
  name: manifest.name,
  version: manifest.version,
  purl: `pkg:generic/${manifest.publisher}/${manifest.name}@${manifest.version}?arch=arm64&os=darwin`,
};
await Promise.all([
  NodeFSP.writeFile(`${artifact}.sha256`, `${checksum}  ${NodePath.relative(root, artifact)}\n`),
  writeJson(`${artifact}.manifest.json`, {
    ...manifest,
    target: "darwin-arm64",
    artifact: NodePath.relative(root, artifact),
    sizeBytes: (await NodeFSP.stat(artifact)).size,
    fileCount: files.length,
    sha256: checksum,
    bundledServer: server,
  }),
  writeJson(`${stem}.sbom.json`, {
    bomFormat: "CycloneDX",
    specVersion: "1.5",
    version: 1,
    metadata: {
      timestamp,
      component: bomComponent,
      properties: [
        {
          name: "vs3-code:inventory-scope",
          value:
            "Packaged server modules and upstream web/server notice inventory. The notice inventory can include packages tree-shaken out of this build.",
        },
      ],
    },
    components: [...components.values()].sort((a, b) => a.purl.localeCompare(b.purl)),
  }),
  writeJson(`${stem}.provenance.json`, {
    artifact: NodePath.basename(artifact),
    sha256: checksum,
    source,
    checkpoint,
    sourceDateEpoch: Number(git("log", "-1", "--format=%ct")),
    lockfileSha256: await sha256(NodePath.resolve(root, "pnpm-lock.yaml")),
    timestamp,
    // oxlint-disable-next-line t3code/no-global-process-runtime -- This release command records the build host outside the app runtime.
    host: `${NodeOS.platform()}-${NodeOS.arch()}`,
    node: process.version,
    vitePlus: run("vp", ["--version"]),
    vsce: "4.1.1",
    commands: [
      "vp install --frozen-lockfile",
      "vp run --filter t3 build:bundle",
      'SOURCE_DATE_EPOCH="$(git log -1 --format=%ct)" vp run --filter vs3-code package:vsix',
      `node apps/vscode/scripts/write-release-metadata.mjs ${NodePath.relative(root, artifact)} ${checkpoint}`,
    ],
  }),
]);
