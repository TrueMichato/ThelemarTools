import fs from "node:fs";
import {HUB_REQUIRED_MIGRATION_VERSION} from "../../../server/src/migration-version.js";

const migrationSql = fs.readFileSync(
	new URL("../../../server/migrations/0015_member_provider_disclosure_consent.sql", import.meta.url),
	"utf8",
);
const migrationPolicy = JSON.parse(fs.readFileSync(
	new URL("../../../deploy/hub/migration-policy.json", import.meta.url),
	"utf8",
));
const postgresStore = fs.readFileSync(
	new URL("../../../server/src/postgres-hub-store.js", import.meta.url),
	"utf8",
);

describe("Hub provider-label disclosure migration contract", () => {
	it("adds a false-by-default preference and rotates its context when membership status changes", () => {
		expect(migrationSql).toMatch(
			/ALTER TABLE hub\.memberships\s+ADD COLUMN provider_labels_shared BOOLEAN NOT NULL DEFAULT FALSE,\s+ADD COLUMN provider_labels_consent_context UUID NOT NULL DEFAULT gen_random_uuid\(\);/,
		);
		expect(migrationSql).toMatch(/NEW\.provider_labels_shared := FALSE;/);
		expect(migrationSql).toMatch(/NEW\.provider_labels_consent_context := gen_random_uuid\(\);/);
		expect(migrationSql).toMatch(
			/BEFORE UPDATE OF status ON hub\.memberships[\s\S]*?WHEN \(OLD\.status IS DISTINCT FROM NEW\.status\)[\s\S]*?EXECUTE FUNCTION hub\.reset_provider_label_sharing_on_membership_transition\(\);/,
		);
		expect(migrationSql).not.toMatch(/CREATE TABLE|INSERT INTO|DROP COLUMN|DELETE FROM/i);
	});

	it("keeps compatibility explicitly proposed and requires the reserved migration version", () => {
		// Later reserved migrations (0016, ADR 0023) may raise the requirement; it must never fall below 0015.
		expect(Number(HUB_REQUIRED_MIGRATION_VERSION)).toBeGreaterThanOrEqual(15);
		expect(migrationPolicy.migrations["0015"]).toMatchObject({
			phase: "expand",
			previousAppCompatible: false,
		});
		expect(migrationPolicy.migrations["0015"].status).toBeUndefined();
		expect(migrationPolicy.migrations["0015"].notes).toMatch(/^PROPOSED:/);
	});

	it("keeps the current roster projector on an explicit non-identity allowlist", () => {
		const memberMapper = /function getMembership \(row\) \{([\s\S]*?)\n\}/.exec(postgresStore)?.[1];
		const memberProjection = /async _pListCampaignMembers \(\{([\s\S]*?)\n\tasync pListMembers/
			.exec(postgresStore)?.[1];

		expect(memberMapper).toBeDefined();
		expect(memberProjection).toBeDefined();
		expect(memberMapper).not.toMatch(/provider_labels_shared|provider_labels_consent_context|providerLabelsShared|providerLabelsConsentContext|subject|handle|email/i);
		expect(memberProjection).toMatch(/AND \$2::boolean/);
		expect(memberProjection).toMatch(/row\.identity_providers\.map\(provider => \(\{provider\}\)\)/);
		expect(memberProjection).not.toMatch(/provider_subject|provider_handle|provider_display_name|email/i);
	});
});
