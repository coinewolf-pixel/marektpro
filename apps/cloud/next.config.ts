import path from "node:path";

const nextConfig = {
  output: "standalone" as const,
  transpilePackages: ["@marketpro/camera", "@marketpro/hdm-protocol", "@marketpro/shared"],
  outputFileTracingRoot: path.join(__dirname, "../.."),
  serverExternalPackages: ["@prisma/client", "prisma", "nodemailer", "imapflow"],
  poweredByHeader: false,
  headers: async () => [
    // праздничные картинки не меняются: браузер скачивает их один раз
    { source: "/holiday/:file*", headers: [{ key: "cache-control", value: "public, max-age=2592000" }] },
    {
      source: "/:path*",
      headers: [
        // чужой сайт не может показать наш кабинет внутри себя и подсунуть человеку чужую кнопку
        { key: "x-frame-options", value: "DENY" },
        { key: "content-security-policy", value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self' https://banking.idram.am" },
        { key: "strict-transport-security", value: "max-age=31536000" },
        { key: "x-content-type-options", value: "nosniff" },
        { key: "referrer-policy", value: "strict-origin-when-cross-origin" },
        { key: "permissions-policy", value: "camera=(self), microphone=(), geolocation=()" },
      ],
    },
  ],
  webpack: (config: { resolve: { extensionAlias?: Record<string, string[]> } }) => {
    config.resolve.extensionAlias = {
      ".js": [".ts", ".tsx", ".js"],
    };
    return config;
  },
};

export default nextConfig;
