import fs from "node:fs";
import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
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
        return html.replace(
          "/src/main.tsx",
          isCloud ? "/src/main-cloud.tsx" : "/src/main-local.tsx"
        );
      },
    },
  };
}

function normalizeHtmlEolPlugin(): Plugin {
  return {
    name: "hansonhub-normalize-html-eol",
    transformIndexHtml: {
      order: "post",
      handler(html) {
        return html.replace(/\r\n/g, "\n");
      },
    },
  };
}

export default defineConfig(({ mode }) => {
  const isCloud = mode === "cloud";
  const outDir = isCloud
    ? path.resolve(__dirname, "../dist/portal-cloud")
    : path.resolve(__dirname, "../src/dashboard");

  return {
    base: isCloud ? "/portal/" : "/",
    define: {
      __HANSONHUB_VERSION__: JSON.stringify(ROOT_VERSION),
    },
    plugins: [tailwindcss(), portalHtmlPlugin(isCloud), normalizeHtmlEolPlugin()],
    esbuild: {
      jsx: "automatic",
    },
    build: {
      outDir,
      emptyOutDir: isCloud,
      assetsDir: isCloud ? "assets" : "",
      cssCodeSplit: false,
      sourcemap: false,
      rollupOptions: {
        input: path.resolve(__dirname, "index.html"),
        output: isCloud
          ? {
              entryFileNames: "assets/app-[hash].js",
              chunkFileNames: "assets/app-[name]-[hash].js",
              manualChunks(id) {
                if (id.includes("node_modules/react/") || id.includes("node_modules/react-dom/") || id.includes("node_modules/scheduler/")) {
                  return "vendor-react";
                }
                if (id.includes("node_modules/@supabase/")) {
                  return "vendor-supabase";
                }
                if (id.includes("node_modules/@tanstack/")) {
                  return "vendor-tanstack";
                }
                return undefined;
              },
              assetFileNames: (assetInfo) => {
                if (assetInfo.name?.endsWith(".css")) {
                  return "assets/styles-[hash][extname]";
                }
                return "assets/[name]-[hash][extname]";
              },
            }
          : {
              inlineDynamicImports: true,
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
