import "dotenv/config";
import { createNeonAuthUser } from "../src/lib/auth/neon-auth-service";

async function main() {
  console.log("Création du compte OWNER synchronisé avec Neon Auth...");

  const ownerEmail = process.env.OWNER_EMAIL || "owner@poissonnerie.pro";
  const ownerPassword = process.env.OWNER_PASSWORD || "Owner@2024!";
  const ownerName = process.env.OWNER_NAME || "Propriétaire Principal";

  try {
    const result = await createNeonAuthUser(
      ownerEmail,
      ownerPassword,
      ownerName,
      "OWNER",
    );

    console.log("✅ Compte OWNER créé avec succès !");
    console.log("----------------------------------------");
    console.log("ID Utilisateur:", result.userId);
    console.log("Email:", result.email);
    console.log("Nom:", result.name);
    console.log("Rôle:", result.role);
    console.log("ID Organisation:", result.organizationId);
    console.log("----------------------------------------");
    console.log("Identifiants de connexion :");
    console.log("Email:", ownerEmail);
    console.log("Mot de passe:", ownerPassword);
    console.log("----------------------------------------");
    console.log(
      "Le compte est maintenant synchronisé dans Neon Auth et dans la base de données locale.",
    );

    process.exit(0);
  } catch (error) {
    console.error("❌ Erreur lors de la création du compte OWNER:", error);
    process.exit(1);
  }
}

main().catch(console.error);
