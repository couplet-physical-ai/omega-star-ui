/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { omegastarPlugin } from "@exowatt/omegastar-plugin";

// omegastarPlugin() reads omegastar-plugin.json: federation, host singletons, dist/ layout, dev server.
export default defineConfig({
  plugins: [react(), omegastarPlugin()],
  test: { environment: "jsdom" },
});
