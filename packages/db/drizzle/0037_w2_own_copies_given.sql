CREATE TABLE "w2_own_copies_given" (
	"id" serial PRIMARY KEY NOT NULL,
	"employee_id" integer NOT NULL,
	"tax_year" integer NOT NULL,
	"filed_revision" integer,
	"handed_on" date,
	"corrected" boolean,
	"takes_back" integer,
	"actor_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "w2_own_copies_given_key_uniq" UNIQUE("id","employee_id","tax_year"),
	CONSTRAINT "w2_own_copies_given_tax_year_check" CHECK ("w2_own_copies_given"."tax_year" BETWEEN 2026 AND 2100),
	CONSTRAINT "w2_own_copies_given_revision_check" CHECK ("w2_own_copies_given"."filed_revision" >= 1),
	CONSTRAINT "w2_own_copies_given_handed_on_check" CHECK ("w2_own_copies_given"."handed_on" >= make_date("w2_own_copies_given"."tax_year", 1, 1)),
	CONSTRAINT "w2_own_copies_given_takes_back_check" CHECK ("w2_own_copies_given"."takes_back" < "w2_own_copies_given"."id"),
	CONSTRAINT "w2_own_copies_given_kind_check" CHECK (("w2_own_copies_given"."takes_back" IS NULL AND "w2_own_copies_given"."handed_on" IS NOT NULL AND "w2_own_copies_given"."corrected" IS NOT NULL) OR ("w2_own_copies_given"."takes_back" IS NOT NULL AND "w2_own_copies_given"."handed_on" IS NULL AND "w2_own_copies_given"."corrected" IS NULL AND "w2_own_copies_given"."filed_revision" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "w2_own_copies_given" ADD CONSTRAINT "w2_own_copies_given_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "w2_own_copies_given" ADD CONSTRAINT "w2_own_copies_given_takes_back_fk" FOREIGN KEY ("takes_back","employee_id","tax_year") REFERENCES "public"."w2_own_copies_given"("id","employee_id","tax_year") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "w2_own_copies_given_takes_back_uniq" ON "w2_own_copies_given" USING btree ("takes_back");--> statement-breakpoint
CREATE INDEX "w2_own_copies_given_employee_year_idx" ON "w2_own_copies_given" USING btree ("employee_id","tax_year");--> statement-breakpoint
-- Hand-appended (PAY-317, same doctrine as 0036): the own copies, and the audit
-- events that say what was printed or given, are records: append-only.
CREATE OR REPLACE FUNCTION w2_own_copies_given_append_only() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'w2_own_copies_given is append-only';
END;
$$;--> statement-breakpoint

CREATE TRIGGER "w2_own_copies_given_no_update_delete"
  BEFORE UPDATE OR DELETE ON "w2_own_copies_given"
  FOR EACH ROW EXECUTE FUNCTION w2_own_copies_given_append_only();--> statement-breakpoint

CREATE OR REPLACE FUNCTION audit_events_w2_given_append_only() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit events of a W-2 as filed or an own copy are append-only';
END;
$$;--> statement-breakpoint

CREATE TRIGGER "audit_events_w2_given_no_update_delete"
  BEFORE UPDATE OR DELETE ON "audit_events"
  FOR EACH ROW WHEN (OLD.action IN (
    'w2_furnishing.printed_as_filed',
    'w2_furnishing.given_as_filed',
    'w2_furnishing.reprinted_as_filed',
    'w2_furnishing.own_copy_given',
    'w2_furnishing.own_copy_taken_back'
  ))
  EXECUTE FUNCTION audit_events_w2_given_append_only();
