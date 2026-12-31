import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Phase 8 — durcissement : en-têtes de sécurité sur toutes les routes.
  // CSP volontairement limitée aux directives qui ne cassent pas l'Hydratation
  // Next.js sans nonce (frame-ancestors/base-uri/form-action) ; X-Frame-Options
  // DENY en défense en profondeur. Aucun usage caméra/micro/géolocalisation.
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          {
            key: 'Content-Security-Policy',
            value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
          },
          { key: 'Referrer-Policy', value: 'same-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
          { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
        ],
      },
    ];
  },
  // The pg driver and the embedded PGlite driver must stay on the Node runtime.
  serverExternalPackages: ['pg', '@electric-sql/pglite'],
  experimental: {
    // Server Actions payloads stay small: we only send DTOs and command inputs.
    serverActions: { bodySizeLimit: '2mb' },
  },
};

export default nextConfig;
