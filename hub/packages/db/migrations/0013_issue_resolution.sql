CREATE TABLE "issue_resolution" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"issue_id" text NOT NULL,
	"resolution" text NOT NULL,
	"note" text NOT NULL,
	"created_by" text,
	"applied_at" timestamp with time zone,
	"applied_run_id" uuid,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "issue_resolution" ADD CONSTRAINT "issue_resolution_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issue_resolution" ADD CONSTRAINT "issue_resolution_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issue_resolution" ADD CONSTRAINT "issue_resolution_applied_run_id_run_id_fk" FOREIGN KEY ("applied_run_id") REFERENCES "public"."run"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "issue_resolution_project_idx" ON "issue_resolution" USING btree ("project_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "issue_resolution_one_pending" ON "issue_resolution" USING btree ("project_id","issue_id") WHERE "issue_resolution"."applied_at" is null;