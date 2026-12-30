import "dotenv/config";
import { randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "../src/server/db/schema";

const DEFAULT_ORGANIZATION = {
  name: "Poissonnerie Pro",
  timezone: "Africa/Abidjan",
  currency: "XOF",
  fiscalCountry: "CI",
};

const DEFAULT_SITES = [
  {
    code: "CENTRAL",
    name: "Entrepôt central",
    type: "WAREHOUSE" as const,
    location: "Abidjan, Marcory",
  },
  {
    code: "SHOP_A",
    name: "Boutique Plateau",
    type: "RETAIL_SHOP" as const,
    location: "Abidjan, Plateau",
  },
  {
    code: "SHOP_B",
    name: "Boutique Treichville",
    type: "RETAIL_SHOP" as const,
    location: "Abidjan, Treichville",
  },
];

function randomPassword(): string {
  return randomBytes(18).toString("base64url");
}

async function main() {
  const url = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL;
  if (!url) {
    console.error("DATABASE_URL requis.");
    process.exit(1);
  }

  const pool = new Pool({
    connectionString: url,
    max: 1,
    ssl: { rejectUnauthorized: false },
  });

  try {
    const db = drizzle(pool, { schema });

    const existing = await db
      .select({ id: schema.users.id })
      .from(schema.users)
      .limit(1);
    if (existing.length > 0) {
      console.log("La base contient déjà des comptes.");
      return;
    }

    console.log("Création des données de démonstration...");

    const [organization] = await db
      .insert(schema.organizations)
      .values({
        ...DEFAULT_ORGANIZATION,
        name: `${DEFAULT_ORGANIZATION.name} (démo)`,
      })
      .returning({ id: schema.organizations.id });

    const organizationId = organization.id;
    console.log("Organisation créée:", organizationId);

    const siteIds: Record<string, string> = {};
    for (const definition of DEFAULT_SITES) {
      const [site] = await db
        .insert(schema.sites)
        .values({
          organizationId,
          code: definition.code,
          name: definition.name,
          type: definition.type,
          location: definition.location,
        })
        .returning({ id: schema.sites.id });
      siteIds[definition.code] = site.id;
    }
    console.log("Sites créés:", Object.keys(siteIds));

    const centralId = siteIds.CENTRAL!;
    const shopAId = siteIds.SHOP_A!;
    const shopBId = siteIds.SHOP_B!;

    const password = randomPassword();
    const passwordHash = await bcrypt.hash(password, 12);
    console.log("Mot de passe généré:", password);

    const accountDefinitions = [
      {
        key: "owner",
        name: "Awa Koné",
        email: "proprietaire@poissonnerie.ci",
        role: "OWNER" as const,
        site: null,
      },
      {
        key: "central",
        name: "Koffi Bamba",
        email: "entrepot@poissonnerie.ci",
        role: "CENTRAL_MANAGER" as const,
        site: centralId,
      },
      {
        key: "sellerA",
        name: "Fatou Diallo",
        email: "boutique.a@poissonnerie.ci",
        role: "SELLER" as const,
        site: shopAId,
      },
      {
        key: "sellerB",
        name: "Yao Kouassi",
        email: "boutique.b@poissonnerie.ci",
        role: "SELLER" as const,
        site: shopBId,
      },
    ];

    for (const account of accountDefinitions) {
      await db.insert(schema.users).values({
        organizationId,
        name: account.name,
        email: account.email,
        passwordHash,
        role: account.role,
        assignedSiteId: account.site,
      });
      console.log("Compte créé:", account.email);
    }

    console.log("\n✅ Seed terminé avec succès !");
    console.log("\n🔐 Identifiants de connexion :");
    console.log("   Email    : proprietaire@poissonnerie.ci");
    console.log("   Mot de passe :", password);
    console.log("   Rôle     : OWNER");
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error("Échec du seed :", error);
  process.exit(1);
});
