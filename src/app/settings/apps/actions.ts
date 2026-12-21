"use server";

import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { apps } from "@/db/schema";
import { getSession } from "@/lib/auth";
import { logger } from "@/lib/logger";
import { isAdmin } from "@/lib/roles";
import { checkUrlTemplate, parseExtensionList } from "@/lib/apps/template";

// Settings → Apps. Admin-only, because registering an app sends it the catalog's files and, with {returnUrl}, lets it write to models. The operator is the reviewer here, the role Printables' staff play for their directory. See docs/architecture/apps.md.

export type AppInput = {
  name: string;
  urlTemplate: string;
  // Free-form, as typed (".3mf, step"); parsed by parseExtensionList.
  extensions: string;
  enabled: boolean;
};

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function requireAdmin(): Promise<{ userId: string } | { error: string }> {
  const session = await getSession();
  if (!session) return { error: "You must be signed in" };
  if (!isAdmin(session.user.role)) return { error: "Only admins can manage apps" };
  return { userId: session.user.id };
}

function validate(input: AppInput) {
  const name = input.name.trim();
  if (!name) return { error: "Give the app a name" } as const;
  if (name.length > 60) return { error: "Keep the name under 60 characters" } as const;
  const template = checkUrlTemplate(input.urlTemplate);
  if (!template.ok) return { error: template.error } as const;
  const extensions = parseExtensionList(input.extensions);
  if (!extensions.ok) return { error: extensions.error } as const;
  return {
    values: {
      name,
      urlTemplate: template.template,
      origin: template.origin,
      extensions: extensions.extensions,
      enabled: input.enabled,
    },
  } as const;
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
  return {};
}

// Deleting, like disabling, voids every save-back grant the app holds: the return route looks the app up on each request.
export async function deleteApp(id: string): Promise<{ error?: string }> {
  const admin = await requireAdmin();
  if ("error" in admin) return admin;
  if (!UUID_RE.test(id)) return { error: "App not found" };

  const deleted = await db.delete(apps).where(eq(apps.id, id)).returning({ id: apps.id });
  if (deleted.length === 0) return { error: "App not found" };
  logger.info({ appId: id, userId: admin.userId }, "App removed");
  revalidatePath("/settings/apps");
  return {};
}
