import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const ROOT = process.cwd();

const MUTATIONS = [
	{
		name: "healing-word-contradictory-record-uid",
		file: "js/hub/hub-healing-word-spells.js",
		from: "&& (spell.uid == null || (typeof spell.uid === \"string\" && norm(spell.uid) === sourceEntity.uid))",
		to: "&& true",
		test: "test/jest/hub/HubHealingWordAuthority.test.js",
		pattern: "rejects contradictory uid",
	},
	{
		name: "healing-word-unreviewed-record-brew",
		file: "js/hub/hub-healing-word-spells.js",
		from: "&& spell.brewBundleVersionId == null && spell.brewContentHash == null",
		to: "&& true",
		test: "test/jest/hub/HubHealingWordAuthority.test.js",
		pattern: "rejects contradictory brew",
	},
	{
		name: "lay-on-hands-contradictory-resource-provenance",
		file: "server/src/semantic-operation-registry.js",
		from: "|| !hasReviewedLayOnHandsResourceProvenance(resource)",
		to: "|| false",
		test: "test/jest/hub/HubHealingWordAuthority.test.js",
		pattern: "rejects already persisted contradictory resource",
	},
	{
		name: "lay-on-hands-name-only-acquisition",
		file: "js/charactersheet/charactersheet-state.js",
		from: "const candidates = [...new Set([...linked, ...qualified])];",
		to: "const candidates = linked.length ? linked : named;",
		test: "test/jest/charactersheet/CharacterSheetLayOnHandsBinding.test.js",
		pattern: "never appropriates an explicit PHB manual pool",
	},
	{
		name: "lay-on-hands-ambiguous-legacy-ownership",
		file: "js/charactersheet/charactersheet-state.js",
		from: "if (!resource && named.some(entry => !isExplicitPhbPool(entry))) {",
		to: "if (false) {",
		test: "test/jest/charactersheet/CharacterSheetLayOnHandsBinding.test.js",
		pattern: "leaves ambiguous name-only legacy ownership",
	},
	{
		name: "lay-on-hands-http-ten-point-ceiling",
		file: "server/src/app.js",
		from: "amount: {type: \"integer\", minimum: 1, maximum: 100},\n\t\t\t\t\t\t\tcastLevel: {type: \"integer\", minimum: 1, maximum: 9},\n\t\t\t\t\t\t},\n\t\t\t\t\t},\n\t\t\t\t\ttargetRef: {type: \"string\", format: \"uuid\"},",
		to: "amount: {type: \"integer\", minimum: 1, maximum: 10},\n\t\t\t\t\t\t\tcastLevel: {type: \"integer\", minimum: 1, maximum: 9},\n\t\t\t\t\t\t},\n\t\t\t\t\t},\n\t\t\t\t\ttargetRef: {type: \"string\", format: \"uuid\"},",
		test: "test/jest/hub/HubHealingWordAuthority.test.js",
		pattern: "authenticated protocol4 HTTP",
	},
	{
		name: "healing-word-xphb-mass-double-upcast",
		file: "js/hub/hub-healing-word-spells.js",
		from: "dicePerHigherLevel: 1, effectTemplateId: \"spell.mass-healing-word.heal\"",
		to: "dicePerHigherLevel: 2, effectTemplateId: \"spell.mass-healing-word.heal\"",
		test: "test/jest/hub/HubHealingWordTemplates.test.js",
		pattern: "matches exact checked-in base/upcast",
	},
	{
		name: "healing-word-mass-eight-targets",
		file: "js/hub/hub-healing-word-spells.js",
		from: "maxTargets: 6",
		to: "maxTargets: 8",
		test: "test/jest/hub/HubHealingWordTemplates.test.js",
		pattern: "permits six, rejects seven/eight",
	},
	{
		name: "healing-word-preparation-bypass",
		file: "server/src/semantic-operation-registry.js",
		from: "if (model === \"prepared\") return spell.prepared === true || spell.alwaysPrepared === true;",
		to: "if (model === \"prepared\") return true;",
		test: "test/jest/hub/HubHealingWordTemplates.test.js",
		pattern: "fails closed for malformed choices",
	},
	{
		name: "healing-word-mass-singular-route",
		file: "server/src/semantic-operation-registry.js",
		from: "if (template.multiTargetOnly) {",
		to: "if (false && template.multiTargetOnly) {",
		test: "test/jest/hub/HubHealingWordTemplates.test.js",
		pattern: "permits six, rejects seven/eight",
	},
	{
		name: "healing-word-wrong-minimum-one-floor",
		file: "server/src/semantic-operation-registry.js",
		from: "return {kind: \"hp.heal\", arguments: {amount: Math.max(count, amount)}};",
		to: "return {kind: \"hp.heal\", arguments: {amount: Math.max(1, amount)}};",
		test: "test/jest/hub/HubHealingWordTemplates.test.js",
		pattern: "applies the A5 selected-dice floor",
	},
	{
		name: "healing-word-omit-dice-floor",
		file: "server/src/semantic-operation-registry.js",
		from: "return {kind: \"hp.heal\", arguments: {amount: Math.max(count, amount)}};",
		to: "return {kind: \"hp.heal\", arguments: {amount}};",
		test: "test/jest/hub/HubHealingWordTemplates.test.js",
		pattern: "applies the A5 selected-dice floor",
	},
	{
		name: "healing-word-two-slot-cost",
		file: "server/src/semantic-operation-registry.js",
		from: "components: [{kind: \"spell_slot\", pool: \"standard\", level: choice.castLevel, amount: 1}],\n\t\t}),\n\t\tderiveOperation: ({sourceCharacter, choice, effectResolutionSeed}) => {\n\t\t\tconst count = dice",
		to: "components: [{kind: \"spell_slot\", pool: \"standard\", level: choice.castLevel, amount: 2}],\n\t\t}),\n\t\tderiveOperation: ({sourceCharacter, choice, effectResolutionSeed}) => {\n\t\t\tconst count = dice",
		test: "test/jest/hub/HubHealingWordTemplates.test.js",
		pattern: "matches exact checked-in base/upcast",
	},
	{
		name: "multi-finalize-requires-closed-collection",
		file: "js/charactersheet/charactersheet-peer-targeting.js",
		from: "(kind === \"cancel\" ? operation.capabilities?.canCancel !== true : operation.capabilities?.canFinalize !== true)",
		to: "(kind === \"cancel\" ? operation.capabilities?.canCancel !== true : operation.status !== \"awaiting_source_selection\" || operation.capabilities?.canFinalize !== true)",
		test: "test/jest/charactersheet/CharacterSheetMultiTarget.test.js",
		pattern: "finalizes the approved subset when the server allows it before every owner answers",
	},
	{
		name: "multi-finalize-silent-during-revalidation",
		file: "js/charactersheet/charactersheet-peer-targeting.js",
		from: "\t\tif (this._isAuthorityRevalidating) {\n\t\t\taction.error = \"Campaign status was refreshing",
		to: "\t\tif (this._isAuthorityRevalidating) return false;\n\t\tif (false) {\n\t\t\taction.error = \"Campaign status was refreshing",
		test: "test/jest/charactersheet/CharacterSheetMultiTarget.test.js",
		pattern: "explains instead of silently ignoring a finalize click during authority revalidation",
	},
	{
		name: "multi-late-approval-left-unselected",
		file: "js/charactersheet/charactersheet-peer-targeting.js",
		from: "\t\t\t...[...approvedIds].filter(id => !previouslyApproved.has(id)),\n",
		to: "",
		test: "test/jest/charactersheet/CharacterSheetMultiTarget.test.js",
		pattern: "selects a candidate who approves after the cast",
	},
	{
		name: "healing-word-browser-eight-targets",
		file: "js/charactersheet/charactersheet-peer-targeting.js",
		from: "const maxTargets = Math.min(descriptor.maxTargets || 8, 8);",
		to: "const maxTargets = 8;",
		test: "test/jest/charactersheet/CharacterSheetMultiTarget.test.js",
		pattern: "routes production.*six-candidate limit",
	},
	{
		name: "healing-word-mass-fenced-local-fallback",
		file: "js/charactersheet/charactersheet-peer-targeting.js",
		from: "&& (isSupportedSpellShape || descriptor)",
		to: "&& isSupportedSpellShape",
		test: "test/jest/charactersheet/CharacterSheetMultiTarget.test.js",
		pattern: "installed-authority fence",
	},
	{
		name: "healing-word-browser-unprepared-source",
		file: "js/hub/hub-healing-word-spells.js",
		from: ") return spell.prepared === true || spell.alwaysPrepared === true;",
		to: ") return true;",
		test: "test/jest/hub/HubHealingWordTemplates.test.js",
		pattern: "owner-side guard agrees with server source authority",
	},
	{
		name: "healing-word-mass-unchecked-source",
		file: "js/charactersheet/charactersheet-peer-targeting.js",
		from: "\t\tif (this._showUncastableSpellSource(spell)) return {handled: true, proposed: false};\n\t\tconst token = {generation: this._generation, characterId: this._characterId, isMulti: true};",
		to: "\t\tconst token = {generation: this._generation, characterId: this._characterId, isMulti: true};",
		test: "test/jest/charactersheet/CharacterSheetMultiTarget.test.js",
		pattern: "explains instead of sending",
	},
	{
		name: "healing-word-silent-definitive-rejection",
		file: "js/charactersheet/charactersheet-peer-targeting.js",
		from: "if (retiredError) this._loadError = retiredError;",
		to: "",
		test: "test/jest/charactersheet/CharacterSheetMultiTarget.test.js",
		pattern: "definitive multi-target rejection visible",
	},
	{
		name: "skip-current-role-recheck",
		file: "server/src/memory-hub-store.js",
		from: "if (submittedOperation) {\n\t\t\tif (![\"dm\", \"co_dm\"].includes(membership.role)) {",
		to: "if (submittedOperation) {\n\t\t\tif (false) {",
		test: "test/jest/hub/HubSemanticOperations.test.js",
		pattern: "allows co-DM direct operations",
	},
	{
		name: "event-before-canonical-revision",
		file: "server/src/memory-hub-store.js",
		from: "this._setCharacterData({character: target, data});\n\t\t\ttarget.revision++;\n\t\t\ttarget.updatedAt = now.toISOString();",
		to: "this._setCharacterData({character: target, data});\n\t\t\ttarget.updatedAt = now.toISOString();",
		test: "test/jest/hub/HubSemanticOperations.test.js",
		pattern: "applies DM operations atomically",
	},
	{
		name: "changed-body-idempotency",
		file: "server/src/memory-hub-store.js",
		from: "if (prior.actorAccountId !== accountId || prior.requestHash !== normalized.requestHash) {",
		to: "if (prior.actorAccountId !== accountId) {",
		test: "test/jest/hub/HubSemanticOperations.test.js",
		pattern: "applies DM operations atomically",
	},
	{
		name: "projected-fields-in-invalidation",
		file: "server/src/memory-hub-store.js",
		from: "type: \"character.projection.invalidated\",\n\t\t\taggregateType: \"campaign\",\n\t\t\taggregateId: character.campaignId,\n\t\t\taggregateRevision: null,\n\t\t\tvisibility: \"explicit_accounts\",\n\t\t\tvisibleAccountIds,\n\t\t\tpayload: {},",
		to: "type: \"character.projection.invalidated\",\n\t\t\taggregateType: \"campaign\",\n\t\t\taggregateId: character.campaignId,\n\t\t\taggregateRevision: null,\n\t\t\tvisibility: \"explicit_accounts\",\n\t\t\tvisibleAccountIds,\n\t\t\tpayload: {characterId: character.id},",
		test: "test/jest/hub/HubSemanticOperations.test.js",
		pattern: "applies DM operations atomically",
	},
	{
		name: "apply-with-unknown-coverage",
		file: "js/hub/hub-character-operation-reconciler.js",
		from: "if (!Number.isInteger(revision)) return TRACK_DECISION.RESYNC;",
		to: "if (!Number.isInteger(revision)) return TRACK_DECISION.APPLY;",
		test: "test/jest/hub/HubCharacterOperationReconciler.test.js",
		pattern: "requires a resync when any single track",
	},
	{
		name: "omit-live-track",
		file: "js/hub/hub-http-character-repository.js",
		from: "if (liveData !== undefined) tracks.live = {data: liveData, coverage: book.live};",
		to: "if (false && liveData !== undefined) tracks.live = {data: liveData, coverage: book.live};",
		test: "test/jest/hub/HubCharacterOperationReconciliation.test.js",
		pattern: "advances the accepted base and the live document together",
	},
	{
		name: "adopt-unchanged-live-track",
		file: "js/hub/hub-http-character-repository.js",
		from: "if (Object.hasOwn(plan.staged, \"live\") && plan.changedTracks?.live !== false && typeof fnAdoptLive === \"function\") {",
		to: "if (Object.hasOwn(plan.staged, \"live\") && typeof fnAdoptLive === \"function\") {",
		test: "test/jest/hub/HubCharacterOperationReconciliation.test.js",
		pattern: "advances no-op coverage without adopting an unchanged live document",
	},
	{
		name: "omit-latest-submitted-track",
		file: "js/hub/hub-http-character-repository.js",
		from: "if (this._latestSubmitted.has(canonicalId)) tracks.latestSubmitted = {data: this._latestSubmitted.get(canonicalId), coverage: book.latestSubmitted};",
		to: "if (false) tracks.latestSubmitted = {data: this._latestSubmitted.get(canonicalId), coverage: book.latestSubmitted};",
		test: "test/jest/hub/HubCharacterOperationReconciliation.test.js",
		pattern: "carries a target leg through the in-flight latest-submitted track",
	},
	{
		name: "omit-recovery-track",
		file: "js/hub/hub-http-character-repository.js",
		from: "for (const [index, command] of (recoveryQueueEntry?.queue || []).entries()) {\n\t\t\tworking[this._getRecoveryCommandTrackName({index, part: \"base\"})]",
		to: "for (const [index, command] of [].entries()) {\n\t\t\tworking[this._getRecoveryCommandTrackName({index, part: \"base\"})]",
		test: "test/jest/hub/HubCharacterOperationReconciliation.test.js",
		pattern: "advances every queued command through a multi-operation resync",
	},
	{
		name: "omit-post-await-character-fence",
		file: "js/charactersheet/charactersheet.js",
		from: "fnDeliver: () => {\n\t\t\t\tif (!_isHubOperationScopeCurrent(this, scope)) return false;\n\t\t\t\tconst isAuthorityStale",
		to: "fnDeliver: () => {\n\t\t\t\tconst isAuthorityStale",
		test: "test/jest/charactersheet/CharacterSheetRealtimeApply.test.js",
		pattern: "fences a queued approval response after realtime access is lost",
	},
	{
		name: "duplicate-render-and-notice",
		file: "js/charactersheet/charactersheet.js",
		from: "case \"suppressed\":\n\t\t\t\tif (event.leg !== \"source\") this._hubEffects?.onAuthoritativeCoverage({operationId: event.operationId});",
		to: "case \"suppressed\":\n\t\t\t\tif (event.payload?.operation) this._hubEffects?.onApplied({operation: event.payload.operation});",
		test: "test/jest/charactersheet/CharacterSheetRealtimeApply.test.js",
		pattern: "deduplicates an approval response when its socket edge wins the race",
	},
	{
		name: "source-cost-mutate-before-resolve",
		file: "js/hub/hub-source-costs.js",
		from: "const resolved = resolveSourceCost({data, sourceCost});\n\tconst out = structuredClone(data);",
		to: "const out = structuredClone(data);\n\tconst resolved = {sourceCost: normalizeSourceCost(sourceCost), footprint: getSourceCostMutationFootprint(sourceCost)};",
		test: "test/jest/hub/HubSourceCosts.test.js",
		pattern: "resolves every component before staging any mutation",
	},
	{
		name: "source-cost-allow-ambiguous-entry",
		file: "js/hub/hub-source-costs.js",
		from: "if (matches.length !== 1) failUnavailable();",
		to: "if (!matches.length) failUnavailable();",
		test: "test/jest/hub/HubSourceCosts.test.js",
		pattern: "binds item costs to one exact entry",
	},
	{
		name: "source-cost-allow-unsafe-zero-removal",
		file: "js/hub/hub-source-costs.js",
		from: "if (quantity === component.amount && hasUnsafeZeroQuantityLink({data, entry})) failUnavailable();",
		to: "if (false && quantity === component.amount && hasUnsafeZeroQuantityLink({data, entry})) failUnavailable();",
		test: "test/jest/hub/HubSourceCosts.test.js",
		pattern: "allows safe full-stack consumption",
	},
	{
		name: "source-cost-omit-feature-mirror-validation",
		file: "js/hub/hub-source-costs.js",
		from: "if (featurePool.current !== pool.current || featurePool.max !== pool.max) failUnavailable();",
		to: "if (false) failUnavailable();",
		test: "test/jest/hub/HubSourceCosts.test.js",
		pattern: "requires one exact feature resource",
	},
	{
		name: "source-cost-omit-innate-mirror",
		file: "js/hub/hub-source-costs.js",
		from: "if (innateSpell) innateSpell.uses.current = resource.current;",
		to: "if (false && innateSpell) innateSpell.uses.current = resource.current;",
		test: "test/jest/hub/HubSourceCosts.test.js",
		pattern: "requires one exact feature resource",
	},
	{
		name: "source-cost-remove-permanent-invalidation",
		file: "server/src/memory-hub-store.js",
		from: "if (hasSourceCostBindingChanged({\n\t\t\t\tbeforeData: character.data,",
		to: "if (false && hasSourceCostBindingChanged({\n\t\t\t\tbeforeData: character.data,",
		test: "test/jest/hub/HubPeerSourceCostsAuthority.test.js",
		pattern: "permanently invalidates consent",
	},
	{
		name: "source-cost-skip-rederivation-check",
		file: "server/src/memory-hub-store.js",
		from: "!isCanonicalEqual(derived.operation, expectedOperation)",
		to: "false",
		test: "test/jest/hub/HubPeerSourceCostsAuthority.test.js",
		pattern: "rederives the pinned effect",
	},
	{
		name: "source-cost-leak-to-target-event",
		file: "server/src/memory-hub-store.js",
		from: "...(operation.sourceCost ? {leg: \"target\"} : {}),",
		to: "...(operation.sourceCost ? {leg: \"target\", sourceCost: copy(operation.sourceCost)} : {}),",
		test: "test/jest/hub/HubPeerSourceCostsAuthority.test.js",
		pattern: "atomically spends one slot",
	},
	{
		name: "named-modifier-replay-skips-current-role",
		file: "server/src/memory-hub-store.js",
		from: "\t\tif (submittedOperation) {\n\t\t\tif (![\"dm\", \"co_dm\"].includes(membership.role)) {",
		to: "\t\tif (submittedOperation) {\n\t\t\tif (!prior && ![\"dm\", \"co_dm\"].includes(membership.role)) {",
		test: "test/jest/hub/HubSemanticOperations.test.js",
		pattern: "shapes named-modifier exact retries",
	},
	{
		name: "named-modifier-event-visible-to-peers",
		file: "server/src/memory-hub-store.js",
		from: "if (!character || (![\"dm\", \"co_dm\"].includes(role) && character.ownerAccountId !== accountId)) return null;\n\t\t\treturn {...event, visibleAccountIds: null, payload: copy(event.payload)};",
		to: "if (!character) return null;\n\t\t\treturn {...event, visibleAccountIds: null, payload: copy(event.payload)};",
		test: "test/jest/hub/HubSemanticOperations.test.js",
		pattern: "shapes named-modifier exact retries",
	},
	{
		name: "named-modifier-type-allowlist-widened",
		file: "js/hub/hub-semantic-operations.js",
		from: "const _SEMANTIC_MODIFIER_TYPES = new Set([\n\t\"d20:all\",",
		to: "const _SEMANTIC_MODIFIER_TYPES = new Set([\n\t\"d20:all\", \"hp:max\",",
		test: "test/jest/hub/HubNamedModifierOperations.test.js",
		pattern: "rejects unsupported modifier grammar",
	},
	{
		name: "named-modifier-field-allowlist-bypass",
		file: "js/hub/hub-semantic-operations.js",
		from: "const unknown = Object.keys(value).filter(key => !_MODIFIER_FIELDS.has(key));",
		to: "const unknown = [];",
		test: "test/jest/hub/HubNamedModifierOperations.test.js",
		pattern: "rejects unsupported modifier grammar",
	},
	{
		name: "named-modifier-edits-feature-backed-entry",
		file: "js/hub/hub-semantic-operations.js",
		from: "if (!isManualModifier(modifier)) {",
		to: "if (false) {",
		test: "test/jest/hub/HubNamedModifierOperations.test.js",
		pattern: "never edits feature-backed modifiers",
	},
	{
		name: "named-modifier-protocol-6-admission",
		file: "server/src/app.js",
		from: "const requiredProtocolVersion = isProtocol7Operation ? HUB_PROTOCOL_7_VERSION : HUB_PROTOCOL_6_VERSION;",
		to: "const requiredProtocolVersion = HUB_PROTOCOL_6_VERSION;",
		test: "test/jest/hub/HubSemanticOperations.test.js",
		pattern: "applies version-2 named modifier actions",
	},
	{
		name: "omit-post-commit-authorization-teardown",
		file: "js/hub/hub-page.js",
		from: "if (campaignAuthorizationErrorHandler?.(refreshError)) return;",
		to: "",
		test: "test/jest/hub/HubDmEffectSubmission.test.js",
		pattern: "fences private campaign data",
	},
	{
		name: "reviewed-peer-xphb-prayer-six-targets",
		file: "js/hub/hub-reviewed-peer-spells.js",
		from: "maxTargets: 5,",
		to: "maxTargets: 6,",
		test: "test/jest/hub/HubReviewedPeerSpellTemplates.test.js",
		pattern: "heals the exact dice count, modifier and cap",
	},
	{
		name: "reviewed-peer-xphb-prayer-adds-modifier",
		file: "js/hub/hub-reviewed-peer-spells.js",
		from: "hasModifier: false,",
		to: "hasModifier: true,",
		test: "test/jest/hub/HubReviewedPeerSpellTemplates.test.js",
		pattern: "heals the exact dice count, modifier and cap",
	},
	{
		name: "reviewed-peer-xphb-mass-cure-three-dice",
		file: "js/hub/hub-reviewed-peer-spells.js",
		from: "dice: 5,",
		to: "dice: 3,",
		test: "test/jest/hub/HubReviewedPeerSpellTemplates.test.js",
		pattern: "heals the exact dice count, modifier and cap",
	},
	{
		name: "reviewed-peer-heal-no-upcast",
		file: "server/src/semantic-operation-registry.js",
		from: "amount: amount + amountPerHigherLevel * (choice.castLevel - level)",
		to: "amount: amount",
		test: "test/jest/hub/HubReviewedPeerSpellTemplates.test.js",
		pattern: "restores exactly 70 HP",
	},
	{
		name: "reviewed-peer-heal-dice-minimum-floor",
		file: "server/src/semantic-operation-registry.js",
		from: "Math.max(1, amount)",
		to: "Math.max(count, amount)",
		test: "test/jest/hub/HubReviewedPeerSpellTemplates.test.js",
		pattern: "floors the total at 1 HP",
	},
	{
		name: "reviewed-peer-lesser-restoration-exhaustion",
		file: "js/hub/hub-reviewed-peer-spells.js",
		from: "conditions: [\"Blinded\", \"Deafened\", \"Paralyzed\", \"Poisoned\"],",
		to: "conditions: [\"Blinded\", \"Deafened\", \"Paralyzed\", \"Poisoned\", \"Exhaustion\"],",
		expectedMatches: 2,
		test: "test/jest/hub/HubReviewedPeerSpellTemplates.test.js",
		pattern: "registers exactly the reviewed Group 1 template set",
	},
	{
		name: "reviewed-peer-greater-restoration-exhaustion",
		file: "js/hub/hub-reviewed-peer-spells.js",
		from: "conditions: [\"Charmed\", \"Petrified\"],",
		to: "conditions: [\"Charmed\", \"Petrified\", \"Exhaustion\"],",
		test: "test/jest/hub/HubReviewedPeerSpellTemplates.test.js",
		pattern: "registers exactly the reviewed Group 1 template set",
	},
	{
		name: "reviewed-peer-restoration-spell-edition-source",
		file: "server/src/semantic-operation-registry.js",
		from: "for (const condition of stored) {",
		to: "for (const condition of []) {",
		test: "test/jest/hub/HubHealingWordAuthority.test.js",
		pattern: "Group 1 .* as the target stores it",
	},
	{
		name: "reviewed-peer-multi-resolver-mhw-cap-only",
		file: "js/hub/hub-multi-target-operations.js",
		from: "return descriptor?.maxTargets > 1 ? descriptor : null;",
		to: "return descriptor?.maxTargets === 6 ? descriptor : null;",
		test: "test/jest/charactersheet/CharacterSheetMultiTarget.test.js",
		pattern: "routes production Prayer of Healing",
	},
	{
		name: "reviewed-peer-hub-condition-remove-leaves-effects",
		file: "js/charactersheet/charactersheet-state.js",
		from: "\t\tthis._pruneOrphanConditionStates();\n",
		to: "",
		test: "test/jest/charactersheet/CharacterSheetConditions.test.js",
		pattern: "removed from the raw document",
	},
	{
		name: "temp-hp-grant-stacks",
		file: "js/hub/hub-semantic-operations.js",
		from: "if (normalized.arguments.amount > hp.temp) {\n\t\t\t\thp.temp = normalized.arguments.amount;",
		to: "if (true) {\n\t\t\t\thp.temp += normalized.arguments.amount;",
		test: "test/jest/hub/HubEffectGroups.test.js",
		pattern: "max-of semantics",
	},
	{
		name: "temp-hp-grant-unbounded",
		file: "js/hub/hub-semantic-operations.js",
		from: "if (!Number.isInteger(amount) || amount < 1 || amount > SEMANTIC_TEMP_HP_GRANT_MAX) {",
		to: "if (!Number.isInteger(amount) || amount < 1) {",
		test: "test/jest/hub/HubEffectGroups.test.js",
		pattern: "max-of semantics",
	},
	{
		name: "temp-hp-grant-direct-player-admission",
		file: "server/src/memory-hub-store.js",
		from: "\t\tif (submittedOperation) {\n\t\t\tif (![\"dm\", \"co_dm\"].includes(membership.role)) {",
		to: "\t\tif (submittedOperation) {\n\t\t\tif (false) {",
		test: "test/jest/hub/HubSemanticOperations.test.js",
		pattern: "spell groups and temporary hit points",
	},
	{
		name: "temp-hp-grant-protocol-6-fence-skipped",
		file: "js/hub/hub-semantic-operations.js",
		from: "return SEMANTIC_MODIFIER_OPERATION_KINDS.includes(kind);",
		to: "return kind !== \"hp.temp_grant\" && SEMANTIC_MODIFIER_OPERATION_KINDS.includes(kind);",
		test: "test/jest/hub/HubSemanticOperations.test.js",
		pattern: "spell groups and temporary hit points",
	},
	{
		name: "aid-cast-level-below-minimum",
		file: "js/hub/hub-effect-groups.js",
		from: "if (!Number.isInteger(castLevel) || castLevel < row.castLevel.min || castLevel > 9) {",
		to: "if (!Number.isInteger(castLevel) || castLevel > 9) {",
		test: "test/jest/hub/HubEffectGroups.test.js",
		pattern: "server-built spell groups with no marker",
	},
	{
		name: "aid-current-hp-not-raised",
		file: "js/hub/hub-effect-groups.js",
		from: "fnHpCurrentDelta: _AID_HP,",
		to: "fnHpCurrentDelta: () => 0,",
		test: "test/jest/hub/HubEffectGroups.test.js",
		pattern: "raises Aid's maximum and current hit points",
	},
	{
		name: "effect-group-hand-entered-max-hp-rederived",
		file: "js/hub/hub-semantic-operations.js",
		from: "if (!isMaxHpDerived) {",
		to: "if (false) {",
		test: "test/jest/hub/HubEffectGroups.test.js",
		pattern: "spell groups to real Sheet mechanics|raises Aid's maximum",
	},
	{
		name: "effect-group-client-authored-contents",
		file: "js/hub/hub-semantic-operations.js",
		from: "if (Object.hasOwn(rawArguments, field) && getStableEffectJson(rawArguments[field]) !== getStableEffectJson(args[field])) {",
		to: "if (false) {",
		test: "test/jest/hub/HubEffectGroups.test.js",
		pattern: "rejects client-authored contents",
	},
	{
		name: "effect-group-partial-linked-removal",
		file: "js/hub/hub-semantic-operations.js",
		from: "for (const member of members) state.removeNamedModifier(member.id);",
		to: "state.removeNamedModifier(members[0].id);",
		test: "test/jest/hub/HubEffectGroups.test.js",
		pattern: "applies the marker and every linked modifier atomically",
	},
	{
		name: "effect-group-member-individually-mutable",
		file: "js/hub/hub-semantic-operations.js",
		from: "if (modifier.effectGroup != null) {",
		to: "if (false) {",
		test: "test/jest/hub/HubSemanticOperations.test.js",
		pattern: "server-built disease effect groups",
	},
	{
		name: "effect-group-v1-marker-removal-orphans-members",
		file: "js/hub/hub-semantic-operations.js",
		// eslint-disable-next-line no-template-curly-in-string
		from: "if (getEffectGroupMembers(out, `disease:${identity}`).length) {",
		to: "if (false) {",
		test: "test/jest/hub/HubSemanticOperations.test.js",
		pattern: "server-built disease effect groups",
	},
	{
		name: "effect-group-protocol-6-fence-named-modifier-only",
		file: "js/hub/hub-semantic-operations.js",
		from: "return SEMANTIC_MODIFIER_OPERATION_KINDS.includes(kind);",
		to: "return typeof kind === \"string\" && kind.startsWith(\"named_modifier.\");",
		test: "test/jest/hub/HubSemanticOperations.test.js",
		pattern: "server-built disease effect groups",
	},
	{
		name: "effect-group-direct-player-admission",
		file: "server/src/memory-hub-store.js",
		from: "\t\tif (submittedOperation) {\n\t\t\tif (![\"dm\", \"co_dm\"].includes(membership.role)) {",
		to: "\t\tif (submittedOperation) {\n\t\t\tif (false) {",
		test: "test/jest/hub/HubSemanticOperations.test.js",
		pattern: "server-built disease effect groups",
	},
	{
		name: "effect-group-replay-skips-current-role",
		file: "server/src/memory-hub-store.js",
		from: "\t\tconst membership = this._getMembership({accountId, campaignId, roles: [\"dm\", \"co_dm\", \"player\", \"spectator\"], isRequireActiveCampaign: !prior});",
		to: "\t\tif (prior) return prior;\n\t\tconst membership = this._getMembership({accountId, campaignId, roles: [\"dm\", \"co_dm\", \"player\", \"spectator\"], isRequireActiveCampaign: !prior});",
		test: "test/jest/hub/HubSemanticOperations.test.js",
		pattern: "server-built disease effect groups",
	},
	{
		name: "counter-hit-dice-spend-heals",
		file: "js/hub/hub-semantic-operations.js",
		from: "if (next !== current) pool.current = next;",
		to: "if (next !== current) {\n\t\t\t\tpool.current = next;\n\t\t\t\tif (normalized.kind === \"hit_dice.spend\") out.hp = {...out.hp, current: Math.min(out.hp.max, out.hp.current + current - next)};\n\t\t\t}",
		test: "test/jest/hub/HubCounterPackOperations.test.js",
		pattern: "never touches hit points",
	},
	{
		name: "counter-hit-dice-spend-heals-local-draft",
		file: "js/hub/hub-semantic-operations.js",
		from: "if (next !== current) pool.current = next;",
		to: "if (next !== current) {\n\t\t\t\tpool.current = next;\n\t\t\t\tif (normalized.kind === \"hit_dice.spend\") out.hp = {...out.hp, current: Math.min(out.hp.max, out.hp.current + current - next)};\n\t\t\t}",
		test: "test/jest/hub/HubCounterPackReconciliation.test.js",
		pattern: "never heals the local draft",
	},
	{
		name: "counter-exhaustion-clamp-removed",
		file: "js/hub/hub-semantic-operations.js",
		from: "return clampExhaustionLevel(clampExhaustionLevel(current, settings) + delta, settings);",
		to: "return current + delta;",
		test: "test/jest/hub/HubCounterPackOperations.test.js",
		pattern: "adjusts exhaustion within",
	},
	{
		name: "counter-exhaustion-thelemar-cap-ignored",
		file: "js/hub/hub-semantic-operations.js",
		from: "adjustExhaustionForSettings(effectiveSettings ?? out.settings,",
		to: "adjustExhaustionForSettings(null,",
		test: "test/jest/hub/HubCounterPackOperations.test.js",
		pattern: "adjusts exhaustion within|Thelemar level above",
	},
	{
		name: "counter-exhaustion-campaign-overlay-ignored",
		file: "js/hub/hub-semantic-operations.js",
		from: "adjustExhaustionForSettings(effectiveSettings ?? out.settings,",
		to: "adjustExhaustionForSettings(out.settings,",
		test: "test/jest/hub/HubCounterPackOperations.test.js",
		pattern: "effective settings it is given|campaign rules overlay",
	},
	{
		name: "counter-exhaustion-state-guard-removed",
		file: "js/hub/hub-semantic-operations.js",
		from: "if (!Number.isInteger(current) || current < 0) {",
		to: "if (false) {",
		test: "test/jest/hub/HubCounterPackOperations.test.js",
		pattern: "refuses exhaustion state",
	},
	{
		name: "counter-spend-insufficient-guard-removed",
		file: "js/hub/hub-semantic-operations.js",
		from: "if (current < amount) throw new HubStoreError(\"RESOURCE_INSUFFICIENT\"",
		to: "if (false) throw new HubStoreError(\"RESOURCE_INSUFFICIENT\"",
		test: "test/jest/hub/HubCounterPackOperations.test.js",
		pattern: "pact slots like spell slots|hit dice as a counter|feature resource through every mirror",
	},
	{
		name: "counter-restore-not-clamped",
		file: "js/hub/hub-semantic-operations.js",
		from: "return Math.min(max, current + amount);",
		to: "return current + amount;",
		test: "test/jest/hub/HubCounterPackOperations.test.js",
		pattern: "pact slots like spell slots|hit dice as a counter|feature resource through every mirror",
	},
	{
		name: "counter-temp-set-keeps-larger",
		file: "js/hub/hub-semantic-operations.js",
		from: "if (hp.temp !== normalized.arguments.amount) {",
		to: "if (normalized.arguments.amount > hp.temp) {",
		test: "test/jest/hub/HubCounterPackOperations.test.js",
		pattern: "sets temporary hit points exactly",
	},
	{
		name: "counter-death-save-failures-dropped",
		file: "js/hub/hub-semantic-operations.js",
		from: "out.deathSaves = {...deathSaves, successes, failures};",
		to: "out.deathSaves = {...deathSaves, successes};",
		test: "test/jest/hub/HubCounterPackOperations.test.js",
		pattern: "sets both death-save tallies",
	},
	{
		name: "counter-protocol-6-fence-skipped",
		file: "js/hub/hub-semantic-operations.js",
		from: "return SEMANTIC_MODIFIER_OPERATION_KINDS.includes(kind);",
		to: "return !SEMANTIC_COUNTER_OPERATION_KINDS.includes(kind) && SEMANTIC_MODIFIER_OPERATION_KINDS.includes(kind);",
		test: "test/jest/hub/HubCounterPackOperations.test.js",
		pattern: "fences protocol-6 readers",
	},
	{
		name: "counter-resource-feature-mirror-skipped",
		file: "js/hub/hub-source-costs.js",
		from: "\t\tfeature.uses.current = current;\n",
		to: "",
		test: "test/jest/hub/HubCounterPackOperations.test.js",
		pattern: "feature resource through every mirror",
	},
	{
		name: "counter-dark-gate-bypassed",
		file: "server/src/app.js",
		from: "if (!config.isDmTypedActionsEnabled) return reply.code(400).send({error: \"INVALID_REQUEST\"});",
		to: "if (false) return reply.code(400).send({error: \"INVALID_REQUEST\"});",
		test: "test/jest/hub/HubCounterPackOperations.test.js",
		pattern: "keeps every counter kind dark",
	},
	{
		name: "counter-capability-advertised-while-dark",
		file: "server/src/app.js",
		from: "...(config.isDmTypedActionsEnabled ? [HUB_CAPABILITY_DM_TYPED_ACTIONS] : []),",
		to: "...[HUB_CAPABILITY_DM_TYPED_ACTIONS],",
		expectedMatches: 2,
		test: "test/jest/hub/HubCounterPackOperations.test.js",
		pattern: "keeps every counter kind dark",
	},
	{
		name: "counter-raw-argument-type-check-skipped",
		file: "server/src/app.js",
		from: "if (body.operation.version === 2) {",
		to: "if (false) {",
		test: "test/jest/hub/HubCounterPackOperations.test.js",
		pattern: "end to end when the flag is on",
	},
	{
		name: "counter-direct-player-admission",
		file: "server/src/memory-hub-store.js",
		from: "\t\tif (submittedOperation) {\n\t\t\tif (![\"dm\", \"co_dm\"].includes(membership.role)) {",
		to: "\t\tif (submittedOperation) {\n\t\t\tif (false) {",
		test: "test/jest/hub/HubCounterPackOperations.test.js",
		pattern: "end to end when the flag is on",
	},
];

