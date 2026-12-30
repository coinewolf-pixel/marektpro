import path from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

const here = (file: string) => path.resolve(__dirname, file);
const shim = (name: string) => here(`src/shims/${name}.ts`);

/** Модули Windows-программы, которым на телефоне соответствует другой код. Остальное собирается из apps/desktop как есть. */
const REPLACED: Record<string, string> = {
  [here("../desktop/src/devices/label-printer.ts")]: shim("label-printer"),
  [here("../desktop/src/main/updater.ts")]: shim("updater"),
  [here("../desktop/src/main/cabinet.ts")]: shim("cabinet"),
};

function desktopSources(): Plugin {
  return {
    name: "marketpro-desktop-sources",
    enforce: "pre",
    async resolveId(source, importer, options) {
      if (!importer || !source.startsWith(".")) return null;
      const found = await this.resolve(source.replace(/\.js$/, ".ts"), importer, { ...options, skipSelf: true });
      return found && REPLACED[found.id] ? REPLACED[found.id]! : source.endsWith(".js") ? found : null;
    },
  };
}

export default defineConfig({
  base: "./",
  plugins: [desktopSources(), react()],
  define: { __dirname: JSON.stringify("/app/main") },
  resolve: {
    alias: {
      "@marketpro/camera": here("../../packages/camera/src/index.ts"),
      "@marketpro/hdm-protocol": here("../../packages/hdm-protocol/src/index.ts"),
      "@marketpro/shared": here("../../packages/shared/src/index.ts"),
      electron: shim("electron"),
      "better-sqlite3": shim("sqlite"),
      serialport: shim("serialport"),
      "node:child_process": shim("child-process"),
      "node:crypto": shim("crypto"),
      "node:fs": shim("fs"),
      "node:net": shim("net"),
      "node:os": shim("os"),
      "node:path": "path-browserify",
    },
  },
  build: { outDir: "dist/www", emptyOutDir: true, target: "chrome100", chunkSizeWarningLimit: 2000 },
});
