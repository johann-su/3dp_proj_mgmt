"use server";

import { revalidatePath } from "next/cache";
import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/db";
import { apps } from "@/db/schema";
import { getSession } from "@/lib/auth";
import { logger } from "@/lib/logger";
import { isAdmin } from "@/lib/roles";
import { checkAppConfig, type AppConfigInput } from "@/lib/apps/template";
import { derivePermissions, grantedPermissions, type AppPermission } from "@/lib/apps/permissions";
import {
  approvedPermissions,
  diffManifests,
  parseManifest,
  type ManifestDiff,
  type ParsedManifest,
} from "@/lib/apps/manifest";
import { fetchManifest } from "@/lib/apps/manifest-fetch";
import {
  isFirstPartyUrl,
  loadFirstParty,
  parseStoredManifest,
  type LoadedManifest,
} from "@/lib/apps/first-party";

// Settings → Apps. Admin-only, because registering an app sends it the catalog's files and, with {returnUrl}, lets it create and write models. The operator is the reviewer here, the role Printables' staff play for their directory. Apps come in two kinds: installed from a manifest the app publishes (the admin approves its permissions; see src/lib/apps/manifest.ts), or added manually through the form (permissions derived from the URLs). See docs/architecture/apps.md.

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

function refresh() {
  revalidatePath("/settings/apps");
  revalidatePath("/apps");
}

function validate(input: AppInput) {
  const checked = checkAppConfig(input);
  if (!checked.ok) return { error: checked.error } as const;
  return {
    values: {
      ...checked.config,
      permissions: derivePermissions(checked.config),
      enabled: input.enabled === true,
    },
  } as const;
}

// --- Manually added apps ------------------------------------------------------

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
    { appId: row.id, origin: result.values.origin, permissions: result.values.permissions, userId: admin.userId },
    "App registered",
  );
  refresh();
  return {};
}

// Edits a manually added app. An app installed from a manifest takes its URLs from the approved manifest, so it changes only through an update (applyAppUpdate).
export async function updateApp(id: string, input: AppInput): Promise<{ error?: string }> {
  const admin = await requireAdmin();
  if ("error" in admin) return admin;
  if (!UUID_RE.test(id)) return { error: "App not found" };
  const result = validate(input);
  if ("error" in result) return { error: result.error };

  const updated = await db
    .update(apps)
    .set({ ...result.values, updatedAt: new Date() })
    .where(and(eq(apps.id, id), isNull(apps.manifestUrl)))
    .returning({ id: apps.id });
  if (updated.length === 0) return { error: "App not found" };
  logger.info(
    { appId: id, origin: result.values.origin, permissions: result.values.permissions, userId: admin.userId },
    "App updated",
  );
  refresh();
  return {};
}

// --- Both kinds ------------------------------------------------------------------

// Disabling voids every save-back grant the app holds, at once: the return route looks the app up on each request.
export async function setAppEnabled(id: string, enabled: boolean): Promise<{ error?: string }> {
  const admin = await requireAdmin();
  if ("error" in admin) return admin;
  if (!UUID_RE.test(id)) return { error: "App not found" };
  const updated = await db
    .update(apps)
    .set({ enabled: enabled === true, updatedAt: new Date() })
    .where(eq(apps.id, id))
    .returning({ id: apps.id });
  if (updated.length === 0) return { error: "App not found" };
  logger.info({ appId: id, enabled, userId: admin.userId }, enabled ? "App enabled" : "App disabled");
  refresh();
  return {};
}

// Deleting, like disabling, voids every save-back grant the app holds. Models it created stay; their launch records lose the app reference.
export async function deleteApp(id: string): Promise<{ error?: string }> {
  const admin = await requireAdmin();
  if ("error" in admin) return admin;
  if (!UUID_RE.test(id)) return { error: "App not found" };

  const deleted = await db.delete(apps).where(eq(apps.id, id)).returning({ id: apps.id });
  if (deleted.length === 0) return { error: "App not found" };
  logger.info({ appId: id, userId: admin.userId }, "App removed");
  refresh();
  return {};
}

// --- Installed from a manifest ---------------------------------------------------

// What the admin reviews before installing or updating. `digest` pins the exact bytes: installing re-fetches the manifest and refuses if it changed in between, so what gets stored is what was shown.
export type ManifestReview = {
  manifest: ParsedManifest;
  digest: string;
  // The name to prefill: the manifest's on install; on an update, the admin's own name if they gave it one, otherwise the manifest's (which may have changed).
  suggestedName: string;
  // On an update: what changes against the approved version, the optional permissions approved so far, and whether the file is byte-for-byte the approved one.
  diff?: ManifestDiff;
  approvedOptional?: AppPermission[];
  unchanged?: boolean;
};

// The name the app goes by in this catalog. Admins may name an app themselves, as Jellyfin lets them name repositories; empty means the manifest's.
function displayName(chosen: string | undefined, manifest: ParsedManifest): string | { error: string } {
  const name = (chosen ?? "").trim() || manifest.name;
  return name.length > 60 ? { error: "Keep the name under 60 characters" } : name;
}

