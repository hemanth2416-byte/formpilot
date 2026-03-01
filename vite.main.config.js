import { defineConfig } from "vite";
import { resolve } from "path";

// BUILD ORDER WARNING ─────────────────────────────────────────────────────────
// This config sets emptyOutDir: true, which WIPES the entire dist/ folder.
// It MUST run before vite.content.config.js (emptyOutDir: false) or the
// built content.js will be deleted.
//
// Correct order (enforced in package.json "build:ext" script):
//   1. npm run build:main   ← this config (wipes dist/, builds background + popup)
//   2. npm run build:content ← content config (appends content.js to dist/)
//   3. node scripts/copy-static.mjs
//
// Dev usage:
//   NODE_ENV=development npm run build:main
//   → produces source maps and skips minification for easier debugging.
//
// Production usage (Sprint 5):
//   NODE_ENV=production npm run build:main  (or: npm run build:prod)
//   → no source maps, console/debugger statements stripped by esbuild.
// ─────────────────────────────────────────────────────────────────────────────

const isDev = process.env.NODE_ENV !== "production";

export default defineConfig({
  // Sprint 5: in production, drop all console.* and debugger statements so
  // the Store reviewer sees no debug output in shipped artifacts.
  esbuild: isDev ? {} : { drop: ["console", "debugger"] },

  build: {
    outDir: "dist",
    emptyOutDir: true,
    // FIX: source maps only in development. Shipping .map files in production
    // exposes the full source tree to anyone inspecting the extension package.
    sourcemap: isDev,
    rollupOptions: {
      input: {
        background: resolve(__dirname, "src/background.js"),
        popup: resolve(__dirname, "src/popup/popup.js")
      },
      output: {
        format: "es",
        entryFileNames: (chunk) => {
          if (chunk.name === "popup") return "popup/popup.js";
          return "[name].js";
        },
        chunkFileNames: "assets/[name]-[hash].js"
      }
    }
  }
});
