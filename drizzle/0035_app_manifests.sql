-- App manifests and permissions. "permissions" is the set an admin approved (open-files, create-models, save-versions; see src/lib/apps/permissions.ts), and the launch actions and the save-back route enforce it. Apps installed from a manifest keep where it was read, the approved copy and its SHA-256, so an update is only applied after an admin reviews what changed.
ALTER TABLE "apps" ADD COLUMN IF NOT EXISTS "permissions" text[] DEFAULT '{}' NOT NULL;
--> statement-breakpoint
ALTER TABLE "apps" ADD COLUMN IF NOT EXISTS "manifest_url" text;
--> statement-breakpoint
ALTER TABLE "apps" ADD COLUMN IF NOT EXISTS "manifest" jsonb;
--> statement-breakpoint
ALTER TABLE "apps" ADD COLUMN IF NOT EXISTS "manifest_digest" text;
--> statement-breakpoint
-- Apps added through the form before permissions existed get what their URLs already allowed (derivePermissions): an open URL receives files; {returnUrl} in it adds, replaces and creates; in the start URL it creates.
UPDATE "apps" SET "permissions" = ARRAY(
	SELECT p FROM unnest(ARRAY[
		CASE WHEN "url_template" IS NOT NULL THEN 'open-files' END,
		CASE WHEN "url_template" LIKE '%{returnUrl}%' OR "start_url_template" LIKE '%{returnUrl}%' THEN 'create-models' END,
		CASE WHEN "url_template" LIKE '%{returnUrl}%' THEN 'save-versions' END
	]) AS p WHERE p IS NOT NULL
) WHERE "manifest_url" IS NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "apps_manifest_url_unique" ON "apps" ("manifest_url") WHERE "manifest_url" IS NOT NULL;
