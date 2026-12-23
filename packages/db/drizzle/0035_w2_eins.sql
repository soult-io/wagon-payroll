CREATE TABLE "w2_eins" (
	"id" serial PRIMARY KEY NOT NULL,
	"status" text NOT NULL,
	"ein_ciphertext" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "w2_eins_status_check" CHECK ("w2_eins"."status" IN ('recorded','missing','unknown') AND ("w2_eins"."ein_ciphertext" IS NOT NULL) = ("w2_eins"."status" = 'recorded')),
	CONSTRAINT "w2_eins_ciphertext_check" CHECK ("w2_eins"."ein_ciphertext" ~ '^enc:v1:[A-Za-z0-9_-]{50,}$')
);
--> statement-breakpoint
-- Hand-appended (PAY-299, same doctrine as 0034): the EINs W-2s were given
-- out with are a record — append-only. TRUNCATE is not covered (tests only;
-- no app path truncates).
CREATE OR REPLACE FUNCTION w2_eins_append_only() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'w2_eins is append-only';
END;
$$;--> statement-breakpoint

CREATE TRIGGER "w2_eins_no_update_delete"
  BEFORE UPDATE OR DELETE ON "w2_eins"
  FOR EACH ROW EXECUTE FUNCTION w2_eins_append_only();
