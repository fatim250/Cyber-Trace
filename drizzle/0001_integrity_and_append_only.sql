-- CyberTrace v1.0.1 Integrity & Append-Only Migration
-- Idempotent migration: safe to re-run without dropping or altering existing records.

CREATE OR REPLACE FUNCTION "cybertrace_prevent_row_update"()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'CyberTrace integrity protection: updates are prohibited on append-only table %', TG_TABLE_NAME
    USING ERRCODE = 'integrity_constraint_violation';
END;
$$;

DROP TRIGGER IF EXISTS "custody_entries_prevent_update" ON "custody_entries";
CREATE TRIGGER "custody_entries_prevent_update"
  BEFORE UPDATE ON "custody_entries"
  FOR EACH ROW
  EXECUTE FUNCTION "cybertrace_prevent_row_update"();

DROP TRIGGER IF EXISTS "audit_logs_prevent_update" ON "audit_logs";
CREATE TRIGGER "audit_logs_prevent_update"
  BEFORE UPDATE ON "audit_logs"
  FOR EACH ROW
  EXECUTE FUNCTION "cybertrace_prevent_row_update"();

CREATE INDEX IF NOT EXISTS "cases_org_is_deleted_idx"
  ON "cases" USING btree ("organization_id", "is_deleted");

CREATE INDEX IF NOT EXISTS "custody_org_timestamp_idx"
  ON "custody_entries" USING btree ("organization_id", "timestamp");

CREATE INDEX IF NOT EXISTS "audit_org_action_idx"
  ON "audit_logs" USING btree ("organization_id", "action");

CREATE INDEX IF NOT EXISTS "evidence_org_case_id_idx"
  ON "evidence_items" USING btree ("organization_id", "case_id");

CREATE INDEX IF NOT EXISTS "events_org_case_id_idx"
  ON "timeline_events" USING btree ("organization_id", "case_id");
