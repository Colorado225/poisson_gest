import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // The pg driver and the embedded PGlite driver must stay on the Node runtime.
  serverExternalPackages: ['pg', '@electric-sql/pglite'],
  experimental: {
    // Server Actions payloads stay small: we only send DTOs and command inputs.
    serverActions: { bodySizeLimit: '2mb' },
  },
};

export default nextConfig;
