import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "apps/cloud/src"),
      "@marketpro/hdm-protocol": path.resolve(__dirname, "packages/hdm-protocol/src/index.ts"),
      "@marketpro/camera": path.resolve(__dirname, "packages/camera/src/index.ts"),
      "@marketpro/shared": path.resolve(__dirname, "packages/shared/src/index.ts"),
    },
  },
  test: {
    // проверки не ходят в чужие каталоги; у самого поиска по ним своя проверка с подставным ответом
    env: { BARCODE_ONLINE: "off" },
    fileParallelism: process.env.MARKETPRO_TEST_PRISMA !== "1",
  },
});
