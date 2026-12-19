ALTER TABLE "w2_filed_figures" ADD COLUMN "legal_name" text;--> statement-breakpoint
ALTER TABLE "w2_filed_figures" ADD COLUMN "ssn_status" text DEFAULT 'not_recorded' NOT NULL;--> statement-breakpoint
ALTER TABLE "w2_filed_figures" ADD COLUMN "ssn_ciphertext" text;--> statement-breakpoint
ALTER TABLE "w2_filed_figures" ADD COLUMN "ein_status" text DEFAULT 'not_recorded' NOT NULL;--> statement-breakpoint
ALTER TABLE "w2_filed_figures" ADD COLUMN "ein_ciphertext" text;--> statement-breakpoint
ALTER TABLE "w2_filed_figures" ADD CONSTRAINT "w2_filed_figures_ssn_status_check" CHECK ("w2_filed_figures"."ssn_status" IN ('recorded','missing','not_recorded') AND ("w2_filed_figures"."ssn_ciphertext" IS NOT NULL) = ("w2_filed_figures"."ssn_status" = 'recorded'));--> statement-breakpoint
ALTER TABLE "w2_filed_figures" ADD CONSTRAINT "w2_filed_figures_ein_status_check" CHECK ("w2_filed_figures"."ein_status" IN ('recorded','missing','not_recorded') AND ("w2_filed_figures"."ein_ciphertext" IS NOT NULL) = ("w2_filed_figures"."ein_status" = 'recorded'));--> statement-breakpoint
ALTER TABLE "w2_filed_figures" ADD CONSTRAINT "w2_filed_figures_ssn_ciphertext_check" CHECK ("w2_filed_figures"."ssn_ciphertext" ~ '^enc:v1:[A-Za-z0-9_-]{50,}$');--> statement-breakpoint
ALTER TABLE "w2_filed_figures" ADD CONSTRAINT "w2_filed_figures_ein_ciphertext_check" CHECK ("w2_filed_figures"."ein_ciphertext" ~ '^enc:v1:[A-Za-z0-9_-]{50,}$');