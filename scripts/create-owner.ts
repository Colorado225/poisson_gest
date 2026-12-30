import "dotenv/config";
import bcrypt from "bcryptjs";
import { randomBytes } from "node:crypto";
import { Pool } from "pg";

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
    const password = randomBytes(18).toString("base64url");
    const passwordHash = await bcrypt.hash(password, 12);

    console.log("Création du compte owner...");

    const orgResult = await pool.query(
      `
      INSERT INTO organizations (name, currency, fiscal_country, timezone)
      VALUES ($1, $2, $3, $4)
      RETURNING id
    `,
      ["Poissonnerie Pro (démo)", "XOF", "CI", "Africa/Abidjan"],
    );
    const organizationId = orgResult.rows[0].id;
    console.log("Organisation créée:", organizationId);

    const siteResult = await pool.query(
      `
      INSERT INTO sites (organization_id, code, name, type, location)
      VALUES 
        ($1, 'CENTRAL', 'Entrepôt central', 'WAREHOUSE', 'Abidjan, Marcory'),
        ($1, 'SHOP_A', 'Boutique Plateau', 'RETAIL_SHOP', 'Abidjan, Plateau'),
        ($1, 'SHOP_B', 'Boutique Treichville', 'RETAIL_SHOP', 'Abidjan, Treichville')
      RETURNING id, code
    `,
      [organizationId],
    );
    console.log(
      "Sites créés:",
      siteResult.rows.map((r: any) => r.code).join(", "),
    );

    const centralSiteId = siteResult.rows.find(
      (r: any) => r.code === "CENTRAL",
    ).id;
    const shopASiteId = siteResult.rows.find(
      (r: any) => r.code === "SHOP_A",
    ).id;
    const shopBSiteId = siteResult.rows.find(
      (r: any) => r.code === "SHOP_B",
    ).id;

    await pool.query(
      `
      INSERT INTO users (organization_id, name, email, password_hash, role)
      VALUES ($1, $2, $3, $4, $5)
    `,
      [
        organizationId,
        "Awa Koné",
        "proprietaire@poissonnerie.ci",
        passwordHash,
        "OWNER",
      ],
    );
    console.log("Compte owner créé");

    await pool.query(
      `
      INSERT INTO users (organization_id, name, email, password_hash, role, assigned_site_id)
      VALUES 
        ($1, $2, $3, $4, $5, $6),
        ($1, $7, $8, $4, $9, $10),
        ($1, $11, $12, $4, $13, $14)
    `,
      [
        organizationId,
        "Koffi Bamba",
        "entrepot@poissonnerie.ci",
        passwordHash,
        "CENTRAL_MANAGER",
        centralSiteId,
        "Fatou Diallo",
        "boutique.a@poissonnerie.ci",
        "SELLER",
        shopASiteId,
        "Yao Kouassi",
        "boutique.b@poissonnerie.ci",
        "SELLER",
        shopBSiteId,
      ],
    );
    console.log("Autres comptes créés");

    console.log("\n✅ Compte owner créé avec succès !");
    console.log("\n🔐 Identifiants de connexion :");
    console.log("   Email    : proprietaire@poissonnerie.ci");
    console.log("   Mot de passe :", password);
    console.log("   Rôle     : OWNER");
    console.log(
      "\nRendez-vous sur http://localhost:3000 pour vous connecter !",
    );
  } catch (error) {
    console.error("Erreur :", error);
    throw error;
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error("Échec :", error);
  process.exit(1);
});
