import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { cloudflare } from "@cloudflare/vite-plugin";

export default defineConfig({
  plugins: [react(), cloudflare({ viteEnvironment: { name: "worker" } })],
  environments: {
    worker: {
      build: {
        sourcemap: true,
      },
    },
  },
  server: {
    port: 4173,
    host: true,
    allowedHosts: true,
    headers: {
      "Cache-Control": "no-store",
    },
  },
  preview: {
    port: 4173,
    host: true,
    allowedHosts: true,
    headers: {
      "Cache-Control": "no-store",
    },
  },
});
