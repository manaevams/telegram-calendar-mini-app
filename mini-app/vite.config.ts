import { fileURLToPath, URL } from "node:url";

import { defineConfig } from "vite";

export default defineConfig({
  base: "/mini-app/",
  build: {
    emptyOutDir: true,
    outDir: fileURLToPath(new URL("../dist-mini-app", import.meta.url)),
  },
  root: fileURLToPath(new URL(".", import.meta.url)),
  server: {
    port: 5173,
  },
});
