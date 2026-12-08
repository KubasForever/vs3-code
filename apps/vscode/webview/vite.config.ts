import * as NodeURL from "node:url";
import { defineConfig, mergeConfig } from "vite-plus";
import webConfig from "../../web/vite.config.ts";
import extensionPackage from "../package.json";

const extension = new URL("../", import.meta.url);

export default defineConfig((env) => {
  const upstream = webConfig(env);
  return mergeConfig(
    {
      ...upstream,
      build: {
        ...upstream.build,
        rolldownOptions: { ...upstream.build.rolldownOptions, input: undefined },
      },
    },
    {
      base: "./",
      publicDir: false,
      plugins: [
        {
          name: "vs3code:wordmark",
          enforce: "pre",
          resolveId(source) {
            if (source.endsWith("/T3Wordmark")) {
              return NodeURL.fileURLToPath(new URL("webview/Wordmark.tsx", extension));
            }
          },
        },
      ],
      define: {
        "import.meta.env.VS3CODE_WEBVIEW": "true",
        "import.meta.env.VS3CODE_EXTENSION_VERSION": JSON.stringify(extensionPackage.version),
        "import.meta.env.VS3CODE_BRIDGE_ORIGIN": '"https://vs3.vscode.invalid"',
        "import.meta.env.VITE_CLERK_PUBLISHABLE_KEY": '""',
        "import.meta.env.VITE_T3CODE_RELAY_URL": '""',
        "import.meta.env.VITE_RELAY_OTLP_TRACES_URL": '""',
        "import.meta.env.VITE_RELAY_OTLP_TRACES_TOKEN": '""',
        "import.meta.env.VITE_HOSTED_APP_URL": '""',
        "import.meta.env.VITE_HOSTED_APP_CHANNEL": '""',
      },
      build: {
        outDir: NodeURL.fileURLToPath(new URL("webview-dist", extension)),
        sourcemap: false,
        rolldownOptions: {
          input: { webview: NodeURL.fileURLToPath(new URL("webview/main.ts", extension)) },
        },
      },
    },
  );
});