// A first-party manifest comes from the bundle; anything else is fetched, from wherever it is hosted, and must pass the same validation.
async function loadManifest(url: string): Promise<LoadedManifest | { error: string }> {
  if (isFirstPartyUrl(url)) return loadFirstParty(url);
  const fetched = await fetchManifest(url);
  if ("error" in fetched) return fetched;
  const parsed = parseManifest(fetched.text, fetched.url);
  if (!parsed.ok) return { error: `${fetched.url}: ${parsed.error}` };
  return { manifest: parsed.value, digest: fetched.digest, raw: JSON.parse(fetched.text) };
}

// Reviews a third-party manifest (pasted URL) or, given a first-party id's URL (`first-party:<id>`), one that ships with print-vault.
export async function previewAppManifest(url: string): Promise<ManifestReview | { error: string }> {
  const admin = await requireAdmin();
  if ("error" in admin) return admin;
  const loaded = await loadManifest(url);
  if ("error" in loaded) return loaded;
  const existing = await db.query.apps.findFirst({
    where: eq(apps.manifestUrl, loaded.manifest.manifestUrl),
    columns: { name: true },
  });
  if (existing) {
    return { error: `${existing.name} is already installed from this manifest — use Check for update on it` };
  }
  return { manifest: loaded.manifest, digest: loaded.digest, suggestedName: loaded.manifest.name };
}

export async function installAppFromManifest(input: {
  manifestUrl: string;
  digest: string;
  optional: string[];
  name?: string;
}): Promise<{ error?: string }> {
  const admin = await requireAdmin();
  if ("error" in admin) return admin;
  const loaded = await loadManifest(input.manifestUrl);
  if ("error" in loaded) return loaded;
  if (loaded.digest !== input.digest) {
    return { error: "The manifest changed since you reviewed it. Look it up again and review the new version." };
  }
  const m = loaded.manifest;
  const existing = await db.query.apps.findFirst({
    where: eq(apps.manifestUrl, m.manifestUrl),
    columns: { id: true },
  });
  if (existing) return { error: "This app is already installed" };
  const name = displayName(input.name, m);
  if (typeof name !== "string") return name;

  const permissions = approvedPermissions(m, input.optional ?? []);
  const [row] = await db
    .insert(apps)
    .values({
      name,
      description: m.description,
      startUrlTemplate: m.startUrlTemplate,
      urlTemplate: m.urlTemplate,
      origin: m.origin,
      extensions: m.extensions,
      permissions,
      manifestUrl: m.manifestUrl,
      manifest: loaded.raw,
      manifestDigest: loaded.digest,
      enabled: true,
      createdBy: admin.userId,
    })
    .returning({ id: apps.id });
  logger.info(
    { appId: row.id, manifestUrl: m.manifestUrl, permissions, userId: admin.userId },
    "App installed from a manifest",
  );
  refresh();
  return {};
}

export async function checkAppUpdate(id: string): Promise<ManifestReview | { error: string }> {
  const admin = await requireAdmin();
  if ("error" in admin) return admin;
  if (!UUID_RE.test(id)) return { error: "App not found" };
  const app = await db.query.apps.findFirst({ where: eq(apps.id, id) });
  if (!app?.manifestUrl) return { error: "App not found" };

  const loaded = await loadManifest(app.manifestUrl);
  if ("error" in loaded) return loaded;
  // The approved copy, parsed the same way as the fresh one so they compare like-for-like.
  const approved = parseStoredManifest(app.manifest, app.manifestUrl);
  const granted = grantedPermissions(app.permissions);
  return {
    manifest: loaded.manifest,
    digest: loaded.digest,
    // A name the admin chose survives updates; one that was just the manifest's follows it.
    suggestedName: approved && app.name !== approved.name ? app.name : loaded.manifest.name,
    unchanged: loaded.digest === app.manifestDigest,
    diff: approved
      ? diffManifests(approved, granted, loaded.manifest)
      : { wider: [], other: ["The approved copy couldn't be read, so review everything"] },
    approvedOptional: granted.filter((p) => loaded.manifest.optional.includes(p)),
  };
}

// Applies a reviewed update, or a new choice of optional permissions on the same manifest. Like installing, it re-fetches and requires the reviewed bytes.
export async function applyAppUpdate(input: {
  id: string;
  digest: string;
  optional: string[];
  name?: string;
}): Promise<{ error?: string }> {
  const admin = await requireAdmin();
  if ("error" in admin) return admin;
  if (!UUID_RE.test(input.id)) return { error: "App not found" };
  const app = await db.query.apps.findFirst({ where: eq(apps.id, input.id) });
  if (!app?.manifestUrl) return { error: "App not found" };

  const loaded = await loadManifest(app.manifestUrl);
  if ("error" in loaded) return loaded;
  if (loaded.digest !== input.digest) {
    return { error: "The manifest changed since you reviewed it. Check for an update again." };
  }
  const m = loaded.manifest;
  const name = displayName(input.name, m);
  if (typeof name !== "string") return name;
  const permissions = approvedPermissions(m, input.optional ?? []);
  await db
    .update(apps)
    .set({
      name,
      description: m.description,
      startUrlTemplate: m.startUrlTemplate,
      urlTemplate: m.urlTemplate,
      origin: m.origin,
      extensions: m.extensions,
      permissions,
      manifest: loaded.raw,
      manifestDigest: loaded.digest,
      updatedAt: new Date(),
    })
    .where(eq(apps.id, app.id));
  logger.info(
    { appId: app.id, manifestUrl: m.manifestUrl, permissions, userId: admin.userId },
    "App updated from its manifest",
  );
  refresh();
  return {};
}
