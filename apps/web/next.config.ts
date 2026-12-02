import type { NextConfig } from "next";
import path from "node:path";

const nextConfig: NextConfig = {
  devIndicators: false,
  transpilePackages: [
    "@signal/db",
    "@signal/domain",
    "@signal/llm",
    "@signal/news",
  ],
  serverExternalPackages: ["@electric-sql/pglite"],
  outputFileTracingRoot: path.join(__dirname, "../.."),
  webpack: (config, { isServer }) => {
    config.resolve.extensionAlias = {
      ".js": [".ts", ".tsx", ".js", ".jsx"],
    };
    // PGlite must stay external: webpack's URL polyfill breaks Node fs.readFile(URL).
    if (isServer) {
      const prev = config.externals;
      config.externals = [
        ...(Array.isArray(prev) ? prev : prev ? [prev] : []),
        ({ request }: { request?: string }, callback: (err?: Error | null, result?: string) => void) => {
          if (
            request === "@electric-sql/pglite" ||
            request?.startsWith("@electric-sql/pglite/")
          ) {
            return callback(null, `commonjs ${request}`);
          }
          callback();
        },
      ];
    }
    return config;
  },
};

export default nextConfig;
