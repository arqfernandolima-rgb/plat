import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  experimental: {
    // "Add a plan" posts the DXF, its sheet set and the preview images in one request (Vercel caps bodies at 4.5 MB).
    serverActions: { bodySizeLimit: "4mb" },
  },
  images: {
    // AI renderings live in the database project's public renderings bucket.
    remotePatterns: process.env.SUPABASE_URL ? [new URL(`${process.env.SUPABASE_URL}/storage/v1/object/public/renderings/**`)] : [],
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    // Cards are made to sit inside Forma (an Insights partner card is an iframe).
    return [
      { source: "/cards/:path*", headers: [{ key: "Content-Security-Policy", value: "frame-ancestors 'self' https://*.autodesk.com" }] },
    ];
  },
  async redirects() {
    // The template library became the Plan Library; old plan links keep working.
    return [{ source: "/templates/:code", destination: "/plans/:code", permanent: true }];
  },
};

export default nextConfig;
