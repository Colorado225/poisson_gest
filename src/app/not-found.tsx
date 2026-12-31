import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Page introuvable — PoissonneriePro CI',
};

// Rendu par requête (pas de prérendu statique) : les <script> générés
// par Next.js reçoivent alors le nonce CSP du middleware — un 404
// prérendu serait bloqué par script-src 'strict-dynamic'.
export const dynamic = 'force-dynamic';

export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-xl flex-col items-center justify-center gap-4 px-6 text-center">
      <p className="text-sm font-semibold tracking-wide text-sky-600 uppercase">Erreur 404</p>
      <h1 className="text-3xl font-bold text-slate-900 dark:text-white">Page introuvable</h1>
      <p className="text-slate-600 dark:text-slate-300">
        L’adresse demandée n’existe pas ou a été déplacée. Vérifiez le lien, ou revenez à
        l’accueil pour poursuivre dans l’application.
      </p>
      <a
        href="/"
        className="mt-2 inline-flex items-center rounded-xl bg-sky-600 px-5 py-2.5 font-semibold text-white hover:bg-sky-700"
      >
        Retour à l’accueil
      </a>
    </main>
  );
}
