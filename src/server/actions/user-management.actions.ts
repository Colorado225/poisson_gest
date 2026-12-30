"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { getActor } from "../auth/session";
import { homeForRole } from "@/lib/routes";
import { toUserMessage } from "../services/result";
import {
  listUsers,
  createUser,
  updateUser,
  assignUserToSite,
  listSitesForAssignment,
} from "../services/owner-management.service";

const createUserSchema = z.object({
  name: z.string().min(2, "Nom requis"),
  email: z.string().email("Email invalide"),
  role: z.enum(["OWNER", "CENTRAL_MANAGER", "SELLER"]),
  assignedSiteId: z.string().nullable().optional(),
});

const updateUserSchema = z.object({
  userId: z.string(),
  name: z.string().min(2, "Nom requis"),
  role: z.enum(["OWNER", "CENTRAL_MANAGER", "SELLER"]),
  assignedSiteId: z.string().nullable().optional(),
  isActive: z.boolean().optional(),
});

export async function listUsersAction() {
  const actor = await getActor();
  if (!actor) redirect("/connexion");
  return listUsers(actor.id, actor.organizationId);
}

export async function listSitesForAssignmentAction() {
  const actor = await getActor();
  if (!actor) redirect("/connexion");
  return listSitesForAssignment(actor.id, actor.organizationId);
}

export async function createUserAction(_prev: unknown, formData: FormData) {
  const actor = await getActor();
  if (!actor) redirect("/connexion");

  const input = createUserSchema.parse({
    name: formData.get("name"),
    email: formData.get("email"),
    role: formData.get("role"),
    assignedSiteId: formData.get("assignedSiteId") || null,
  });

  try {
    const result = await createUser(actor.id, actor.organizationId, input);
    if (!result.ok) return { ok: false, error: result.error };
    return { ok: true, userId: result.data.userId };
  } catch (error) {
    return { ok: false, error: toUserMessage(error) };
  }
}

export async function updateUserAction(_prev: unknown, formData: FormData) {
  const actor = await getActor();
  if (!actor) redirect("/connexion");

  const input = updateUserSchema.parse({
    userId: formData.get("userId"),
    name: formData.get("name"),
    role: formData.get("role"),
    assignedSiteId: formData.get("assignedSiteId") || null,
    isActive: formData.get("isActive") === "on",
  });

  try {
    const result = await updateUser(
      actor.id,
      actor.organizationId,
      input.userId,
      input,
    );
    if (!result.ok) return { ok: false, error: result.error };
    return { ok: true };
  } catch (error) {
    return { ok: false, error: toUserMessage(error) };
  }
}

export async function assignUserToSiteAction(
  _prev: unknown,
  formData: FormData,
) {
  const actor = await getActor();
  if (!actor) redirect("/connexion");

  const userId = String(formData.get("userId"));
  const siteId = formData.get("siteId") ? String(formData.get("siteId")) : null;

  try {
    const result = await assignUserToSite(
      actor.id,
      actor.organizationId,
      userId,
      siteId,
    );
    if (!result.ok) return { ok: false, error: result.error };
    return { ok: true };
  } catch (error) {
    return { ok: false, error: toUserMessage(error) };
  }
}
