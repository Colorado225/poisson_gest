import React, { useState } from 'react';
import { History, Package, Pencil, Plus } from 'lucide-react';
import { useErp } from '../../lib/erp/store';
import { formatDateTime, formatFcfa, formatPricePerUnit } from '../../lib/erp/format';
import { Field, Modal, MotionCard, MotionGrid, PageHeader, ProductThumb, StatusText } from '../../components/ui/Primitives';
import type { StockUnit } from '../../lib/erp/types';

export function OwnerCatalogView() {
  const {
    state,
    getActivePrices,
    getUserName,
    createCategory,
    updateCategory,
    toggleCategoryActive,
    createProduct,
    updateProduct,
    toggleProductActive,
  } = useErp();
  const [catOpen, setCatOpen] = useState(false);
  const [prodOpen, setProdOpen] = useState(false);
  const [editCatId, setEditCatId] = useState<string | null>(null);
  const [editProdId, setEditProdId] = useState<string | null>(null);

  const [catName, setCatName] = useState('');
  const [catDesc, setCatDesc] = useState('');

  const [editCatForm, setEditCatForm] = useState({ name: '', description: '' });
  const [editProdForm, setEditProdForm] = useState({
    categoryId: '',
    sku: '',
    name: '',
    description: '',
    stockUnit: 'PIECE' as StockUnit,
  });

  const [prodForm, setProdForm] = useState({
    categoryId: state.categories[0]?.id ?? '',
    sku: '',
    name: '',
    description: '',
    stockUnit: 'PIECE' as StockUnit,
    piecesPerCarton: '10',
    priceByPieceFcfa: '3000',
    priceByKgFcfa: '3000',
    referenceWeightGramsPerPiece: '0',
  });

  const handleAddCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (await createCategory({ name: catName, description: catDesc })) {
      setCatName('');
      setCatDesc('');
      setCatOpen(false);
    }
  };

  const handleAddProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (
      await createProduct({
        categoryId: prodForm.categoryId,
        sku: prodForm.sku,
        name: prodForm.name,
        description: prodForm.description,
        stockUnit: prodForm.stockUnit,
        piecesPerCarton: Number(prodForm.piecesPerCarton),
        priceByPieceFcfa: Number(prodForm.priceByPieceFcfa),
        priceByKgFcfa: Number(prodForm.priceByKgFcfa),
        referenceWeightGramsPerPiece: Number(prodForm.referenceWeightGramsPerPiece),
      })
    ) {
      setProdOpen(false);
      setProdForm({
        categoryId: state.categories[0]?.id ?? '',
        sku: '',
        name: '',
        description: '',
        stockUnit: 'PIECE',
        piecesPerCarton: '10',
        priceByPieceFcfa: '3000',
        priceByKgFcfa: '3000',
        referenceWeightGramsPerPiece: '0',
      });
    }
  };

  const handleEditCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editCatId) return;
    if (await updateCategory({ categoryId: editCatId, name: editCatForm.name, description: editCatForm.description })) {
      setEditCatId(null);
    }
  };

  const handleEditProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editProdId) return;
    if (
      await updateProduct({
        productId: editProdId,
        categoryId: editProdForm.categoryId,
        sku: editProdForm.sku,
        name: editProdForm.name,
        description: editProdForm.description,
      })
    ) {
      setEditProdId(null);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Catalogue partagé"
        description="Catalogue partagé des poissons et de leurs formats de cartons. Dans les boutiques activées, le poisson entier se vend par formats de cartons — chaque format a son poids nominal et son prix par carton, administrés dans l’onglet Tarifs. L’unité de stock (PIECE ou KG) reste la référence physique des lots ; les tarifs pièce/kilogramme ne servent plus qu’aux boutiques legacy non activées."
        actions={
          <>
            <button onClick={() => setCatOpen(true)} className="erp-btn-secondary">
              <Plus className="w-4 h-4" />
              Catégorie
            </button>
            <button onClick={() => setProdOpen(true)} className="erp-btn-primary">
              <Plus className="w-4 h-4" />
              Nouveau produit
            </button>
          </>
        }
      />

      {/* Categories strip */}
      <MotionGrid className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5 sm:gap-4">
        {state.categories.map((cat) => {
          const count = state.products.filter((p) => p.categoryId === cat.id).length;
          return (
            <MotionCard key={cat.id} className={`p-4 ${cat.isActive ? '' : 'opacity-70'}`}>
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">{cat.name}</h3>
                <span className="font-mono-num text-xs text-slate-500">{count} produit(s)</span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">{cat.description}</p>
              <div className="mt-3 pt-2 border-t border-[var(--border-subtle)] flex items-center justify-between text-[11px]">
                <StatusText tone={cat.isActive ? 'success' : 'neutral'}>
                  {cat.isActive ? 'Active' : 'Archivée'}
                </StatusText>
                <div className="flex items-center gap-3">
                  <button
                    onClick={() => {
                      setEditCatId(cat.id);
                      setEditCatForm({ name: cat.name, description: cat.description ?? '' });
                    }}
                    className="inline-flex items-center gap-1 text-slate-700 dark:text-slate-300 font-semibold hover:underline cursor-pointer"
                  >
                    <Pencil className="w-3 h-3" />
                    Modifier
                  </button>
                  <button
                    onClick={() => toggleCategoryActive(cat.id)}
                    className="text-sky-700 dark:text-sky-400 font-semibold hover:underline cursor-pointer"
                  >
                    {cat.isActive ? 'Désactiver' : 'Réactiver'}
                  </button>
                </div>
              </div>
            </MotionCard>
          );
        })}
      </MotionGrid>

      {/* Products grid */}
      <MotionGrid className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 sm:gap-5">
        {state.products.map((prod) => {
          const cat = state.categories.find((c) => c.id === prod.categoryId);
          const prices = getActivePrices(prod.id);
          const variants = state.packagingVariants.filter((v) => v.productId === prod.id);
          const activeCartonPrice = (variantId: string) =>
            state.cartonPriceVersions.find((pv) => pv.packagingVariantId === variantId && pv.effectiveTo === null)
              ?.priceAmountFcfa ?? 0;
          return (
            <MotionCard key={prod.id} className="overflow-hidden flex flex-col group">
              <div className="aspect-[16/10] sm:aspect-[4/3] w-full bg-slate-100 dark:bg-slate-800 relative overflow-hidden">
                <ProductThumb src={prod.imageUrl} alt={prod.name} className="w-full h-full rounded-none transition-transform duration-300 ease-out group-hover:scale-105" />
              </div>
              <div className="p-4 flex-1 flex flex-col gap-3">
                <div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {cat?.name ?? '—'} · {prod.sku}
                  </div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                    {prod.name}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 line-clamp-2">
                    {prod.description}
                  </p>
                </div>

                <div className="mt-auto pt-3 border-t border-[var(--border-subtle)] space-y-2 text-xs">
                  <div>
                    <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-500">
                      <Package className="w-3.5 h-3.5" />
                      Formats cartons
                    </div>
                    {variants.length === 0 ? (
                      <p className="mt-1 text-slate-400">Aucun format configuré — voir Tarifs.</p>
                    ) : (
                      <ul className="mt-1 space-y-1">
                        {variants.map((variant) => {
                          const price = activeCartonPrice(variant.id);
                          return (
                            <li key={variant.id} className="flex items-center justify-between gap-2">
                              <span className={variant.isActive ? 'font-semibold text-slate-800 dark:text-slate-200' : 'text-slate-400'}>
                                {variant.label} · <span className="font-mono-num">{variant.sku}</span> ·{' '}
                                {(variant.netWeightGrams / 1000).toString().replace('.', ',')} kg
                              </span>
                              <span className="font-mono-num font-bold text-slate-900 dark:text-slate-100">
                                {price > 0 ? formatFcfa(price) : 'Prix non défini'}
                              </span>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                  <div className="pt-2 border-t border-[var(--border-subtle)] space-y-1.5 opacity-80">
                    <div className="text-[11px] font-bold uppercase tracking-wide text-slate-400">
                      Legacy — boutiques non activées
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500">Prix à la pièce</span>
                      <span className="font-mono-num font-bold text-slate-900 dark:text-slate-100">
                        {prices.PIECE > 0 ? formatFcfa(prices.PIECE) : '—'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500">Prix au kilogramme</span>
                      <span className="font-mono-num font-bold text-slate-900 dark:text-slate-100">
                        {prices.KG > 0 ? formatFcfa(prices.KG) : '—'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500">Unité stock</span>
                      <span className="font-semibold text-sky-700 dark:text-sky-300">
                        {prod.stockUnit === 'KG' ? 'Kilogramme (grammes)' : 'Pièce entière'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500">Poids de référence</span>
                      {prod.referenceWeightGramsPerPiece > 0 ? (
                        <span className="font-mono-num font-semibold text-slate-700 dark:text-slate-300">
                          {prod.referenceWeightGramsPerPiece} g/pièce
                        </span>
                      ) : (
                        <StatusText tone="danger">Non configuré</StatusText>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center justify-between pt-1.5 border-t border-[var(--border-subtle)]">
                    <StatusText tone={prod.isActive ? 'success' : 'neutral'}>
                      {prod.isActive ? 'Commercialisable' : 'Archivé'}
                    </StatusText>
                    <div className="flex items-center gap-3">
                      <button
                        onClick={() => {
                          setEditProdId(prod.id);
                          setEditProdForm({
                            categoryId: prod.categoryId,
                            sku: prod.sku,
                            name: prod.name,
                            description: prod.description ?? '',
                            stockUnit: prod.stockUnit,
                          });
                        }}
                        className="inline-flex items-center gap-1 text-slate-700 dark:text-slate-300 font-semibold hover:underline cursor-pointer"
                      >
                        <Pencil className="w-3 h-3" />
                        Modifier
                      </button>
                      <button
                        onClick={() => toggleProductActive(prod.id)}
                        className="text-sky-700 dark:text-sky-400 font-semibold hover:underline cursor-pointer"
                      >
                        {prod.isActive ? 'Désactiver' : 'Réactiver'}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </MotionCard>
          );
        })}
      </MotionGrid>

      {/* Category Modal */}
      <Modal open={catOpen} onClose={() => setCatOpen(false)} title="Nouvelle catégorie">
        <form onSubmit={handleAddCategory} className="space-y-4">
          <Field label="Nom de la catégorie">
            <input required value={catName} onChange={(e) => setCatName(e.target.value)} className="erp-input" placeholder="Ex : Crustacés entiers" />
          </Field>
          <Field label="Description">
            <textarea rows={2} value={catDesc} onChange={(e) => setCatDesc(e.target.value)} className="erp-input" />
          </Field>
          <div className="grid grid-cols-2 sm:flex sm:justify-end gap-2 pt-1">
            <button type="button" onClick={() => setCatOpen(false)} className="erp-btn-secondary">Annuler</button>
            <button type="submit" className="erp-btn-primary">Créer</button>
          </div>
        </form>
      </Modal>

      {/* Product Modal */}
      <Modal open={prodOpen} onClose={() => setProdOpen(false)} title="Créer un produit entier" description="Le produit est un poisson entier ; son unité de stock (PIECE ou KG) reste la référence physique des lots. Ses formats de cartons et prix par carton se configurent ensuite dans l’onglet Tarifs.">
        <form onSubmit={handleAddProduct} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Nom commercial">
              <input required value={prodForm.name} onChange={(e) => setProdForm({ ...prodForm, name: e.target.value })} className="erp-input" placeholder="Ex : Capitaine entier" />
            </Field>
            <Field label="Référence (SKU)">
              <input required value={prodForm.sku} onChange={(e) => setProdForm({ ...prodForm, sku: e.target.value })} className="erp-input font-mono-num" placeholder="CAP-ENT-05" />
            </Field>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Catégorie">
              <select required value={prodForm.categoryId} onChange={(e) => setProdForm({ ...prodForm, categoryId: e.target.value })} className="erp-input">
                {state.categories.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </Field>
            <Field label="Unité de stock physique">
              <select value={prodForm.stockUnit} onChange={(e) => setProdForm({ ...prodForm, stockUnit: e.target.value as StockUnit })} className="erp-input">
                <option value="PIECE">PIECE (stock compté en pièces)</option>
                <option value="KG">KG (stock pesé en grammes)</option>
              </select>
            </Field>
          </div>
          <div className="text-xs font-bold text-slate-900 dark:text-slate-100">Tarifs legacy — boutiques non activées uniquement</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Prix initial à la pièce (FCFA)">
              <input type="number" min="100" step="50" required value={prodForm.priceByPieceFcfa} onChange={(e) => setProdForm({ ...prodForm, priceByPieceFcfa: e.target.value })} className="erp-input font-mono-num" />
            </Field>
            <Field label="Prix initial au kilogramme (FCFA)">
              <input type="number" min="100" step="50" required value={prodForm.priceByKgFcfa} onChange={(e) => setProdForm({ ...prodForm, priceByKgFcfa: e.target.value })} className="erp-input font-mono-num" />
            </Field>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field
              label="Pièces théoriques / carton"
              hint="Conditionnement logistique historique (boutiques legacy) : les formats de cartons réels et leurs prix se configurent dans l’onglet Tarifs."
            >
              <input type="number" min="1" required value={prodForm.piecesPerCarton} onChange={(e) => setProdForm({ ...prodForm, piecesPerCarton: e.target.value })} className="erp-input font-mono-num" />
            </Field>
            <Field
              label="Poids de référence moyen (g/pièce)"
              hint="Mesure physique : permet de vendre dans l'autre unité. 0 = vente cross-unit bloquée."
            >
              <input type="number" min="0" step="10" required value={prodForm.referenceWeightGramsPerPiece} onChange={(e) => setProdForm({ ...prodForm, referenceWeightGramsPerPiece: e.target.value })} className="erp-input font-mono-num" />
            </Field>
          </div>
          <Field label="Description">
            <textarea rows={2} value={prodForm.description} onChange={(e) => setProdForm({ ...prodForm, description: e.target.value })} className="erp-input" />
          </Field>
          <div className="grid grid-cols-2 sm:flex sm:justify-end gap-2 pt-1">
            <button type="button" onClick={() => setProdOpen(false)} className="erp-btn-secondary">Annuler</button>
            <button type="submit" className="erp-btn-primary">Ajouter au catalogue</button>
          </div>
        </form>
      </Modal>

      {/* Edit Category Modal */}
      <Modal open={Boolean(editCatId)} onClose={() => setEditCatId(null)} title="Modifier la catégorie">
        <form onSubmit={handleEditCategory} className="space-y-4">
          <Field label="Nom de la catégorie">
            <input
              required
              value={editCatForm.name}
              onChange={(e) => setEditCatForm({ ...editCatForm, name: e.target.value })}
              className="erp-input"
            />
          </Field>
          <Field label="Description">
            <textarea
              rows={2}
              value={editCatForm.description}
              onChange={(e) => setEditCatForm({ ...editCatForm, description: e.target.value })}
              className="erp-input"
            />
          </Field>
          <div className="grid grid-cols-2 sm:flex sm:justify-end gap-2 pt-1">
            <button type="button" onClick={() => setEditCatId(null)} className="erp-btn-secondary">Annuler</button>
            <button type="submit" className="erp-btn-primary">Enregistrer</button>
          </div>
        </form>
      </Modal>

      {/* Edit Product Modal */}
      <Modal
        open={Boolean(editProdId)}
        onClose={() => setEditProdId(null)}
        title="Modifier la fiche produit"
        description="L’unité de stock (PIECE ou KG) reste verrouillée afin de préserver l’intégrité des stocks et de l’historique."
      >
        <form onSubmit={handleEditProduct} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Nom commercial">
              <input
                required
                value={editProdForm.name}
                onChange={(e) => setEditProdForm({ ...editProdForm, name: e.target.value })}
                className="erp-input"
              />
            </Field>
            <Field label="Référence (SKU)">
              <input
                required
                value={editProdForm.sku}
                onChange={(e) => setEditProdForm({ ...editProdForm, sku: e.target.value })}
                className="erp-input font-mono-num"
              />
            </Field>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Catégorie">
              <select
                required
                value={editProdForm.categoryId}
                onChange={(e) => setEditProdForm({ ...editProdForm, categoryId: e.target.value })}
                className="erp-input"
              >
                {state.categories.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </Field>
            <Field label="Unité de stock (verrouillée)">
              <input
                readOnly
                disabled
                value={editProdForm.stockUnit === 'KG' ? 'KG (poids en grammes)' : 'PIECE (pièce entière)'}
                className="erp-input opacity-70 cursor-not-allowed"
              />
            </Field>
          </div>
          <Field label="Description">
            <textarea
              rows={2}
              value={editProdForm.description}
              onChange={(e) => setEditProdForm({ ...editProdForm, description: e.target.value })}
              className="erp-input"
            />
          </Field>
          <div className="grid grid-cols-2 sm:flex sm:justify-end gap-2 pt-1">
            <button type="button" onClick={() => setEditProdId(null)} className="erp-btn-secondary">Annuler</button>
            <button type="submit" className="erp-btn-primary">Enregistrer</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

/**
 * Formats de cartons & prix par carton (Phase 1 de la migration cartons).
 * Le propriétaire configure chaque format (référence, poids net nominal) et
 * publie son prix de vente par carton. Les anciens tarifs pièce/kg, affichés plus bas pour
 * restent affichés pour l'historique ; les nouvelles ventes cartons
 * (Phase 3) utiliseront exclusivement ces prix par format.
 */
function OwnerCartonFormatsSection() {
  const {
    state,
    createPackagingVariant,
    updateCartonPrice,
    togglePackagingVariant,
    notifyToast,
  } = useErp();
  const [form, setForm] = useState({
    productId: state.products[0]?.id ?? '',
    sku: '',
    label: '',
    weightKg: '',
    pieces: '',
    description: '',
  });
  const [priceVariantId, setPriceVariantId] = useState<string | null>(null);
  const [priceAmount, setPriceAmount] = useState('');
  const [priceReason, setPriceReason] = useState('');

  const formatWeight = (grams: number) =>
    `${(grams / 1000).toString().replace('.', ',')} kg`;

  const openPrice = (variantId: string, currentPrice: number) => {
    setPriceVariantId(variantId);
    setPriceAmount(currentPrice > 0 ? String(currentPrice) : '');
    setPriceReason('');
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const weightGrams = Math.round(Number(form.weightKg.replace(',', '.')) * 1000);
    if (!Number.isFinite(weightGrams) || weightGrams <= 0) {
      notifyToast('error', 'Indiquez un poids net strictement positif.');
      return;
    }
    if (
      await createPackagingVariant({
        productId: form.productId,
        sku: form.sku,
        label: form.label,
        netWeightGrams: weightGrams,
        piecesCount: form.pieces.trim() === '' ? null : Number(form.pieces),
        description: form.description,
      })
    ) {
      setForm({ ...form, sku: '', label: '', weightKg: '', pieces: '', description: '' });
    }
  };

  const handlePrice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!priceVariantId) return;
    if (
      await updateCartonPrice({
        packagingVariantId: priceVariantId,
        priceAmount: Number(priceAmount),
        reason: priceReason,
      })
    ) {
      setPriceVariantId(null);
      setPriceAmount('');
      setPriceReason('');
    }
  };

  return (
    <div className="erp-card overflow-hidden">
      <div className="px-5 py-4 border-b border-[var(--border-subtle)] flex items-center gap-2">
        <Package className="w-4 h-4 text-slate-500" />
        <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
          Formats de cartons &amp; prix par carton
        </h2>
      </div>

      <form onSubmit={handleCreate} className="px-5 py-4 border-b border-[var(--border-subtle)] space-y-3">
        <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
          Nouveau format pour un produit
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          <Field label="Produit">
            <select
              required
              value={form.productId}
              onChange={(e) => setForm({ ...form, productId: e.target.value })}
              className="erp-input"
            >
              {state.products.map((prod) => (
                <option key={prod.id} value={prod.id}>
                  {prod.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Référence du format (SKU)">
            <input
              required
              value={form.sku}
              onChange={(e) => setForm({ ...form, sku: e.target.value })}
              className="erp-input"
              placeholder="Ex : TIL-12KG"
            />
          </Field>
          <Field label="Libellé du format">
            <input
              required
              value={form.label}
              onChange={(e) => setForm({ ...form, label: e.target.value })}
              className="erp-input"
              placeholder="Ex : Carton 12 kg"
            />
          </Field>
          <Field label="Poids net nominal (kg)">
            <input
              required
              type="number"
              min="0.1"
              step="0.1"
              value={form.weightKg}
              onChange={(e) => setForm({ ...form, weightKg: e.target.value })}
              className="erp-input font-mono-num"
              placeholder="12"
            />
          </Field>
          <Field label="Poissons indicatifs par carton (optionnel)">
            <input
              type="number"
              min="1"
              step="1"
              value={form.pieces}
              onChange={(e) => setForm({ ...form, pieces: e.target.value })}
              className="erp-input font-mono-num"
              placeholder="Sans objet"
            />
          </Field>
          <Field label="Description (optionnel)">
            <input
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              className="erp-input"
              placeholder="Précision éventuelle"
            />
          </Field>
        </div>
        <button type="submit" className="erp-btn-primary inline-flex items-center gap-1">
          <Plus className="w-3.5 h-3.5" /> Créer le format
        </button>
      </form>

      <div className="divide-y divide-[var(--border-subtle)]">
        {state.products.map((prod) => {
          const variants = state.packagingVariants.filter((v) => v.productId === prod.id);
          if (variants.length === 0) return null;
          return (
            <div key={prod.id} className="px-5 py-4 space-y-2">
              <div className="text-xs font-bold text-slate-900 dark:text-slate-100">{prod.name}</div>
              {variants.map((variant) => {
                const current = state.cartonPriceVersions.find(
                  (pv) => pv.packagingVariantId === variant.id && pv.effectiveTo === null
                );
                const historyCount = state.cartonPriceVersions.filter(
                  (pv) => pv.packagingVariantId === variant.id
                ).length;
                return (
                  <div key={variant.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      {variant.label} · <span className="font-mono-num">{variant.sku}</span> ·{' '}
                      {formatWeight(variant.netWeightGrams)}
                      {variant.piecesCount ? ` · ~${variant.piecesCount} poissons` : ''}
                    </span>
                    <span className="font-mono-num font-bold text-slate-900 dark:text-slate-100">
                      {current ? formatFcfa(current.priceAmountFcfa) : 'Prix non défini'}
                    </span>
                    <span className="text-slate-500">
                      {variant.isActive ? 'Actif' : 'Inactif'}
                      {historyCount > 0 ? ` · ${historyCount} version(s) de prix` : ''}
                    </span>
                    <span className="inline-flex items-center gap-3">
                      <button
                        onClick={() => openPrice(variant.id, current?.priceAmountFcfa ?? 0)}
                        className="text-sky-700 dark:text-sky-400 font-semibold hover:underline cursor-pointer"
                      >
                        {current ? 'Modifier le prix' : 'Définir le prix'}
                      </button>
                      <button
                        onClick={() => togglePackagingVariant(variant.id)}
                        className="text-sky-700 dark:text-sky-400 font-semibold hover:underline cursor-pointer"
                      >
                        {variant.isActive ? 'Désactiver' : 'Réactiver'}
                      </button>
                    </span>
                  </div>
                );
              })}
            </div>
          );
        })}
        {state.packagingVariants.length === 0 && (
          <div className="px-5 py-4 text-xs text-slate-500">
            Aucun format de carton configuré pour le moment. Créez un premier format ci-dessus
            (ex. carton 12 kg), puis définissez son prix par carton.
          </div>
        )}
      </div>

      <Modal
        open={Boolean(priceVariantId)}
        onClose={() => setPriceVariantId(null)}
        title="Prix du carton"
        description="Le nouveau prix s'applique aux ventes futures de ce format uniquement. Les versions précédentes restent archivées et les anciennes ventes ne changent jamais."
      >
        <form onSubmit={handlePrice} className="space-y-4">
          <Field label="Nouveau prix par carton (FCFA)">
            <input
              required
              type="number"
              min="1"
              step="1"
              value={priceAmount}
              onChange={(e) => setPriceAmount(e.target.value)}
              className="erp-input font-mono-num"
            />
          </Field>
          <Field label="Motif (optionnel)">
            <input
              value={priceReason}
              onChange={(e) => setPriceReason(e.target.value)}
              className="erp-input"
              placeholder="Ex : Revalorisation trimestrielle"
            />
          </Field>
          <div className="grid grid-cols-2 sm:flex sm:justify-end gap-2 pt-1">
            <button type="button" onClick={() => setPriceVariantId(null)} className="erp-btn-secondary">
              Annuler
            </button>
            <button type="submit" className="erp-btn-primary">
              Publier le prix
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

/**
 * Tarifs au KILOGRAMME (refonte cartons/kg).
 *
 * Le produit est la référence commerciale, le carton physique l'unité vendue,
 * le kilogramme la base de valorisation : `Prix_carton = Poids_réel × Prix_kg`.
 * Chaque publication clôture la version ouverte — aucune vente passée n'est
 * réécrite. Sans tarif kg, la vente carton retombe sur l'ancien tarif par
 * format (compatibilité historique).
 */
function OwnerKgPriceSection() {
  const { state, setProductKgPrice, notifyToast } = useErp();
  const [productId, setProductId] = useState(state.products[0]?.id ?? '');
  const [pricePerKg, setPricePerKg] = useState('');
  const [reason, setReason] = useState('');

  const activePriceFor = (id: string) =>
    state.kgPriceVersions.find((version) => version.productId === id && version.effectiveTo === null) ?? null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const amount = Number(pricePerKg);
    if (!Number.isInteger(amount) || amount <= 0) {
      notifyToast('error', 'Indiquez un tarif au kilogramme entier et strictement positif.');
      return;
    }
    if (await setProductKgPrice({ productId, pricePerKgFcfa: amount, reason })) {
      setPricePerKg('');
      setReason('');
    }
  };

  const pricedProducts = state.products.filter((product) => activePriceFor(product.id) !== null);
  const missing = state.products.filter((product) => activePriceFor(product.id) === null);

  const weightKg = (grams: number) => `${grams / 1000} kg`;

  return (
    <MotionCard className="p-5 space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">Tarif au kilogramme (vente carton)</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Le carton physique est pesé à la réception : son prix = poids réel × tarif/kg. Le carton reste
            indivisible (aucune vente au kilogramme, aucun demi-carton).
          </p>
        </div>
        <Package className="w-5 h-5 text-teal-600 shrink-0" />
      </div>

      <form onSubmit={handleSubmit} className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
        <Field label="Produit">
          <select value={productId} onChange={(e) => setProductId(e.target.value)} className="erp-input">
            {state.products.map((product) => (
              <option key={product.id} value={product.id}>
                {product.name} ({product.sku})
              </option>
            ))}
          </select>
        </Field>
        <Field label="Prix au kilogramme (FCFA)">
          <input
            value={pricePerKg}
            onChange={(e) => setPricePerKg(e.target.value)}
            className="erp-input font-mono-num"
            inputMode="numeric"
            placeholder="2000"
          />
        </Field>
        <Field label="Motif (optionnel)">
          <input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className="erp-input"
            placeholder="Ex. hausse fournisseur"
          />
        </Field>
        <button type="submit" className="erp-btn-primary">
          Publier le tarif/kg
        </button>
      </form>

      <div className="space-y-2">
        {pricedProducts.length === 0 ? (
          <p className="text-xs text-slate-500">
            Aucun tarif au kilogramme publié : les ventes carton utilisent encore le prix par format.
          </p>
        ) : (
          pricedProducts.map((product) => {
            const version = activePriceFor(product.id)!;
            const cartons = state.inventoryCartons.filter(
              (carton) => carton.productId === product.id && carton.status === 'IN_STOCK'
            );
            const totalWeight = cartons.reduce((sum, carton) => sum + carton.netWeightGrams, 0);
            const recent = cartons[0];
            return (
              <div
                key={product.id}
                className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs rounded-xl bg-slate-50 dark:bg-slate-800/60 px-3 py-2"
              >
                <span className="font-bold text-slate-900 dark:text-slate-100">{product.name}</span>
                <span className="font-mono-num font-extrabold text-teal-700 dark:text-teal-300">
                  {formatFcfa(version.pricePerKgFcfa)}/kg
                </span>
                <span className="text-slate-500">
                  depuis le {formatDateTime(version.effectiveFrom)}
                  {version.reason ? ` · ${version.reason}` : ''}
                </span>
                <span className="text-slate-500">
                  {cartons.length} carton(s) en stock · {weightKg(totalWeight)} au total
                  {recent ? ` · exemple : ${weightKg(recent.netWeightGrams)} = ${formatFcfa(
                    Math.round((recent.netWeightGrams * version.pricePerKgFcfa) / 1000)
                  )}` : ''}
                </span>
              </div>
            );
          })
        )}
        {missing.length > 0 && (
          <p className="text-[11px] text-slate-500">
            Sans tarif/kg : {missing.map((product) => product.name).join(', ')} — prix par format utilisé en repli.
          </p>
        )}
      </div>
    </MotionCard>
  );
}

export function OwnerPricesView() {
  const { state, getActivePrices, getUserName, updatePrice, notifyToast } = useErp();
  const [editProdId, setEditProdId] = useState<string | null>(null);
  const [newPiecePrice, setNewPiecePrice] = useState('');
  const [newKgPrice, setNewKgPrice] = useState('');
  const [newRefWeight, setNewRefWeight] = useState('');
  const [reason, setReason] = useState('');

  const editProduct = state.products.find((p) => p.id === editProdId) ?? null;
  const editCurrent = editProdId ? getActivePrices(editProdId) : { PIECE: 0, KG: 0 };

  const openEdit = (productId: string) => {
    const prices = getActivePrices(productId);
    const product = state.products.find((p) => p.id === productId);
    setEditProdId(productId);
    setNewPiecePrice(prices.PIECE > 0 ? String(prices.PIECE) : '');
    setNewKgPrice(prices.KG > 0 ? String(prices.KG) : '');
    setNewRefWeight(String(product?.referenceWeightGramsPerPiece ?? 0));
    setReason('');
  };

  const handleSavePrice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editProdId) return;
    const piece = Number(newPiecePrice);
    const kg = Number(newKgPrice);
    const refWeight = Number(newRefWeight);
    const pieceChanged = Number.isFinite(piece) && piece !== editCurrent.PIECE;
    const kgChanged = Number.isFinite(kg) && kg !== editCurrent.KG;
    const refChanged = Number.isFinite(refWeight) && refWeight !== (editProduct?.referenceWeightGramsPerPiece ?? 0);
    if (!pieceChanged && !kgChanged && !refChanged) {
      notifyToast('error', 'Modifiez au moins un tarif (ou le poids de référence) avant d’enregistrer.');
      return;
    }
    if (await updatePrice({
      productId: editProdId,
      reason,
      ...(pieceChanged ? { priceByPieceFcfa: piece } : {}),
      ...(kgChanged ? { priceByKgFcfa: kg } : {}),
      ...(refChanged ? { referenceWeightGramsPerPiece: refWeight } : {}),
    })) {
      setEditProdId(null);
      setReason('');
    }
  };

  const sortedHistory = [...state.priceVersions].sort(
    (a, b) => new Date(b.effectiveFrom).getTime() - new Date(a.effectiveFrom).getTime()
  );

  const completeness = (productId: string) => {
    const prices = getActivePrices(productId);
    return prices.PIECE > 0 && prices.KG > 0;
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Tarifs — prix au kilogramme & prix par carton"
        description="Le propriétaire est l’unique autorité tarifaire. Le tarif au kilogramme d’un produit s’applique au poids réel de chaque carton physique (15 kg × 2 000 = 30 000 FCFA) ; à défaut, le prix par format fait foi. Chaque publication est versionnée : aucune vente passée n’est réécrite. Les tarifs pièce/kilogramme legacy ne concernent que les boutiques non activées."
      />

      <OwnerKgPriceSection />

      <OwnerCartonFormatsSection />

      <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
        Tarifs legacy — boutiques non activées uniquement
      </h2>
      {/* Mobile tariff cards */}
      <MotionGrid className="md:hidden grid grid-cols-1 gap-3.5">
        {state.products.map((prod) => {
          const prices = getActivePrices(prod.id);
          const complete = prices.PIECE > 0 && prices.KG > 0;
          return (
            <MotionCard key={prod.id} className="p-4 space-y-3 text-xs">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <ProductThumb src={prod.imageUrl} alt={prod.name} className="w-11 h-11 rounded-xl shrink-0" />
                  <div className="min-w-0">
                    <div className="font-bold text-slate-900 dark:text-slate-100 truncate">{prod.name}</div>
                    <div className="text-[11px] text-slate-500">
                      {prod.sku} · Stock : {prod.stockUnit === 'KG' ? 'kilogrammes' : 'pièces'}
                    </div>
                  </div>
                </div>
                <StatusText tone={complete ? 'success' : 'warning'}>
                  {complete ? 'Tarifs complets' : 'Tarif manquant'}
                </StatusText>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 px-3 py-2">
                  <div className="text-[10px] font-semibold text-slate-500">Prix à la pièce</div>
                  <div className="font-mono-num text-sm font-extrabold text-slate-900 dark:text-slate-100">
                    {prices.PIECE > 0 ? formatFcfa(prices.PIECE) : '—'}
                  </div>
                </div>
                <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 px-3 py-2">
                  <div className="text-[10px] font-semibold text-slate-500">Prix au kilogramme</div>
                  <div className="font-mono-num text-sm font-extrabold text-slate-900 dark:text-slate-100">
                    {prices.KG > 0 ? formatFcfa(prices.KG) : '—'}
                  </div>
                </div>
              </div>
              <div className="text-[11px] text-slate-500">
                Poids de référence :{' '}
                <span className="font-mono-num font-bold text-slate-700 dark:text-slate-200">
                  {prod.referenceWeightGramsPerPiece > 0
                    ? `${prod.referenceWeightGramsPerPiece} g/pièce`
                    : 'non configuré (vente cross-unit bloquée)'}
                </span>
              </div>
              <button onClick={() => openEdit(prod.id)} className="erp-btn-secondary w-full">
                Modifier les tarifs
              </button>
            </MotionCard>
          );
        })}
      </MotionGrid>

      {/* Desktop table */}
      <div className="hidden md:block erp-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] bg-slate-50 dark:bg-slate-900/40 text-slate-500 dark:text-slate-400">
                <th className="py-3 px-4 font-semibold">Poisson</th>
                <th className="py-3 px-4 font-semibold text-right">Prix / pièce</th>
                <th className="py-3 px-4 font-semibold text-right">Prix / kg</th>
                <th className="py-3 px-4 font-semibold text-right">Poids réf.</th>
                <th className="py-3 px-4 font-semibold">Statut tarifaire</th>
                <th className="py-3 px-4 font-semibold text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {state.products.map((prod) => {
                const prices = getActivePrices(prod.id);
                const category = state.categories.find((c) => c.id === prod.categoryId);
                return (
                  <tr key={prod.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-3">
                        <ProductThumb src={prod.imageUrl} alt={prod.name} className="w-9 h-9 rounded-lg" />
                        <div>
                          <div className="font-semibold text-slate-900 dark:text-slate-100">{prod.name}</div>
                          <div className="text-[11px] text-slate-500">
                            {prod.sku} · {category?.name ?? '—'} · stock {prod.stockUnit === 'KG' ? 'kg' : 'pièces'}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="py-3 px-4 text-right font-mono-num text-sm font-bold text-slate-900 dark:text-slate-100">
                      {prices.PIECE > 0 ? formatFcfa(prices.PIECE) : '—'}
                    </td>
                    <td className="py-3 px-4 text-right font-mono-num text-sm font-bold text-slate-900 dark:text-slate-100">
                      {prices.KG > 0 ? formatFcfa(prices.KG) : '—'}
                    </td>
                    <td className="py-3 px-4 text-right font-mono-num text-slate-600 dark:text-slate-300">
                      {prod.referenceWeightGramsPerPiece > 0 ? `${prod.referenceWeightGramsPerPiece} g` : '—'}
                    </td>
                    <td className="py-3 px-4">
                      <StatusText tone={completeness(prod.id) ? 'success' : 'warning'}>
                        {completeness(prod.id) ? 'Complet' : 'Incomplet'}
                      </StatusText>
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        onClick={() => openEdit(prod.id)}
                        className="text-sky-700 dark:text-sky-400 font-semibold hover:underline cursor-pointer"
                      >
                        Modifier les tarifs
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Price history (par produit et par unité, newest first) */}
      <div className="erp-card overflow-hidden">
        <div className="px-5 py-4 border-b border-[var(--border-subtle)] flex items-center gap-2">
          <History className="w-4 h-4 text-slate-500" />
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
            Historique des modifications tarifaires
          </h2>
        </div>
        <div className="md:hidden divide-y divide-[var(--border-subtle)]">
          {sortedHistory.map((pv) => {
            const prod = state.products.find((p) => p.id === pv.productId);
            return (
              <div key={pv.id} className="p-4 space-y-1 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-bold text-slate-900 dark:text-slate-100 truncate">{prod?.name ?? pv.productId}</div>
                    <div className="text-[11px] text-slate-600 dark:text-slate-400">{pv.reason}</div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="font-mono-num font-bold text-slate-900 dark:text-slate-100">{formatPricePerUnit(pv.priceAmountFcfa, pv.unit)}</div>
                    <div className={`text-[11px] font-semibold ${pv.effectiveTo === null ? 'text-teal-700 dark:text-teal-300' : 'text-slate-400'}`}>
                      {pv.effectiveTo === null ? 'Actif' : 'Archivé'}
                    </div>
                  </div>
                </div>
                <div className="text-[10px] text-slate-500">
                  {formatDateTime(pv.effectiveFrom)} · {getUserName(pv.createdBy)}
                </div>
              </div>
            );
          })}
        </div>
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] bg-slate-50 dark:bg-slate-900/40 text-slate-500">
                <th className="py-2.5 px-4 font-semibold">Produit</th>
                <th className="py-2.5 px-4 font-semibold text-right">Prix</th>
                <th className="py-2.5 px-4 font-semibold">Motif</th>
                <th className="py-2.5 px-4 font-semibold">Date d'effet</th>
                <th className="py-2.5 px-4 font-semibold">Statut</th>
                <th className="py-2.5 px-4 font-semibold">Auteur</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {sortedHistory.map((pv) => {
                const prod = state.products.find((p) => p.id === pv.productId);
                return (
                  <tr key={pv.id}>
                    <td className="py-2.5 px-4 font-semibold text-slate-900 dark:text-slate-100">{prod?.name ?? pv.productId}</td>
                    <td className="py-2.5 px-4 text-right font-mono-num font-semibold">{formatPricePerUnit(pv.priceAmountFcfa, pv.unit)}</td>
                    <td className="py-2.5 px-4 text-slate-600 dark:text-slate-400">{pv.reason}</td>
                    <td className="py-2.5 px-4 text-slate-500 whitespace-nowrap">{formatDateTime(pv.effectiveFrom)}</td>
                    <td className="py-2.5 px-4 text-xs font-semibold">
                      {pv.effectiveTo === null ? (
                        <span className="text-teal-700 dark:text-teal-300">Actif</span>
                      ) : (
                        <span className="text-slate-400">Archivé</span>
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-slate-600 dark:text-slate-400">{getUserName(pv.createdBy)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>


      <Modal
        open={Boolean(editProdId)}
        onClose={() => setEditProdId(null)}
        title={editProduct ? `Tarification — ${editProduct.name}` : 'Nouvelle version tarifaire'}
        description="Modifiez le prix à la pièce, le prix au kilogramme, ou les deux. Un prix laissé inchangé n'est pas versionné. Les vendeurs consultent les deux tarifs sans jamais pouvoir les modifier."
      >
        <form onSubmit={handleSavePrice} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label={`Nouveau prix à l'unité (actuel : ${editCurrent.PIECE > 0 ? formatFcfa(editCurrent.PIECE) : '—'})`}>
              <input type="number" min="100" step="50" required value={newPiecePrice} onChange={(e) => setNewPiecePrice(e.target.value)} className="erp-input font-mono-num" />
            </Field>
            <Field label={`Nouveau prix au kilogramme (actuel : ${editCurrent.KG > 0 ? formatFcfa(editCurrent.KG) : '—'})`}>
              <input type="number" min="100" step="50" required value={newKgPrice} onChange={(e) => setNewKgPrice(e.target.value)} className="erp-input font-mono-num" />
            </Field>
          </div>
          <Field
            label="Poids de référence moyen (g/pièce)"
            hint="Mesure physique du produit : indispensable pour vendre dans l'autre unité (conversion stock). 0 = cross-unit bloqué."
          >
            <input type="number" min="0" step="10" value={newRefWeight} onChange={(e) => setNewRefWeight(e.target.value)} className="erp-input font-mono-num" />
          </Field>
          <Field label="Motif du changement">
            <input required value={reason} onChange={(e) => setReason(e.target.value)} className="erp-input" placeholder="Ex : Hausse du cours au port autonome" />
          </Field>
          <div className="grid grid-cols-2 sm:flex sm:justify-end gap-2 pt-1">
            <button type="button" onClick={() => setEditProdId(null)} className="erp-btn-secondary">Annuler</button>
            <button type="submit" className="erp-btn-primary">Appliquer les tarifs</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
