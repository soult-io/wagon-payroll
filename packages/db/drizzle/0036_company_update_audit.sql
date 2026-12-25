CREATE INDEX "audit_events_action_entity_idx" ON "audit_events" USING btree ("action","entity_id","id");--> statement-breakpoint
-- Hand-appended (PAY-304, same doctrine as 0035): the company.update rows are
-- the history of the employer name and address on W-2s, and they decide who gets
-- a corrected W-2 — append-only. Other actions are not covered (the one-off
-- address encryption rewrites its own rows). TRUNCATE is not covered (tests
-- only; no app path truncates). Nor is an UPDATE that turns another row into one.
CREATE OR REPLACE FUNCTION audit_events_company_update_append_only() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'company.update audit events are append-only';
END;
$$;--> statement-breakpoint

CREATE TRIGGER "audit_events_company_update_no_update_delete"
  BEFORE UPDATE OR DELETE ON "audit_events"
  FOR EACH ROW WHEN (OLD.action = 'company.update')
  EXECUTE FUNCTION audit_events_company_update_append_only();
