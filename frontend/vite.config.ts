import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// In development, /api and the SignalR hub are proxied to the ASP.NET Core API, so no CORS setup is needed.
// In production, set VITE_API_URL to the deployed API (e.g. https://klinikantri-api.onrender.com).
const target = process.env.API_PROXY_TARGET ?? "http://localhost:8083";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5176,
    strictPort: true,
    proxy: {
      "/api": target,
      "/healthz": target,
      "/hubs": { target, ws: true },
    },
  },
});
