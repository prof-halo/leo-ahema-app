import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

// A new id for every build; the app compares it with /build.json to offer "Update now".
const BUILD_ID = new Date().toISOString().replace(/[-:.TZ]/g, "").slice(0, 14);
process.env.VITE_BUILD_ID = BUILD_ID;

export default defineConfig({
  plugins: [
    react(),
    { name: "build-id", generateBundle() { this.emitFile({ type: "asset", fileName: "build.json", source: JSON.stringify({ id: BUILD_ID }) }); } },
    VitePWA({
      registerType: "autoUpdate",
      injectRegister: null, // registered in src/main.tsx, but not inside the Windows app
      includeAssets: ["icon.svg"],
      manifest: {
        name: "Leo-Ahema Ventures",
        short_name: "Leo-Ahema",
        description: "Business records and attendance for LeoPrints, LeoNet Wifi and Ahema Aqua",
        theme_color: "#0b2545",
        background_color: "#ffffff",
        display: "standalone",
        start_url: "/",
        icons: [
          { src: "icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "icon-512.png", sizes: "512x512", type: "image/png" },
          { src: "icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      workbox: { navigateFallback: "/index.html", globPatterns: ["**/*.{js,css,html,svg,png}"], importScripts: ["push-sw.js"] },
    }),
  ],
});
