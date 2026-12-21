-- Apps: external web tools an admin registers under Settings → Apps. Members get "Open in <name>" on matching model files, and the app fetches the file through a short-lived tokened URL; with {returnUrl} in its template it can also save files back onto the model. "origin" is derived from the template on save and is the CORS allowlist for the tokened file route and the save-back route. created_by is informational and survives the user's deletion. Save-back grants are stateless signed tokens, so they need no table. A version saved through one is recorded with reason 'app' (model_versions.reason is plain text, so that needs no change here).
CREATE TABLE IF NOT EXISTS "apps" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"url_template" text NOT NULL,
	"origin" text NOT NULL,
	"extensions" text[] NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_by" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "apps" ADD CONSTRAINT "apps_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;
