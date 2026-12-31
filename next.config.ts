import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Phase 8 — durcissement : en-têtes de sécurité sur toutes les routes.
  // La CSP complète (script-src avec nonce) est posée par src/middleware.ts,
  // seul endroit où un nonce peut être généré par requête. Ici ne restent
  // que frame-ancestors/base-uri/form-action, en défense en profondeur pour
  // les routes exclues du middleware : NE PAS ajouter default-src/script-src
  // ici, l'intersection des politiques retirerait le nonce. X-Frame-Options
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
