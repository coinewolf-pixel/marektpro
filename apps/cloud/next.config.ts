import path from "node:path";

const nextConfig = {
  output: "standalone" as const,
  transpilePackages: ["@marketpro/camera", "@marketpro/hdm-protocol", "@marketpro/shared"],
  outputFileTracingRoot: path.join(__dirname, "../.."),
  serverExternalPackages: ["@prisma/client", "prisma", "nodemailer", "imapflow"],
  // праздничные картинки не меняются: браузер скачивает их один раз
  headers: async () => [{ source: "/holiday/:file*", headers: [{ key: "cache-control", value: "public, max-age=2592000" }] }],
  webpack: (config: { resolve: { extensionAlias?: Record<string, string[]> } }) => {
    config.resolve.extensionAlias = {
      ".js": [".ts", ".tsx", ".js"],
    };
    return config;
  },
};

export default nextConfig;
