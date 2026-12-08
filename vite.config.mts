import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { visualizer } from "rollup-plugin-visualizer";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, "./src/config/");

  const proxyURL = env.VITE_PROXY_URL || "http://localhost:3000";

  console.log(`\nBackend Development Proxy URL: ${proxyURL}/api\n`);

  return {
    plugins: [
      react(),
      tailwindcss(),
      visualizer(),
      VitePWA({
        registerType: "autoUpdate",
        includeAssets: [
          "images/favicon.svg",
          "images/favicon-32.png",
          "images/apple-touch-icon.png",
          "images/logo-mark.svg",
        ],
        manifest: {
          name: "myDrive",
          short_name: "myDrive",
          description: "Your self-hosted file storage",
          start_url: "/home",
          scope: "/",
          display: "standalone",
          background_color: "#f8fafd",
          theme_color: "#f8fafd",
          icons: [
            {
              src: "/images/pwa-192.png",
              sizes: "192x192",
              type: "image/png",
            },
            {
              src: "/images/pwa-512.png",
              sizes: "512x512",
              type: "image/png",
            },
            {
              src: "/images/pwa-maskable-512.png",
              sizes: "512x512",
              type: "image/png",
              purpose: "maskable",
            },
            {
              src: "/images/favicon.svg",
              sizes: "any",
              type: "image/svg+xml",
            },
          ],
        },
        workbox: {
          globPatterns: [
            "**/*.{js,css,html,ico,png,svg}",
            // Self-hosted fonts: precache the Latin subsets; other scripts are
            // cached on first use by the runtime rule below.
            "**/*-latin-wght-normal-*.woff2",
            "**/*-latin-ext-wght-normal-*.woff2",
          ],
          navigateFallbackDenylist: [
            /^\/file-service\/download\//, // Matches any path starting with /file-service/download/
            /^\/file-service\/public\/download\/[^\/]+\/[^\/]+/, // Matches /file-service/public/download/:id/:tempToken
            /^\/folder-service\/download-zip/, // Matches /folder-service/download-zip
            /^\/file-service\/stream-video\/[^\/]+/, // Matches /file-service/stream-video/:id
            /^\/file-service\/download\/[^\/]+/, // Matches /file-service/download/:id
          ],
          runtimeCaching: [
            {
              urlPattern: /\/assets\/.*\.woff2$/,
              handler: "CacheFirst",
              options: {
                cacheName: "fonts",
                expiration: { maxEntries: 40 },
                cacheableResponse: { statuses: [0, 200] },
              },
            },
            {
              // Matches any URL that follows the pattern /file-service/thumbnail/{id}
              urlPattern: /\/file-service\/thumbnail\/[a-zA-Z0-9_-]+$/,
              handler: "CacheFirst",
              options: {
                cacheName: "dynamic-thumbnails",
                expiration: {
                  maxEntries: 1000,
                  maxAgeSeconds: 60 * 60 * 24 * 7, // Cache for 1 week
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
          ],
        },
      }),
    ],
    build: {
      outDir: "dist-frontend",
    },
    resolve: {
      extensions: [".js", ".jsx", ".ts", ".tsx"], // Include these extensions
    },
    envDir: "./src/config/",
    server: {
      proxy: proxyURL
        ? {
            "/api": {
              target: proxyURL, // The port where your backend is running
              changeOrigin: true,
              rewrite: (path) => path.replace(/^\/api/, ""),
            },
          }
        : undefined,
      host: proxyURL ? true : undefined,
    },
  };
});
