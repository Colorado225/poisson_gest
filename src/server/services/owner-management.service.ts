import "server-only";
import { and, eq } from "drizzle-orm";
import { getDb } from "../db/client";
import { users, sites } from "../db/schema";
import { assertPermission } from "../policies/permissions";
import { ok, fail, type Result } from "./result";

export type CreateUserInput = {
  name: string;
  email: string;
  role: "OWNER" | "CENTRAL_MANAGER" | "SELLER";
  assignedSiteId?: string | null;
};

export type UpdateUserInput = {
  name?: string;
  role?: "OWNER" | "CENTRAL_MANAGER" | "SELLER";
  assignedSiteId?: string | null;
  isActive?: boolean;
};

export async function listUsers(actorId: string, organizationId: string) {
  await assertPermission(actorId, organizationId, "user:read");
  const db = await getDb();
  const rows = await db
    .select({
      user: users,
      siteName: sites.name,
    })
    .from(users)
    .leftJoin(sites, eq(sites.id, users.assignedSiteId))
    .where(eq(users.organizationId, organizationId))
    .orderBy(users.role, users.name);

  return rows.map((row) => ({
    ...row.user,
    siteName: row.siteName,
  }));
}

export async function createUser(
  actorId: string,
  organizationId: string,
  input: CreateUserInput,
): Promise<Result<{ userId: string }>> {
  await assertPermission(actorId, organizationId, "user:create");
  const db = await getDb();

  const [existing] = await db
    .select()
    .from(users)
    .where(
      and(
        eq(users.organizationId, organizationId),
        eq(users.email, input.email),
      ),
    )
    .limit(1);

  if (existing) {
    return fail("Un utilisateur avec cet email existe déjà.");
  }

  const [newUser] = await db
    .insert(users)
    .values({
      organizationId,
      name: input.name,
      email: input.email.toLowerCase(),
      role: input.role,
      assignedSiteId: input.assignedSiteId || null,
      isActive: true,
    })
    .returning({ id: users.id });

  return ok({ userId: newUser.id });
}

export async function updateUser(
  actorId: string,
  organizationId: string,
  userId: string,
  input: UpdateUserInput,
): Promise<Result<void>> {
  await assertPermission(actorId, organizationId, "user:update");
  const db = await getDb();

  await db
    .update(users)
    .set({
      name: input.name,
      role: input.role,
      assignedSiteId: input.assignedSiteId,
      isActive: input.isActive,
    })
    .where(and(eq(users.organizationId, organizationId), eq(users.id, userId)));

  return ok(undefined);
}

export async function assignUserToSite(
  actorId: string,
  organizationId: string,
  userId: string,
  siteId: string | null,
): Promise<Result<void>> {
  await assertPermission(actorId, organizationId, "user:update");
  const db = await getDb();

  await db
    .update(users)
    .set({ assignedSiteId: siteId })
    .where(and(eq(users.organizationId, organizationId), eq(users.id, userId)));

  return ok(undefined);
}

export async function listSitesForAssignment(
  actorId: string,
  organizationId: string,
) {
  await assertPermission(actorId, organizationId, "site:read");
  const db = await getDb();
  return db
    .select()
    .from(sites)
    .where(eq(sites.organizationId, organizationId))
    .orderBy(sites.type, sites.name);
}
