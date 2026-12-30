import { build } from "esbuild";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
mkdirSync(path.join(root, "dist/main"), { recursive: true });
mkdirSync(path.join(root, "dist/preload"), { recursive: true });

const shared = {
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node20",
  sourcemap: true,
  external: ["electron", "better-sqlite3", "serialport", "@serialport/*"],
  alias: {
    "@marketpro/hdm-protocol": path.resolve(root, "../../packages/hdm-protocol/src/index.ts"),
    "@marketpro/shared": path.resolve(root, "../../packages/shared/src/index.ts"),
  },
};

await build({
  ...shared,
  entryPoints: [path.join(root, "src/main/index.ts")],
  outfile: path.join(root, "dist/main/index.js"),
});

await build({
  ...shared,
  entryPoints: [path.join(root, "src/preload/index.ts")],
  outfile: path.join(root, "dist/preload/index.js"),
});

// программа бухгалтера: без кассы, базы и устройств
await build({
  ...shared,
  entryPoints: [path.join(root, "src/accountant/index.ts")],
  outfile: path.join(root, "dist/accountant/index.js"),
});
