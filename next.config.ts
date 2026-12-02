import type { NextConfig } from "next";

/**
 * PREVIEW_LIVE=1 (local preview only, never set on Vercel): the table reads real data from the
 * live site, so a design preview shows a real event. Uploads stay local and send nothing.
 */
const LIVE = "https://basil-brass-rsvp-pearl.vercel.app";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async rewrites() {
    if (process.env.PREVIEW_LIVE !== "1") return [];
    return {
      beforeFiles: [
        { source: "/api/status", destination: `${LIVE}/api/status` },
        { source: "/api/control", destination: `${LIVE}/api/control` },
      ],
      afterFiles: [],
      fallback: [],
    };
  },
};

export default nextConfig;
