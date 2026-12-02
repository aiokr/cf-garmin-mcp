import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
import tailwindcss from "@tailwindcss/vite";
import vueDevTools from "vite-plugin-vue-devtools";
import { fileURLToPath } from "node:url";

export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  plugins: [vue(), tailwindcss(), vueDevTools()],
  build: { outDir: "../../dist/web", emptyOutDir: true },
  server: {
    port: 5173,
    strictPort: true,
    proxy: Object.fromEntries(
      ["/api", "/mcp", "/.well-known"].map((path) => [
        path,
        {
          target: "http://127.0.0.1:8787",
          // Keep the browser's Host so Worker origin checks and OAuth URLs
          // use the Vite origin rather than the internal backend port.
          changeOrigin: false,
        },
      ]),
    ),
  },
});
