import { defineConfig } from "vite";

const host = process.env.TAURI_DEV_HOST;

export default defineConfig({
  clearScreen: false,
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          const normalizedId = id.replaceAll("\\", "/");
          if (normalizedId.endsWith("/src/modal_renderer.ts")) return "modal-renderer";
          if (normalizedId.endsWith("/src/event_bindings.ts")) return "event-bindings";
          if (normalizedId.endsWith("/src/render_sections.ts")) return "render-sections";
          if (normalizedId.includes("/node_modules/pdfjs-dist/")) return "pdfjs";
        },
      },
    },
  },
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      ignored: ["**/src-tauri/**"],
    },
  },
});
