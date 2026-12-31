import { NextResponse, type NextRequest } from 'next/server';

/**
 * CSP complète avec nonce par requête (durcissement reporté depuis la
 * Phase 8, où next.config.ts ne portait que les directives sans nonce).
 *
 * Le middleware génère un nonce, le pose sur les en-têtes de requête
 * (`x-nonce` + `Content-Security-Policy`, lus par le rendu App Router
 * pour annoter les <script> générés par Next.js) et sur la réponse.
 * `strict-dynamic` fait confiance aux scripts chargés par un script
 * annoté du nonce (les chunks runtime de Next.js) plutôt qu'aux
 * hôtes — la liste `script-src` peut donc rester stricte.
 *
 * next.config.ts conserve frame-ancestors/base-uri/form-action sur
 * TOUTES les routes (défense en profondeur pour les chemins exclus
 * ci-dessous) : ne jamais y ajouter default-src/script-src, car
 * l'intersection des politiques retirerait le nonce.
 *
 * Exceptions de connect-src/img-src : les téléversements directs vers
 * Supabase Storage (URL signées, Phase 5) partent du navigateur ;
 * les aperçus documents passent par window.open (navigation de premier
 * niveau, non concernée par la CSP de l'ouvreur).
 */
export function middleware(request: NextRequest) {
  const nonce = btoa(crypto.randomUUID());
  const isDev = process.env.NODE_ENV === 'development';

  const csp = [
    `default-src 'self'`,
    `base-uri 'self'`,
    `form-action 'self'`,
    `frame-ancestors 'none'`,
    `frame-src 'none'`,
    `object-src 'none'`,
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? ` 'unsafe-eval'` : ''}`,
    `style-src 'self' 'unsafe-inline' https://fonts.googleapis.com`,
    `font-src 'self' data: https://fonts.gstatic.com`,
    `img-src 'self' data: blob: https://*.supabase.co`,
    `media-src 'self' data: blob:`,
    `connect-src 'self' https://*.supabase.co`,
    `worker-src 'self' blob:`,
    `manifest-src 'self'`,
    // En production uniquement : forcer HTTPS ne doit pas casser le dev local.
    ...(isDev ? [] : [`upgrade-insecure-requests`]),
  ].join('; ');

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('Content-Security-Policy', csp);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set('Content-Security-Policy', csp);
  return response;
}

export const config = {
  // Exclut les routes qui ne servent aucun document HTML : API (PDF),
  // bundles et images optimisées de Next.js, fichiers publics de
  // référence. Tout le reste — pages, redirections, erreurs — reçoit
  // la politique complète.
  matcher: ['/((?!api|_next/static|_next/image|favicon.ico|sitemap.xml|robots.txt).*)'],
};
