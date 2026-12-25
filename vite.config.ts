import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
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
