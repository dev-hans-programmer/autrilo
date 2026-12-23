import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:3000",
        // Preserve the browser-facing host for the recorder's same-origin
        // WebSocket security check. Rewriting it to :3000 makes a legitimate
        // :5173 browser connection look cross-origin to the API.
        changeOrigin: false,
        ws: true,
      },
      "/health": {
        target: "http://127.0.0.1:3000",
        changeOrigin: true,
      },
    },
  },
});
