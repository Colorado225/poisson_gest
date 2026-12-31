import React, { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { Bell, CheckCheck, Send } from 'lucide-react';
import { useErp } from '../../lib/erp/store';
import { formatDateTime, SPRING_SNAPPY, STAGGER_CONTAINER } from '../../lib/erp/format';
import { EmptyState, Field, MotionCard, MotionGrid, PageHeader } from '../../components/ui/Primitives';

function getScopeLabel(scope: string, sites: { code: string; name: string }[]): string {
  switch (scope) {
    case 'ALL':
      return 'Tous';
    case 'OWNER':
      return 'Direction (propriétaire)';
    case 'CENTRAL':
      return 'Entrepôt central';
    default: {
      // Phase 8 (R10) : le scope d'une boutique est son code fonctionnel réel.
      const site = sites.find((s) => s.code === scope);
      return site ? site.name : scope;
    }
  }
}

export function MessagesView() {
  const { state, currentUser, getUserName, sendMessage, markMessageRead } = useErp();
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [filterMode, setFilterMode] = useState<'ALL' | 'UNREAD'>('ALL');

  const mySite = state.sites.find((s) => s.id === currentUser?.assignedSiteId);

  const recipientOptions = useMemo(() => {
    if (!currentUser) return [];
    // Phase 8 (R10) : options boutiques dérivées des établissements réels
    // (leur scope est leur code fonctionnel), plus de SHOP_A/SHOP_B en dur.
    const shopOptions = state.sites
      .filter((site) => site.type === 'SHOP')
      .map((site) => ({ value: site.code, label: site.name }));
    if (currentUser.role === 'OWNER') {
      return [
        { value: 'ALL', label: 'Annonce globale (tous)' },
        { value: 'CENTRAL', label: 'Entrepôt central' },
        ...shopOptions,
      ];
    }
    if (currentUser.role === 'CENTRAL_MANAGER') {
      return [
        { value: 'ALL', label: 'Annonce globale (tous)' },
        { value: 'OWNER', label: 'Direction (propriétaire)' },
        ...shopOptions,
      ];
    }
    const opts = [
      { value: 'CENTRAL', label: 'Entrepôt central' },
      { value: 'OWNER', label: 'Direction (propriétaire)' },
    ];
    if (mySite && mySite.type === 'SHOP') {
      opts.push({ value: mySite.code, label: `Ma boutique (${mySite.name})` });
    }
    return opts;
  }, [currentUser, state.sites, mySite]);

  const [recipientScope, setRecipientScope] = useState(() =>
    currentUser?.role === 'SELLER' ? 'CENTRAL' : 'ALL'
  );

  if (!currentUser) return null;

  const activeScope = recipientOptions.some((o) => o.value === recipientScope)
    ? recipientScope
    : recipientOptions[0]?.value ?? 'CENTRAL';

  const visibleMessages = state.messages.filter((m) => {
    if (currentUser.role === 'OWNER') return true;
    if (m.senderId === currentUser.id) return true;
    if (m.recipientScope === 'ALL') return true;
    if (currentUser.role === 'CENTRAL_MANAGER' && m.recipientScope === 'CENTRAL') return true;
    if (mySite && m.recipientScope === mySite.code) return true;
    return false;
  });

  const unreadCount = visibleMessages.filter((m) => !m.readByUserIds.includes(currentUser.id)).length;
  const displayedMessages =
    filterMode === 'UNREAD'
      ? visibleMessages.filter((m) => !m.readByUserIds.includes(currentUser.id))
      : visibleMessages;

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (await sendMessage({ recipientScope: activeScope, subject, body })) {
      setSubject('');
      setBody('');
    }
  };

  return (
    <div className="space-y-5 sm:space-y-6">
      <PageHeader
        title="Messagerie interne"
        description="Un message n’est jamais une autorisation métier. Seul le workflow de réapprovisionnement autorise un mouvement de stock."
        actions={
          <div className="erp-segment">
            {[
              { key: 'ALL', label: `Tous (${visibleMessages.length})` },
              { key: 'UNREAD', label: `Non lus (${unreadCount})` },
            ].map((t) => {
              const active = filterMode === t.key;
              return (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setFilterMode(t.key as 'ALL' | 'UNREAD')}
                  className={`relative px-3.5 min-h-[38px] rounded-xl text-xs font-bold transition-colors cursor-pointer ${
                    active ? 'text-white' : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="msg-filter-pill"
                      transition={SPRING_SNAPPY}
                      className="absolute inset-0 rounded-xl bg-gradient-to-r from-sky-700 to-sky-600 shadow-md"
                    />
                  )}
                  <span className="relative z-10">{t.label}</span>
                </button>
              );
            })}
          </div>
        }
      />

      <motion.div {...STAGGER_CONTAINER} className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <MotionCard className="p-4 sm:p-5 lg:col-span-4 self-start">
          <form onSubmit={handleSend} className="space-y-4">
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-50">Nouveau message</h2>
            <Field label="Destinataire">
              <select value={activeScope} onChange={(e) => setRecipientScope(e.target.value)} className="erp-input">
                {recipientOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Objet">
              <input required value={subject} onChange={(e) => setSubject(e.target.value)} className="erp-input" />
            </Field>
            <Field label="Message">
              <textarea required rows={4} value={body} onChange={(e) => setBody(e.target.value)} className="erp-input" />
            </Field>
            <button type="submit" className="erp-btn-primary w-full">
              <Send className="w-4 h-4" />
              Envoyer
            </button>
          </form>
        </MotionCard>

        <div className="lg:col-span-8 space-y-3">
          {displayedMessages.length === 0 ? (
            <EmptyState
              title={filterMode === 'UNREAD' ? 'Aucun message non lu' : 'Aucun message'}
              description={
                filterMode === 'UNREAD'
                  ? 'Tous les messages visibles ont déjà été consultés.'
                  : 'Les échanges et annonces de la direction s’afficheront ici.'
              }
            />
          ) : (
            <MotionGrid className="space-y-3">
              {displayedMessages.map((msg) => {
                const unread = !msg.readByUserIds.includes(currentUser.id);
                return (
                  <MotionCard
                    key={msg.id}
                    interactive
                    onClick={() => markMessageRead(msg.id)}
                    className={`p-4 sm:p-5 ${unread ? 'ring-2 ring-sky-500/45' : ''}`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        <span className="font-bold text-slate-900 dark:text-slate-100">
                          {getUserName(msg.senderId)}
                        </span>
                        <span className="mx-1.5">·</span>
                        <span>{getScopeLabel(msg.recipientScope, state.sites)}</span>
                        <span className="mx-1.5">·</span>
                        <span>{formatDateTime(msg.createdAt)}</span>
                      </div>
                      {unread && (
                        <span className="text-[11px] font-bold text-sky-700 dark:text-sky-300 shrink-0">
                          Nouveau
                        </span>
                      )}
                    </div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-slate-50 mt-1.5">
                      {msg.subject}
                    </h3>
                    <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 leading-relaxed">
                      {msg.body}
                    </p>
                  </MotionCard>
                );
              })}
            </MotionGrid>
          )}
        </div>
      </motion.div>
    </div>
  );
}

export function NotificationsView() {
  const { state, currentUser, getSiteName, markNotificationRead, markAllNotificationsRead } = useErp();
  const [filterMode, setFilterMode] = useState<'ALL' | 'UNREAD'>('ALL');
  if (!currentUser) return null;

  const visible = state.notifications.filter((n) => {
    if (!n.targetRoles.includes(currentUser.role)) return false;
    if (currentUser.role === 'SELLER' && n.targetSiteId && n.targetSiteId !== currentUser.assignedSiteId) {
      return false;
    }
    return true;
  });

  const unreadCount = visible.filter((n) => !n.readByUserIds.includes(currentUser.id)).length;
  const displayed =
    filterMode === 'UNREAD'
      ? visible.filter((n) => !n.readByUserIds.includes(currentUser.id))
      : visible;

  return (
    <div className="space-y-5 sm:space-y-6">
      <PageHeader
        title="Notifications automatiques"
        description="Alertes déclenchées exclusivement par des événements métier réels enregistrés dans le système."
        actions={
          <>
            <div className="erp-segment">
              {[
                { key: 'ALL', label: `Toutes (${visible.length})` },
                { key: 'UNREAD', label: `Non lues (${unreadCount})` },
              ].map((t) => {
                const active = filterMode === t.key;
                return (
                  <button
                    key={t.key}
                    type="button"
                    onClick={() => setFilterMode(t.key as 'ALL' | 'UNREAD')}
                    className={`relative px-3.5 min-h-[38px] rounded-xl text-xs font-bold transition-colors cursor-pointer ${
                      active ? 'text-white' : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="notif-filter-pill"
                        transition={SPRING_SNAPPY}
                        className="absolute inset-0 rounded-xl bg-gradient-to-r from-sky-700 to-sky-600 shadow-md"
                      />
                    )}
                    <span className="relative z-10">{t.label}</span>
                  </button>
                );
              })}
            </div>
            <button onClick={markAllNotificationsRead} disabled={unreadCount === 0} className="erp-btn-secondary">
              <CheckCheck className="w-4 h-4" />
              Tout lire
            </button>
          </>
        }
      />

      {displayed.length === 0 ? (
        <EmptyState
          title={filterMode === 'UNREAD' ? 'Aucune notification non lue' : 'Aucune notification'}
          description="Vous êtes à jour."
        />
      ) : (
        <MotionGrid className="space-y-3">
          {displayed.map((n) => {
            const unread = !n.readByUserIds.includes(currentUser.id);
            return (
              <MotionCard
                key={n.id}
                interactive
                onClick={() => markNotificationRead(n.id)}
                className={`p-4 flex items-start gap-3.5 ${unread ? 'ring-2 ring-sky-500/45' : ''}`}
              >
                <div className="w-10 h-10 rounded-xl bg-sky-100/90 dark:bg-sky-950/70 border border-sky-300/60 dark:border-sky-700/40 text-sky-700 dark:text-sky-300 shadow-sm flex items-center justify-center shrink-0">
                  <Bell className="w-4 h-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-slate-900 dark:text-slate-50">{n.title}</h3>
                    <span className="text-[11px] text-slate-400 whitespace-nowrap">{formatDateTime(n.createdAt)}</span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">{n.description}</p>
                  <div className="text-[11px] text-slate-500 mt-1">
                    {n.targetSiteId ? getSiteName(n.targetSiteId) : 'Entreprise'}
                    {n.businessRef ? ` · Réf. ${n.businessRef}` : ''}
                    {unread ? ' · Non lue' : ' · Lue'}
                  </div>
                </div>
              </MotionCard>
            );
          })}
        </MotionGrid>
      )}
    </div>
  );
}
