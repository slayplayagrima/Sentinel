import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Both options are the defaults that create-next-app sets for new projects.
  cacheComponents: true,
  partialPrefetching: true,

  // Both options stop "next dev" from writing an AGENTS.md file for AI coding tools.
  agentRules: false,
  experimental: { agentUpgrade: false },
};

export default nextConfig;
