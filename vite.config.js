import { defineConfig } from "vite";
import { resolve } from "path";

export default defineConfig({
  build: {
    outDir: "dist",
    emptyOutDir: true,
    sourcemap: true,
    rollupOptions: {
      input: {
        background: resolve(__dirname, "src/background.js"),
        content: resolve(__dirname, "src/content.js"),
        popup: resolve(__dirname, "src/popup/popup.js")
      },
      output: [
        // CONTENT SCRIPT — classic JS (NO imports)
        {
          format: "iife",
          name: "FormPilotContent",
          entryFileNames: "content.js",
          chunkFileNames: "assets/content-[hash].js",
        },
        // BACKGROUND + POPUP — ES modules OK
        {
          format: "es",
          entryFileNames: (chunk) => {
            if (chunk.name === "popup") return "popup/popup.js";
            return "[name].js";
          },
          chunkFileNames: "assets/[name]-[hash].js",
        }
      ]
    }
  }
});

