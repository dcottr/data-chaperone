CREATE TYPE "public"."chaperone_alert_status" AS ENUM('open', 'acknowledged', 'resolved');--> statement-breakpoint
CREATE TYPE "public"."chaperone_client_status" AS ENUM('active', 'suspended');--> statement-breakpoint
CREATE TYPE "public"."chaperone_phase" AS ENUM('token', 'request', 'event');--> statement-breakpoint
CREATE TABLE "chaperone_access_token" (
	"token_hash" text PRIMARY KEY NOT NULL,
	"client_id" uuid NOT NULL,
	"subject" text NOT NULL,
	"scopes" text[] NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "chaperone_admin_user" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"username" text NOT NULL,
	"password_hash" text NOT NULL,
	CONSTRAINT "chaperone_admin_user_username_unique" UNIQUE("username")
);
--> statement-breakpoint
CREATE TABLE "chaperone_alert" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"status" "chaperone_alert_status" DEFAULT 'open' NOT NULL,
	"summary" text NOT NULL,
	"client_id" uuid,
	"trace_query" text,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "chaperone_client" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"client_email" text NOT NULL,
	"key_id" text NOT NULL,
	"public_key" text NOT NULL,
	"allowed_scopes" text[] DEFAULT '{}' NOT NULL,
	"status" "chaperone_client_status" DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chaperone_client_clientEmail_unique" UNIQUE("client_email")
);
--> statement-breakpoint
CREATE TABLE "chaperone_hook_setting" (
	"hook_id" text PRIMARY KEY NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"priority" integer NOT NULL,
	"config" jsonb DEFAULT '{}'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "chaperone_rule" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"priority" integer NOT NULL,
	"phase" "chaperone_phase" NOT NULL,
	"condition" jsonb,
	"action" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "chaperone_settings" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"policy_version" integer DEFAULT 1 NOT NULL,
	"published_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "chaperone_access_token" ADD CONSTRAINT "chaperone_access_token_client_id_chaperone_client_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."chaperone_client"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chaperone_alert" ADD CONSTRAINT "chaperone_alert_client_id_chaperone_client_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."chaperone_client"("id") ON DELETE set null ON UPDATE no action;