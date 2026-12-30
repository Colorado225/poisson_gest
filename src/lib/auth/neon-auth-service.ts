import { Pool } from "pg";

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false },
});

export async function createNeonAuthUser(
  email: string,
  password: string,
  name: string,
  role: string = "OWNER",
) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const authUserResult = await client.query(
      `
      INSERT INTO neon_auth.users (email, name, email_verified, created_at, updated_at)
      VALUES ($1, $2, true, NOW(), NOW())
      RETURNING id, email, name
    `,
      [email, name],
    );

    const authUserId = authUserResult.rows[0].id;

    await client.query(
      `
      INSERT INTO neon_auth.accounts (user_id, account_id, provider_id, access_token, created_at, updated_at)
      VALUES ($1, $1, 'credential', crypt($2, gen_salt('bf')), NOW(), NOW())
    `,
      [authUserId, password],
    );

    const orgResult = await client.query(
      `
      INSERT INTO organizations (name, created_at, updated_at)
      VALUES ($1, NOW(), NOW())
      RETURNING id
    `,
      [name ? `${name}'s Organization` : "My Organization"],
    );

    const organizationId = orgResult.rows[0].id;

    await client.query(
      `
      INSERT INTO users (id, organization_id, name, email, role, site_id, is_active, created_at, updated_at)
      VALUES ($1, $2, $3, $4, $5, NULL, true, NOW(), NOW())
    `,
      [authUserId, organizationId, name, email, role],
    );

    await client.query("COMMIT");

    return {
      success: true,
      userId: authUserId,
      organizationId,
      email,
      name,
      role,
    };
  } catch (error) {
    await client.query("ROLLBACK");
    console.error("Error creating Neon Auth user:", error);
    throw error;
  } finally {
    client.release();
  }
}

export async function syncExistingUsersToNeonAuth() {
  const client = await pool.connect();
  try {
    const existingUsers = await client.query(
      "SELECT id, email, name, role FROM users WHERE id NOT IN (SELECT id FROM neon_auth.users)",
    );

    for (const user of existingUsers.rows) {
      await client.query(
        `
        INSERT INTO neon_auth.users (id, email, name, email_verified, created_at, updated_at)
        VALUES ($1, $2, $3, true, NOW(), NOW())
        ON CONFLICT (id) DO NOTHING
      `,
        [user.id, user.email, user.name],
      );
    }

    return { success: true, syncedCount: existingUsers.rows.length };
  } catch (error) {
    console.error("Error syncing users:", error);
    throw error;
  } finally {
    client.release();
  }
}

export async function getNeonAuthUser(userId: string) {
  const client = await pool.connect();
  try {
    const result = await client.query(
      "SELECT * FROM neon_auth.users WHERE id = $1",
      [userId],
    );
    return result.rows[0] || null;
  } finally {
    client.release();
  }
}
