import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    fileParallelism: process.env.MARKETPRO_TEST_PRISMA !== "1",
  },
});