async function copyTree (root) {
	for (const entry of ["js", "server", "test/jest"]) {
		await fs.cp(path.join(ROOT, entry), path.join(root, entry), {recursive: true});
	}
	for (const file of ["package.json", "jest.config.json"]) {
		await fs.copyFile(path.join(ROOT, file), path.join(root, file));
	}
	await fs.mkdir(path.join(root, "data/spells"), {recursive: true});
	await fs.mkdir(path.join(root, "data/class"), {recursive: true});
	await fs.copyFile(path.join(ROOT, "data/class/class-paladin.json"), path.join(root, "data/class/class-paladin.json"));
	await fs.mkdir(path.join(root, "homebrew"), {recursive: true});
	await fs.copyFile(path.join(ROOT, "homebrew/TravelersGuidetoThelemar.json"), path.join(root, "homebrew/TravelersGuidetoThelemar.json"));
	for (const source of ["phb", "xphb"]) {
		await fs.copyFile(path.join(ROOT, `data/spells/spells-${source}.json`), path.join(root, `data/spells/spells-${source}.json`));
	}
	await fs.symlink(path.join(ROOT, "node_modules"), path.join(root, "node_modules"), "dir");
}

function runProbe ({root, mutation}) {
	const result = spawnSync(process.execPath, [
		"--localstorage-file", "test/localstorage.tmp",
		"--experimental-vm-modules",
		"node_modules/jest/bin/jest.js",
		mutation.test,
		"--runInBand",
		"--no-coverage",
		"--forceExit",
		"--testNamePattern", mutation.pattern,
	], {
		cwd: root,
		encoding: "utf8",
		env: {...process.env, FORCE_COLOR: "0"},
	});
	if (mutation.name === "omit-post-await-character-fence" && result.status !== 0) {
		const output = `${result.stdout}\n${result.stderr}`;
		process.stdout.write(output);
		assert.match(output, /expect\(jest\.fn\(\)\)\.not\.toHaveBeenCalled\(\)/, "The immediate scope-fence mutant must fail at the actual call-through repository spy.");
		assert.match(output, /Received number of calls:\s+[1-9]\d*/, "The immediate scope-fence mutant must reach the actual repository executor.");
	}
	return result.status === 0;
}

