import React, { useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { Download, Plus, RotateCcw, ShieldCheck, Undo2, Upload, UserPlus } from 'lucide-react';
import { useErp } from '../../lib/erp/store';
import { formatDateShort, formatDateTime, formatFcfa, formatNumberFr, formatQty, formatRoleLabel } from '../../lib/erp/format';
import { computeCoverageDays, computeSellThroughRate } from '../../lib/erp/analytics';
import { downloadCsv } from '../../lib/erp/csv';
import { downloadDatasetCsv } from '../../lib/erp/csv-server';
import { Field, KpiCard, Modal, MotionGrid, PageHeader, StatusText } from '../../components/ui/Primitives';
import type { AllocationMethod, ExpenseRecurrence, PaymentMethod, Role } from '../../lib/erp/types';

export function OwnerExpensesView() {
  const {
    state,
    getSiteName,
    createExpense,
    createExpenseCategory,
    createRecurringExpense,
    payRecurringExpense,
  } = useErp();
  const [open, setOpen] = useState(false);
  const [catOpen, setCatOpen] = useState(false);
  const [recOpen, setRecOpen] = useState(false);
  const [newExpCatName, setNewExpCatName] = useState('');
  const [recForm, setRecForm] = useState({
    title: '',
    categoryId: state.expenseCategories[0]?.id ?? '',
    siteScope: state.sites[0]?.id ?? 'COMPANY',
    plannedAmountFcfa: '',
    recurrence: 'MONTHLY' as Exclude<ExpenseRecurrence, 'ONE_TIME'>,
    nextDueDate: new Date().toISOString().slice(0, 10),
    allocationMethod: 'EQUAL' as AllocationMethod,
  });
  const [form, setForm] = useState({
    title: '',
    categoryId: state.expenseCategories[0]?.id ?? '',
    siteScope: state.sites[0]?.id ?? 'COMPANY',
    amountFcfa: '',
    paymentMethod: 'CASH' as PaymentMethod,
    allocationMethod: 'EQUAL' as AllocationMethod,
    customPercents: {} as Record<string, string>,
    notes: '',
    recurringTemplateId: null as string | null,
  });

  const [settlement, setSettlement] = useState<{
    templateId: string;
    title: string;
    amountFcfa: string;
    paymentMethod: PaymentMethod;
  } | null>(null);

  const openSettlement = (template: { id: string; title: string; plannedAmountFcfa: number }) => {
    setSettlement({
      templateId: template.id,
      title: template.title,
      amountFcfa: String(template.plannedAmountFcfa),
      paymentMethod: 'CASH',
    });
  };

  const handleSettle = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!settlement) return;
    const paid = await payRecurringExpense({
      templateId: settlement.templateId,
      amountFcfa: Number(settlement.amountFcfa),
      paymentMethod: settlement.paymentMethod,
      note: `Règlement de l’échéance « ${settlement.title} ».`,
    });
    if (paid) setSettlement(null);
  };

  const totalValidated = state.expenses
    .filter((e) => e.status === 'VALIDATED')
    .reduce((s, e) => s + e.amountFcfa, 0);

  const totalPlannedDue = state.recurringExpenses
    .filter((r) => r.status !== 'PAID')
    .reduce((s, r) => s + r.plannedAmountFcfa, 0);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (
      await createExpense({
        title: form.title,
        categoryId: form.categoryId,
        siteScope: form.siteScope,
        amountFcfa: Number(form.amountFcfa),
        paymentMethod: form.paymentMethod,
        allocationMethod: form.allocationMethod,
        customPercents: Object.fromEntries(
          Object.entries(form.customPercents)
            .filter((entry) => entry[1] !== '')
            .map((entry) => [entry[0], Number(entry[1])])
        ),
        notes: form.notes,
        recurringTemplateId: form.recurringTemplateId,
      })
    ) {
      setOpen(false);
      setForm({
        title: '',
        categoryId: state.expenseCategories[0]?.id ?? '',
        siteScope: state.sites[0]?.id ?? 'COMPANY',
        amountFcfa: '',
        paymentMethod: 'CASH',
        allocationMethod: 'EQUAL',
        customPercents: {} as Record<string, string>,
        notes: '',
        recurringTemplateId: null,
      });
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Charges & dépenses"
        description="Module strictement réservé au propriétaire. Distingue les charges directes par site des charges communes réparties explicitement, ainsi que le prévu du payé."
        actions={
          <>
            <button
              onClick={() =>
                downloadCsv(
                  `poissonneriepro-depenses-${new Date().toISOString().slice(0, 10)}.csv`,
                  ['Reference', 'Date', 'Designation', 'Categorie', 'Affectation', 'Methode', 'Paiement', 'Montant FCFA'],
                  state.expenses.map((e) => [
                    e.reference,
                    formatDateShort(e.date),
                    e.title,
                    state.expenseCategories.find((c) => c.id === e.categoryId)?.name ?? '',
                    getSiteName(e.siteScope),
                    e.allocationMethod,
                    e.paymentMethod,
                    e.amountFcfa,
                  ])
                )
              }
              className="erp-btn-secondary"
            >
              <Download className="w-4 h-4" />
              Export CSV
            </button>
            <button onClick={() => setCatOpen(true)} className="erp-btn-secondary">
              <Plus className="w-4 h-4" />
              Catégorie
            </button>
            <button onClick={() => setRecOpen(true)} className="erp-btn-secondary">
              <Plus className="w-4 h-4" />
              Charge récurrente
            </button>
            <button onClick={() => setOpen(true)} className="erp-btn-primary">
              <Plus className="w-4 h-4" />
              Enregistrer une dépense
            </button>
          </>
        }
      />

      <MotionGrid className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4">
        <KpiCard label="Dépenses validées (réel)" value={formatFcfa(totalValidated)} tone="ocean" />
        <KpiCard label="Charges récurrentes à payer" value={formatFcfa(totalPlannedDue)} sublabel="Non comptabilisées tant que non payées" tone="amber" />
        <KpiCard
          label="Charges communes ventilées"
          value={formatFcfa(state.expenses.filter((e) => e.siteScope === 'COMPANY').reduce((s, e) => s + e.amountFcfa, 0))}
          sublabel="Répartition explicite A / B"
        />
      </MotionGrid>

      {/* Recurring templates */}
      <div className="erp-card overflow-hidden">
        <div className="px-5 py-4 border-b border-[var(--border-subtle)]">
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
            Charges récurrentes programmées
          </h2>
        </div>
        {/* Mobile recurring expenses */}
        <div className="md:hidden divide-y divide-[var(--border-subtle)]">
          {state.recurringExpenses.map((r) => (
            <div key={r.id} className="p-4 space-y-2.5 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-bold text-slate-900 dark:text-slate-100 truncate">{r.title}</div>
                  <div className="text-[11px] text-slate-500">{getSiteName(r.siteScope)} · Échéance {formatDateShort(r.nextDueDate)}</div>
                </div>
                <StatusText tone={r.status === 'PAID' ? 'success' : r.status === 'DUE' ? 'warning' : 'info'}>
                  {r.status === 'PAID' ? 'Payée' : r.status === 'DUE' ? 'À échéance' : 'À venir'}
                </StatusText>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono-num text-sm font-bold text-slate-900 dark:text-slate-100">
                  {formatFcfa(r.plannedAmountFcfa)}
                </span>
                {r.status !== 'PAID' ? (
                  <button
                    onClick={() => openSettlement(r)}
                    className="erp-btn-secondary !py-2 !px-3 !text-xs"
                  >
                    Régler l’échéance
                  </button>
                ) : (
                  <span className="text-slate-400">Réglée</span>
                )}
              </div>
            </div>
          ))}
        </div>
        {/* Desktop table */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] bg-slate-50 dark:bg-slate-900/40 text-slate-500">
                <th className="py-3 px-4 font-semibold">Charge</th>
                <th className="py-3 px-4 font-semibold">Site</th>
                <th className="py-3 px-4 font-semibold">Échéance</th>
                <th className="py-3 px-4 font-semibold text-right">Montant prévu</th>
                <th className="py-3 px-4 font-semibold">Statut</th>
                <th className="py-3 px-4 font-semibold text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {state.recurringExpenses.map((r) => (
                <tr key={r.id}>
                  <td className="py-3 px-4 font-semibold text-slate-900 dark:text-slate-100">{r.title}</td>
                  <td className="py-3 px-4 text-slate-600 dark:text-slate-400">{getSiteName(r.siteScope)}</td>
                  <td className="py-3 px-4 text-slate-500">{formatDateShort(r.nextDueDate)}</td>
                  <td className="py-3 px-4 text-right font-mono-num font-semibold">{formatFcfa(r.plannedAmountFcfa)}</td>
                  <td className="py-3 px-4">
                    <StatusText tone={r.status === 'PAID' ? 'success' : r.status === 'DUE' ? 'warning' : 'info'}>
                      {r.status === 'PAID' ? 'Payée' : r.status === 'DUE' ? 'À échéance' : 'À venir'}
                    </StatusText>
                  </td>
                  <td className="py-3 px-4 text-right">
                    {r.status !== 'PAID' ? (
                      <button
                        onClick={() => openSettlement(r)}
                        className="text-sky-700 dark:text-sky-400 font-semibold hover:underline cursor-pointer"
                      >
                        Régler l’échéance
                      </button>
                    ) : (
                      <span className="text-slate-400">Réglée</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Actual Expenses */}
      <div className="erp-card overflow-hidden">
        <div className="px-5 py-4 border-b border-[var(--border-subtle)]">
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
            Dépenses réelles enregistrées
          </h2>
        </div>
        {/* Mobile actual expenses */}
        <div className="md:hidden divide-y divide-[var(--border-subtle)]">
          {state.expenses.map((exp) => {
            const cat = state.expenseCategories.find((c) => c.id === exp.categoryId);
            return (
              <div key={exp.id} className="p-4 space-y-1.5 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-bold text-slate-900 dark:text-slate-100 truncate">{exp.title}</div>
                    <div className="text-[11px] text-slate-500">
                      <span className="font-mono-num">{exp.reference}</span> · {formatDateShort(exp.date)} · {cat?.name ?? '—'}
                    </div>
                  </div>
                  <div className="font-mono-num text-sm font-bold text-slate-900 dark:text-slate-100 shrink-0">
                    {formatFcfa(exp.amountFcfa)}
                  </div>
                </div>
                <div className="text-[11px] text-slate-600 dark:text-slate-400">
                  {getSiteName(exp.siteScope)} · {exp.paymentMethod === 'CASH' ? 'Espèces' : 'Mobile Money'}
                </div>
                {exp.allocations.length > 0 && (
                  <div className="text-[10px] text-slate-500">
                    {exp.allocations.map((a) => `${getSiteName(a.siteId).split(' ')[0]} ${a.percentage}% (${formatFcfa(a.amountFcfa)})`).join(' · ')}
                  </div>
                )}
              </div>
            );
          })}
        </div>
        {/* Desktop table */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] bg-slate-50 dark:bg-slate-900/40 text-slate-500">
                <th className="py-3 px-4 font-semibold">Réf. & date</th>
                <th className="py-3 px-4 font-semibold">Désignation</th>
                <th className="py-3 px-4 font-semibold">Affectation</th>
                <th className="py-3 px-4 font-semibold">Ventilation</th>
                <th className="py-3 px-4 font-semibold text-right">Montant</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {state.expenses.map((exp) => {
                const cat = state.expenseCategories.find((c) => c.id === exp.categoryId);
                return (
                  <tr key={exp.id}>
                    <td className="py-3 px-4">
                      <div className="font-mono-num font-semibold text-slate-900 dark:text-slate-100">{exp.reference}</div>
                      <div className="text-[11px] text-slate-500">{formatDateShort(exp.date)}</div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-900 dark:text-slate-100">{exp.title}</div>
                      <div className="text-[11px] text-slate-500">{cat?.name ?? '—'} · {exp.paymentMethod === 'CASH' ? 'Espèces' : 'Mobile Money'}</div>
                    </td>
                    <td className="py-3 px-4 text-slate-700 dark:text-slate-300">{getSiteName(exp.siteScope)}</td>
                    <td className="py-3 px-4 text-slate-500">
                      {exp.allocations.map((a) => `${getSiteName(a.siteId).split(' ')[0]} ${a.percentage}% (${formatFcfa(a.amountFcfa)})`).join(' · ')}
                    </td>
                    <td className="py-3 px-4 text-right font-mono-num font-bold text-slate-900 dark:text-slate-100">
                      {formatFcfa(exp.amountFcfa)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <Modal open={open} onClose={() => setOpen(false)} title="Enregistrer une dépense réelle">
        <form onSubmit={handleSubmit} className="space-y-4">
          <Field label="Désignation">
            <input required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className="erp-input" placeholder="Ex : Réparation chambre froide" />
          </Field>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Catégorie">
              <select value={form.categoryId} onChange={(e) => setForm({ ...form, categoryId: e.target.value })} className="erp-input">
                {state.expenseCategories.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </Field>
            <Field label="Établissement">
              <select value={form.siteScope} onChange={(e) => setForm({ ...form, siteScope: e.target.value })} className="erp-input">
                {state.sites.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
                <option value="COMPANY">Charge commune (Entreprise entière)</option>
              </select>
            </Field>
          </div>
          {form.siteScope === 'COMPANY' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Field label="Méthode de répartition">
                <select
                  value={form.allocationMethod}
                  onChange={(e) => {
                    const method = e.target.value as AllocationMethod;
                    const shops = state.sites.filter((site) => site.type === 'SHOP');
                    const equalPercents: Record<string, string> = {};
                    if (shops.length > 0) {
                      const base = Math.floor(100 / shops.length);
                      shops.forEach((site, index) => {
                        equalPercents[site.id] = String(
                          index === shops.length - 1 ? 100 - base * (shops.length - 1) : base
                        );
                      });
                    }
                    setForm({
                      ...form,
                      allocationMethod: method,
                      customPercents:
                        method === 'CUSTOM' && Object.keys(form.customPercents).length === 0
                          ? equalPercents
                          : form.customPercents,
                    });
                  }}
                  className="erp-input"
                >
                  <option value="EQUAL">Partage égal entre boutiques</option>
                  <option value="REVENUE_SHARE">Au prorata du CA réel</option>
                  <option value="CUSTOM">Pourcentage personnalisé</option>
                </select>
              </Field>
              {form.allocationMethod === 'CUSTOM' && (
                <>
                  {state.sites
                    .filter((site) => site.type === 'SHOP')
                    .map((site) => (
                      <Field key={site.id} label={`Part ${site.name} (%)`}>
                        <input
                          type="number"
                          min="0"
                          max="100"
                          value={form.customPercents[site.id] ?? ''}
                          onChange={(e) =>
                            setForm({
                              ...form,
                              customPercents: { ...form.customPercents, [site.id]: e.target.value },
                            })
                          }
                          className="erp-input font-mono-num"
                        />
                      </Field>
                    ))}
                  {(() => {
                    const total = Object.values(form.customPercents).reduce(
                      (sum, value) => sum + (Number(value) || 0),
                      0
                    );
                    return (
                      <p className={`text-xs font-semibold sm:col-span-2 ${total === 100 ? 'text-emerald-600' : 'text-red-500'}`}>
                        Total des parts : {total} % {total === 100 ? '✓' : '— doit égaler 100 %'}
                      </p>
                    );
                  })()}
                </>
              )}
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Montant (FCFA)">
              <input type="number" min="100" required value={form.amountFcfa} onChange={(e) => setForm({ ...form, amountFcfa: e.target.value })} className="erp-input font-mono-num" />
            </Field>
            <Field label="Moyen de paiement">
              <select value={form.paymentMethod} onChange={(e) => setForm({ ...form, paymentMethod: e.target.value as PaymentMethod })} className="erp-input">
                <option value="CASH">Espèces</option>
                <option value="MOBILE_MONEY">Mobile Money</option>
              </select>
            </Field>
          </div>
          <Field label="Notes / justificatif">
            <textarea rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className="erp-input" />
          </Field>
          <div className="grid grid-cols-2 sm:flex sm:justify-end gap-2 pt-1">
            <button type="button" onClick={() => setOpen(false)} className="erp-btn-secondary">Annuler</button>
            <button type="submit" className="erp-btn-primary">Valider la dépense</button>
          </div>
        </form>
      </Modal>

      {/* Settlement Modal */}
      <Modal
        open={Boolean(settlement)}
        onClose={() => setSettlement(null)}
        title="Régler une charge récurrente"
        description="La prévision n’est comptabilisée qu’après ce règlement : saisissez le montant réellement payé."
      >
        {settlement && (
          <form onSubmit={handleSettle} className="space-y-4">
            <div className="rounded-xl bg-slate-50 dark:bg-slate-900/50 border border-[var(--border-subtle)] p-3 text-xs space-y-1">
              <div className="flex justify-between gap-3">
                <span className="text-slate-500">Charge</span>
                <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">{settlement.title}</span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-slate-500">Montant prévu</span>
                <span className="font-mono-num font-semibold">
                  {formatFcfa(
                    state.recurringExpenses.find((item) => item.id === settlement.templateId)?.plannedAmountFcfa ?? 0
                  )}
                </span>
              </div>
            </div>

            <Field label="Montant réellement payé (FCFA)">
              <input
                type="number"
                min={1}
                required
                value={settlement.amountFcfa}
                onChange={(event) => setSettlement({ ...settlement, amountFcfa: event.target.value })}
                className="erp-input font-mono-num"
              />
            </Field>

            <Field label="Moyen de paiement">
              <select
                value={settlement.paymentMethod}
                onChange={(event) =>
                  setSettlement({ ...settlement, paymentMethod: event.target.value as PaymentMethod })
                }
                className="erp-input"
              >
                <option value="CASH">Espèces</option>
                <option value="MOBILE_MONEY">Mobile Money</option>
              </select>
            </Field>

            <div className="grid grid-cols-2 sm:flex sm:justify-end gap-2 pt-1">
              <button type="button" onClick={() => setSettlement(null)} className="erp-btn-secondary">
                Annuler
              </button>
              <button type="submit" className="erp-btn-primary">
                Enregistrer le règlement
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* New Expense Category Modal */}
      <Modal open={catOpen} onClose={() => setCatOpen(false)} title="Nouvelle catégorie de charge">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (await createExpenseCategory({ name: newExpCatName })) {
              setNewExpCatName('');
              setCatOpen(false);
            }
          }}
          className="space-y-4"
        >
          <Field label="Nom de la catégorie">
            <input
              required
              value={newExpCatName}
              onChange={(e) => setNewExpCatName(e.target.value)}
              className="erp-input"
              placeholder="Ex : Glace & conservation"
            />
          </Field>
          <div className="grid grid-cols-2 sm:flex sm:justify-end gap-2 pt-1">
            <button type="button" onClick={() => setCatOpen(false)} className="erp-btn-secondary">Annuler</button>
            <button type="submit" className="erp-btn-primary">Créer</button>
          </div>
        </form>
      </Modal>

      {/* New Recurring Expense Template Modal */}
      <Modal
        open={recOpen}
        onClose={() => setRecOpen(false)}
        title="Programmer une charge récurrente"
        description="Les charges prévues ne sont jamais comptabilisées comme payées tant que vous n’avez pas validé leur règlement."
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (
              await createRecurringExpense({
                title: recForm.title,
                categoryId: recForm.categoryId,
                siteScope: recForm.siteScope,
                plannedAmountFcfa: Number(recForm.plannedAmountFcfa),
                recurrence: recForm.recurrence,
                nextDueDate: recForm.nextDueDate,
                allocationMethod: recForm.allocationMethod,
              })
            ) {
              setRecOpen(false);
              setRecForm({
                title: '',
                categoryId: state.expenseCategories[0]?.id ?? '',
                siteScope: state.sites[0]?.id ?? 'COMPANY',
                plannedAmountFcfa: '',
                recurrence: 'MONTHLY',
                nextDueDate: new Date().toISOString().slice(0, 10),
                allocationMethod: 'EQUAL',
              });
            }
          }}
          className="space-y-4"
        >
          <Field label="Intitulé">
            <input required value={recForm.title} onChange={(e) => setRecForm({ ...recForm, title: e.target.value })} className="erp-input" placeholder="Ex : Abonnement Internet Fibre" />
          </Field>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Catégorie">
              <select value={recForm.categoryId} onChange={(e) => setRecForm({ ...recForm, categoryId: e.target.value })} className="erp-input">
                {state.expenseCategories.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </Field>
            <Field label="Périodicité">
              <select value={recForm.recurrence} onChange={(e) => setRecForm({ ...recForm, recurrence: e.target.value as Exclude<ExpenseRecurrence, 'ONE_TIME'> })} className="erp-input">
                <option value="WEEKLY">Hebdomadaire</option>
                <option value="MONTHLY">Mensuelle</option>
                <option value="QUARTERLY">Trimestrielle</option>
                <option value="ANNUAL">Annuelle</option>
              </select>
            </Field>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Établissement">
              <select value={recForm.siteScope} onChange={(e) => setRecForm({ ...recForm, siteScope: e.target.value })} className="erp-input">
                {state.sites.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
                <option value="COMPANY">Charge commune (Entreprise)</option>
              </select>
            </Field>
            <Field label="Montant prévu (FCFA)">
              <input type="number" min="100" required value={recForm.plannedAmountFcfa} onChange={(e) => setRecForm({ ...recForm, plannedAmountFcfa: e.target.value })} className="erp-input font-mono-num" />
            </Field>
          </div>
          <Field label="Prochaine échéance">
            <input type="date" required value={recForm.nextDueDate} onChange={(e) => setRecForm({ ...recForm, nextDueDate: e.target.value })} className="erp-input font-mono-num" />
          </Field>
          <div className="grid grid-cols-2 sm:flex sm:justify-end gap-2 pt-1">
            <button type="button" onClick={() => setRecOpen(false)} className="erp-btn-secondary">Annuler</button>
            <button type="submit" className="erp-btn-primary">Programmer</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function OwnerCashAndSalesView() {
  const { state, getSiteName, getUserName, refundSale } = useErp();
  const [refundId, setRefundId] = useState<string | null>(null);
  const [refundReason, setRefundReason] = useState('');

  const handleRefund = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!refundId) return;
    if (await refundSale({ saleId: refundId, reason: refundReason })) {
      setRefundId(null);
      setRefundReason('');
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Caisses & ventes"
        description="Contrôle consolidé des sessions de caisse, écarts de clôture et historique des ventes (annulation/retour tracés avec restauration stock & quota promo)."
        actions={
          <button
            onClick={() =>
              downloadCsv(
                `poissonneriepro-ventes-${new Date().toISOString().slice(0, 10)}.csv`,
                ['Reference', 'Date', 'Boutique', 'Paiement', 'Sous-total normal FCFA', 'Remise FCFA', 'Total net FCFA', 'COGS FCFA', 'Marge brute FCFA', 'Statut'],
                state.sales.map((s) => [
                  s.reference,
                  formatDateTime(s.createdAt),
                  getSiteName(s.siteId),
                  s.paymentMethod,
                  s.subtotalNormalFcfa,
                  s.discountTotalFcfa,
                  s.netTotalFcfa,
                  s.totalCogsFcfa,
                  s.netTotalFcfa - s.totalCogsFcfa,
                  s.status,
                ])
              )
            }
            className="erp-btn-secondary"
          >
            <Download className="w-4 h-4" />
            Export CSV ventes
          </button>
        }
      />

      {/* Cash Sessions */}
      <div className="erp-card overflow-hidden">
        <div className="px-5 py-4 border-b border-[var(--border-subtle)]">
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">Sessions de caisse</h2>
        </div>
        {/* Mobile cash sessions */}
        <div className="md:hidden divide-y divide-[var(--border-subtle)]">
          {state.cashSessions.map((cs) => (
            <div key={cs.id} className="p-4 space-y-2.5 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-bold text-slate-900 dark:text-slate-100 truncate">{getSiteName(cs.siteId)}</div>
                  <div className="text-[11px] text-slate-500">{getUserName(cs.sellerId)} · {formatDateTime(cs.openedAt)}</div>
                </div>
                <StatusText tone={cs.status === 'OPEN' ? 'success' : 'neutral'}>
                  {cs.status === 'OPEN' ? 'Ouverte' : 'Clôturée'}
                </StatusText>
              </div>
              <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-50 dark:bg-slate-900/50 border border-[var(--border-subtle)] p-2.5 font-mono-num">
                <div>
                  <div className="text-[10px] font-sans text-slate-500">Espèces théor.</div>
                  <div className="font-bold text-slate-900 dark:text-slate-100">{formatFcfa(cs.expectedCashFcfa)}</div>
                </div>
                <div className="text-right">
                  <div className="text-[10px] font-sans text-slate-500">Mobile Money</div>
                  <div className="font-bold text-sky-700 dark:text-sky-300">{formatFcfa(cs.mobileMoneyTotalFcfa)}</div>
                </div>
                <div>
                  <div className="text-[10px] font-sans text-slate-500">Compté</div>
                  <div className="font-semibold text-slate-800 dark:text-slate-200">{cs.countedCashFcfa !== null ? formatFcfa(cs.countedCashFcfa) : '—'}</div>
                </div>
                <div className="text-right">
                  <div className="text-[10px] font-sans text-slate-500">Écart</div>
                  <div className={`font-bold ${cs.discrepancyFcfa && cs.discrepancyFcfa !== 0 ? 'text-rose-700 dark:text-rose-400' : 'text-slate-500'}`}>
                    {cs.discrepancyFcfa !== null ? formatFcfa(cs.discrepancyFcfa) : '—'}
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
        {/* Desktop table */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] bg-slate-50 dark:bg-slate-900/40 text-slate-500">
                <th className="py-3 px-4 font-semibold">Boutique & vendeur</th>
                <th className="py-3 px-4 font-semibold">Ouverture</th>
                <th className="py-3 px-4 font-semibold text-right">Espèces théor.</th>
                <th className="py-3 px-4 font-semibold text-right">Mobile Money</th>
                <th className="py-3 px-4 font-semibold text-right">Compté</th>
                <th className="py-3 px-4 font-semibold text-right">Écart</th>
                <th className="py-3 px-4 font-semibold">Statut</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {state.cashSessions.map((cs) => (
                <tr key={cs.id}>
                  <td className="py-3 px-4">
                    <div className="font-semibold text-slate-900 dark:text-slate-100">{getSiteName(cs.siteId)}</div>
                    <div className="text-[11px] text-slate-500">{getUserName(cs.sellerId)}</div>
                  </td>
                  <td className="py-3 px-4 text-slate-500 whitespace-nowrap">{formatDateTime(cs.openedAt)}</td>
                  <td className="py-3 px-4 text-right font-mono-num">{formatFcfa(cs.expectedCashFcfa)}</td>
                  <td className="py-3 px-4 text-right font-mono-num">{formatFcfa(cs.mobileMoneyTotalFcfa)}</td>
                  <td className="py-3 px-4 text-right font-mono-num">{cs.countedCashFcfa !== null ? formatFcfa(cs.countedCashFcfa) : '—'}</td>
                  <td className={`py-3 px-4 text-right font-mono-num font-semibold ${cs.discrepancyFcfa && cs.discrepancyFcfa !== 0 ? 'text-rose-700 dark:text-rose-400' : 'text-slate-500'}`}>
                    {cs.discrepancyFcfa !== null ? formatFcfa(cs.discrepancyFcfa) : '—'}
                  </td>
                  <td className="py-3 px-4">
                    <StatusText tone={cs.status === 'OPEN' ? 'success' : 'neutral'}>
                      {cs.status === 'OPEN' ? 'Ouverte' : 'Clôturée'}
                    </StatusText>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Sales Ledger */}
      <div className="erp-card overflow-hidden">
        <div className="px-5 py-4 border-b border-[var(--border-subtle)]">
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">Journal des ventes</h2>
        </div>
        {/* Mobile sales ledger */}
        <div className="md:hidden divide-y divide-[var(--border-subtle)]">
          {state.sales.map((sale) => (
            <div key={sale.id} className="p-4 space-y-2.5 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-mono-num font-bold text-slate-900 dark:text-slate-100">{sale.reference}</div>
                  <div className="text-[11px] text-slate-500 truncate">{getSiteName(sale.siteId)} · {formatDateTime(sale.createdAt)}</div>
                </div>
                <StatusText tone={sale.status === 'COMPLETED' ? 'success' : 'danger'}>
                  {sale.status === 'COMPLETED' ? 'Validée' : 'Remboursée'}
                </StatusText>
              </div>
              <div className="grid grid-cols-3 gap-2 rounded-xl bg-slate-50 dark:bg-slate-900/50 border border-[var(--border-subtle)] p-2.5 text-center font-mono-num">
                <div>
                  <div className="text-[10px] font-sans text-slate-500">Total net</div>
                  <div className="font-bold text-slate-900 dark:text-slate-100">{formatFcfa(sale.netTotalFcfa)}</div>
                </div>
                <div>
                  <div className="text-[10px] font-sans text-slate-500">Marge</div>
                  <div className="font-bold text-teal-700 dark:text-teal-300">{formatFcfa(sale.netTotalFcfa - sale.totalCogsFcfa)}</div>
                </div>
                <div>
                  <div className="text-[10px] font-sans text-slate-500">Paiement</div>
                  <div className="font-sans font-semibold text-slate-700 dark:text-slate-300">{sale.paymentMethod === 'CASH' ? 'Espèces' : 'MM'}</div>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Link
                  href={`/tickets/${sale.id}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="erp-btn-secondary w-full !py-2 !text-xs"
                >
                  Ticket
                </Link>
                {sale.status === 'COMPLETED' ? (
                  <button onClick={() => setRefundId(sale.id)} className="erp-btn-danger w-full !py-2 !text-xs">
                    <Undo2 className="w-3.5 h-3.5" />
                    Retour
                  </button>
                ) : (
                  <span className="text-[11px] text-slate-500 self-center text-center">Restituée</span>
                )}
              </div>
            </div>
          ))}
        </div>
        {/* Desktop table */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] bg-slate-50 dark:bg-slate-900/40 text-slate-500">
                <th className="py-3 px-4 font-semibold">Réf. & date</th>
                <th className="py-3 px-4 font-semibold">Boutique</th>
                <th className="py-3 px-4 font-semibold">Paiement</th>
                <th className="py-3 px-4 font-semibold text-right">Remise</th>
                <th className="py-3 px-4 font-semibold text-right">Total net</th>
                <th className="py-3 px-4 font-semibold text-right">Marge brute</th>
                <th className="py-3 px-4 font-semibold">Statut</th>
                <th className="py-3 px-4 font-semibold text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {state.sales.map((sale) => (
                <tr key={sale.id}>
                  <td className="py-3 px-4">
                    <div className="font-mono-num font-semibold text-slate-900 dark:text-slate-100">{sale.reference}</div>
                    <div className="text-[11px] text-slate-500">{formatDateTime(sale.createdAt)}</div>
                  </td>
                  <td className="py-3 px-4 text-slate-700 dark:text-slate-300">{getSiteName(sale.siteId)}</td>
                  <td className="py-3 px-4 text-slate-600 dark:text-slate-400">{sale.paymentMethod === 'CASH' ? 'Espèces' : 'Mobile Money'}</td>
                  <td className="py-3 px-4 text-right font-mono-num text-teal-700 dark:text-teal-300">
                    {sale.discountTotalFcfa > 0 ? `-${formatFcfa(sale.discountTotalFcfa)}` : '—'}
                  </td>
                  <td className="py-3 px-4 text-right font-mono-num font-bold text-slate-900 dark:text-slate-100">{formatFcfa(sale.netTotalFcfa)}</td>
                  <td className="py-3 px-4 text-right font-mono-num text-slate-700 dark:text-slate-300">{formatFcfa(sale.netTotalFcfa - sale.totalCogsFcfa)}</td>
                  <td className="py-3 px-4">
                    <StatusText tone={sale.status === 'COMPLETED' ? 'success' : 'danger'}>
                      {sale.status === 'COMPLETED' ? 'Validée' : 'Remboursée'}
                    </StatusText>
                  </td>
                  <td className="py-3 px-4 text-right whitespace-nowrap">
                    <Link
                      href={`/tickets/${sale.id}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-sky-700 dark:text-sky-400 font-semibold hover:underline"
                    >
                      Ticket
                    </Link>
                    <span className="text-slate-300 dark:text-slate-600 px-1.5">·</span>
                    {sale.status === 'COMPLETED' ? (
                      <button
                        onClick={() => setRefundId(sale.id)}
                        className="text-rose-700 dark:text-rose-400 font-semibold hover:underline inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Undo2 className="w-3.5 h-3.5" />
                        Retour
                      </button>
                    ) : (
                      <span className="text-slate-400">Restituée</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <Modal open={Boolean(refundId)} onClose={() => setRefundId(null)} title="Valider un retour / remboursement" description="Le stock et le quota promotionnel éventuel seront restaurés de manière atomique sans effacer la vente d’origine.">
        <form onSubmit={handleRefund} className="space-y-4">
          <Field label="Motif du retour client">
            <textarea required rows={3} value={refundReason} onChange={(e) => setRefundReason(e.target.value)} className="erp-input" placeholder="Ex : Produit retourné conforme dans l’heure." />
          </Field>
          <div className="grid grid-cols-2 sm:flex sm:justify-end gap-2 pt-1">
            <button type="button" onClick={() => setRefundId(null)} className="erp-btn-secondary">Annuler</button>
            <button type="submit" className="erp-btn-danger">Confirmer remboursement</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function OwnerReportsView() {
  const { state, getSiteName } = useErp();
  const shops = useMemo(() => state.sites.filter((s) => s.type === 'SHOP'), [state.sites]);

  const productMetrics = useMemo(() => {
    const completed = state.sales.filter((s) => s.status === 'COMPLETED');
    return state.products.map((prod) => {
      let soldQty = 0;
      let soldCartons = 0;
      let netRevenue = 0;
      let cogs = 0;
      let discount = 0;
      for (const s of completed) {
        for (const l of s.lines) {
          if (l.productId === prod.id) {
            // Séparation stricte des unités : une ligne CARTON compte des
            // cartons, jamais des pièces ou des grammes (et inversement).
            if (l.unit === 'CARTON') {
              soldCartons += l.qty;
            } else {
              soldQty += l.qty;
            }
            netRevenue += l.lineTotalFcfa;
            cogs += l.cogsFcfa;
            discount += l.lineDiscountTotalFcfa;
          }
        }
      }
      const totalStock = state.balances
        .filter((b) => b.productId === prod.id && b.packagingVariantId === null)
        .reduce((sum, b) => sum + b.availableQty, 0);
      const cartonStock = state.balances
        .filter((b) => b.productId === prod.id && b.packagingVariantId !== null)
        .reduce((sum, b) => sum + b.availableQty, 0);
      const sellThrough = computeSellThroughRate(soldQty, totalStock);
      const coverageDays = computeCoverageDays(totalStock, soldQty, 7);
      return {
        prod,
        soldQty,
        soldCartons,
        totalStock,
        cartonStock,
        netRevenue,
        grossMargin: netRevenue - cogs,
        discount,
        sellThrough,
        coverageDays,
      };
    });
  }, [state.products, state.sales, state.balances]);

  const shopPerformance = useMemo(() => {
    const completed = state.sales.filter((s) => s.status === 'COMPLETED');
    return shops.map((shop) => {
      const shopSales = completed.filter((s) => s.siteId === shop.id);
      const netRevenue = shopSales.reduce((s, x) => s + x.netTotalFcfa, 0);
      const cogs = shopSales.reduce((s, x) => s + x.totalCogsFcfa, 0);
      const grossMargin = netRevenue - cogs;
      const allocatedExpenses = state.expenses
        .filter((e) => e.status === 'VALIDATED')
        .reduce((sum, e) => {
          const hit = e.allocations.find((a) => a.siteId === shop.id);
          return sum + (hit ? hit.amountFcfa : 0);
        }, 0);
      const cashDiscrepancy = state.cashSessions
        .filter((cs) => cs.siteId === shop.id && cs.discrepancyFcfa !== null)
        .reduce((sum, cs) => sum + (cs.discrepancyFcfa ?? 0), 0);
      const stockouts = state.balances.filter((b) => b.siteId === shop.id && b.availableQty === 0).length;
      return {
        shop,
        salesCount: shopSales.length,
        netRevenue,
        grossMargin,
        allocatedExpenses,
        operatingResult: grossMargin - allocatedExpenses,
        cashDiscrepancy,
        stockouts,
      };
    });
  }, [shops, state.sales, state.expenses, state.cashSessions, state.balances]);

  const promoPerformance = useMemo(() => {
    const completedSaleIds = new Set(state.sales.filter((s) => s.status === 'COMPLETED').map((s) => s.id));
    return state.promotions.map((promo) => {
      const promoLines = state.sales
        .filter((s) => completedSaleIds.has(s.id))
        .flatMap((s) => s.lines)
        .filter((l) => l.promotionId === promo.id);
      const promoRevenue = promoLines.reduce((sum, l) => sum + l.lineTotalFcfa, 0);
      const promoDiscount = promoLines.reduce((sum, l) => sum + l.lineDiscountTotalFcfa, 0);
      const sitesLabel = promo.targetSiteIds.map((id) => getSiteName(id).split(' — ')[0]).join(', ');
      return {
        promo,
        sitesLabel,
        promoRevenue,
        promoDiscount,
        ordersLines: promoLines.length,
      };
    });
  }, [state.promotions, state.sales, getSiteName]);

  const categoryMetrics = useMemo(() => {
    return state.categories
      .map((cat) => {
        const prods = productMetrics.filter((m) => m.prod.categoryId === cat.id);
        const netRevenue = prods.reduce((s, m) => s + m.netRevenue, 0);
        const grossMargin = prods.reduce((s, m) => s + m.grossMargin, 0);
        return {
          cat,
          productsCount: prods.length,
          netRevenue,
          grossMargin,
        };
      })
      .sort((a, b) => b.netRevenue - a.netRevenue);
  }, [state.categories, productMetrics]);

  const byRevenue = [...productMetrics].sort((a, b) => b.netRevenue - a.netRevenue);
  const byPiece = [...productMetrics].filter((m) => m.prod.stockUnit === 'PIECE').sort((a, b) => b.soldQty - a.soldQty);
  const byKg = [...productMetrics].filter((m) => m.prod.stockUnit === 'KG').sort((a, b) => b.soldQty - a.soldQty);
  const byCartons = [...productMetrics].filter((m) => m.soldCartons > 0).sort((a, b) => b.soldCartons - a.soldCartons);
  const slowOrNoSale = productMetrics.filter(
    (m) => (m.soldQty === 0 && m.soldCartons === 0) || (m.soldQty > 0 && m.sellThrough < 15)
  );

  const totalRev = byRevenue.reduce((s, m) => s + m.netRevenue, 0);
  const totalMargin = byRevenue.reduce((s, m) => s + m.grossMargin, 0);
  const validatedExpensesList = state.expenses.filter((e) => e.status === 'VALIDATED');
  const directExp = validatedExpensesList.filter((e) => e.siteScope !== 'COMPANY').reduce((s, e) => s + e.amountFcfa, 0);
  const sharedExp = validatedExpensesList.filter((e) => e.siteScope === 'COMPANY').reduce((s, e) => s + e.amountFcfa, 0);
  const totalExp = directExp + sharedExp;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Analyses commerciales & KPI"
        description="Indicateurs calculés exclusivement à partir des ventes réelles et coûts de lots. Les classements en pièces, en kilogrammes et en cartons sont strictement séparés : aucune quantité n’est jamais mélangée entre unités."
        actions={
          <button
            onClick={() =>
              downloadCsv(
                `poissonneriepro-analyses-${new Date().toISOString().slice(0, 10)}.csv`,
                ['Produit', 'Unite', 'Stock total', 'Vendu (7j)', 'Cartons vendus', 'Stock cartons', 'CA net FCFA', 'Marge brute FCFA', 'Taux ecoulement %', 'Couverture (jours)'],
                byRevenue.map((m) => [
                  m.prod.name,
                  m.prod.stockUnit,
                  m.prod.stockUnit === 'KG' ? (m.totalStock / 1000).toFixed(2) : m.totalStock,
                  m.prod.stockUnit === 'KG' ? (m.soldQty / 1000).toFixed(2) : m.soldQty,
                  m.soldCartons,
                  m.cartonStock,
                  m.netRevenue,
                  m.grossMargin,
                  m.sellThrough.toFixed(1),
                  m.coverageDays === null ? 'N/A' : m.coverageDays.toFixed(1),
                ])
              )
            }
            className="erp-btn-secondary"
          >
            <Download className="w-4 h-4" />
            Export CSV analyses
          </button>
        }
      />

      {/* Financial summary */}
      <MotionGrid className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <KpiCard label="Chiffre d'affaires net" value={formatFcfa(totalRev)} sublabel="Hors transferts internes" tone="ocean" />
        <KpiCard label="Marge brute" value={formatFcfa(totalMargin)} sublabel={totalRev > 0 ? `${formatNumberFr((totalMargin / totalRev) * 100, 1)} % du CA net` : '—'} tone="teal" />
        <KpiCard
          label="Charges imputées"
          value={formatFcfa(totalExp)}
          sublabel={`Direct : ${formatFcfa(directExp)} · Commun : ${formatFcfa(sharedExp)}`}
          tone="amber"
        />
        <KpiCard label="Résultat opérationnel estimé" value={formatFcfa(totalMargin - totalExp)} sublabel="Marge brute − Charges affectées" />
      </MotionGrid>

      {/* Store Comparison */}
      <div className="erp-card overflow-hidden">
        <div className="px-5 py-4 border-b border-[var(--border-subtle)]">
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
            Performance par boutique (comparatif)
          </h2>
        </div>
        {/* Mobile store comparison cards */}
        <div className="md:hidden divide-y divide-[var(--border-subtle)]">
          {shopPerformance.map((sp) => (
            <div key={sp.shop.id} className="p-4 space-y-2.5 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-bold text-slate-900 dark:text-slate-100">{sp.shop.name}</div>
                  <div className="text-[11px] text-slate-500">{sp.salesCount} vente(s) · {sp.stockouts} rupture(s)</div>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-[10px] text-slate-500">Résultat opér.</div>
                  <div className={`font-mono-num text-sm font-bold ${sp.operatingResult >= 0 ? 'text-slate-900 dark:text-slate-100' : 'text-rose-700 dark:text-rose-400'}`}>
                    {formatFcfa(sp.operatingResult)}
                  </div>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-50 dark:bg-slate-900/50 border border-[var(--border-subtle)] p-2.5 font-mono-num">
                <div>
                  <div className="text-[10px] font-sans text-slate-500">CA net</div>
                  <div className="font-bold text-slate-900 dark:text-slate-100">{formatFcfa(sp.netRevenue)}</div>
                </div>
                <div className="text-right">
                  <div className="text-[10px] font-sans text-slate-500">Marge brute</div>
                  <div className="font-bold text-teal-700 dark:text-teal-300">{formatFcfa(sp.grossMargin)}</div>
                </div>
                <div>
                  <div className="text-[10px] font-sans text-slate-500">Charges</div>
                  <div className="font-semibold text-slate-700 dark:text-slate-300">{formatFcfa(sp.allocatedExpenses)}</div>
                </div>
                <div className="text-right">
                  <div className="text-[10px] font-sans text-slate-500">Écarts caisse</div>
                  <div className={`font-semibold ${sp.cashDiscrepancy !== 0 ? 'text-rose-700 dark:text-rose-400' : 'text-slate-500'}`}>
                    {formatFcfa(sp.cashDiscrepancy)}
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
        {/* Desktop table */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] bg-slate-50 dark:bg-slate-900/40 text-slate-500">
                <th className="py-3 px-4 font-semibold">Boutique</th>
                <th className="py-3 px-4 font-semibold text-right">Ventes</th>
                <th className="py-3 px-4 font-semibold text-right">CA net</th>
                <th className="py-3 px-4 font-semibold text-right">Marge brute</th>
                <th className="py-3 px-4 font-semibold text-right">Charges imputées</th>
                <th className="py-3 px-4 font-semibold text-right">Résultat opér.</th>
                <th className="py-3 px-4 font-semibold text-right">Écarts caisse</th>
                <th className="py-3 px-4 font-semibold text-right">Ruptures</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {shopPerformance.map((sp) => (
                <tr key={sp.shop.id}>
                  <td className="py-3 px-4 font-semibold text-slate-900 dark:text-slate-100">{sp.shop.name}</td>
                  <td className="py-3 px-4 text-right font-mono-num">{sp.salesCount}</td>
                  <td className="py-3 px-4 text-right font-mono-num font-bold">{formatFcfa(sp.netRevenue)}</td>
                  <td className="py-3 px-4 text-right font-mono-num text-teal-700 dark:text-teal-300">{formatFcfa(sp.grossMargin)}</td>
                  <td className="py-3 px-4 text-right font-mono-num text-slate-600 dark:text-slate-400">{formatFcfa(sp.allocatedExpenses)}</td>
                  <td className={`py-3 px-4 text-right font-mono-num font-bold ${sp.operatingResult >= 0 ? 'text-slate-900 dark:text-slate-100' : 'text-rose-700 dark:text-rose-400'}`}>
                    {formatFcfa(sp.operatingResult)}
                  </td>
                  <td className={`py-3 px-4 text-right font-mono-num ${sp.cashDiscrepancy !== 0 ? 'text-rose-700 dark:text-rose-400 font-semibold' : 'text-slate-500'}`}>
                    {formatFcfa(sp.cashDiscrepancy)}
                  </td>
                  <td className="py-3 px-4 text-right font-mono-num">
                    {sp.stockouts > 0 ? <StatusText tone="danger">{sp.stockouts}</StatusText> : <span className="text-slate-400">0</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Revenue Ranking */}
      <div className="erp-card overflow-hidden">
        <div className="px-5 py-4 border-b border-[var(--border-subtle)]">
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
            Performance financière, écoulement & couverture (par produit)
          </h2>
        </div>
        {/* Mobile product performance cards */}
        <div className="md:hidden divide-y divide-[var(--border-subtle)]">
          {byRevenue.map((m) => (
            <div key={m.prod.id} className="p-4 space-y-2.5 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-bold text-slate-900 dark:text-slate-100 truncate">{m.prod.name}</div>
                  <div className="text-[11px] text-slate-500">
                    Stock {formatQty(m.totalStock, m.prod.stockUnit)} · Vendu {formatQty(m.soldQty, m.prod.stockUnit)}
                    {m.soldCartons > 0 ? ` · Cartons vendus ${formatQty(m.soldCartons, 'CARTON')}` : ''}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-[10px] text-slate-500">CA net</div>
                  <div className="font-mono-num text-sm font-bold text-slate-900 dark:text-slate-100">{formatFcfa(m.netRevenue)}</div>
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2 rounded-xl bg-slate-50 dark:bg-slate-900/50 border border-[var(--border-subtle)] p-2.5 text-center font-mono-num">
                <div>
                  <div className="text-[10px] font-sans text-slate-500">Marge</div>
                  <div className="font-bold text-teal-700 dark:text-teal-300">{formatFcfa(m.grossMargin)}</div>
                </div>
                <div>
                  <div className="text-[10px] font-sans text-slate-500">Écoulement</div>
                  <div className="font-semibold text-slate-800 dark:text-slate-200">{formatNumberFr(m.sellThrough, 1)} %</div>
                </div>
                <div>
                  <div className="text-[10px] font-sans text-slate-500">Couverture</div>
                  <div className="font-semibold text-slate-800 dark:text-slate-200">
                    {m.coverageDays === null ? 'N/A' : `${formatNumberFr(m.coverageDays, 1)} j`}
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
        {/* Desktop table */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] bg-slate-50 dark:bg-slate-900/40 text-slate-500">
                <th className="py-3 px-4 font-semibold">Produit</th>
                <th className="py-3 px-4 font-semibold text-right">Stock total</th>
                <th className="py-3 px-4 font-semibold text-right">Vendu (7j)</th>
                <th className="py-3 px-4 font-semibold text-right">Cartons vendus</th>
                <th className="py-3 px-4 font-semibold text-right">Stock cartons</th>
                <th className="py-3 px-4 font-semibold text-right">CA net</th>
                <th className="py-3 px-4 font-semibold text-right">Marge brute</th>
                <th className="py-3 px-4 font-semibold text-right">Taux d'écoulement</th>
                <th className="py-3 px-4 font-semibold text-right">Couverture</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {byRevenue.map((m) => (
                <tr key={m.prod.id}>
                  <td className="py-3 px-4 font-semibold text-slate-900 dark:text-slate-100">{m.prod.name}</td>
                  <td className="py-3 px-4 text-right font-mono-num">{formatQty(m.totalStock, m.prod.stockUnit)}</td>
                  <td className="py-3 px-4 text-right font-mono-num">{formatQty(m.soldQty, m.prod.stockUnit)}</td>
                  <td className="py-3 px-4 text-right font-mono-num">{formatQty(m.soldCartons, 'CARTON')}</td>
                  <td className="py-3 px-4 text-right font-mono-num">{formatQty(m.cartonStock, 'CARTON')}</td>
                  <td className="py-3 px-4 text-right font-mono-num font-bold text-slate-900 dark:text-slate-100">{formatFcfa(m.netRevenue)}</td>
                  <td className="py-3 px-4 text-right font-mono-num text-teal-700 dark:text-teal-300">{formatFcfa(m.grossMargin)}</td>
                  <td className="py-3 px-4 text-right font-mono-num">{formatNumberFr(m.sellThrough, 1)} %</td>
                  <td className="py-3 px-4 text-right font-mono-num">
                    {m.coverageDays === null ? 'Non calculable' : `${formatNumberFr(m.coverageDays, 1)} j`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Promotions Performance */}
      <div className="erp-card overflow-hidden">
        <div className="px-5 py-4 border-b border-[var(--border-subtle)]">
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
            Performance des promotions
          </h2>
        </div>
        {promoPerformance.length === 0 ? (
          <div className="p-6 text-xs text-slate-500">Aucune campagne promotionnelle enregistrée.</div>
        ) : (
          <>
            {/* Mobile promo performance cards */}
            <div className="md:hidden divide-y divide-[var(--border-subtle)]">
              {promoPerformance.map((pp) => (
                <div key={pp.promo.id} className="p-4 space-y-2.5 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900 dark:text-slate-100 truncate">{pp.promo.name}</div>
                      <div className="text-[11px] text-slate-500 truncate">{pp.sitesLabel} · {pp.ordersLines} ligne(s)</div>
                    </div>
                    <StatusText tone={pp.promo.status === 'ACTIVE' ? 'success' : pp.promo.status === 'EXHAUSTED' ? 'warning' : 'neutral'}>
                      {pp.promo.status === 'ACTIVE' ? 'Active' : pp.promo.status === 'EXHAUSTED' ? 'Épuisée' : 'Terminée'}
                    </StatusText>
                  </div>
                  <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-50 dark:bg-slate-900/50 border border-[var(--border-subtle)] p-2.5 font-mono-num">
                    <div>
                      <div className="text-[10px] font-sans text-slate-500">CA promo net</div>
                      <div className="font-bold text-slate-900 dark:text-slate-100">{formatFcfa(pp.promoRevenue)}</div>
                    </div>
                    <div className="text-right">
                      <div className="text-[10px] font-sans text-slate-500">Remises accordées</div>
                      <div className="font-bold text-teal-700 dark:text-teal-300">-{formatFcfa(pp.promoDiscount)}</div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
            {/* Desktop table */}
            <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] bg-slate-50 dark:bg-slate-900/40 text-slate-500">
                  <th className="py-3 px-4 font-semibold">Campagne</th>
                  <th className="py-3 px-4 font-semibold">Boutiques</th>
                  <th className="py-3 px-4 font-semibold text-right">Lignes vendues</th>
                  <th className="py-3 px-4 font-semibold text-right">CA promo net</th>
                  <th className="py-3 px-4 font-semibold text-right">Remises accordées</th>
                  <th className="py-3 px-4 font-semibold">Statut</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {promoPerformance.map((pp) => (
                  <tr key={pp.promo.id}>
                    <td className="py-3 px-4 font-semibold text-slate-900 dark:text-slate-100">{pp.promo.name}</td>
                    <td className="py-3 px-4 text-slate-600 dark:text-slate-400">{pp.sitesLabel}</td>
                    <td className="py-3 px-4 text-right font-mono-num">{pp.ordersLines}</td>
                    <td className="py-3 px-4 text-right font-mono-num font-bold">{formatFcfa(pp.promoRevenue)}</td>
                    <td className="py-3 px-4 text-right font-mono-num text-teal-700 dark:text-teal-300">
                      -{formatFcfa(pp.promoDiscount)}
                    </td>
                    <td className="py-3 px-4">
                      <StatusText tone={pp.promo.status === 'ACTIVE' ? 'success' : pp.promo.status === 'EXHAUSTED' ? 'warning' : 'neutral'}>
                        {pp.promo.status === 'ACTIVE' ? 'Active' : pp.promo.status === 'EXHAUSTED' ? 'Épuisée' : 'Terminée'}
                      </StatusText>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </>
        )}
      </div>

      {/* Separated rankings by unit */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
        <div className="erp-card p-5 space-y-3">
          <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
            Top vendus à la pièce (PIECE)
          </h3>
          {byPiece.map((m, idx) => (
            <div key={m.prod.id} className="flex items-center justify-between text-xs py-2 border-b border-[var(--border-subtle)] last:border-0">
              <span className="font-semibold text-slate-800 dark:text-slate-200">{idx + 1}. {m.prod.name}</span>
              <span className="font-mono-num font-bold">{formatQty(m.soldQty, 'PIECE')}</span>
            </div>
          ))}
        </div>
        <div className="erp-card p-5 space-y-3">
          <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
            Top vendus au poids réel (KG)
          </h3>
          {byKg.map((m, idx) => (
            <div key={m.prod.id} className="flex items-center justify-between text-xs py-2 border-b border-[var(--border-subtle)] last:border-0">
              <span className="font-semibold text-slate-800 dark:text-slate-200">{idx + 1}. {m.prod.name}</span>
              <span className="font-mono-num font-bold">{formatQty(m.soldQty, 'KG')}</span>
            </div>
          ))}
        </div>
        <div className="erp-card p-5 space-y-3">
          <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
            Top vendus en cartons
          </h3>
          {byCartons.length === 0 ? (
            <p className="text-xs text-slate-500">Aucune vente en cartons pour le moment.</p>
          ) : (
            byCartons.map((m, idx) => (
              <div key={m.prod.id} className="flex items-center justify-between text-xs py-2 border-b border-[var(--border-subtle)] last:border-0">
                <span className="font-semibold text-slate-800 dark:text-slate-200">{idx + 1}. {m.prod.name}</span>
                <span className="font-mono-num font-bold">{formatQty(m.soldCartons, 'CARTON')}</span>
              </div>
            ))
          )}
        </div>
        <div className="erp-card p-5 space-y-3">
          <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
            Faible rotation / sans vente
          </h3>
          {slowOrNoSale.length === 0 ? (
            <p className="text-xs text-slate-500">Tous les produits ont une rotation supérieure à 15 %.</p>
          ) : (
            slowOrNoSale.map((m) => (
              <div key={m.prod.id} className="flex items-center justify-between text-xs py-2 border-b border-[var(--border-subtle)] last:border-0 gap-2">
                <span className="font-semibold text-slate-800 dark:text-slate-200 truncate">{m.prod.name}</span>
                <StatusText tone={m.soldQty === 0 && m.soldCartons === 0 ? 'warning' : 'neutral'}>
                  {m.soldQty === 0 && m.soldCartons === 0 ? 'Sans vente' : m.soldQty === 0 ? `${formatQty(m.soldCartons, 'CARTON')}` : `${formatNumberFr(m.sellThrough, 1)} %`}
                </StatusText>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Category Ranking & Direct vs Shared Expense Split (MAJ.md 11.5 & 12.3) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-5">
        <div className="erp-card p-5 space-y-3">
          <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
            Top catégories (par chiffre d’affaires net)
          </h3>
          {categoryMetrics.length === 0 ? (
            <p className="text-xs text-slate-500">Aucune catégorie enregistrée.</p>
          ) : (
            <div className="divide-y divide-[var(--border-subtle)]">
              {categoryMetrics.map((cm, idx) => {
                const share = totalRev > 0 ? (cm.netRevenue / totalRev) * 100 : 0;
                return (
                  <div key={cm.cat.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900 dark:text-slate-100 truncate">
                        {idx + 1}. {cm.cat.name}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {cm.productsCount} produit(s) · Marge : {formatFcfa(cm.grossMargin)}
                      </div>
                    </div>
                    <div className="text-right shrink-0 font-mono-num">
                      <div className="font-bold text-slate-900 dark:text-slate-100">{formatFcfa(cm.netRevenue)}</div>
                      <div className="text-[11px] text-sky-700 dark:text-sky-300 font-semibold">
                        {formatNumberFr(share, 1)} %
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="erp-card p-5 space-y-3">
          <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
            Ventilation charges directes vs communes
          </h3>
          <div className="grid grid-cols-2 gap-3 text-xs">
            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900/50 border border-[var(--border-subtle)]">
              <div className="text-slate-500">Charges directes</div>
              <div className="font-mono-num text-base font-extrabold text-slate-900 dark:text-slate-100 mt-1">
                {formatFcfa(directExp)}
              </div>
              <div className="text-[10px] text-slate-500 mt-0.5">
                {totalExp > 0 ? `${formatNumberFr((directExp / totalExp) * 100, 1)} % du total` : '—'}
              </div>
            </div>
            <div className="p-3.5 rounded-xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200/70 dark:border-amber-800/40">
              <div className="text-amber-800 dark:text-amber-300">Charges communes</div>
              <div className="font-mono-num text-base font-extrabold text-amber-900 dark:text-amber-200 mt-1">
                {formatFcfa(sharedExp)}
              </div>
              <div className="text-[10px] text-amber-700 dark:text-amber-400 mt-0.5">
                {totalExp > 0 ? `${formatNumberFr((sharedExp / totalExp) * 100, 1)} % du total` : '—'}
              </div>
            </div>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
            Les charges communes sont réparties selon la clé choisie explicitement (partage égal, prorata du CA ou clé personnalisée). Les transferts internes ne sont jamais comptés en charges.
          </p>
        </div>
      </div>
    </div>
  );
}

export function OwnerUsersView() {
  const { state, getSiteName, createUser, toggleUserActive } = useErp();
  const [open, setOpen] = useState(false);

  // Cohérence métier rôle ↔ établissement (revérifiée côté serveur) : le
  // sélecteur ne propose que les établissements compatibles avec le rôle.
  const firstSiteForRole = (role: Role) => {
    const requiredType = role === 'CENTRAL_MANAGER' ? 'CENTRAL_WAREHOUSE' : 'SHOP';
    return state.sites.find((s) => s.type === requiredType)?.id ?? '';
  };

  const [form, setForm] = useState({
    name: '',
    email: '',
    role: 'SELLER' as Role,
    assignedSiteId: firstSiteForRole('SELLER'),
  });

  const handleRoleChange = (role: Role) => {
    setForm((f) => ({
      ...f,
      role,
      assignedSiteId: role === 'OWNER' ? '' : firstSiteForRole(role),
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const result = await createUser({
      name: form.name,
      email: form.email,
      role: form.role,
      assignedSiteId: form.role === 'OWNER' ? null : form.assignedSiteId,
    });
    if (result.ok) {
      setOpen(false);
      setForm({ name: '', email: '', role: 'SELLER', assignedSiteId: firstSiteForRole('SELLER') });
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Utilisateurs & permissions"
        description="Trois rôles stricts uniquement : Propriétaire, Responsable central et Vendeur rattaché à une boutique unique."
        actions={
          <button onClick={() => setOpen(true)} className="erp-btn-primary">
            <UserPlus className="w-4 h-4" />
            Ajouter un compte
          </button>
        }
      />

      <div className="erp-card overflow-hidden">
        {/* Mobile user cards */}
        <div className="md:hidden divide-y divide-[var(--border-subtle)]">
          {state.users.map((u) => (
            <div key={u.id} className="p-4 space-y-2.5 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-bold text-slate-900 dark:text-slate-100 truncate">{u.name}</div>
                  <div className="text-[11px] text-slate-500 truncate">{u.email}</div>
                </div>
                <StatusText tone={u.isActive ? 'success' : 'danger'}>{u.isActive ? 'Actif' : 'Désactivé'}</StatusText>
              </div>
              <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-400">
                <span className="font-semibold">{formatRoleLabel(u.role)}</span>
                <span>{u.assignedSiteId ? getSiteName(u.assignedSiteId) : 'Tous établissements'}</span>
              </div>
              {u.role !== 'OWNER' && (
                <button onClick={() => toggleUserActive(u.id)} className="erp-btn-secondary w-full !py-2 !text-xs">
                  {u.isActive ? 'Désactiver le compte' : 'Réactiver le compte'}
                </button>
              )}
            </div>
          ))}
        </div>
        {/* Desktop table */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] bg-slate-50 dark:bg-slate-900/40 text-slate-500">
                <th className="py-3 px-4 font-semibold">Utilisateur</th>
                <th className="py-3 px-4 font-semibold">Rôle</th>
                <th className="py-3 px-4 font-semibold">Périmètre</th>
                <th className="py-3 px-4 font-semibold">Statut</th>
                <th className="py-3 px-4 font-semibold text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {state.users.map((u) => (
                <tr key={u.id}>
                  <td className="py-3 px-4">
                    <div className="font-semibold text-slate-900 dark:text-slate-100">{u.name}</div>
                    <div className="text-[11px] text-slate-500">{u.email}</div>
                  </td>
                  <td className="py-3 px-4 font-medium text-slate-700 dark:text-slate-300">{formatRoleLabel(u.role)}</td>
                  <td className="py-3 px-4 text-slate-600 dark:text-slate-400">
                    {u.assignedSiteId ? getSiteName(u.assignedSiteId) : 'Tous établissements'}
                  </td>
                  <td className="py-3 px-4">
                    <StatusText tone={u.isActive ? 'success' : 'danger'}>{u.isActive ? 'Actif' : 'Désactivé'}</StatusText>
                  </td>
                  <td className="py-3 px-4 text-right">
                    {u.role !== 'OWNER' ? (
                      <button onClick={() => toggleUserActive(u.id)} className="text-sky-700 dark:text-sky-400 font-semibold hover:underline cursor-pointer">
                        {u.isActive ? 'Désactiver' : 'Réactiver'}
                      </button>
                    ) : (
                      <span className="text-slate-400">Admin principal</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Audit Logs */}
      <div className="erp-card overflow-hidden">
        <div className="px-5 py-4 border-b border-[var(--border-subtle)] flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-sky-700 dark:text-sky-400" />
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">Journal d'audit</h2>
        </div>
        {/* Mobile audit logs */}
        <div className="md:hidden divide-y divide-[var(--border-subtle)]">
          {state.auditLogs.slice(0, 30).map((log) => (
            <div key={log.id} className="p-4 space-y-1 text-xs">
              <div className="flex items-start justify-between gap-2">
                <span className="font-bold text-slate-900 dark:text-slate-100">{log.actorName}</span>
                <span className="text-[10px] text-slate-500 shrink-0">{formatDateTime(log.createdAt)}</span>
              </div>
              <div className="font-mono-num text-[11px] text-sky-700 dark:text-sky-300 break-all">{log.action}</div>
              <div className="text-[11px] text-slate-600 dark:text-slate-400">{log.summary}</div>
            </div>
          ))}
        </div>
        {/* Desktop table */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] bg-slate-50 dark:bg-slate-900/40 text-slate-500">
                <th className="py-2.5 px-4 font-semibold">Date</th>
                <th className="py-2.5 px-4 font-semibold">Acteur</th>
                <th className="py-2.5 px-4 font-semibold">Action</th>
                <th className="py-2.5 px-4 font-semibold">Détail</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {state.auditLogs.slice(0, 30).map((log) => (
                <tr key={log.id}>
                  <td className="py-2.5 px-4 text-slate-500 whitespace-nowrap">{formatDateTime(log.createdAt)}</td>
                  <td className="py-2.5 px-4 font-semibold text-slate-800 dark:text-slate-200">{log.actorName}</td>
                  <td className="py-2.5 px-4 font-mono-num text-[11px] text-sky-700 dark:text-sky-300">{log.action}</td>
                  <td className="py-2.5 px-4 text-slate-600 dark:text-slate-400">{log.summary}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <Modal open={open} onClose={() => setOpen(false)} title="Créer un compte utilisateur">
        <form onSubmit={handleSubmit} className="space-y-4">
          <Field label="Nom complet">
            <input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="erp-input" />
          </Field>
          <Field label="Adresse email">
            <input type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="erp-input" />
          </Field>
          <Field label="Rôle">
            <select value={form.role} onChange={(e) => handleRoleChange(e.target.value as Role)} className="erp-input">
              <option value="SELLER">Vendeur (boutique unique)</option>
              <option value="CENTRAL_MANAGER">Responsable entrepôt central</option>
            </select>
          </Field>
          {form.role !== 'OWNER' && (
            <Field
              label={form.role === 'CENTRAL_MANAGER' ? 'Entrepôt central de rattachement' : 'Boutique rattachée'}
              hint="Obligatoire : le serveur refuse tout rattachement incohérent avec le rôle."
            >
              <select required value={form.assignedSiteId} onChange={(e) => setForm({ ...form, assignedSiteId: e.target.value })} className="erp-input">
                {state.sites
                  .filter((s) => s.type === (form.role === 'CENTRAL_MANAGER' ? 'CENTRAL_WAREHOUSE' : 'SHOP'))
                  .map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
              </select>
              {state.sites.filter((s) => s.type === (form.role === 'CENTRAL_MANAGER' ? 'CENTRAL_WAREHOUSE' : 'SHOP')).length === 0 && (
                <p className="text-xs text-amber-600 dark:text-amber-400">
                  Aucun établissement de ce type pour le moment : créez-le d’abord dans l’écran Établissements.
                </p>
              )}
            </Field>
          )}
          <div className="grid grid-cols-2 sm:flex sm:justify-end gap-2 pt-1">
            <button type="button" onClick={() => setOpen(false)} className="erp-btn-secondary">Annuler</button>
            <button type="submit" className="erp-btn-primary">Créer le compte</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function OwnerSettingsView() {
  const { state, updateOrganizationSettings } = useErp();
  const org = state.organization;
  const [fiscal, setFiscal] = useState({
    legalName: org.legalName,
    taxId: org.taxId,
    tradeRegister: org.tradeRegister,
    phone: org.phone,
    address: org.address,
    vatRatePercent: String(org.vatRatePercent),
    receiptFooter: org.receiptFooter,
  });
  const [fiscalSaving, setFiscalSaving] = useState(false);

  // Les mentions enregistrées ailleurs (autre onglet) rafraîchissent le formulaire.
  React.useEffect(() => {
    setFiscal({
      legalName: org.legalName,
      taxId: org.taxId,
      tradeRegister: org.tradeRegister,
      phone: org.phone,
      address: org.address,
      vatRatePercent: String(org.vatRatePercent),
      receiptFooter: org.receiptFooter,
    });
  }, [org.legalName, org.taxId, org.tradeRegister, org.phone, org.address, org.vatRatePercent, org.receiptFooter]);

  const handleFiscalSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setFiscalSaving(true);
    await updateOrganizationSettings({
      legalName: fiscal.legalName,
      taxId: fiscal.taxId,
      tradeRegister: fiscal.tradeRegister,
      phone: fiscal.phone,
      address: fiscal.address,
      vatRatePercent: Number(fiscal.vatRatePercent || 0),
      receiptFooter: fiscal.receiptFooter,
    });
    setFiscalSaving(false);
  };

  const [exporting, setExporting] = useState<string | null>(null);
  const [exportInfo, setExportInfo] = useState<{ tone: 'ok' | 'error'; message: string } | null>(null);

  /**
   * Export serveur paginé : la base est interrogée par lots bornés, la
   * mémoire du navigateur ne reçoit que les pages nécessaires.
   */
  const exportDataset = async (dataset: 'sales' | 'expenses' | 'stock' | 'audit', label: string) => {
    setExporting(dataset);
    setExportInfo(null);
    const result = await downloadDatasetCsv(dataset, (loaded, total) => {
      setExportInfo({ tone: 'ok', message: `${label} : ${loaded} / ${total} lignes…` });
    });
    setExporting(null);
    setExportInfo(
      result.ok
        ? { tone: 'ok', message: `${label} : ${result.rows ?? 0} lignes exportées.` }
        : { tone: 'error', message: result.error ?? 'Export impossible.' }
    );
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Paramètres & gouvernance des données"
        description="Configuration de l’organisation, source de vérité PostgreSQL (Supabase) et exports d’exploitation contrôlés."
      />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="erp-card p-5 space-y-3">
          <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">Organisation</h2>
          <div className="space-y-2 text-sm">
            <div className="flex justify-between py-2 border-b border-[var(--border-subtle)]">
              <span className="text-slate-500">Entreprise</span>
              <span className="font-semibold">{state.organization.name}</span>
            </div>
            <div className="flex justify-between py-2 border-b border-[var(--border-subtle)]">
              <span className="text-slate-500">Localisation</span>
              <span className="font-semibold">{state.organization.city}, {state.organization.country}</span>
            </div>
            <div className="flex justify-between py-2 border-b border-[var(--border-subtle)]">
              <span className="text-slate-500">Devise</span>
              <span className="font-mono-num font-semibold">{state.organization.currency} (XOF)</span>
            </div>
            <div className="flex justify-between py-2 border-b border-[var(--border-subtle)]">
              <span className="text-slate-500">Unités autorisées</span>
              <span className="font-semibold">PIECE · KG (sans découpe)</span>
            </div>
            <div className="flex justify-between py-2">
              <span className="text-slate-500">Établissements</span>
              <span className="font-semibold">{state.sites.length}</span>
            </div>
          </div>
        </div>

        <div className="erp-card p-5 space-y-3">
          <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">Source de vérité & sauvegardes</h2>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            Les données opérationnelles vivent exclusivement dans PostgreSQL (Supabase). Les sauvegardes
            sont gérées par la base : instantanés et restauration à un instant précis (PITR) côté Supabase, et
            <span className="font-semibold"> pg_dump</span> planifié. Aucun fichier JSON local n’est une source
            opérationnelle.
          </p>
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-muted)] p-3 font-mono-num text-[11px] leading-relaxed text-slate-600 dark:text-slate-300">
            npm run db:migrate<br />
            pg_dump "$DATABASE_URL_UNPOOLED" &gt; backup.sql<br />
            psql "$DATABASE_URL_UNPOOLED" &lt; backup.sql
          </div>
          <div className="grid grid-cols-1 sm:flex sm:flex-wrap gap-2.5 sm:gap-3 pt-1">
            {(
              [
                ['sales', 'Ventes'],
                ['expenses', 'Charges'],
                ['stock', 'Stocks'],
                ['audit', 'Journal d’audit'],
              ] as const
            ).map(([dataset, label]) => (
              <button
                key={dataset}
                onClick={() => exportDataset(dataset, label)}
                disabled={exporting !== null}
                className="erp-btn-secondary disabled:opacity-60"
              >
                <Download className="w-4 h-4" />
                {exporting === dataset ? 'Export…' : `${label} (CSV)`}
              </button>
            ))}
          </div>
          <p className="text-[11px] text-slate-500">
            Export serveur paginé (500 lignes par page) : les volumes importants ne dépendent plus de la taille de
            l’instantané chargé.
          </p>
          {exportInfo && (
            <p
              className={
                exportInfo.tone === 'ok'
                  ? 'text-[11px] font-semibold text-teal-700 dark:text-teal-300'
                  : 'text-[11px] font-semibold text-rose-700 dark:text-rose-300'
              }
            >
              {exportInfo.message}
            </p>
          )}
        </div>
      </div>

      <div className="erp-card p-5 space-y-4">
        <div className="space-y-1">
          <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">Mentions fiscales des documents</h2>
          <p className="text-xs text-slate-500">
            Ces mentions sont imprimées sur chaque ticket et chaque facture simplifiée. Sans NCC renseigné, le
            document porte la mention « Document non fiscal ».
          </p>
        </div>
        <form onSubmit={handleFiscalSubmit} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field label="Raison sociale">
            <input
              value={fiscal.legalName}
              onChange={(e) => setFiscal({ ...fiscal, legalName: e.target.value })}
              className="erp-input"
              placeholder="PoissonneriePro CI SARL"
            />
          </Field>
          <Field label="NCC (compte contribuable)">
            <input
              value={fiscal.taxId}
              onChange={(e) => setFiscal({ ...fiscal, taxId: e.target.value.toUpperCase() })}
              className="erp-input font-mono-num"
              placeholder="1959311M"
            />
          </Field>
          <Field label="RCCM">
            <input
              value={fiscal.tradeRegister}
              onChange={(e) => setFiscal({ ...fiscal, tradeRegister: e.target.value.toUpperCase() })}
              className="erp-input font-mono-num"
              placeholder="CI-ABJ-2021-B-04217"
            />
          </Field>
          <Field label="Téléphone">
            <input
              value={fiscal.phone}
              onChange={(e) => setFiscal({ ...fiscal, phone: e.target.value })}
              className="erp-input font-mono-num"
              placeholder="+225 27 21 76 45 90"
            />
          </Field>
          <Field label="Adresse">
            <input
              value={fiscal.address}
              onChange={(e) => setFiscal({ ...fiscal, address: e.target.value })}
              className="erp-input"
              placeholder="Zone industrielle de Yopougon, Abidjan"
            />
          </Field>
          <Field label="TVA incluse dans les prix (%)">
            <input
              type="number"
              min={0}
              max={30}
              value={fiscal.vatRatePercent}
              onChange={(e) => setFiscal({ ...fiscal, vatRatePercent: e.target.value })}
              className="erp-input font-mono-num"
            />
          </Field>
          <div className="sm:col-span-2">
            <Field label="Mention de pied de ticket">
              <input
                value={fiscal.receiptFooter}
                onChange={(e) => setFiscal({ ...fiscal, receiptFooter: e.target.value })}
                className="erp-input"
                placeholder="Merci de votre visite — conservez ce ticket pour tout échange."
              />
            </Field>
          </div>
          <div className="sm:col-span-2 flex justify-end">
            <button type="submit" disabled={fiscalSaving} className="erp-btn-primary disabled:opacity-60">
              <ShieldCheck className="w-4 h-4" />
              {fiscalSaving ? 'Enregistrement…' : 'Enregistrer les mentions'}
            </button>
          </div>
        </form>
      </div>

      <div className="erp-card p-5 space-y-3">
        <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">Sécurité & sessions</h2>
        <ul className="text-xs text-slate-600 dark:text-slate-400 space-y-1.5 list-disc pl-5">
          <li>Sessions serveur opaques, cookie httpOnly, expiration 12 h, révocation immédiate à la désactivation d’un compte.</li>
          <li>Mots de passe hachés (bcrypt, coût 12) ; aucun mot de passe en clair n’est stocké ni journalisé.</li>
          <li>Chaque mutation est autorisée côté serveur (rôle, établissement, permission) puis journalisée.</li>
          <li>Les pièces jointes et exports sont réservés aux rôles autorisés (propriétaire pour les charges).</li>
        </ul>
      </div>
    </div>
  );
}
