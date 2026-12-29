-- Apps: external web tools an admin registers under Settings → Apps. An app has a start URL (the Apps page's Open button), an open URL ("Open in <name>" on matching model files, with {fileUrl}), or both. With {returnUrl} in a URL the app can save files back, as a new model or onto the model it was opened from. "origin" is derived from the templates on save (both must share it) and is the CORS allowlist for the tokened file route and the save-back route. created_by is informational and survives the user's deletion. Save-back grants are stateless signed tokens. A version saved through one is recorded with reason 'app' (model_versions.reason is plain text, so that needs no change here).
CREATE TABLE IF NOT EXISTS "apps" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"start_url_template" text,
	"url_template" text,
	"origin" text NOT NULL,
	"extensions" text[] DEFAULT '{}' NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_by" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "apps" ADD CONSTRAINT "apps_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
-- One row per launch that created a model (mode=new), keyed by the launch id inside the save-back grant: it is what keeps a launch to one model across retries. model_id is null only while the creation is in progress.
CREATE TABLE IF NOT EXISTS "app_launches" (
	"id" uuid PRIMARY KEY NOT NULL,
	"app_id" uuid,
	"user_id" text NOT NULL,
	"model_id" uuid,
	"file_id" uuid,
	"claimed_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app_launches" ADD CONSTRAINT "app_launches_app_id_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."apps"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "app_launches" ADD CONSTRAINT "app_launches_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "app_launches" ADD CONSTRAINT "app_launches_model_id_models_id_fk" FOREIGN KEY ("model_id") REFERENCES "public"."models"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "app_launches" ADD CONSTRAINT "app_launches_file_id_model_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."model_files"("id") ON DELETE set null ON UPDATE no action;
