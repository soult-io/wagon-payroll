CREATE TABLE "w2_state_id_releases" (
	"id" serial PRIMARY KEY NOT NULL,
	"tax_year" integer NOT NULL,
	"state_code" text NOT NULL,
	"state_id_digest" text,
	"reason" text NOT NULL,
	"actor_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "w2_state_id_releases_tax_year_check" CHECK ("w2_state_id_releases"."tax_year" BETWEEN 2026 AND 2100),
	CONSTRAINT "w2_state_id_releases_state_code_check" CHECK ("w2_state_id_releases"."state_code" ~ '^[A-Z]{2}$'),
	CONSTRAINT "w2_state_id_releases_digest_check" CHECK ("w2_state_id_releases"."state_id_digest" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "w2_state_id_releases_reason_check" CHECK ("w2_state_id_releases"."reason" IN ('missing_state_id','state_id_unreadable','state_id_too_long'))
);
--> statement-breakpoint
-- Hand-appended (PAY-222, same doctrine as 0032): a release is a record of the
-- owner's choice — append-only. TRUNCATE is not covered (tests only; no app
-- path truncates).
CREATE OR REPLACE FUNCTION w2_state_id_releases_append_only() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'w2_state_id_releases is append-only';
END;
$$;--> statement-breakpoint

CREATE TRIGGER "w2_state_id_releases_no_update_delete"
  BEFORE UPDATE OR DELETE ON "w2_state_id_releases"
  FOR EACH ROW EXECUTE FUNCTION w2_state_id_releases_append_only();
