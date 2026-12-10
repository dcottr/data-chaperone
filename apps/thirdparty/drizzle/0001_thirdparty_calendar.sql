CREATE TYPE "public"."thirdparty_calendar_kind" AS ENUM('room', 'user');--> statement-breakpoint
CREATE TABLE "thirdparty_calendar" (
	"calendar_id" text PRIMARY KEY NOT NULL,
	"kind" "thirdparty_calendar_kind" NOT NULL,
	"name" text NOT NULL,
	"capacity" integer
);
