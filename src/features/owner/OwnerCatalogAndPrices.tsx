import { selectApplicableKgPrice, MAX_PRICE_PER_KG_FCFA } from '@/lib/carton-pricing';
import React, { useEffect, useState } from 'react';
import { useErp } from '../../lib/erp/store';
import { formatFcfa } from '../../lib/erp/format';
import { Field, Modal, PageHeader } from '../../components/ui/Primitives';

export function OwnerCatalogView() {
  const { state, createCategory, createProduct, updateProduct, toggleProductActive } = useErp();
  const [categoryName, setCategoryName] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const blank = { categoryId: '', sku: '', name: '', description: '' };
  const [form, setForm] = useState(blank);
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const input = { ...form, categoryId: form.categoryId || state.categories.find(c => c.isActive)?.id || '' };
    const saved = editingId ? await updateProduct({ ...input, productId: editingId }) : await createProduct(input);
    if (saved) { setForm(blank); setEditingId(null); }
  };
  return <div className="space-y-6">
    <PageHeader title="Catalogue des poissons" description="Chaque type de poisson possède des formats de cartons définis par leur poids. Le propriétaire publie un tarif/kg par poisson. Le poids nominal du format ne fixe jamais le prix. Seuls des cartons entiers sont vendus." />
    <form className="erp-card p-5 flex gap-3" onSubmit={async e => { e.preventDefault(); if (await createCategory({ name: categoryName })) setCategoryName(''); }}>
      <input aria-label="Nouvelle catégorie" placeholder="Nouvelle catégorie" required value={categoryName} onChange={e => setCategoryName(e.target.value)} className="erp-input" />
      <button className="erp-btn-secondary">Créer la catégorie</button>
    </form>
    <form onSubmit={submit} className="erp-card p-5 space-y-4">
      <h2 className="font-bold">{editingId ? 'Modifier le poisson' : 'Nouveau type de poisson'}</h2>
      <Field label="Catégorie"><select required className="erp-input" value={form.categoryId || state.categories.find(c => c.isActive)?.id || ''} onChange={e => setForm({ ...form, categoryId: e.target.value })}>
        {state.categories.filter(c => c.isActive).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select></Field>
      <Field label="Référence"><input required className="erp-input" value={form.sku} onChange={e => setForm({ ...form, sku: e.target.value })} /></Field>
      <Field label="Type de poisson"><input required className="erp-input" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} /></Field>
      <Field label="Description"><input className="erp-input" value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} /></Field>
      <button className="erp-btn-primary">Enregistrer</button>
      {editingId && <button type="button" className="erp-btn-secondary" onClick={() => { setEditingId(null); setForm(blank); }}>Annuler</button>}
    </form>
    <div className="erp-card divide-y divide-[var(--border-subtle)]">{state.products.map(p => <div key={p.id} className="p-4 flex flex-wrap gap-4 items-center justify-between">
      <span><strong>{p.name}</strong> · {p.sku} · {state.packagingVariants.filter(v => v.productId === p.id && v.isActive).length} format(s) actif(s)</span>
      <div className="flex gap-3"><button className="erp-btn-secondary" onClick={() => { setEditingId(p.id); setForm({ categoryId: p.categoryId, sku: p.sku, name: p.name, description: p.description }); }}>Modifier</button>
      <button className="erp-btn-secondary" onClick={() => toggleProductActive(p.id)}>{p.isActive ? 'Désactiver' : 'Réactiver'}</button></div>
    </div>)}</div>
    <OwnerFormatsSection />
  </div>;
}

