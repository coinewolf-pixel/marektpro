import path from "node:path";

interface Compilation {
  chunkGraph: { getModuleId: (module: object) => string | number | null; setModuleId: (module: object, id: number) => void };
  hooks: { optimizeModuleIds: { tap: (name: string, run: (modules: Iterable<object>) => void) => void } };
}
interface Compiler {
  hooks: { compilation: { tap: (name: string, run: (compilation: Compilation) => void) => void } };
}

/**
 * Webpack нумерует части сайта, и одной из десяти тысяч достаётся номер 0. Next.js принимает его за «номера нет»
 * и теряет страницу: 31.12.2026 так перестала открываться касса в кабинете. Поэтому 0 заменяем на свободный номер.
 */
const noZeroModuleId = {
  apply(compiler: Compiler) {
    compiler.hooks.compilation.tap("NoZeroModuleId", (compilation) => {
      compilation.hooks.optimizeModuleIds.tap("NoZeroModuleId", (modules) => {
        // появляется у сборки только к этому шагу
        const { chunkGraph } = compilation;
        const all = [...modules];
        const taken = new Set(all.map((module) => String(chunkGraph.getModuleId(module))));
        for (const module of all) {
          if (String(chunkGraph.getModuleId(module)) !== "0") continue;
          let free = 1;
          while (taken.has(String(free))) free += 1;
          chunkGraph.setModuleId(module, free);
        }
      });
    });
  },
};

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
  webpack: (config: { resolve: { extensionAlias?: Record<string, string[]> }; plugins: object[] }) => {
    config.plugins.push(noZeroModuleId);
    config.resolve.extensionAlias = {
      ".js": [".ts", ".tsx", ".js"],
    };
    return config;
  },
};

export default nextConfig;
