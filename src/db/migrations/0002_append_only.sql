CREATE FUNCTION dt_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
END $$;
--> statement-breakpoint
CREATE FUNCTION dt_guard_revision() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  derived text[] := ARRAY['embedding', 'embedding_model', 'search'];
BEGIN
  IF current_setting('app.redacting', true) = 'on' THEN RETURN NEW; END IF;
  IF (to_jsonb(NEW) - derived) IS DISTINCT FROM (to_jsonb(OLD) - derived) THEN
    RAISE EXCEPTION 'revisions is append-only';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER revisions_guard BEFORE UPDATE ON revisions FOR EACH ROW EXECUTE FUNCTION dt_guard_revision();
--> statement-breakpoint
CREATE TRIGGER revisions_no_delete BEFORE DELETE ON revisions FOR EACH ROW EXECUTE FUNCTION dt_append_only();
--> statement-breakpoint
CREATE TRIGGER audit_append_only BEFORE UPDATE OR DELETE ON audit_log FOR EACH STATEMENT EXECUTE FUNCTION dt_append_only();
--> statement-breakpoint
CREATE FUNCTION dt_guard_response() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('app.redacting', true) = 'on'
    AND (to_jsonb(NEW) - 'reason') = (to_jsonb(OLD) - 'reason') THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'responses is append-only';
END $$;
--> statement-breakpoint
CREATE TRIGGER responses_guard BEFORE UPDATE ON responses FOR EACH ROW EXECUTE FUNCTION dt_guard_response();
--> statement-breakpoint
CREATE TRIGGER responses_no_delete BEFORE DELETE ON responses FOR EACH ROW EXECUTE FUNCTION dt_append_only();