export function OwnerPricesView() {
  const { state, setProductKgPrice, pending, notifyToast, refresh } = useErp();
  const [productId, setProductId] = useState<string | null>(null);
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [date, setDate] = useState('');
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const timer = setInterval(() => setNow(new Date()), 1000); return () => clearInterval(timer); }, []);
  const publish = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!productId) return;
    const parsedDate = date ? new Date(date) : null;
    if (parsedDate && !Number.isFinite(parsedDate.getTime())) { notifyToast('error', 'Date invalide.'); return; }
    if (await setProductKgPrice({ productId, pricePerKgFcfa: Number(amount), reason,
      ...(parsedDate ? { effectiveFrom: parsedDate.toISOString() } : {}) })) setProductId(null);
  };
  return <div className="space-y-6">
    <PageHeader title="Tarifs par poisson" description="Un tarif en FCFA/kg par poisson. Chaque carton entier est facturé sur son poids réellement pesé, avec arrondi individuel au FCFA. Aucun prix fixe par format." />
    <button className="erp-btn-secondary" onClick={() => refresh()}>Actualiser les tarifs</button>
    {state.products.map(product => {
      const applicable = selectApplicableKgPrice(state.kgPriceVersions, product.id, now);
      const history = state.kgPriceVersions.filter(v => v.productId === product.id).sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom));
      return <section key={product.id} className="erp-card p-5 space-y-3">
        <h2 className="font-bold">{product.name}{!product.isActive && ' — inactif'}</h2>
        <p>{applicable.status === 'AVAILABLE' ? `${formatFcfa(applicable.version.pricePerKgFcfa)} / kg` : applicable.status === 'MISSING' ? 'Aucun tarif applicable — vente bloquée' : 'Tarifs incohérents — vente bloquée'}</p>
        <button disabled={pending || !product.isActive} className="erp-btn-primary" onClick={() => { setProductId(product.id); setAmount(''); setReason(''); setDate(''); }}>Publier un tarif/kg</button>
        <details><summary>Historique et tarifs planifiés ({history.length})</summary>
          <ul className="space-y-2 mt-2">{history.map(v => <li key={v.id}>
            <strong>{formatFcfa(v.pricePerKgFcfa)} / kg</strong> · du {new Date(v.effectiveFrom).toLocaleString('fr-CI')} au {v.effectiveTo ? new Date(v.effectiveTo).toLocaleString('fr-CI') : 'prochain changement'}
            {' · '}{state.users.find(u => u.id === v.createdBy)?.name ?? 'Auteur archivé'}{v.reason && ` · ${v.reason}`}
          </li>)}</ul>
        </details>
      </section>;
    })}
    {state.products.length === 0 && <p>Aucun poisson configuré dans le catalogue.</p>}
    <Modal open={Boolean(productId)} onClose={() => !pending && setProductId(null)} title="Publier un tarif/kg" description="Les ventes historiques ne changent jamais. Une date vide signifie prise d’effet immédiate. Les périodes sont inclusives au début et exclusives à la fin.">
      <form onSubmit={publish} className="space-y-4">
        <Field label="Tarif (FCFA/kg entiers)"><input required type="number" min="1" max={MAX_PRICE_PER_KG_FCFA} step="1" className="erp-input" value={amount} onChange={e => setAmount(e.target.value)} /></Field>
        <Field label="Prise d’effet (heure locale, facultative)"><input type="datetime-local" className="erp-input" value={date} onChange={e => setDate(e.target.value)} /></Field>
        <Field label="Motif (facultatif)"><input maxLength={200} className="erp-input" value={reason} onChange={e => setReason(e.target.value)} /></Field>
        <button disabled={pending} className="erp-btn-primary">Confirmer la publication</button>
      </form>
    </Modal>
  </div>;
}

/** Le format est descriptif : son poids nominal n’est ni une pesée ni un prix. */
function OwnerFormatsSection() {
  const { state, pending, createPackagingVariant, togglePackagingVariant } = useErp();
  const [form, setForm] = useState({ productId: state.products[0]?.id ?? '', sku: '', label: '', grams: '', description: '' });
  return <section className="erp-card p-5 space-y-4">
    <h2 className="font-bold">Formats descriptifs de cartons</h2>
    <p>Le poids nominal sert au classement uniquement. Chaque carton devra être pesé et vérifié avant vente.</p>
    <form className="grid gap-3 sm:grid-cols-2" onSubmit={async e => {
      e.preventDefault();
      if (await createPackagingVariant({ productId: form.productId, sku: form.sku, label: form.label,
        netWeightGrams: Number(form.grams), description: form.description })) setForm({ ...form, sku: '', label: '', grams: '', description: '' });
    }}>
      <Field label="Poisson"><select required className="erp-input" value={form.productId} onChange={e => setForm({ ...form, productId: e.target.value })}>
        {state.products.filter(p => p.isActive).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select></Field>
      <Field label="Référence SKU"><input required className="erp-input" value={form.sku} onChange={e => setForm({ ...form, sku: e.target.value })} /></Field>
      <Field label="Libellé"><input required className="erp-input" value={form.label} onChange={e => setForm({ ...form, label: e.target.value })} /></Field>
      <Field label="Poids nominal (grammes entiers)"><input required type="number" min="1" step="1" className="erp-input" value={form.grams} onChange={e => setForm({ ...form, grams: e.target.value })} /></Field>
      <Field label="Description"><input className="erp-input" value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} /></Field>
      <button disabled={pending} className="erp-btn-primary">Créer le format descriptif</button>
    </form>
    <ul className="space-y-3">{state.packagingVariants.map(v => <li key={v.id} className="flex flex-wrap justify-between gap-2">
      <span>{state.products.find(p => p.id === v.productId)?.name} · {v.label} · {v.sku} · {v.netWeightGrams} g nominaux · {v.isActive ? 'Actif' : 'Inactif'}</span>
      <button disabled={pending} className="erp-btn-secondary" onClick={() => togglePackagingVariant(v.id)}>{v.isActive ? 'Désactiver' : 'Réactiver'}</button>
    </li>)}</ul>
  </section>;
}
