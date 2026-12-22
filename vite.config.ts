import stylexPlugin from "@stylexjs/unplugin/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type PluginOption } from "vite";

// The package types its default export for CommonJS; what arrives here is the function itself.
const stylex = stylexPlugin as unknown as (options: { useCSSLayers: boolean }) => PluginOption;

export default defineConfig({
  root: "web",
  build: { outDir: "../dist", emptyOutDir: true },
  plugins: [stylex({ useCSSLayers: true }), react()],
  server: { port: 4311, proxy: { "/api": "http://127.0.0.1:4310" } },
});
