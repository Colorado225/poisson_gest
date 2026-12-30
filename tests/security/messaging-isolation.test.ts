import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import {
  listMessagesForActor,
  markMessageRead,
  sendMessage,
} from '@/server/services/messaging.service';
import { conversations, conversationMembers, messages } from '@/server/db/schema';
import {
  bootstrap,
  createActor,
  createSecondOrganization,
  type TestContext,
} from '../helpers/context';

/**
 * Cloisonnement de la messagerie.
 *
 * Les tests vérifient la *visibilité réelle* des messages (retour du service et
 * base de données), pas l'affichage : un fil privé n'est lisible que par ses
 * membres, quelle que soit la valeur du `scope` de la conversation.
 */
let ctx: TestContext;
let sellerA2: Awaited<ReturnType<typeof createActor>>;
let otherOrg: Awaited<ReturnType<typeof createSecondOrganization>>;

beforeAll(async () => {
  ctx = await bootstrap();
  sellerA2 = await createActor(ctx.db, {
    organizationId: ctx.organizationId,
    name: 'Vendeur A2',
    email: 'boutique.a2@poissonnerie.ci',
    role: 'SELLER',
    siteId: ctx.sites.shopA,
  });
  otherOrg = await createSecondOrganization(ctx.db, 'zz');
});

afterAll(async () => {
  await ctx.close();
});

describe('Messagerie — cloisonnement des conversations privées', () => {
  it('deux conversations directes distinctes ne partagent jamais un fil', async () => {
    const first = await sendMessage(ctx.owner, {
      recipientScope: ctx.sellerA.id,
      subject: 'Entretien annuel',
      body: 'Message privé adressé au vendeur A.',
    });
    expect(first.ok).toBe(true);

    const second = await sendMessage(ctx.owner, {
      recipientScope: ctx.sellerB.id,
      subject: 'Entretien annuel',
      body: 'Message privé adressé au vendeur B.',
    });
    expect(second.ok).toBe(true);

    const rows = await ctx.db
      .select({ id: conversations.id, directKey: conversations.directKey })
      .from(conversations)
      .where(eq(conversations.scope, 'DIRECT'));
    expect(rows.length).toBe(2);
    expect(new Set(rows.map((row) => row.directKey)).size).toBe(2);

    // Le vendeur B ne voit que SON fil.
    const bMessages = await listMessagesForActor(ctx.sellerB);
    expect(bMessages.some((message) => message.body.includes('vendeur A'))).toBe(false);
    expect(bMessages.some((message) => message.body.includes('vendeur B'))).toBe(true);
  });

  it('un vendeur ne lit pas la conversation privée d’un autre vendeur', async () => {
    const sent = await sendMessage(ctx.owner, {
      recipientScope: sellerA2.id,
      subject: 'Consigne personnelle',
      body: 'Consigne réservée au vendeur A2.',
    });
    expect(sent.ok).toBe(true);

    const fromA2 = await listMessagesForActor(sellerA2);
    expect(fromA2.some((message) => message.body.includes('A2'))).toBe(true);

    // Même boutique, autre vendeur : aucun accès.
    const fromA1 = await listMessagesForActor(ctx.sellerA);
    expect(fromA1.some((message) => message.body.includes('A2'))).toBe(false);

    // Autre boutique : aucun accès.
    const fromB = await listMessagesForActor(ctx.sellerB);
    expect(fromB.some((message) => message.body.includes('A2'))).toBe(false);

    // Le central n'est pas membre du fil privé.
    const fromCentral = await listMessagesForActor(ctx.central);
    expect(fromCentral.some((message) => message.body.includes('A2'))).toBe(false);
  });

  it('marquer un message non membre comme lu échoue et n’ajoute aucun membre', async () => {
    const sent = await sendMessage(ctx.owner, {
      recipientScope: ctx.sellerB.id,
      subject: 'Confidentiel',
      body: 'Information réservée à la boutique B.',
    });
    expect(sent.ok).toBe(true);

    const [row] = await ctx.db
      .select({ id: messages.id, conversationId: messages.conversationId })
      .from(messages)
      .where(eq(messages.body, 'Information réservée à la boutique B.'))
      .limit(1);
    expect(row).toBeTruthy();

    const membersBefore = await ctx.db
      .select({ id: conversationMembers.id })
      .from(conversationMembers)
      .where(eq(conversationMembers.conversationId, row!.conversationId));

    await expect(markMessageRead(ctx.sellerA, row!.id)).rejects.toThrow('Message introuvable.');

    const membersAfter = await ctx.db
      .select({ id: conversationMembers.id })
      .from(conversationMembers)
      .where(eq(conversationMembers.conversationId, row!.conversationId));

    expect(membersAfter.length).toBe(membersBefore.length);
    const stillHidden = await listMessagesForActor(ctx.sellerA);
    expect(stillHidden.some((message) => message.body.includes('boutique B'))).toBe(false);
  });

  it('la conversation privée d’une autre organisation est invisible et non marquable', async () => {
    const sent = await sendMessage(otherOrg.owner, {
      recipientScope: otherOrg.seller.id,
      subject: 'Interne concurrent',
      body: 'Ne doit jamais fuiter hors organisation.',
    });
    expect(sent.ok).toBe(true);

    const [foreign] = await ctx.db
      .select({ id: messages.id })
      .from(messages)
      .where(eq(messages.body, 'Ne doit jamais fuiter hors organisation.'))
      .limit(1);
    expect(foreign).toBeTruthy();

    const visible = await listMessagesForActor(ctx.owner);
    expect(visible.some((message) => message.body.includes('fuiter'))).toBe(false);

    await expect(markMessageRead(ctx.owner, foreign!.id)).rejects.toThrow('Message introuvable.');
  });
});

