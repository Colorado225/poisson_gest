'use client';

import React, { useState } from 'react';
import { Link2 } from 'lucide-react';
import { createTicketShareLink } from '@/server/actions/ticket.actions';

/**
 * Lien de ticket partageable : signé (HMAC) et valable 7 jours.
 * Le lien donne uniquement accès à ce ticket, en lecture.
 */
export function ShareTicketButton({ saleId }: { saleId: string }) {
  const [state, setState] = useState<{ status: 'idle' | 'loading' | 'ready' | 'error'; url?: string; error?: string }>({
    status: 'idle',
  });

  const create = async () => {
    setState({ status: 'loading' });
    const response = await createTicketShareLink(saleId);
    if (!response.ok) {
      setState({ status: 'error', error: response.error });
      return;
    }
    const url = `${window.location.origin}${response.path}`;
    try {
      await navigator.clipboard.writeText(url);
      setState({ status: 'ready', url });
    } catch {
      setState({ status: 'ready', url });
    }
  };

  return (
    <div className="no-print flex flex-col items-start gap-1">
      <button type="button" onClick={create} disabled={state.status === 'loading'} className="erp-btn-secondary">
        <Link2 className="w-4 h-4" />
        {state.status === 'loading' ? 'Création…' : 'Copier le lien de partage'}
      </button>
      {state.status === 'ready' && state.url && (
        <span className="text-[11px] text-teal-700 break-all">
          Lien copié (valable 7 jours) : <span className="font-mono">{state.url}</span>
        </span>
      )}
      {state.status === 'error' && <span className="text-[11px] text-rose-700">{state.error}</span>}
    </div>
  );
}
