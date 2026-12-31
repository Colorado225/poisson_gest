import React, { useState } from 'react';
import { motion } from 'motion/react';
import { Check, Copy, Download, MapPin, Package, Plus, ShieldAlert, Store, UserPlus, Warehouse, X } from 'lucide-react';
import { useErp } from '../../lib/erp/store';
import { formatDateTime, formatFcfa, formatMovementType, formatQty, SPRING_SNAPPY } from '../../lib/erp/format';
import { downloadCsv } from '../../lib/erp/csv';
import { Modal, MotionCard, MotionGrid, PageHeader, ProductThumb, StatusText, Field } from '../../components/ui/Primitives';
import { ReceiptDocuments } from '../../components/SupplierDocumentControls';
import type { Site, StockUnit } from '../../lib/erp/types';

type SiteFormState = {
  type: 'CENTRAL_WAREHOUSE' | 'SHOP';
  name: string;
  code: string;
  location: string;
};

/** Code fonctionnel suggéré selon la convention (CENTRAL, SHOP_A, SHOP_B…). */
function suggestSiteCode(type: SiteFormState['type'], sites: Site[]): string {
  if (type === 'CENTRAL_WAREHOUSE') return 'CENTRAL';
  const used = new Set(sites.map((s) => s.code));
  for (const letter of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') {
    const candidate = `SHOP_${letter}`;
    if (!used.has(candidate)) return candidate;
  }
  return `SHOP_${sites.filter((s) => s.type === 'SHOP').length + 1}`;
}

function siteTypeCardClass(selected: boolean, disabled = false): string {
  const base = 'rounded-xl border p-3 text-left transition w-full';
  const state = selected
    ? 'border-sky-600 bg-sky-50 dark:bg-sky-950/40'
    : 'border-[var(--border-subtle)] hover:border-slate-400 dark:hover:border-slate-500';
  return `${base} ${state} ${disabled ? 'cursor-not-allowed opacity-50' : ''}`;
}

/** Panneau de fin de création d'un compte : mot de passe temporaire affiché une seule fois. */
function TemporaryPasswordPanel({
  userName,
  userEmail,
  siteName,
  password,
  copied,
  onCopy,
  onDone,
}: {
  userName: string;
  userEmail: string;
  siteName: string;
  password: string;
  copied: boolean;
  onCopy: () => void;
  onDone: () => void;
}) {
  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-700 dark:text-slate-200">
        Compte créé pour <span className="font-semibold">{userName}</span> ({userEmail}), rattaché à{' '}
        <span className="font-semibold">{siteName}</span>.
      </p>
      <div className="rounded-xl border border-amber-300 bg-amber-50 dark:border-amber-800/60 dark:bg-amber-950/30 p-3 space-y-2">
        <p className="text-xs font-semibold text-amber-800 dark:text-amber-300">
          Mot de passe temporaire — à transmettre en sécurité
        </p>
        <div className="flex items-center gap-2">
          <code className="flex-1 break-all rounded-lg bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-800/60 px-2.5 py-1.5 font-mono text-sm font-bold text-slate-900 dark:text-slate-100">
            {password}
          </code>
          <button type="button" onClick={onCopy} className="erp-btn-secondary shrink-0">
            {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
            {copied ? 'Copié' : 'Copier'}
          </button>
        </div>
        <p className="text-xs text-amber-700 dark:text-amber-400">
          Affiché une seule fois : la personne devra le changer à sa première connexion.
        </p>
      </div>
      <div className="flex justify-end">
        <button type="button" onClick={onDone} className="erp-btn-primary">
          Terminer
        </button>
      </div>
    </div>
  );
}

