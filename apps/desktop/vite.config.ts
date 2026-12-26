import path from "node:path";
import { defineConfig, type Plugin } from "vite";

function resolveTsFromJsExtension(): Plugin {
  return {
    name: "resolve-ts-from-js-extension",
    enforce: "pre",
    async resolveId(source, importer) {
      if (!importer || !source.endsWith(".js")) {
        return null;
      }
      return this.resolve(source.replace(/\.js$/, ".ts"), importer, { skipSelf: true });
    },
  };
}

export default defineConfig({
  root: ".",
  base: "./",
  plugins: [resolveTsFromJsExtension()],
  resolve: {
    alias: {
      "@marketpro/hdm-protocol": path.resolve(__dirname, "../../packages/hdm-protocol/src/index.ts"),
      "@marketpro/shared": path.resolve(__dirname, "../../packages/shared/src/index.ts"),
    },
  },
  build: {
    outDir: "dist/renderer",
    emptyOutDir: true,
  },
});
