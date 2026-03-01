import { defineConfig } from "vite";
import { resolve } from "path";

// Sprint 3: src/content.js (pre-compiled minified blob) replaced by
// src/content-src/index.js — proper ES module source that imports from
// src/shared/* (single source of truth for keywords, resolver, scanner).
//
// The old blob is preserved as src/content.js.bak as a safety net.
// Once the new content script is validated in production, the bak file
// can be deleted.
//
// Build order (enforced by build:ext npm script):
//   1. npm run build:main  → dist/background.js, dist/popup/popup.js
//   2. npm run build:content → dist/content.js (this config, emptyOutDir: false)
//   3. node scripts/copy-static.mjs → manifest, assets, CSS
//
// Sprint 5: use `npm run build:prod` for production builds — strips
// console.* and debugger statements, omits source maps.

const isDev = process.env.NODE_ENV !== "production";

export default defineConfig({
  resolve: {
    alias: {
      "@shared": resolve(__dirname, "src/shared")
    }
  },

  // Sprint 5: in production, drop all console.* and debugger statements.
  esbuild: isDev ? {} : { drop: ["console", "debugger"] },

  build: {
    outDir: "dist",
    // DO NOT wipe dist/ — the main build already placed background.js +
    // popup assets here. Wiping would destroy them.
    emptyOutDir: false,
    // Source maps only in development: production maps expose the full
    // source tree to anyone inspecting the installed extension package.
    sourcemap: isDev,
    rollupOptions: {
      input: {
        // Sprint 3: entry point is now the readable ES module source.
        content: resolve(__dirname, "src/content-src/index.js")
      },
      output: {
        format: "iife",
        // No `name` → anonymous IIFE, no window.FormPilotContent global leak.
        name: undefined,
        entryFileNames: "content.js",
        inlineDynamicImports: true
      }
    }
  }
});
