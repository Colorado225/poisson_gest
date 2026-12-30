'use client';

import React from 'react';
import { Printer } from 'lucide-react';

/** Déclenche l'impression du document courant (comportement natif du navigateur). */
export function PrintButton({ label = 'Imprimer' }: { label?: string }) {
  return (
    <button type="button" onClick={() => window.print()} className="erp-btn-primary no-print">
      <Printer className="w-4 h-4" />
      {label}
    </button>
  );
}
