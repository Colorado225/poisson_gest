import 'server-only';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { getDb, type Database } from '../db/client';
import { cashClosures, cashMovements, cashSessions, sites } from '../db/schema';
import type { Actor } from '../policies/permissions';
import { assertPermission, BusinessRuleError } from '../policies/permissions';
import { recordAudit } from './audit.service';
import { notify } from './notification.service';
import { fail, ok, type Result } from './result';

const openSchema = z.object({
  siteId: z.uuid(),
  openingFloatFcfa: z.number().int().min(0, 'Fond initial invalide.').max(10_000_000),
  note: z.string().trim().max(300).default(''),
});

export async function openCashSession(actor: Actor, input: unknown): Promise<Result<{ sessionId: string }>> {
  try {
    assertPermission(actor, 'CASH_OPERATE', (input as { siteId?: string })?.siteId);
  } catch (error) {
    return fail((error as Error).message);
  }
  const parsed = openSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Ouverture de caisse invalide.');

  const db = await getDb();
  try {
    return await db.transaction(async (tx) => {
      const txDb = tx as unknown as Database;
      const [site] = await txDb
        .select()
        .from(sites)
        .where(and(eq(sites.id, parsed.data.siteId), eq(sites.organizationId, actor.organizationId)))
        .limit(1);
      if (!site || site.type !== 'SHOP') throw new BusinessRuleError('Une caisse ne s’ouvre que dans une boutique.');

      const [openSession] = await txDb
        .select({ id: cashSessions.id })
        .from(cashSessions)
        .where(and(eq(cashSessions.sellerId, actor.id), eq(cashSessions.status, 'OPEN')))
        .limit(1);
      if (openSession) throw new BusinessRuleError('Une session de caisse est déjà ouverte pour ce vendeur.');

      const [session] = await txDb
        .insert(cashSessions)
        .values({
          organizationId: actor.organizationId,
          siteId: site.id,
          sellerId: actor.id,
          openingFloat: parsed.data.openingFloatFcfa,
          expectedCash: parsed.data.openingFloatFcfa,
          openingNote: parsed.data.note,
        })
        .returning({ id: cashSessions.id });
      if (!session) throw new BusinessRuleError('Ouverture de caisse impossible.');

      if (parsed.data.openingFloatFcfa > 0) {
        await txDb.insert(cashMovements).values({
          sessionId: session.id,
          type: 'OPENING_FLOAT',
          amount: parsed.data.openingFloatFcfa,
          reference: 'FOND_INITIAL',
          note: parsed.data.note,
          createdBy: actor.id,
        });
      }

      await recordAudit(
        {
          actor,
          action: 'CASH_OPENED',
          entityType: 'cash_session',
          entityId: session.id,
          summary: `Caisse ouverte à ${site.name} avec ${parsed.data.openingFloatFcfa} FCFA.`,
          siteId: site.id,
        },
        txDb
      );

      return ok({ sessionId: session.id });
    });
  } catch (error) {
    return fail((error as Error).message);
  }
}

const cashOutSchema = z.object({
  sessionId: z.uuid(),
  amountFcfa: z.number().int().min(1, 'Montant requis.').max(10_000_000),
  reason: z.string().trim().min(2, 'Motif requis.').max(200),
});

/** Décaissement autorisé : toujours tracé, jamais silencieux. */
export async function recordCashOut(actor: Actor, input: unknown): Promise<Result<null>> {
  try {
    assertPermission(actor, 'CASH_OPERATE');
  } catch (error) {
    return fail((error as Error).message);
  }
  const parsed = cashOutSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Décaissement invalide.');

  const db = await getDb();
  try {
    return await db.transaction(async (tx) => {
      const txDb = tx as unknown as Database;
      const [session] = await txDb
        .select()
        .from(cashSessions)
        .where(
          and(
            eq(cashSessions.id, parsed.data.sessionId),
            eq(cashSessions.organizationId, actor.organizationId)
          )
        )
        .for('update')
        .limit(1);
      if (!session) throw new BusinessRuleError('Session de caisse introuvable.');
      if (session.status !== 'OPEN') throw new BusinessRuleError('Cette caisse est clôturée : aucune modification possible.');
      if (actor.role === 'SELLER' && session.sellerId !== actor.id) {
        throw new BusinessRuleError('Un vendeur ne peut opérer que sur sa propre caisse.');
      }
      if (parsed.data.amountFcfa > session.expectedCash) {
        throw new BusinessRuleError('Montant supérieur à l’encaisse théorique disponible.');
      }

      await txDb.insert(cashMovements).values({
        sessionId: session.id,
        type: 'CASH_OUT',
        amount: parsed.data.amountFcfa,
        reference: 'DECAISSEMENT',
        note: parsed.data.reason,
        createdBy: actor.id,
      });

      await txDb
        .update(cashSessions)
        .set({ expectedCash: session.expectedCash - parsed.data.amountFcfa })
        .where(eq(cashSessions.id, session.id));

      await recordAudit(
        {
          actor,
          action: 'CASH_OUT_RECORDED',
          entityType: 'cash_session',
          entityId: session.id,
          summary: `Décaissement de ${parsed.data.amountFcfa} FCFA (${parsed.data.reason}).`,
          siteId: session.siteId,
        },
        txDb
      );

      return ok(null);
    });
  } catch (error) {
    return fail((error as Error).message);
  }
}

