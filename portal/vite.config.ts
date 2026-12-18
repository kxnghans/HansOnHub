import fs from "node:fs";
import path from "node:path";
import { defineConfig, type Plugin } from "vite";

// Read CLI version once at build time so local and hosted Portal builds never drift.
const ROOT_VERSION: string = (() => {
  try {
    const raw = fs.readFileSync(path.resolve(__dirname, "../package.json"), "utf8");
    const parsed = JSON.parse(raw) as { version?: string };
    return typeof parsed.version === "string" && parsed.version.trim() ? parsed.version.trim() : "0.1.0";
  } catch {
    return "0.1.0";
  }
})();

function portalHtmlPlugin(isCloud: boolean): Plugin {
  return {
    name: "hansonhub-portal-html",
    transformIndexHtml: {
      order: "pre",
      handler(html) {
        let next = html.replace(
          "/src/main.tsx",
          isCloud ? "/src/main-cloud.tsx" : "/src/main-local.tsx"
        );
        if (isCloud) {
          next = next.replace(
            "</head>",
            '    <script src="/js/theme-boot.js"></script>\n    <link rel="stylesheet" href="/css/tokens.css" />\n  </head>'
          );
        }
        return next;
      },
    },
  };
}

export default defineConfig(({ mode }) => {
  const isCloud = mode === "cloud";
  const outDir = isCloud
    ? path.resolve(__dirname, "../../hansonhub-cloud/site/portal")
    : path.resolve(__dirname, "../src/dashboard");

  return {
    base: isCloud ? "/portal/" : "/",
    define: {
      __HANSONHUB_VERSION__: JSON.stringify(ROOT_VERSION),
    },
    plugins: [portalHtmlPlugin(isCloud)],
    esbuild: {
      jsx: "automatic",
    },
    build: {
      outDir,
      emptyOutDir: isCloud,
      assetsDir: "",
      cssCodeSplit: false,
      sourcemap: false,
      rollupOptions: {
        input: path.resolve(__dirname, "index.html"),
        output: {
          entryFileNames: "app.js",
          chunkFileNames: "app-[name].js",
          assetFileNames: (assetInfo) => {
            if (assetInfo.name?.endsWith(".css")) {
              return "styles.css";
            }
            return "[name][extname]";
          },
        },
      },
    },
  };
});
