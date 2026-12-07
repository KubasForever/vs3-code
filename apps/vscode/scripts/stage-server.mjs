import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

const vscodeRoot = NodePath.resolve(import.meta.dirname, "..");
const repoRoot = NodePath.resolve(vscodeRoot, "..", "..");
const serverSourceDir = NodePath.join(repoRoot, "apps", "server");
const serverDistSource = NodePath.join(serverSourceDir, "dist");
const serverNodeModules = NodePath.join(serverSourceDir, "node_modules");
const stageDir = NodePath.join(vscodeRoot, "server");
const stageDistDir = NodePath.join(stageDir, "dist");
const stageNodeModules = NodePath.join(stageDir, "node_modules");

const RUNTIME_EXTERNAL_PACKAGES = [
  "@breezystack/lamejs",
  "@bufbuild/protobuf",
  "@connectrpc/connect",
  "@connectrpc/connect-node",
  "@connectrpc/connect-web",
  "@cursor/sdk",
  "@fastify/busboy",
  "@ff-labs/fff-node",
  "@napi-rs/keyring",
  "@statsig/client-core",
  "@statsig/js-client",
  "@xmldom/xmldom",
  "bufferutil",
  "commander",
  "ffi-rs",
  "koffi",
  "node-addon-api",
  "node-gyp-build",
  "node-pty",
  "playwright-core",
  "speech-rule-engine",
  "transcribe-cpp",
  "undici",
  "utf-8-validate",
  "wicked-good-xpath",
  "zod",
];

function shouldSkipPrebuildPath(relPath) {
  const normalized = relPath.replaceAll("\\", "/");
  if (normalized.includes("/prebuilds/win32-") || normalized.includes("/prebuilds/linux-")) {
    return true;
  }
  if (normalized.includes("/prebuilds/darwin-x64")) {
    return true;
  }
  if (normalized.includes("/third_party/conpty")) {
    return true;
  }
  return false;
}

function copyDirDereferenced(src, dest, rootSrc = src) {
  NodeFS.mkdirSync(dest, { recursive: true });
  for (const entry of NodeFS.readdirSync(src, { withFileTypes: true })) {
    const srcPath = NodePath.join(src, entry.name);
    const destPath = NodePath.join(dest, entry.name);
    const rel = NodePath.relative(rootSrc, srcPath);
    if (shouldSkipPrebuildPath(rel)) {
      continue;
    }
    const stat = NodeFS.statSync(srcPath);
    if (stat.isDirectory()) {
      copyDirDereferenced(srcPath, destPath, rootSrc);
    } else if (stat.isFile()) {
      NodeFS.copyFileSync(srcPath, destPath);
    }
  }
}

if (!NodeFS.existsSync(NodePath.join(serverDistSource, "bin.mjs"))) {
  throw new Error(
    `Missing ${NodePath.join(serverDistSource, "bin.mjs")}. Run 'vp run --filter t3 build:bundle' first.`,
  );
}

NodeFS.rmSync(stageDir, { recursive: true, force: true });
NodeFS.mkdirSync(stageDistDir, { recursive: true });
NodeFS.mkdirSync(stageNodeModules, { recursive: true });

// Copy built server ESM files without sourcemaps.
for (const entry of NodeFS.readdirSync(serverDistSource, { withFileTypes: true })) {
  if (!entry.isFile() || entry.name.endsWith(".map")) {
    continue;
  }
  NodeFS.copyFileSync(
    NodePath.join(serverDistSource, entry.name),
    NodePath.join(stageDistDir, entry.name),
  );
}

const serverPkg = JSON.parse(
  NodeFS.readFileSync(NodePath.join(serverSourceDir, "package.json"), "utf8"),
);
NodeFS.writeFileSync(
  NodePath.join(stageDir, "package.json"),
  JSON.stringify(
    {
      name: "vs3-code-managed-server",
      version: serverPkg.version,
      private: true,
      type: "module",
      license: serverPkg.license ?? "MIT",
    },
    null,
    2,
  ),
);

function shouldSkipPackageName(pkgName) {
  if (/(?:win32|linux|android|freebsd|openbsd|sunos)/.test(pkgName)) {
    return true;
  }
  if (pkgName.includes("darwin-x64")) {
    return true;
  }
  return false;
}

const stagedPackages = new Set();

function stagePackageRecursive(realPkgDir, pkgName) {
  if (stagedPackages.has(pkgName) || shouldSkipPackageName(pkgName)) {
    return;
  }
  stagedPackages.add(pkgName);
  const destPkg = NodePath.join(stageNodeModules, ...pkgName.split("/"));
  copyDirDereferenced(realPkgDir, destPkg, realPkgDir);

  // In pnpm, dependencies & platform-specific optional binaries live as siblings
  // in the package's virtual store `node_modules` directory.
  const virtualStoreNm = pkgName.startsWith("@")
    ? NodePath.resolve(realPkgDir, "..", "..")
    : NodePath.resolve(realPkgDir, "..");
  if (!NodeFS.existsSync(virtualStoreNm)) {
    return;
  }
  for (const entry of NodeFS.readdirSync(virtualStoreNm, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    if (entry.name.startsWith("@")) {
      const scopeDir = NodePath.join(virtualStoreNm, entry.name);
      if (!NodeFS.statSync(scopeDir).isDirectory()) continue;
      for (const sub of NodeFS.readdirSync(scopeDir, { withFileTypes: true })) {
        const depName = `${entry.name}/${sub.name}`;
        if (depName === pkgName || stagedPackages.has(depName) || shouldSkipPackageName(depName)) {
          continue;
        }
        const depReal = NodeFS.realpathSync(NodePath.join(scopeDir, sub.name));
        stagePackageRecursive(depReal, depName);
      }
    } else {
      const depName = entry.name;
      if (depName === pkgName || stagedPackages.has(depName) || shouldSkipPackageName(depName)) {
        continue;
      }
      const depReal = NodeFS.realpathSync(NodePath.join(virtualStoreNm, entry.name));
      stagePackageRecursive(depReal, depName);
    }
  }
}

for (const pkgName of RUNTIME_EXTERNAL_PACKAGES) {
  const srcPkg = NodePath.join(serverNodeModules, ...pkgName.split("/"));
  if (!NodeFS.existsSync(srcPkg)) {
    continue;
  }
  const realPkg = NodeFS.realpathSync(srcPkg);
  stagePackageRecursive(realPkg, pkgName);
}

// Verify staged server boots --help cleanly in isolation.
NodeChildProcess.execFileSync(
  process.execPath,
  [NodePath.join(stageDistDir, "bin.mjs"), "--help"],
  { stdio: "pipe" },
);

console.log(`[stage-server] Staged self-contained server in ${stageDir}`);
