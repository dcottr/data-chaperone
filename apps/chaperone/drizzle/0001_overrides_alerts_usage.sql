CREATE TYPE "public"."chaperone_override_state" AS ENUM('paused', 'active');--> statement-breakpoint
CREATE TABLE "chaperone_usage" (
	"client_key" text NOT NULL,
	"operation" text NOT NULL,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chaperone_usage_client_key_operation_pk" PRIMARY KEY("client_key","operation")
);
--> statement-breakpoint
ALTER TABLE "chaperone_alert" ADD COLUMN "dedupe_key" text NOT NULL;--> statement-breakpoint
ALTER TABLE "chaperone_alert" ADD COLUMN "count" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "chaperone_rule" ADD COLUMN "override_state" "chaperone_override_state";--> statement-breakpoint
ALTER TABLE "chaperone_rule" ADD COLUMN "override_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "chaperone_settings" ADD COLUMN "rules_paused_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "chaperone_alert" ADD CONSTRAINT "chaperone_alert_dedupeKey_unique" UNIQUE("dedupe_key");