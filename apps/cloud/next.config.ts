import path from "node:path";

const nextConfig = {
  output: "standalone" as const,
  transpilePackages: ["@marketpro/hdm-protocol", "@marketpro/shared"],
  outputFileTracingRoot: path.join(__dirname, "../.."),
  serverExternalPackages: ["@prisma/client", "prisma", "nodemailer"],
  webpack: (config: { resolve: { extensionAlias?: Record<string, string[]> } }) => {
    config.resolve.extensionAlias = {
      ".js": [".ts", ".tsx", ".js"],
    };
    return config;
  },
};

export default nextConfig;
