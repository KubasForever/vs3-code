import "vite-plus/test/config";

import { defineConfig } from "vite-plus";

const isBuiltinOrVscode = (id: string) =>
  id === "vscode" ||
  id.startsWith("node:") ||
  [
    "assert",
    "buffer",
    "child_process",
    "crypto",
    "events",
    "fs",
    "http",
    "https",
    "module",
    "net",
    "os",
    "path",
    "process",
    "querystring",
    "stream",
    "string_decoder",
    "timers",
    "tls",
    "tty",
    "url",
    "util",
    "zlib",
  ].includes(id);

export default defineConfig({
  pack: [
    {
      format: "cjs",
      outDir: "dist",
      dts: false,
      sourcemap: true,
      outExtensions: () => ({ js: ".cjs" }),
      entry: {
        extension: "src/extension.ts",
        "server-supervisor": "src/server/serverSupervisor.ts",
      },
      deps: {
        neverBundle: (id) => isBuiltinOrVscode(id),
        alwaysBundle: (id) => !isBuiltinOrVscode(id),
      },
    },
    {
      format: "cjs",
      outDir: "dist/test",
      dts: false,
      sourcemap: true,
      outExtensions: () => ({ js: ".cjs" }),
      entry: {
        "extension-host-suite": "test/extension-host/suite.ts",
      },
      deps: {
        neverBundle: (id) => isBuiltinOrVscode(id),
        alwaysBundle: (id) => !isBuiltinOrVscode(id),
      },
    },
  ],
  test: {
    environment: "node",
    testTimeout: 60_000,
    hookTimeout: 60_000,
    include: ["test/unit/**/*.test.ts", "test/integration/**/*.test.ts"],
    exclude: ["**/node_modules/**", "dist/**"],
    setupFiles: [
      "../../packages/shared/src/testing/longTempDir.ts",
      "../../packages/shared/src/testing/providerEnv.ts",
      "../../packages/shared/src/testing/gitEnv.ts",
    ],
  },
});