describe('Messagerie — canaux autorisés', () => {
  it('un vendeur ne peut pas publier d’annonce générale', async () => {
    const sent = await sendMessage(ctx.sellerA, {
      recipientScope: 'ALL',
      subject: 'Annonce',
      body: 'Tentative de diffusion générale par un vendeur.',
    });
    expect(sent.ok).toBe(false);
  });

  it('un vendeur ne peut pas écrire au groupe d’une autre boutique', async () => {
    const sent = await sendMessage(ctx.sellerA, {
      recipientScope: 'SHOP_B',
      subject: 'Intrusion',
      body: 'Tentative d’écriture dans le groupe de la boutique B.',
    });
    expect(sent.ok).toBe(false);
  });

  it('un vendeur ne peut pas contacter un autre vendeur en direct', async () => {
    const sent = await sendMessage(ctx.sellerA, {
      recipientScope: ctx.sellerB.id,
      subject: 'Direct',
      body: 'Tentative de conversation directe entre vendeurs de boutiques différentes.',
    });
    expect(sent.ok).toBe(false);

    const sameShop = await sendMessage(ctx.sellerA, {
      recipientScope: sellerA2.id,
      subject: 'Direct',
      body: 'Tentative de conversation directe entre vendeurs de la même boutique.',
    });
    expect(sameShop.ok).toBe(false);
  });

  it('un vendeur peut écrire à l’entrepôt et au propriétaire', async () => {
    const toCentral = await sendMessage(ctx.sellerA, {
      recipientScope: 'CENTRAL',
      subject: 'Réassort',
      body: 'Besoin de tilapia pour la boutique A.',
    });
    expect(toCentral.ok).toBe(true);

    const toOwner = await sendMessage(ctx.sellerB, {
      recipientScope: ctx.owner.id,
      subject: 'Remontée',
      body: 'Signalement destiné au propriétaire.',
    });
    expect(toOwner.ok).toBe(true);

    const ownerView = await listMessagesForActor(ctx.owner);
    expect(ownerView.some((message) => message.body.includes('Signalement'))).toBe(true);
  });

  it('le propriétaire ne lit que les conversations dont il est membre', async () => {
    const visible = await listMessagesForActor(ctx.owner);
    const [privateThread] = await ctx.db
      .select({ id: conversations.id })
      .from(conversations)
      .where(eq(conversations.directKey, [otherOrg.owner.id, otherOrg.seller.id].sort().join(':')))
      .limit(1);
    expect(privateThread).toBeTruthy();
    expect(visible.every((message) => message.recipientScope !== privateThread!.id)).toBe(true);
  });
});
