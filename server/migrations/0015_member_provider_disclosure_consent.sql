ALTER TABLE hub.memberships
	ADD COLUMN provider_labels_shared BOOLEAN NOT NULL DEFAULT FALSE,
	ADD COLUMN provider_labels_consent_context UUID NOT NULL DEFAULT gen_random_uuid();

CREATE FUNCTION hub.reset_provider_label_sharing_on_membership_transition ()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, hub
AS $$
BEGIN
	NEW.provider_labels_shared := FALSE;
	NEW.provider_labels_consent_context := gen_random_uuid();
	RETURN NEW;
END;
$$;

CREATE TRIGGER memberships_reset_provider_label_sharing_on_status_change
BEFORE UPDATE OF status ON hub.memberships
FOR EACH ROW
WHEN (OLD.status IS DISTINCT FROM NEW.status)
EXECUTE FUNCTION hub.reset_provider_label_sharing_on_membership_transition();
