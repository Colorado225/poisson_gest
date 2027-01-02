'use client';
import { useRef, useState } from 'react';
import type { InventoryCarton, CartonInventoryCommand } from '@/lib/erp/types';
import { Modal, Field } from '@/components/ui/Primitives';
import { useErp } from '@/lib/erp/store';

const eventLabels: Record<string, string> = { WEIGH:'Pesée vérifiée', CONFIRM_PRESENT:'Présence confirmée', MARK_DAMAGED:'Déclaré endommagé', MARK_MISSING:'Déclaré manquant' };
const labels: Record<string, string> = {
  IN_STOCK: 'En stock', RESERVED: 'Réservé', IN_TRANSIT: 'En transit', SOLD: 'Vendu', RETURNED: 'Retourné', DAMAGED: 'Endommagé', MISSING: 'Manquant',
};

/** Vue de présence enregistrée : aucune quantité/masse n’est déduite d’un format nominal. */
export function CartonPhysicalInventory({ siteId }: { siteId?: string }) {
  const { state, currentUser, pending, recordCartonInventoryEvent, getProductName, getSiteName } = useErp();
  const [selected, setSelected] = useState<InventoryCarton | null>(null);
  const [action, setAction] = useState<CartonInventoryCommand['action']>('CONFIRM_PRESENT');
  const [weight, setWeight] = useState('');
  const [reason, setReason] = useState('');
  const [evidence, setEvidence] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const eventKey = useRef<string | null>(null);
  const openEvent = (carton: InventoryCarton) => {
    setSelected(carton); setAction('CONFIRM_PRESENT'); setWeight(''); setReason(''); setEvidence(''); setConfirmed(false); eventKey.current = null;
  };
  const submitEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected || !confirmed || pending) return;
    if (!eventKey.current) eventKey.current = `physical-ui-${crypto.randomUUID()}`;
    if (await recordCartonInventoryEvent({ cartonId:selected.id, siteId:selected.currentSiteId, action,
      expectedWeightGrams:selected.netWeightGrams, expectedWeightSource:selected.weightSource, expectedStatus:'IN_STOCK',
      ...(action === 'WEIGH' ? { weightGrams:Number(weight) } : {}), reason, evidence,
      idempotencyKey:eventKey.current, confirmPhysicalCheck:true,
    })) { setSelected(null); eventKey.current = null; }
  };
  const [productId, setProductId] = useState('');
  const [search, setSearch] = useState('');
  const rows = state.inventoryCartons.filter(c => (!siteId || c.currentSiteId === siteId) &&
    (!productId || c.productId === productId) && c.cartonReference.toLocaleLowerCase('fr').includes(search.toLocaleLowerCase('fr')));
  const summary = state.cartonStock.filter(r => (!siteId || r.siteId === siteId) && (!productId || r.productId === productId));
  const count = (key: 'availableCartons' | 'availableVerifiedCartons' | 'reservedCartons' | 'inTransitCartons' | 'damagedCartons' | 'soldCartons' | 'missingCartons') => summary.reduce((n, r) => n + r[key], 0);
  return <section className="erp-card p-5 space-y-4">
    <h2 className="font-bold">Inventaire des cartons physiques</h2>
    <p className="text-sm">Présence enregistrée, pas confirmation de comptage. Les poids estimés restent non vérifiés et ne doivent pas être commercialisés. Chaque constat conserve une preuve et son auteur. Seul le propriétaire peut corriger un poids ou retirer un carton identifié ; aucun retour automatique en stock n’est proposé.</p>
    <div className="flex flex-wrap gap-3">
      <select aria-label="Poisson de l’inventaire physique" className="erp-input" value={productId} onChange={e => setProductId(e.target.value)}>
        <option value="">Tous les poissons</option>{state.products.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
      <input aria-label="Référence du carton physique" className="erp-input" placeholder="Rechercher une référence" value={search} onChange={e => setSearch(e.target.value)} />
    </div>
    <p className="text-sm">Synthèse du périmètre (avant recherche de référence) : {count('availableCartons')} en stock, dont {count('availableVerifiedCartons')} à poids vérifié · {count('reservedCartons')} réservés · {count('inTransitCartons')} en transit · {count('damagedCartons')} endommagés · {count('missingCartons')} manquants · {count('soldCartons')} vendus.</p>
    <div className="overflow-x-auto"><table className="w-full text-left text-xs">
      <thead><tr><th>Référence physique</th><th>Poisson / site</th><th>Poids déclaré (g)</th><th>Preuve de pesée</th><th>Statut</th><th>Origine / réception</th><th>Constats</th></tr></thead>
      <tbody>{rows.map(c => <tr key={c.id} className="border-t border-[var(--border-subtle)]">
        <td className="py-3">{c.cartonReference}</td><td>{getProductName(c.productId)} · {getSiteName(c.currentSiteId)}</td>
        <td>{c.netWeightGrams.toLocaleString('fr-CI')}</td>
        <td>{c.weightSource === 'MEASURED' && c.weightVerifiedAt && c.weightVerifiedBy ? `Vérifié le ${new Date(c.weightVerifiedAt).toLocaleString('fr-CI')}` : 'Estimé — pesée obligatoire'}</td>
        <td>{labels[c.status] ?? c.status}</td>
        <td>{state.supplierReceipts.find(r => r.id === c.supplierReceiptId)?.reference ?? (c.supplierReceiptId ? 'Réception archivée' : 'Origine historique à réconcilier')} · {new Date(c.receivedAt).toLocaleDateString('fr-CI')}</td>
        <td>{c.status === 'IN_STOCK' && (currentUser.role === 'OWNER' || (currentUser.role === 'CENTRAL_MANAGER' && c.currentSiteId === currentUser.assignedSiteId)) && <button className="erp-btn-secondary" disabled={pending} onClick={() => openEvent(c)}>Constater</button>}
          <details><summary>Journal</summary>{state.cartonInventoryEvents.filter(e=>e.inventoryCartonId===c.id).map(e=><p key={e.id}>{new Date(e.createdAt).toLocaleString('fr-CI')} · {eventLabels[e.action] ?? e.action} · {e.oldWeightGrams} → {e.newWeightGrams} g · {labels[e.oldStatus] ?? e.oldStatus} → {labels[e.newStatus] ?? e.newStatus} · {state.users.find(u=>u.id===e.actorId)?.name ?? 'Auteur archivé'} · {e.reason} · {e.evidence}</p>)}</details>
        </td>
      </tr>)}</tbody>
    </table></div>
    {rows.length === 0 && <p>Aucun carton physique enregistré dans ce périmètre. Un ancien solde agrégé ne crée pas automatiquement de cartons.</p>}
    <p className="text-xs">Le journal affiché est limité aux 500 événements les plus récents du périmètre autorisé. Une divergence de projection bloque la correction ; elle ne déclenche pas une réparation automatique.</p>
    <Modal open={Boolean(selected)} onClose={()=>!pending && setSelected(null)} title={`Constat — ${selected?.cartonReference ?? ''}`} description="Les valeurs avant/après, la preuve et l’auteur sont conservés. Les cartons vendus, réservés, en transit ou remisés ne peuvent pas être corrigés ici.">
      <form className="space-y-4" onSubmit={submitEvent}>
        <Field label="Action"><select className="erp-input" value={action} onChange={e=>setAction(e.target.value as CartonInventoryCommand['action'])}>
          <option value="CONFIRM_PRESENT">Confirmer la présence (sans modifier le stock)</option>
          {currentUser.role==='OWNER' && <><option value="WEIGH">Vérifier / corriger la pesée</option><option value="MARK_DAMAGED">Déclarer endommagé et retirer du disponible</option><option value="MARK_MISSING">Déclarer manquant et retirer du disponible</option></>}
        </select></Field>
        {action==='WEIGH' && <Field label="Poids réellement pesé (grammes entiers)"><input type="number" min="100" max="10000000" step="1" required className="erp-input" value={weight} onChange={e=>setWeight(e.target.value)} /></Field>}
        <Field label="Motif"><input required minLength={3} maxLength={300} className="erp-input" value={reason} onChange={e=>setReason(e.target.value)} /></Field>
        <Field label="Preuve / référence du relevé physique"><textarea required minLength={3} maxLength={500} className="erp-input" value={evidence} onChange={e=>setEvidence(e.target.value)} /></Field>
        <label className="flex gap-2"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)} />Je confirme la vérification physique et l’exactitude des informations.</label>
        <button disabled={pending || !confirmed} className="erp-btn-primary">Enregistrer le constat</button>
      </form>
    </Modal>
  </section>;
}
