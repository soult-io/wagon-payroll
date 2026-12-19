CREATE TABLE "w2_filed_figures" (
	"id" serial PRIMARY KEY NOT NULL,
	"filing_id" integer NOT NULL,
	"revision" integer NOT NULL,
	"employee_id" integer NOT NULL,
	"tax_year" integer NOT NULL,
	"hash_version" smallint NOT NULL,
	"boxes_hash" text NOT NULL,
	"figures" jsonb NOT NULL,
	"box15_ciphertexts" jsonb,
	"worksheet_hash" text NOT NULL,
	"source" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "w2_filed_figures_revision_check" CHECK ("w2_filed_figures"."revision" >= 1),
	CONSTRAINT "w2_filed_figures_tax_year_check" CHECK ("w2_filed_figures"."tax_year" BETWEEN 2020 AND 2100),
	CONSTRAINT "w2_filed_figures_boxes_hash_check" CHECK ("w2_filed_figures"."boxes_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "w2_filed_figures_worksheet_hash_check" CHECK ("w2_filed_figures"."worksheet_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "w2_filed_figures_hash_version_check" CHECK ("w2_filed_figures"."hash_version" IN (1, 2)),
	CONSTRAINT "w2_filed_figures_figures_check" CHECK (jsonb_typeof("w2_filed_figures"."figures") = 'object'),
	CONSTRAINT "w2_filed_figures_box15_check" CHECK ("w2_filed_figures"."box15_ciphertexts" IS NULL OR ("w2_filed_figures"."hash_version" = 2 AND jsonb_typeof("w2_filed_figures"."box15_ciphertexts") = 'object')),
	CONSTRAINT "w2_filed_figures_source_check" CHECK ("w2_filed_figures"."source" IN ('filed','corrected','reconstructed'))
);
--> statement-breakpoint
ALTER TABLE "w2_filed_figures" ADD CONSTRAINT "w2_filed_figures_filing_id_tax_filings_id_fk" FOREIGN KEY ("filing_id") REFERENCES "public"."tax_filings"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "w2_filed_figures" ADD CONSTRAINT "w2_filed_figures_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "w2_filed_figures_key_uniq" ON "w2_filed_figures" USING btree ("filing_id","revision","employee_id");--> statement-breakpoint
-- Hand-appended (PAY-236, same doctrine as 0029): the figures as filed with
-- SSA are a record — append-only. TRUNCATE is not covered (tests only; no app
-- path truncates). A future key rotation of box15_ciphertexts needs its own
-- path past this trigger.
CREATE OR REPLACE FUNCTION w2_filed_figures_append_only() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'w2_filed_figures is append-only';
END;
$$;--> statement-breakpoint

CREATE TRIGGER "w2_filed_figures_no_update_delete"
  BEFORE UPDATE OR DELETE ON "w2_filed_figures"
  FOR EACH ROW EXECUTE FUNCTION w2_filed_figures_append_only();
