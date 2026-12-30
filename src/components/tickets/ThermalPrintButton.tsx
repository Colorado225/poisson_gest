'use client';

import React, { useState } from 'react';
import { Printer, Usb } from 'lucide-react';
import { buildEscPosTicket, type EscPosTicketInput } from '@/lib/escpos';

type SerialPortLike = {
  open: (options: { baudRate: number }) => Promise<void>;
  close: () => Promise<void>;
  writable: WritableStream<Uint8Array> | null;
};

type SerialLike = {
  requestPort: () => Promise<SerialPortLike>;
};

/**
 * Impression thermique directe (ESC/POS) via l'API Web Serial.
 *
 * Le poste de caisse envoie le flux au périphérique choisi par l'utilisateur :
 * aucun pilote spécifique, aucune dépendance serveur. Si le navigateur ne
 * supporte pas Web Serial (Firefox, Safari, mobile), le bouton l'indique et
 * l'impression passe par la boîte de dialogue du navigateur.
 */
export function ThermalPrintButton({
  input,
  paperWidthMm = 80,
}: {
  input: EscPosTicketInput;
  paperWidthMm?: 58 | 80;
}) {
  const [status, setStatus] = useState<'idle' | 'printing' | 'done' | 'error' | 'unsupported'>('idle');

  const print = async () => {
    const serial = (navigator as unknown as { serial?: SerialLike }).serial;
    if (!serial) {
      setStatus('unsupported');
      return;
    }
    setStatus('printing');
    try {
      const port = await serial.requestPort();
      await port.open({ baudRate: 9600 });
      const bytes = buildEscPosTicket(input, { paperWidthMm });
      const writer = port.writable?.getWriter();
      if (!writer) throw new Error('Port non accessible en écriture.');
      try {
        // Envoi par blocs : le tampon des imprimantes thermiques est limité.
        for (let offset = 0; offset < bytes.length; offset += 256) {
          await writer.write(bytes.slice(offset, offset + 256));
        }
      } finally {
        writer.releaseLock();
      }
      await port.close();
      setStatus('done');
    } catch {
      setStatus('error');
    }
  };

  return (
    <div className="no-print flex items-center gap-2">
      <button type="button" onClick={print} disabled={status === 'printing'} className="erp-btn-secondary">
        <Usb className="w-4 h-4" />
        {status === 'printing' ? 'Impression…' : 'Imprimer (thermique)'}
      </button>
      {status === 'done' && <span className="text-[11px] text-teal-700">Ticket envoyé.</span>}
      {status === 'error' && (
        <span className="text-[11px] text-rose-700">Échec : port ou imprimante indisponible.</span>
      )}
      {status === 'unsupported' && (
        <span className="text-[11px] text-slate-500 inline-flex items-center gap-1">
          <Printer className="w-3.5 h-3.5" />
          Web Serial indisponible : utilisez « Imprimer ».
        </span>
      )}
    </div>
  );
}
