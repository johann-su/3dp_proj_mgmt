-- The models an app has saved to, one row per app and model: what the app's page under /apps lists. Until now that page read app_launches, which only records launches that created a model, so a model an app was opened on and saved back to never showed up. Every successful save-back now writes this table; app_launches keeps only the "one model per launch" bookkeeping.
CREATE TABLE IF NOT EXISTS "app_models" (
	"app_id" uuid NOT NULL,
	"model_id" uuid NOT NULL,
	"created" boolean DEFAULT false NOT NULL,
	"file_id" uuid,
	"saved_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "app_models_app_id_model_id_pk" PRIMARY KEY("app_id","model_id")
);
--> statement-breakpoint
ALTER TABLE "app_models" ADD CONSTRAINT "app_models_app_id_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."apps"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "app_models" ADD CONSTRAINT "app_models_model_id_models_id_fk" FOREIGN KEY ("model_id") REFERENCES "public"."models"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "app_models" ADD CONSTRAINT "app_models_file_id_model_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."model_files"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
-- The models apps created so far. Saves onto existing models were never recorded (versions say "app" but not which one), so those appear with the app's next save to them.
INSERT INTO "app_models" ("app_id", "model_id", "created", "file_id", "saved_at")
SELECT "app_id", "model_id", true, "file_id", "claimed_at"
FROM "app_launches"
WHERE "app_id" IS NOT NULL AND "model_id" IS NOT NULL
ON CONFLICT DO NOTHING;
