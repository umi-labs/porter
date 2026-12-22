ALTER TYPE "public"."share_scope" ADD VALUE 'single-report';--> statement-breakpoint
ALTER TABLE "share_link" ADD COLUMN "report" text;