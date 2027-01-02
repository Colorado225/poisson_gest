import 'server-only';
import type { Actor } from '../policies/permissions';
import { assertPermission } from '../policies/permissions';
import { fail, type Result } from './result';

/** Ancien circuit fermé : aucune entrée de stock sans validation OWNER. */
export async function recordSupplierArrival(actor: Actor, input: unknown): Promise<Result<{ receiptId: string }>> {
  try { assertPermission(actor, 'SUPPLIER_ARRIVAL_CREATE'); } catch (error) { return fail((error as Error).message); }
  return fail('Arrivage direct fermé. Enregistrez une réception avec les pesées individuelles, puis demandez sa validation au propriétaire.');
}
