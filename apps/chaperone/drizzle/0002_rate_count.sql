CREATE TABLE "chaperone_rate_count" (
	"client_id" text NOT NULL,
	"bucket" text NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "chaperone_rate_count_client_id_bucket_pk" PRIMARY KEY("client_id","bucket")
);