const root = await fs.mkdtemp(path.join(os.tmpdir(), "hub-semantic-mutations-"));
try {
	await copyTree(root);
	const baseline = new Map();
	for (const mutation of MUTATIONS) {
		if (!baseline.has(mutation.file)) {
			baseline.set(mutation.file, await fs.readFile(path.join(root, mutation.file), "utf8"));
		}
		assert.equal(runProbe({root, mutation}), true, `Baseline probe failed: ${mutation.name}`);
	}

	const survivors = [];
	for (const mutation of MUTATIONS) {
		const source = baseline.get(mutation.file);
		const matches = source.split(mutation.from).length - 1;
		assert.equal(matches, mutation.expectedMatches ?? 1, `${mutation.name} has stale or ambiguous reach in ${mutation.file}`);
		process.stdout.write(`MATCHED ${mutation.name} ${matches} exact production occurrence(s).\n`);
		const changed = source.replaceAll(mutation.from, mutation.to);
		assert.notEqual(changed, source, `${mutation.name} mutation did not match ${mutation.file}`);
		let survived;
		try {
			await fs.writeFile(path.join(root, mutation.file), changed);
			survived = runProbe({root, mutation});
		} finally {
			await fs.writeFile(path.join(root, mutation.file), source);
			assert.equal(await fs.readFile(path.join(root, mutation.file), "utf8"), source, `${mutation.name} did not restore the candidate bytes`);
		}
		if (survived) {
			survivors.push(mutation.name);
			process.stderr.write(`SURVIVED ${mutation.name}\n`);
		} else {
			process.stdout.write(`KILLED ${mutation.name}\n`);
		}
	}

	assert.deepEqual(survivors, [], `Mutation survivors: ${survivors.join(", ")}`);
	process.stdout.write(`${MUTATIONS.length}/${MUTATIONS.length} high-risk semantic-operation mutants killed.\n`);
} finally {
	await fs.rm(root, {recursive: true, force: true});
}