export function OwnerSitesView() {
  const { state, getActivePrices, createSite, createUser, setSiteCartonSalesActivation, pending } = useErp();
  const [confirmDeactivationSiteId, setConfirmDeactivationSiteId] = useState<string | null>(null);
  const [siteModalOpen, setSiteModalOpen] = useState(false);
  const [siteForm, setSiteForm] = useState<SiteFormState>(() => ({
    type: 'SHOP',
    name: '',
    code: suggestSiteCode('SHOP', state.sites),
    location: '',
  }));
  const [codeEdited, setCodeEdited] = useState(false);
  const [withManager, setWithManager] = useState(true);
  const [siteManagerName, setSiteManagerName] = useState('');
  const [siteManagerEmail, setSiteManagerEmail] = useState('');
  const [sitePassword, setSitePassword] = useState<string | null>(null);

  const [managerSite, setManagerSite] = useState<Site | null>(null);
  const [managerForm, setManagerForm] = useState({ name: '', email: '' });
  const [managerPassword, setManagerPassword] = useState<string | null>(null);
  const [passwordCopied, setPasswordCopied] = useState(false);

  const centralSite = state.sites.find((s) => s.type === 'CENTRAL_WAREHOUSE');

  const openSiteModal = () => {
    const type: SiteFormState['type'] = centralSite ? 'SHOP' : 'CENTRAL_WAREHOUSE';
    setSiteForm({ type, name: '', code: suggestSiteCode(type, state.sites), location: '' });
    setCodeEdited(false);
    setWithManager(true);
    setSiteManagerName('');
    setSiteManagerEmail('');
    setSitePassword(null);
    setPasswordCopied(false);
    setSiteModalOpen(true);
  };

  const closeSiteModal = () => {
    setSiteModalOpen(false);
    setSitePassword(null);
  };

  const changeSiteType = (type: SiteFormState['type']) => {
    setSiteForm((f) => ({
      ...f,
      type,
      code: codeEdited ? f.code : suggestSiteCode(type, state.sites),
    }));
  };

  const submitSite = async (e: React.FormEvent) => {
    e.preventDefault();
    const result = await createSite({
      name: siteForm.name.trim(),
      code: siteForm.code.trim().toUpperCase(),
      type: siteForm.type,
      location: siteForm.location.trim(),
      ...(withManager
        ? { manager: { name: siteManagerName.trim(), email: siteManagerEmail.trim() } }
        : {}),
    });
    if (!result.ok) return;
    if (result.temporaryPassword) {
      // Création atomique réussie : l'établissement et son responsable existent ;
      // on bascule sur l'affichage unique du mot de passe temporaire.
      setSitePassword(result.temporaryPassword);
      setPasswordCopied(false);
    } else {
      setSiteModalOpen(false);
    }
  };

  const openManagerModal = (site: Site) => {
    setManagerSite(site);
    setManagerForm({ name: '', email: '' });
    setManagerPassword(null);
    setPasswordCopied(false);
  };

  const submitManager = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!managerSite) return;
    // Le rôle est déduit du type d'établissement ; le serveur revérifie la cohérence.
    const role = managerSite.type === 'CENTRAL_WAREHOUSE' ? 'CENTRAL_MANAGER' : 'SELLER';
    const result = await createUser(
      { name: managerForm.name.trim(), email: managerForm.email.trim(), role, assignedSiteId: managerSite.id },
      { announcePassword: false }
    );
    if (result.ok) {
      setManagerPassword(result.temporaryPassword ?? '');
      setPasswordCopied(false);
    }
  };

  const copyPassword = async (value: string | null) => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setPasswordCopied(true);
    } catch {
      setPasswordCopied(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Établissements"
        description="Hiérarchie opérationnelle : l’entrepôt central approvisionne les boutiques ; aucune vente consommateur n’a lieu au central. Créez chaque établissement (avec le compte de son responsable), puis complétez les équipes depuis chaque carte."
        actions={
          <button type="button" onClick={openSiteModal} className="erp-btn-primary">
            <Plus className="w-4 h-4" />
            Nouvel établissement
          </button>
        }
      />

      <MotionGrid className="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-5">
        {state.sites.map((site) => {
          const balances = state.balances.filter((b) => b.siteId === site.id);
          const showVariants =
            Boolean(site.cartonSalesActivatedAt) || balances.some((b) => b.packagingVariantId !== null);
          const sales = state.sales.filter((s) => s.siteId === site.id && s.status === 'COMPLETED');
          const revenue = sales.reduce((sum, s) => sum + s.netTotalFcfa, 0);
          const team = state.users.filter((u) => u.assignedSiteId === site.id);
          const hasResponsible =
            site.type === 'CENTRAL_WAREHOUSE'
              ? team.some((u) => u.role === 'CENTRAL_MANAGER')
              : team.some((u) => u.role === 'SELLER');

          return (
            <MotionCard key={site.id} className="p-4 sm:p-5 flex flex-col gap-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                    {site.name}
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1 mt-1">
                    <MapPin className="w-3.5 h-3.5 shrink-0" />
                    {site.location}
                  </p>
                  <div className="flex items-center gap-2 mt-2">
                    <span className="rounded-md bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-600 dark:text-slate-300">
                      {site.code}
                    </span>
                    <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400 dark:text-slate-500">
                      {site.type === 'CENTRAL_WAREHOUSE' ? 'Entrepôt central' : 'Boutique'}
                    </span>
                    {!site.isActive && (
                      <span className="text-[10px] font-semibold uppercase tracking-wide text-red-500">Inactif</span>
                    )}
                  </div>
                </div>
                <div className="w-9 h-9 rounded-xl bg-sky-50 dark:bg-sky-950/60 flex items-center justify-center text-sky-700 dark:text-sky-300 shrink-0">
                  {site.type === 'CENTRAL_WAREHOUSE' ? <Warehouse className="w-4 h-4" /> : <Store className="w-4 h-4" />}
                </div>
              </div>

              <div className="py-3 border-y border-[var(--border-subtle)] grid grid-cols-2 gap-3 text-xs">
                <div>
                  <div className="text-slate-500 dark:text-slate-400">Fonction</div>
                  <div className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                    {site.type === 'CENTRAL_WAREHOUSE' ? 'Stockage & distribution' : 'Vente au détail'}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500 dark:text-slate-400">
                    {site.type === 'CENTRAL_WAREHOUSE' ? 'Lots actifs' : 'CA net'}
                  </div>
                  <div className="font-mono-num font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                    {site.type === 'CENTRAL_WAREHOUSE'
                      ? `${state.lots.filter((l) => l.siteId === site.id && l.status === 'AVAILABLE').length} lots`
                      : formatFcfa(revenue)}
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  Stocks disponibles
                </div>
                <div className="space-y-2">
                  {state.products
                    .flatMap((prod) => {
                      const lines: {
                        key: string;
                        label: string;
                        qty: number;
                        unit: StockUnit;
                        inTransit: number;
                        threshold: number;
                      }[] = [];
                      const physBal = balances.find((b) => b.productId === prod.id && b.packagingVariantId === null);
                      const physThr =
                        state.thresholds.find(
                          (t) => t.siteId === site.id && t.productId === prod.id && (t.packagingVariantId ?? null) === null
                        )?.minQty ?? 0;
                      lines.push({
                        key: `${prod.id}-phys`,
                        label: prod.name,
                        qty: physBal?.availableQty ?? 0,
                        unit: prod.stockUnit,
                        inTransit: physBal?.inTransitQty ?? 0,
                        threshold: physThr,
                      });
                      if (showVariants) {
                        for (const v of state.packagingVariants.filter(
                          (item) => item.productId === prod.id && item.isActive
                        )) {
                          const vb = balances.find((b) => b.productId === prod.id && b.packagingVariantId === v.id);
                          const vt =
                            state.thresholds.find((t) => t.siteId === site.id && t.packagingVariantId === v.id)?.minQty ?? 0;
                          lines.push({
                            key: v.id,
                            label: `${prod.name} — ${v.label}`,
                            qty: vb?.availableQty ?? 0,
                            unit: 'CARTON',
                            inTransit: vb?.inTransitQty ?? 0,
                            threshold: vt,
                          });
                        }
                      }
                      return lines;
                    })
                    .map((line) => {
                      const low = line.qty <= line.threshold;
                      return (
                        <div key={line.key} className="flex items-center justify-between gap-2 text-xs">
                          <span className="text-slate-700 dark:text-slate-300 truncate">{line.label}</span>
                          <span className={`font-mono-num font-semibold shrink-0 ${low ? 'text-amber-700 dark:text-amber-300' : 'text-slate-900 dark:text-slate-100'}`}>
                            {formatQty(line.qty, line.unit)}
                            {line.inTransit > 0 ? ` (+${formatQty(line.inTransit, line.unit)} transit)` : ''}
                          </span>
                        </div>
                      );
                    })}
                </div>
              </div>

              <div className="mt-auto pt-3 border-t border-[var(--border-subtle)] space-y-2.5 text-xs text-slate-500 dark:text-slate-400">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-600 dark:text-slate-300">Responsable & équipe</span>
                  <button
                    type="button"
                    onClick={() => openManagerModal(site)}
                    className="erp-btn-secondary px-2.5 py-1.5 text-xs shrink-0"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    {hasResponsible ? 'Ajouter un membre' : 'Créer le responsable'}
                  </button>
                </div>
                {team.length > 0 ? (
                  <ul className="space-y-1">
                    {team.map((u) => (
                      <li key={u.id} className="flex items-center justify-between gap-2">
                        <span className="font-medium text-slate-700 dark:text-slate-200 truncate">
                          {u.name}
                          {!u.isActive && <span className="text-red-500 font-semibold"> (désactivé)</span>}
                        </span>
                        <span className="shrink-0">
                          {u.role === 'CENTRAL_MANAGER'
                            ? 'Responsable central'
                            : u.role === 'SELLER'
                              ? 'Vendeur'
                              : 'Propriétaire'}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-amber-700 dark:text-amber-300">
                    Aucun compte rattaché : cet établissement n’a pas encore de responsable.
                  </p>
                )}
                <p>
                  Tarifs ({state.products[0]?.name ?? 'Catalogue'} : pièce {formatFcfa(getActivePrices(state.products[0]?.id ?? '').PIECE)} · kg {formatFcfa(getActivePrices(state.products[0]?.id ?? '').KG)})
                </p>
                {site.type === 'SHOP' && (
                  <div className="pt-2.5 mt-1 border-t border-[var(--border-subtle)] space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-600 dark:text-slate-300 inline-flex items-center gap-1.5">
                        <Package className="w-3.5 h-3.5" />
                        Vente de cartons (POS)
                      </span>
                      {site.cartonSalesActivatedAt ? (
                        <span className="text-emerald-700 dark:text-emerald-300 font-semibold">
                          Activées le {formatDateTime(site.cartonSalesActivatedAt)}
                        </span>
                      ) : (
                        <span className="text-slate-400">Pièce/kilo — bascule non faite</span>
                      )}
                    </div>
                    {site.cartonSalesActivatedAt ? (
                      confirmDeactivationSiteId === site.id ? (
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-red-600 dark:text-red-400 font-semibold">
                            Désactiver rouvre les ventes pièce/kilo et ferme le POS carton.
                          </span>
                          <button
                            type="button"
                            disabled={pending !== null}
                            onClick={() => {
                              setConfirmDeactivationSiteId(null);
                              void setSiteCartonSalesActivation({ siteId: site.id, activated: false });
                            }}
                            className="erp-btn-danger px-2.5 py-1.5 text-xs"
                          >
                            Confirmer la désactivation
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeactivationSiteId(null)}
                            className="erp-btn-secondary px-2.5 py-1.5 text-xs"
                          >
                            Annuler
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeactivationSiteId(site.id)}
                          className="erp-btn-secondary px-2.5 py-1.5 text-xs"
                        >
                          Désactiver (retour arrière)
                        </button>
                      )
                    ) : (
                      <button
                        type="button"
                        disabled={pending !== null || !site.isActive}
                        onClick={() =>
                          void setSiteCartonSalesActivation({ siteId: site.id, activated: true })
                        }
                        className="erp-btn-primary px-2.5 py-1.5 text-xs"
                      >
                        Activer les ventes cartons sur cette boutique
                      </button>
                    )}
                  </div>
                )}
              </div>
            </MotionCard>
          );
        })}
      </MotionGrid>

      <Modal
        open={siteModalOpen}
        onClose={closeSiteModal}
        title="Créer un établissement"
        description="Un seul entrepôt central est autorisé par organisation. Le code fonctionnel identifie l’établissement dans les échanges internes."
      >
        {sitePassword !== null ? (
          <TemporaryPasswordPanel
            userName={siteManagerName}
            userEmail={siteManagerEmail}
            siteName={siteForm.name}
            password={sitePassword}
            copied={passwordCopied}
            onCopy={() => void copyPassword(sitePassword)}
            onDone={closeSiteModal}
          />
        ) : (
          <form onSubmit={submitSite} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                disabled={!!centralSite}
                onClick={() => changeSiteType('CENTRAL_WAREHOUSE')}
                className={siteTypeCardClass(siteForm.type === 'CENTRAL_WAREHOUSE', !!centralSite)}
              >
                <span className="flex items-center gap-2 font-semibold text-slate-900 dark:text-slate-100">
                  <Warehouse className="w-4 h-4 shrink-0" />
                  Entrepôt central
                </span>
                <span className="block text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Stockage & distribution — aucune vente consommateur.
                </span>
                {centralSite && (
                  <span className="block text-xs text-amber-600 dark:text-amber-400 mt-1">
                    Déjà créé : {centralSite.name} ({centralSite.code}).
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => changeSiteType('SHOP')}
                className={siteTypeCardClass(siteForm.type === 'SHOP')}
              >
                <span className="flex items-center gap-2 font-semibold text-slate-900 dark:text-slate-100">
                  <Store className="w-4 h-4 shrink-0" />
                  Boutique
                </span>
                <span className="block text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Vente au détail, exploitée par ses vendeurs rattachés.
                </span>
              </button>
            </div>

            <Field label="Nom de l’établissement">
              <input
                required
                minLength={2}
                maxLength={120}
                value={siteForm.name}
                onChange={(e) => setSiteForm((f) => ({ ...f, name: e.target.value }))}
                className="erp-input"
                placeholder="Ex. Boutique C — Treichville"
              />
            </Field>

            <Field
              label="Code fonctionnel"
              hint="Unique dans l’organisation : majuscules, chiffres et _ (2 à 20 caractères). Convention : CENTRAL, SHOP_A, SHOP_B…"
            >
              <input
                required
                pattern="[A-Z][A-Z0-9_]{1,19}"
                title="Commencez par une lettre, puis majuscules, chiffres ou _ (20 caractères maximum)."
                maxLength={20}
                value={siteForm.code}
                onChange={(e) => {
                  setCodeEdited(true);
                  setSiteForm((f) => ({ ...f, code: e.target.value.toUpperCase() }));
                }}
                className="erp-input font-mono"
              />
            </Field>

            <Field label="Localisation (optionnel)">
              <input
                maxLength={180}
                value={siteForm.location}
                onChange={(e) => setSiteForm((f) => ({ ...f, location: e.target.value }))}
                className="erp-input"
                placeholder="Ex. Rue des Jardins, Treichville"
              />
            </Field>

            <div className="rounded-xl border border-[var(--border-subtle)] p-3 space-y-3">
              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={withManager}
                  onChange={(e) => setWithManager(e.target.checked)}
                  className="mt-1 shrink-0"
                />
                <span>
                  <span className="block text-sm font-semibold text-slate-800 dark:text-slate-100">
                    Créer aussi le compte du responsable
                  </span>
                  <span className="block text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Recommandé : l’établissement est immédiatement exploitable. Le rôle est attribué
                    automatiquement selon le type (
                    {siteForm.type === 'CENTRAL_WAREHOUSE'
                      ? 'responsable central'
                      : 'responsable de boutique (vendeur)'}
                    ) et le mot de passe temporaire est généré puis affiché une seule fois.
                  </span>
                </span>
              </label>
              {withManager ? (
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Nom du responsable">
                    <input
                      required
                      minLength={2}
                      maxLength={80}
                      value={siteManagerName}
                      onChange={(e) => setSiteManagerName(e.target.value)}
                      className="erp-input"
                    />
                  </Field>
                  <Field label="Email du responsable">
                    <input
                      type="email"
                      required
                      value={siteManagerEmail}
                      onChange={(e) => setSiteManagerEmail(e.target.value)}
                      className="erp-input"
                    />
                  </Field>
                </div>
              ) : (
                <p className="text-xs text-amber-600 dark:text-amber-400">
                  Sans responsable, l’établissement ne pourra pas être exploité : créez le compte ensuite
                  depuis sa carte (« Créer le responsable »).
                </p>
              )}
            </div>

            <div className="grid grid-cols-2 sm:flex sm:justify-end gap-2 pt-1">
              <button type="button" onClick={closeSiteModal} className="erp-btn-secondary">
                Annuler
              </button>
              <button type="submit" disabled={pending} className="erp-btn-primary disabled:opacity-50">
                Créer l’établissement
              </button>
            </div>
          </form>
        )}
      </Modal>

      <Modal
        open={managerSite !== null}
        onClose={() => setManagerSite(null)}
        title={
          managerSite?.type === 'CENTRAL_WAREHOUSE'
            ? 'Créer le responsable central'
            : 'Créer le responsable de boutique'
        }
        description="Le rôle est déduit du type d’établissement et ne peut pas être modifié ici ; le serveur revérifie cette cohérence."
      >
        {managerPassword !== null ? (
          <TemporaryPasswordPanel
            userName={managerForm.name}
            userEmail={managerForm.email}
            siteName={managerSite?.name ?? ''}
            password={managerPassword}
            copied={passwordCopied}
            onCopy={() => void copyPassword(managerPassword)}
            onDone={() => setManagerSite(null)}
          />
        ) : (
          <form onSubmit={submitManager} className="space-y-4">
            {managerSite && (
              <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-[var(--border-subtle)] p-3 space-y-1 text-xs text-slate-600 dark:text-slate-300">
                <p>
                  Établissement :{' '}
                  <span className="font-semibold text-slate-900 dark:text-slate-100">{managerSite.name}</span> (
                  {managerSite.type === 'CENTRAL_WAREHOUSE' ? 'Entrepôt central' : 'Boutique'})
                </p>
                <p>
                  Rôle attribué :{' '}
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    {managerSite.type === 'CENTRAL_WAREHOUSE'
                      ? 'Responsable central'
                      : 'Responsable de boutique (compte vendeur rattaché à cette boutique)'}
                  </span>
                </p>
              </div>
            )}
            <Field label="Nom complet">
              <input
                required
                minLength={2}
                maxLength={80}
                value={managerForm.name}
                onChange={(e) => setManagerForm((f) => ({ ...f, name: e.target.value }))}
                className="erp-input"
              />
            </Field>
            <Field label="Adresse email">
              <input
                type="email"
                required
                value={managerForm.email}
                onChange={(e) => setManagerForm((f) => ({ ...f, email: e.target.value }))}
                className="erp-input"
              />
            </Field>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Un mot de passe temporaire sera généré et affiché une seule fois pour être transmis au responsable.
            </p>
            <div className="grid grid-cols-2 sm:flex sm:justify-end gap-2 pt-1">
              <button type="button" onClick={() => setManagerSite(null)} className="erp-btn-secondary">
                Annuler
              </button>
              <button type="submit" disabled={pending} className="erp-btn-primary disabled:opacity-50">
                Créer le compte
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}

export function OwnerStocksAndAnomaliesView() {
  const { state, getSiteName, getProductName, getUserName, resolveAnomaly, updateThreshold, validateSupplierReceipt, createSupplier, recordOpeningStock } = useErp();
  const unitOfBalance = (packagingVariantId: string | null, stockUnit: StockUnit): StockUnit =>
    packagingVariantId ? 'CARTON' : stockUnit;

  const [tab, setTab] = useState<'balances' | 'anomalies' | 'receipts' | 'movements'>('balances');
  const [movSiteFilter, setMovSiteFilter] = useState<string>('ALL');
  const [movTypeFilter, setMovTypeFilter] = useState<string>('ALL');
  const [selectedAnomalyId, setSelectedAnomalyId] = useState<string | null>(null);
  const [resolutionNote, setResolutionNote] = useState('');
  const [thresholdModal, setThresholdModal] = useState<{
    siteId: string;
    productId: string;
    packagingVariantId: string | null;
    unit: StockUnit;
    current: number;
  } | null>(null);
  const [newThresholdDisplay, setNewThresholdDisplay] = useState('');
  const [receiptNotes, setReceiptNotes] = useState<Record<string, string>>({});
  const [supplierForm, setSupplierForm] = useState({ name: '', code: '', origin: '' });
  const [openingSiteId, setOpeningSiteId] = useState(state.sites[0]?.id ?? '');
  const [openingProductId, setOpeningProductId] = useState(state.products[0]?.id ?? '');
  const [openingVariantId, setOpeningVariantId] = useState('');
  const [openingQty, setOpeningQty] = useState('10');
  const [openingCost, setOpeningCost] = useState('');
  const [openingExpiry, setOpeningExpiry] = useState('');
  const [openingNote, setOpeningNote] = useState('');
  const openingVariants = state.packagingVariants.filter((v) => v.productId === openingProductId && v.isActive);
  const openingVariant = openingVariants.find((v) => v.id === openingVariantId) ?? openingVariants[0] ?? null;

  const filteredMovements = state.movements.filter((m) => {
    const matchesSite =
      movSiteFilter === 'ALL' ||
      m.sourceSiteId === movSiteFilter ||
      m.destinationSiteId === movSiteFilter;
    const matchesType = movTypeFilter === 'ALL' || m.type === movTypeFilter;
    return matchesSite && matchesType;
  });

  const selectedAnomaly = state.anomalies.find((a) => a.id === selectedAnomalyId) ?? null;

  const handleOpeningStock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!openingVariant) return;
    if (
      await recordOpeningStock({
        siteId: openingSiteId,
        packagingVariantId: openingVariant.id,
        qty: Math.round(Number(openingQty)),
        unitCostFcfa: Math.round(Number(openingCost) || 0),
        expiryDate: openingExpiry ? new Date(`${openingExpiry}T00:00:00`).toISOString() : undefined,
        note: openingNote,
      })
    ) {
      setOpeningQty('10');
      setOpeningCost('');
      setOpeningExpiry('');
      setOpeningNote('');
    }
  };

  const handleResolve = async (decision: 'APPROVE_ADJUSTMENT' | 'REJECT') => {
    if (!selectedAnomaly) return;
    if (await resolveAnomaly({ anomalyId: selectedAnomaly.id, decision, note: resolutionNote })) {
      setSelectedAnomalyId(null);
      setResolutionNote('');
    }
  };

  const handleSaveThreshold = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!thresholdModal) return;
    const val = Number(newThresholdDisplay.replace(',', '.'));
    if (!Number.isFinite(val) || val < 0) return;
    const stored = thresholdModal.unit === 'KG' ? Math.round(val * 1000) : Math.round(val);
    if (
      await updateThreshold({
        siteId: thresholdModal.siteId,
        productId: thresholdModal.productId,
        packagingVariantId: thresholdModal.packagingVariantId,
        minQty: stored,
      })
    ) {
      setThresholdModal(null);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Stocks, seuils & anomalies"
        description="Supervision des soldes multi-établissements, validation des écarts (jamais corrigés sans accord propriétaire) et journal immuable des mouvements."
        actions={
          <button
            onClick={() =>
              downloadCsv(
                `poissonneriepro-mouvements-${new Date().toISOString().slice(0, 10)}.csv`,
                ['Date', 'Type', 'Reference', 'Produit', 'Source', 'Destination', 'Quantite', 'Unite', 'Auteur', 'Note'],
                filteredMovements.map((m) => [
                  formatDateTime(m.createdAt),
                  formatMovementType(m.type),
                  m.businessRef,
                  getProductName(m.productId),
                  m.sourceSiteId ? getSiteName(m.sourceSiteId) : 'Fournisseur / Externe',
                  m.destinationSiteId ? getSiteName(m.destinationSiteId) : 'Client final',
                  m.unit === 'KG' ? (m.qty / 1000).toFixed(2) : m.qty,
                  m.unit,
                  getUserName(m.createdBy),
                  m.note,
                ])
              )
            }
            className="erp-btn-secondary"
          >
            <Download className="w-4 h-4" />
            Export CSV mouvements ({filteredMovements.length})
          </button>
        }
      />

      {/* Segmented tabs */}
      <div className="erp-segment w-full sm:w-auto overflow-x-auto">
        {[
          { key: 'balances', label: 'Soldes & seuils' },
          { key: 'anomalies', label: `Anomalies (${state.anomalies.filter((a) => a.status === 'PENDING_OWNER').length})` },
          { key: 'receipts', label: `Réceptions (${state.supplierReceipts.filter((r) => r.status === 'PENDING_OWNER_VALIDATION').length})` },
          { key: 'movements', label: 'Journal' },
        ].map((t) => {
          const active = tab === t.key;
          return (
            <button
              key={t.key}
              onClick={() => setTab(t.key as typeof tab)}
              className={`relative flex-1 sm:flex-initial px-3.5 min-h-[38px] rounded-xl text-xs font-bold transition-colors whitespace-nowrap cursor-pointer ${
                active
                  ? 'text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {active && (
                <motion.span
                  layoutId="stocks-tab-pill"
                  transition={SPRING_SNAPPY}
                  className="absolute inset-0 rounded-xl bg-gradient-to-r from-sky-700 to-sky-600 shadow-md"
                />
              )}
              <span className="relative z-10">{t.label}</span>
            </button>
          );
        })}
      </div>

      {tab === 'balances' && (
        <>
          {/* Ouverture sécurisée d'un stock initial en cartons */}
          <form onSubmit={handleOpeningStock} className="erp-card p-5 space-y-4">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <Package className="w-4 h-4 text-sky-700 dark:text-sky-400" />
                Ouvrir un stock initial en cartons
              </h3>
              <p className="text-xs text-slate-500 mt-1">
                Crée un lot traçable du format choisi dans l’établissement visé, sans convertir le stock physique
                legacy. À utiliser au démarrage d’une boutique ou à l’arrivée d’un nouveau format.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <Field label="Établissement">
                <select value={openingSiteId} onChange={(e) => setOpeningSiteId(e.target.value)} className="erp-input">
                  {state.sites.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
              </Field>
              <Field label="Produit">
                <select value={openingProductId} onChange={(e) => { setOpeningProductId(e.target.value); setOpeningVariantId(''); }} className="erp-input">
                  {state.products.map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </select>
              </Field>
              <Field label="Format de carton">
                <select value={openingVariant?.id ?? ''} onChange={(e) => setOpeningVariantId(e.target.value)} className="erp-input" disabled={openingVariants.length === 0}>
                  {openingVariants.length === 0 && <option value="">Aucun format actif</option>}
                  {openingVariants.map((v) => (
                    <option key={v.id} value={v.id}>{v.label} ({v.sku})</option>
                  ))}
                </select>
              </Field>
              <Field label="Quantité initiale (cartons)">
                <input type="number" step="1" min="1" required value={openingQty} onChange={(e) => setOpeningQty(e.target.value)} className="erp-input font-mono-num" />
              </Field>
              <Field label="Coût d’achat par carton (FCFA)" hint="0 si inconnu — jamais inventé.">
                <input type="number" step="1" min="0" required value={openingCost} onChange={(e) => setOpeningCost(e.target.value)} className="erp-input font-mono-num" placeholder="Ex : 18500" />
              </Field>
              <Field label="Date de péremption (optionnel)">
                <input type="date" value={openingExpiry} onChange={(e) => setOpeningExpiry(e.target.value)} className="erp-input" />
              </Field>
              <Field label="Note (optionnel)">
                <input value={openingNote} onChange={(e) => setOpeningNote(e.target.value)} className="erp-input" placeholder="Inventaire d’ouverture…" />
              </Field>
            </div>
            <button type="submit" className="erp-btn-primary" disabled={!openingVariant}>
              Enregistrer le stock d’ouverture
            </button>
          </form>

          {/* Mobile balances cards */}
          <MotionGrid className="md:hidden grid grid-cols-1 gap-3">
            {state.balances.map((b) => {
              const prod = state.products.find((p) => p.id === b.productId);
              if (!prod) return null;
              const variant = b.packagingVariantId
                ? state.packagingVariants.find((v) => v.id === b.packagingVariantId)
                : null;
              const thr =
                state.thresholds.find(
                  (th) =>
                    th.siteId === b.siteId &&
                    th.productId === b.productId &&
                    (th.packagingVariantId ?? null) === (b.packagingVariantId ?? null)
                )?.minQty ?? 0;
              const low = b.availableQty <= thr;
              return (
                <MotionCard key={`${b.siteId}_${b.productId}_${b.packagingVariantId ?? 'phys'}`} className="p-4 space-y-3 text-xs">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <ProductThumb src={prod.imageUrl} alt={prod.name} className="w-10 h-10 rounded-xl shrink-0" />
                      <div className="min-w-0">
                        <div className="font-bold text-slate-900 dark:text-slate-100 truncate">{prod.name}</div>
                        <div className="text-[11px] text-slate-500 truncate">{getSiteName(b.siteId)}</div>
                        {variant && (
                          <div className="text-[11px] font-mono-num text-slate-500 truncate">
                            {variant.label} · {variant.sku}
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-[10px] text-slate-500">Disponible</div>
                      <div className={`font-mono-num text-sm font-bold ${low ? 'text-amber-700 dark:text-amber-300' : 'text-slate-900 dark:text-slate-100'}`}>
                        {formatQty(b.availableQty, unitOfBalance(b.packagingVariantId, prod.stockUnit))}
                      </div>
                      {b.packagingVariantId && (
                        <div className="font-mono-num text-[10px] font-semibold text-slate-500">
                          {b.availableWeightGrams / 1000} kg réels
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-2 rounded-xl bg-slate-50 dark:bg-slate-900/50 border border-[var(--border-subtle)] p-2.5 text-center font-mono-num">
                    <div>
                      <div className="text-[10px] font-sans text-slate-500">Transit</div>
                      <div className="font-semibold text-slate-700 dark:text-slate-300">{formatQty(b.inTransitQty, unitOfBalance(b.packagingVariantId, prod.stockUnit))}</div>
                    </div>
                    <div>
                      <div className="text-[10px] font-sans text-slate-500">Réservé</div>
                      <div className="font-semibold text-slate-700 dark:text-slate-300">{formatQty(b.reservedQty, unitOfBalance(b.packagingVariantId, prod.stockUnit))}</div>
                    </div>
                    <div>
                      <div className="text-[10px] font-sans text-slate-500">Seuil</div>
                      <div className="font-bold text-slate-900 dark:text-slate-100">{formatQty(thr, unitOfBalance(b.packagingVariantId, prod.stockUnit))}</div>
                    </div>
                  </div>
                  <button
                    onClick={() => {
                      setThresholdModal({
                        siteId: b.siteId,
                        productId: b.productId,
                        packagingVariantId: b.packagingVariantId,
                        unit: unitOfBalance(b.packagingVariantId, prod.stockUnit),
                        current: thr,
                      });
                      setNewThresholdDisplay(unitOfBalance(b.packagingVariantId, prod.stockUnit) === 'KG' ? String(thr / 1000) : String(thr));
                    }}
                    className="erp-btn-secondary w-full"
                  >
                    Modifier le seuil d’alerte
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
                    <th className="py-3 px-4 font-semibold">Produit</th>
                    <th className="py-3 px-4 font-semibold">Établissement</th>
                    <th className="py-3 px-4 font-semibold text-right">Disponible</th>
                    <th className="py-3 px-4 font-semibold text-right">Poids réel</th>
                    <th className="py-3 px-4 font-semibold text-right">En transit</th>
                    <th className="py-3 px-4 font-semibold text-right">Réservé</th>
                    <th className="py-3 px-4 font-semibold text-right">Seuil d'alerte</th>
                    <th className="py-3 px-4 font-semibold text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {state.balances.map((b) => {
                    const prod = state.products.find((p) => p.id === b.productId);
                    if (!prod) return null;
                    const variant = b.packagingVariantId
                      ? state.packagingVariants.find((v) => v.id === b.packagingVariantId)
                      : null;
                    const thr =
                      state.thresholds.find(
                        (th) =>
                          th.siteId === b.siteId &&
                          th.productId === b.productId &&
                          (th.packagingVariantId ?? null) === (b.packagingVariantId ?? null)
                      )?.minQty ?? 0;
                    const low = b.availableQty <= thr;
                    return (
                      <tr key={`${b.siteId}_${b.productId}_${b.packagingVariantId ?? 'phys'}`} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-2.5">
                            <ProductThumb src={prod.imageUrl} alt={prod.name} className="w-8 h-8 rounded-lg" />
                            <div>
                              <div className="font-semibold text-slate-900 dark:text-slate-100">{prod.name}</div>
                              <div className="text-[11px] text-slate-500">
                                {variant ? `${variant.label} · ${variant.sku}` : `${prod.sku} · ${prod.stockUnit === 'KG' ? 'Au kg' : 'À la pièce'}`}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-4 text-slate-700 dark:text-slate-300">{getSiteName(b.siteId)}</td>
                        <td className={`py-3 px-4 text-right font-mono-num font-semibold ${low ? 'text-amber-700 dark:text-amber-300' : 'text-slate-900 dark:text-slate-100'}`}>
                          {formatQty(b.availableQty, unitOfBalance(b.packagingVariantId, prod.stockUnit))}
                        </td>
                        <td className="py-3 px-4 text-right font-mono-num text-slate-600 dark:text-slate-400">
                          {b.packagingVariantId ? `${b.availableWeightGrams / 1000} kg` : '—'}
                        </td>
                        <td className="py-3 px-4 text-right font-mono-num text-slate-600 dark:text-slate-400">
                          {formatQty(b.inTransitQty, unitOfBalance(b.packagingVariantId, prod.stockUnit))}
                        </td>
                        <td className="py-3 px-4 text-right font-mono-num text-slate-600 dark:text-slate-400">
                          {formatQty(b.reservedQty, unitOfBalance(b.packagingVariantId, prod.stockUnit))}
                        </td>
                        <td className="py-3 px-4 text-right font-mono-num text-slate-700 dark:text-slate-300">
                          {formatQty(thr, unitOfBalance(b.packagingVariantId, prod.stockUnit))}
                        </td>
                        <td className="py-3 px-4 text-right">
                          <button
                            onClick={() => {
                              setThresholdModal({
                        siteId: b.siteId,
                        productId: b.productId,
                        packagingVariantId: b.packagingVariantId,
                        unit: unitOfBalance(b.packagingVariantId, prod.stockUnit),
                        current: thr,
                      });
                              setNewThresholdDisplay(unitOfBalance(b.packagingVariantId, prod.stockUnit) === 'KG' ? String(thr / 1000) : String(thr));
                            }}
                            className="text-sky-700 dark:text-sky-400 font-semibold hover:underline cursor-pointer"
                          >
                            Modifier seuil
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {tab === 'anomalies' && (
        <>
          {/* Mobile anomalies cards */}
          <MotionGrid className="md:hidden grid grid-cols-1 gap-3.5">
            {state.anomalies.map((a) => (
              <MotionCard key={a.id} className="p-4 space-y-3 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-mono-num font-bold text-slate-900 dark:text-slate-100">{a.sourceRef}</div>
                    <div className="font-semibold text-slate-800 dark:text-slate-200 mt-0.5">{getProductName(a.productId)}</div>
                    <div className="text-[11px] text-slate-500">{getSiteName(a.siteId)} · {formatDateTime(a.createdAt)}</div>
                  </div>
                  <div className="shrink-0">
                    {a.status === 'PENDING_OWNER' && <StatusText tone="warning">À statuer</StatusText>}
                    {a.status === 'APPROVED_ADJUSTMENT' && <StatusText tone="success">Approuvée</StatusText>}
                    {a.status === 'REJECTED' && <StatusText tone="danger">Rejetée</StatusText>}
                  </div>
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">{a.explanation}</p>
                <div className="grid grid-cols-3 gap-2 rounded-xl bg-slate-50 dark:bg-slate-900/50 border border-[var(--border-subtle)] p-2.5 text-center font-mono-num">
                  <div>
                    <div className="text-[10px] font-sans text-slate-500">Attendu</div>
                    <div className="font-semibold text-slate-800 dark:text-slate-200">{formatQty(a.theoreticalQty, a.unit)}</div>
                  </div>
                  <div>
                    <div className="text-[10px] font-sans text-slate-500">Constaté</div>
                    <div className="font-semibold text-slate-800 dark:text-slate-200">{formatQty(a.observedQty, a.unit)}</div>
                  </div>
                  <div>
                    <div className="text-[10px] font-sans text-slate-500">Écart</div>
                    <div className="font-bold text-rose-700 dark:text-rose-400">{formatQty(a.discrepancyQty, a.unit)}</div>
                  </div>
                </div>
                {a.status === 'PENDING_OWNER' && (
                  <button onClick={() => setSelectedAnomalyId(a.id)} className="erp-btn-primary w-full">
                    <ShieldAlert className="w-4 h-4" />
                    Statuer sur l’anomalie
                  </button>
                )}
              </MotionCard>
            ))}
          </MotionGrid>
          {/* Desktop table */}
          <div className="hidden md:block erp-card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] bg-slate-50 dark:bg-slate-900/40 text-slate-500 dark:text-slate-400">
                    <th className="py-3 px-4 font-semibold">Référence</th>
                    <th className="py-3 px-4 font-semibold">Produit & site</th>
                    <th className="py-3 px-4 font-semibold text-right">Attendu</th>
                    <th className="py-3 px-4 font-semibold text-right">Constaté</th>
                    <th className="py-3 px-4 font-semibold text-right">Écart</th>
                    <th className="py-3 px-4 font-semibold">Statut</th>
                    <th className="py-3 px-4 font-semibold text-right">Décision</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {state.anomalies.map((a) => (
                    <tr key={a.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                      <td className="py-3 px-4 font-mono-num font-semibold text-slate-900 dark:text-slate-100">
                        {a.sourceRef}
                        <div className="text-[11px] font-sans font-normal text-slate-500">{formatDateTime(a.createdAt)}</div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900 dark:text-slate-100">{getProductName(a.productId)}</div>
                        <div className="text-[11px] text-slate-500">{getSiteName(a.siteId)} · {a.explanation}</div>
                      </td>
                      <td className="py-3 px-4 text-right font-mono-num">{formatQty(a.theoreticalQty, a.unit)}</td>
                      <td className="py-3 px-4 text-right font-mono-num">{formatQty(a.observedQty, a.unit)}</td>
                      <td className="py-3 px-4 text-right font-mono-num font-semibold text-rose-700 dark:text-rose-400">
                        {formatQty(a.discrepancyQty, a.unit)}
                      </td>
                      <td className="py-3 px-4">
                        {a.status === 'PENDING_OWNER' && <StatusText tone="warning">Attente propriétaire</StatusText>}
                        {a.status === 'APPROVED_ADJUSTMENT' && <StatusText tone="success">Ajustement approuvé</StatusText>}
                        {a.status === 'REJECTED' && <StatusText tone="danger">Rejetée</StatusText>}
                      </td>
                      <td className="py-3 px-4 text-right">
                        {a.status === 'PENDING_OWNER' ? (
                          <button
                            onClick={() => setSelectedAnomalyId(a.id)}
                            className="text-sky-700 dark:text-sky-400 font-semibold hover:underline cursor-pointer"
                          >
                            Statuer
                          </button>
                        ) : (
                          <span className="text-slate-400">Clôturée</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {tab === 'receipts' && (
        <div className="space-y-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (await createSupplier({ name: supplierForm.name, code: supplierForm.code || undefined, origin: supplierForm.origin })) {
                setSupplierForm({ name: '', code: '', origin: '' });
              }
            }}
            className="erp-card grid grid-cols-1 gap-3 p-5 sm:grid-cols-4"
          >
            <Field label="Nouveau fournisseur">
              <input required value={supplierForm.name} onChange={(e) => setSupplierForm({ ...supplierForm, name: e.target.value })} placeholder="Nom du fournisseur" className="erp-input" />
            </Field>
            <Field label="Code (optionnel)">
              <input value={supplierForm.code} onChange={(e) => setSupplierForm({ ...supplierForm, code: e.target.value })} placeholder="Ex. PAC-01" className="erp-input" />
            </Field>
            <Field label="Provenance">
              <input value={supplierForm.origin} onChange={(e) => setSupplierForm({ ...supplierForm, origin: e.target.value })} placeholder="Ville, quartier…" className="erp-input" />
            </Field>
            <div className="flex items-end">
              <button type="submit" className="erp-btn-primary w-full">
                <Plus className="h-4 w-4" /> Créer le fournisseur
              </button>
            </div>
          </form>
          {state.supplierReceipts.length === 0 ? (
            <div className="erp-card p-6 text-sm text-slate-500">
              Aucune réception fournisseur enregistrée. Le responsable central enregistre les livraisons en cartons ; elles attendront votre validation ici, sans créer de stock.
            </div>
          ) : (
            state.supplierReceipts.map((receipt) => {
              const variantLabel = (variantId: string) => {
                const variant = state.packagingVariants.find((v) => v.id === variantId);
                return variant ? `${variant.label} (${variant.sku})` : 'Format';
              };
              const total = receipt.lines.reduce((sum, l) => sum + l.qtyCartons * l.unitCostFcfa, 0);
              return (
                <div key={receipt.id} className="erp-card space-y-3 p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap gap-2 text-xs text-slate-500">
                        <span className="font-mono-num font-semibold text-slate-900 dark:text-slate-100">{receipt.reference}</span>
                        <span aria-hidden="true">·</span>
                        <span>{formatDateTime(receipt.receivedAt)}</span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {receipt.status === 'VALIDATED' ? 'Validée' : receipt.status === 'REJECTED' ? 'Refusée' : 'En attente de votre validation'}
                        </span>
                      </div>
                      <h3 className="mt-0.5 text-sm font-bold text-slate-900 dark:text-slate-100">{receipt.supplierNameSnapshot}</h3>
                      {receipt.notes && <p className="mt-1 text-xs text-slate-500">{receipt.notes}</p>}
                      {receipt.validationNote && <p className="mt-1 text-xs text-slate-500">Décision : {receipt.validationNote}</p>}
                    </div>
                    <span className="font-mono-num text-sm font-bold text-slate-900 dark:text-slate-100">{formatFcfa(total)}</span>
                  </div>
                  <div className="divide-y divide-[var(--border-subtle)]">
                    {receipt.lines.map((line) => (
                      <div key={line.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs">
                        <span className="font-semibold text-slate-800 dark:text-slate-100">
                          {getProductName(line.productId)} — {variantLabel(line.packagingVariantId)}
                        </span>
                        <span className="font-mono-num text-slate-600 dark:text-slate-300">
                          {line.qtyCartons} carton(s) × {formatFcfa(line.unitCostFcfa)}
                          {line.lotId ? ' · lot créé' : ''}
                        </span>
                      </div>
                    ))}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <a href={`/api/supplier-receipts/${receipt.id}/pdf`} target="_blank" rel="noopener" className="erp-btn-secondary">
                      Bon de réception (PDF)
                    </a>
                  </div>
                  <ReceiptDocuments linkKind="receipt" linkId={receipt.id} documents={state.supplierDocuments} canUpload canVoid />
                  {receipt.status === 'PENDING_OWNER_VALIDATION' && (
                    <div className="space-y-3 pt-1">
                      <input
                        value={receiptNotes[receipt.id] ?? ''}
                        onChange={(e) => setReceiptNotes((prev) => ({ ...prev, [receipt.id]: e.target.value }))}
                        placeholder="Note de décision (optionnel)"
                        className="erp-input"
                      />
                      <div className="flex flex-wrap gap-2">
                        <button
                          onClick={() => validateSupplierReceipt({ receiptId: receipt.id, decision: 'VALIDATE', note: receiptNotes[receipt.id] ?? '' })}
                          className="erp-btn-primary"
                        >
                          <Check className="h-4 w-4" /> Valider — créer le stock
                        </button>
                        <button
                          onClick={() => validateSupplierReceipt({ receiptId: receipt.id, decision: 'REJECT', note: receiptNotes[receipt.id] ?? '' })}
                          className="erp-btn-secondary"
                        >
                          <X className="h-4 w-4" /> Refuser
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {tab === 'movements' && (
        <div className="erp-card overflow-hidden">
          <div className="px-4 sm:px-5 py-3.5 border-b border-[var(--border-subtle)] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="grid grid-cols-1 sm:flex sm:flex-wrap items-center gap-2 w-full sm:w-auto">
              <select
                value={movSiteFilter}
                onChange={(e) => setMovSiteFilter(e.target.value)}
                aria-label="Filtrer par établissement"
                className="erp-input w-full sm:!w-auto !py-2 sm:!py-1.5 !text-xs"
              >
                <option value="ALL">Tous les établissements</option>
                {state.sites.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
              <select
                value={movTypeFilter}
                onChange={(e) => setMovTypeFilter(e.target.value)}
                aria-label="Filtrer par type de mouvement"
                className="erp-input w-full sm:!w-auto !py-2 sm:!py-1.5 !text-xs"
              >
                <option value="ALL">Tous les types</option>
                <option value="SUPPLIER_ARRIVAL">Arrivage fournisseur</option>
                <option value="TRANSFER_DISPATCH">Expédition transfert</option>
                <option value="TRANSFER_RECEIPT">Réception transfert</option>
                <option value="SALE">Vente boutique</option>
                <option value="RETURN_ACCEPTED">Retour accepté</option>
                <option value="INVENTORY_ADJUSTMENT_APPROVED">Ajustement approuvé</option>
              </select>
            </div>
            <span className="text-xs text-slate-500 font-mono-num shrink-0">
              {filteredMovements.length} mouvement(s)
            </span>
          </div>
          {/* Mobile movement list */}
          <div className="md:hidden divide-y divide-[var(--border-subtle)]">
            {filteredMovements.length === 0 ? (
              <div className="py-8 px-4 text-center text-xs text-slate-500">
                Aucun mouvement ne correspond à ces filtres.
              </div>
            ) : (
              filteredMovements.slice(0, 80).map((m) => (
                <div key={m.id} className="p-4 space-y-1.5 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900 dark:text-slate-100 truncate">{getProductName(m.productId)}</div>
                      <div className="text-[11px] font-semibold text-sky-700 dark:text-sky-400">{formatMovementType(m.type)}</div>
                    </div>
                    <div className="font-mono-num font-bold text-slate-900 dark:text-slate-100 shrink-0">
                      {formatQty(m.qty, m.unit)}
                    </div>
                  </div>
                  <div className="text-[11px] text-slate-600 dark:text-slate-400">
                    {m.sourceSiteId ? getSiteName(m.sourceSiteId) : 'Fournisseur / Externe'} →{' '}
                    {m.destinationSiteId ? getSiteName(m.destinationSiteId) : 'Client final'}
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-1 text-[10px] text-slate-500">
                    <span className="font-mono-num">{m.businessRef} · {getUserName(m.createdBy)}</span>
                    <span>{formatDateTime(m.createdAt)}</span>
                  </div>
                </div>
              ))
            )}
          </div>
          {/* Desktop table */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] bg-slate-50 dark:bg-slate-900/40 text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-4 font-semibold">Date</th>
                  <th className="py-3 px-4 font-semibold">Type</th>
                  <th className="py-3 px-4 font-semibold">Produit & réf.</th>
                  <th className="py-3 px-4 font-semibold">Flux</th>
                  <th className="py-3 px-4 font-semibold text-right">Quantité</th>
                  <th className="py-3 px-4 font-semibold">Auteur</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {filteredMovements.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-500">
                      Aucun mouvement ne correspond à ces filtres.
                    </td>
                  </tr>
                ) : (
                  filteredMovements.slice(0, 80).map((m) => (
                    <tr key={m.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                      <td className="py-3 px-4 text-slate-500 whitespace-nowrap">{formatDateTime(m.createdAt)}</td>
                      <td className="py-3 px-4 font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap">
                        {formatMovementType(m.type)}
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900 dark:text-slate-100">{getProductName(m.productId)}</div>
                        <div className="text-[11px] text-slate-500 font-mono-num">{m.businessRef} · {m.note}</div>
                      </td>
                      <td className="py-3 px-4 text-slate-600 dark:text-slate-400">
                        {m.sourceSiteId ? getSiteName(m.sourceSiteId) : 'Fournisseur / Externe'} →{' '}
                        {m.destinationSiteId ? getSiteName(m.destinationSiteId) : 'Client final'}
                      </td>
                      <td className="py-3 px-4 text-right font-mono-num font-semibold text-slate-900 dark:text-slate-100">
                        {formatQty(m.qty, m.unit)}
                      </td>
                      <td className="py-3 px-4 text-slate-600 dark:text-slate-400">{getUserName(m.createdBy)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Resolve Anomaly Modal */}
      <Modal
        open={Boolean(selectedAnomaly)}
        onClose={() => setSelectedAnomalyId(null)}
        title="Statuer sur l’anomalie de stock"
        description={selectedAnomaly ? `${selectedAnomaly.sourceRef} · ${getProductName(selectedAnomaly.productId)}` : ''}
      >
        {selectedAnomaly && (
          <div className="space-y-4">
            <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/40 text-xs space-y-1">
              <div className="font-semibold text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
                <ShieldAlert className="w-4 h-4" />
                Écart constaté : {formatQty(selectedAnomaly.discrepancyQty, selectedAnomaly.unit)}
              </div>
              <p className="text-amber-800 dark:text-amber-300">{selectedAnomaly.explanation}</p>
            </div>
            <Field label="Note de décision (obligatoire pour la traçabilité)">
              <textarea
                rows={3}
                value={resolutionNote}
                onChange={(e) => setResolutionNote(e.target.value)}
                placeholder="Ex : Écart validé après vérification physique et bon de livraison signé."
                className="erp-input"
              />
            </Field>
            <div className="grid grid-cols-1 sm:flex sm:items-center sm:justify-end gap-2.5 pt-2">
              <button onClick={() => handleResolve('REJECT')} className="erp-btn-danger">
                <X className="w-4 h-4" />
                Rejeter l’ajustement
              </button>
              <button onClick={() => handleResolve('APPROVE_ADJUSTMENT')} className="erp-btn-success">
                <Check className="w-4 h-4" />
                Approuver
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Threshold Modal */}
      <Modal
        open={Boolean(thresholdModal)}
        onClose={() => setThresholdModal(null)}
        title="Configurer le seuil d’alerte"
        description={thresholdModal ? `${getProductName(thresholdModal.productId)}${thresholdModal.packagingVariantId ? ` · format ${state.packagingVariants.find((v) => v.id === thresholdModal.packagingVariantId)?.label ?? ''}` : ''} · ${getSiteName(thresholdModal.siteId)}` : ''}
      >
        {thresholdModal && (
          <form onSubmit={handleSaveThreshold} className="space-y-4">
            <Field label={`Seuil minimum (${thresholdModal.unit === 'KG' ? 'en kilogrammes' : thresholdModal.unit === 'CARTON' ? 'en cartons' : 'en pièces'})`}>
              <input
                type="number"
                step={thresholdModal.unit === 'KG' ? '0.1' : '1'}
                min="0"
                required
                value={newThresholdDisplay}
                onChange={(e) => setNewThresholdDisplay(e.target.value)}
                className="erp-input font-mono-num"
              />
            </Field>
            <div className="grid grid-cols-2 sm:flex sm:justify-end gap-2 pt-1">
              <button type="button" onClick={() => setThresholdModal(null)} className="erp-btn-secondary">
                Annuler
              </button>
              <button type="submit" className="erp-btn-primary">
                Enregistrer
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
