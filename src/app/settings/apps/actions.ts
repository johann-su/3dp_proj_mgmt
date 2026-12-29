"use server";

import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { apps } from "@/db/schema";
import { getSession } from "@/lib/auth";
import { logger } from "@/lib/logger";
import { isAdmin } from "@/lib/roles";
import { checkAppConfig, type AppConfigInput } from "@/lib/apps/template";

// Settings → Apps. Admin-only, because registering an app sends it the catalog's files and, with {returnUrl}, lets it create and write to models. The operator is the reviewer here, the role Printables' staff play for their directory. See docs/architecture/apps.md.

// The settings form's fields, as typed; checkAppConfig parses and validates them (the same check the form runs live).
export type AppInput = AppConfigInput & { enabled: boolean };

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function requireAdmin(): Promise<{ userId: string } | { error: string }> {
  const session = await getSession();
  if (!session) return { error: "You must be signed in" };
  if (!isAdmin(session.user.role)) return { error: "Only admins can manage apps" };
  return { userId: session.user.id };
}

function validate(input: AppInput) {
  const checked = checkAppConfig(input);
  if (!checked.ok) return { error: checked.error } as const;
  return { values: { ...checked.config, enabled: input.enabled === true } } as const;
}

export async function createApp(input: AppInput): Promise<{ error?: string }> {
  const admin = await requireAdmin();
  if ("error" in admin) return admin;
  const result = validate(input);
  if ("error" in result) return { error: result.error };

  const [row] = await db
    .insert(apps)
    .values({ ...result.values, createdBy: admin.userId })
    .returning({ id: apps.id });
  logger.info(
    { appId: row.id, origin: result.values.origin, userId: admin.userId },
    "App registered",
  );
  revalidatePath("/settings/apps");
  revalidatePath("/apps");
  return {};
}

export async function updateApp(id: string, input: AppInput): Promise<{ error?: string }> {
  const admin = await requireAdmin();
  if ("error" in admin) return admin;
  if (!UUID_RE.test(id)) return { error: "App not found" };
  const result = validate(input);
  if ("error" in result) return { error: result.error };

  const updated = await db
    .update(apps)
    .set({ ...result.values, updatedAt: new Date() })
    .where(eq(apps.id, id))
    .returning({ id: apps.id });
  if (updated.length === 0) return { error: "App not found" };
  logger.info(
    { appId: id, origin: result.values.origin, enabled: result.values.enabled, userId: admin.userId },
    "App updated",
  );
  revalidatePath("/settings/apps");
  revalidatePath("/apps");
  return {};
}

// Deleting, like disabling, voids every save-back grant the app holds: the return route looks the app up on each request. Models it created stay; their launch records lose the app reference.
export async function deleteApp(id: string): Promise<{ error?: string }> {
  const admin = await requireAdmin();
  if ("error" in admin) return admin;
  if (!UUID_RE.test(id)) return { error: "App not found" };

  const deleted = await db.delete(apps).where(eq(apps.id, id)).returning({ id: apps.id });
  if (deleted.length === 0) return { error: "App not found" };
  logger.info({ appId: id, userId: admin.userId }, "App removed");
  revalidatePath("/settings/apps");
  revalidatePath("/apps");
  return {};
}
