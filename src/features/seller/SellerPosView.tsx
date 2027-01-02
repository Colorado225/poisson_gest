import Link from 'next/link';

/** Aucun panier à prix fixe ne doit rester actif pendant la bascule. */
export function SellerPosView() {
  return <section className="erp-card p-6 space-y-4" aria-labelledby="pos-status">
    <h1 id="pos-status" className="text-xl font-bold">Encaissement temporairement suspendu</h1>
    <p>Le nouveau point de vente utilisera exclusivement des cartons physiques identifiés et pesés, au tarif/kg publié par le propriétaire.</p>
    <p>Aucune vente au prix fixe par format n’est acceptée. Les ventes passées et leurs tickets restent consultables dans l’historique.</p>
    <Link className="erp-btn-secondary" href="/boutique/caisse">Consulter la caisse</Link>
  </section>;
}
