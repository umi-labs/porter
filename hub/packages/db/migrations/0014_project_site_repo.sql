ALTER TABLE "project" ADD COLUMN "site_repo" text;--> statement-breakpoint
ALTER TABLE "project" ADD COLUMN "site_branch" text;--> statement-breakpoint
ALTER TABLE "project" ADD COLUMN "site_dir" text;--> statement-breakpoint
ALTER TABLE "project" ADD COLUMN "site_repo_set_by" text;--> statement-breakpoint
ALTER TABLE "project" ADD COLUMN "site_repo_set_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "project" ADD CONSTRAINT "project_site_repo_set_by_user_id_fk" FOREIGN KEY ("site_repo_set_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;