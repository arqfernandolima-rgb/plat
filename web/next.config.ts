import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async redirects() {
    // The template library became the Plan Library; old plan links keep working.
    return [{ source: "/templates/:code", destination: "/plans/:code", permanent: true }];
  },
};

export default nextConfig;