const closeSchema = z.object({
  sessionId: z.uuid(),
  countedCashFcfa: z.number().int().min(0, 'Montant compté invalide.').max(50_000_000),
  closingNote: z.string().trim().max(300).default(''),
});

/**
 * Clôture : montant théorique = fond initial + encaissements espèces
 * − décaissements autorisés. Tout écart est documenté et notifié au propriétaire.
 */
export async function closeCashSession(actor: Actor, input: unknown): Promise<Result<{ discrepancy: number }>> {
  try {
    assertPermission(actor, 'CASH_OPERATE');
  } catch (error) {
    return fail((error as Error).message);
  }
  const parsed = closeSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Clôture invalide.');

  const db = await getDb();
  try {
    return await db.transaction(async (tx) => {
      const txDb = tx as unknown as Database;
      const [session] = await txDb
        .select()
        .from(cashSessions)
        .where(
          and(
            eq(cashSessions.id, parsed.data.sessionId),
            eq(cashSessions.organizationId, actor.organizationId)
          )
        )
        .for('update')
        .limit(1);
      if (!session) throw new BusinessRuleError('Session de caisse introuvable.');
      if (session.status !== 'OPEN') throw new BusinessRuleError('Cette caisse est déjà clôturée.');
      if (actor.role === 'SELLER' && session.sellerId !== actor.id) {
        throw new BusinessRuleError('Un vendeur ne peut clôturer que sa propre caisse.');
      }

      const expected = session.expectedCash;
      const discrepancy = parsed.data.countedCashFcfa - expected;

      await txDb.insert(cashClosures).values({
        sessionId: session.id,
        expectedCash: expected,
        countedCash: parsed.data.countedCashFcfa,
        discrepancy,
        note: parsed.data.closingNote,
        closedBy: actor.id,
      });

      await txDb
        .update(cashSessions)
        .set({
          status: 'CLOSED',
          countedCash: parsed.data.countedCashFcfa,
          discrepancy,
          closingNote: parsed.data.closingNote,
          closedAt: new Date(),
        })
        .where(eq(cashSessions.id, session.id));

      await notify(
        {
          organizationId: actor.organizationId,
          type: 'CASH_CLOSED',
          title: 'Caisse clôturée',
          description: `${actor.name} : théorique ${expected} FCFA, compté ${parsed.data.countedCashFcfa} FCFA.`,
          targetRoles: ['OWNER'],
          targetSiteId: session.siteId,
          businessRef: session.id,
        },
        txDb
      );

      if (discrepancy !== 0) {
        await notify(
          {
            organizationId: actor.organizationId,
            type: 'CASH_DISCREPANCY',
            title: 'Écart de caisse',
            description: `Écart de ${discrepancy} FCFA constaté à ${actor.name}. ${parsed.data.closingNote}`,
            targetRoles: ['OWNER'],
            targetSiteId: session.siteId,
            businessRef: session.id,
          },
          txDb
        );
      }

      await recordAudit(
        {
          actor,
          action: 'CASH_CLOSED',
          entityType: 'cash_session',
          entityId: session.id,
          summary: `Clôture de caisse : théorique ${expected}, compté ${parsed.data.countedCashFcfa}, écart ${discrepancy}.`,
          siteId: session.siteId,
        },
        txDb
      );

      return ok({ discrepancy });
    });
  } catch (error) {
    return fail((error as Error).message);
  }
}

export async function findOpenSessionForSeller(db: Database, sellerId: string) {
  const [session] = await db
    .select()
    .from(cashSessions)
    .where(and(eq(cashSessions.sellerId, sellerId), eq(cashSessions.status, 'OPEN')))
    .limit(1);
  return session ?? null;
}
