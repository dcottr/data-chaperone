CREATE TABLE "thirdparty_connection" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"api_root" text NOT NULL,
	"key_file" jsonb NOT NULL,
	"act_as" text NOT NULL
);
