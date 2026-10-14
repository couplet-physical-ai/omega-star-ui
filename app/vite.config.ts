import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Tauri serves the built files; `npm run dev` is what `tauri dev` points at.
export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: { fs: { allow: [".."] } },
  envPrefix: ["VITE_", "TAURI_ENV_"],
  build: { target: "es2022", outDir: "dist", sourcemap: true, chunkSizeWarningLimit: 4000 },
  optimizeDeps: { entries: ["index.html"], exclude: ["occt-import-js"] },
  test: { environment: "jsdom" },
} as never);
