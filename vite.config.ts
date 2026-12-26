import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          const has = (seg: string) => id.indexOf(seg) !== -1;
          if (!has("node_modules")) return;
          if (has("maplibre-gl")) return "vendor-maplibre";
          if (has("jspdf") || has("html2canvas")) return "vendor-pdf";
          if (has("xlsx")) return "vendor-xlsx";
          if (has("jszip")) return "vendor-jszip";
          if (has("@supabase")) return "vendor-supabase";
          if (has("lucide-react")) return "vendor-icons";
          if (
            has("react-dom") ||
            has("react-router") ||
            has("/react/") ||
            has("\\react\\")
          ) {
            return "vendor-react";
          }
        },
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
