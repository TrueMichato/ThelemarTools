-- ADR 0023: allow only the closed v2 direct named-modifier operation family, including the server-expanded
-- curated disease and spell effect groups (`effect_group.apply` / `effect_group.remove`) and the DM-direct
-- temporary hit-point grant (`hp.temp_grant`, an integer from 1 through 200), plus the r18 DM-direct counter pack
-- (`hp.temp_set`, `inspiration.set`, `exhaustion.adjust`, `resource.spend` / `resource.restore`,
-- `pact_slot.spend` / `pact_slot.restore`, `hit_dice.spend` / `hit_dice.restore` and `death_save.set`), each frozen
-- to its exact argument shape. Spending hit dice is a counter change only and never heals.
-- Protocol-v1 semantic and peer-operation rows remain unchanged.

ALTER TABLE hub.semantic_operations
	DROP CONSTRAINT semantic_operations_version_check,
	ADD CONSTRAINT semantic_operations_version_contract_check
		CHECK ((
			(
				version = 1
				AND kind NOT IN (
					'named_modifier.add', 'named_modifier.update', 'named_modifier.remove',
					'effect_group.apply', 'effect_group.remove', 'hp.temp_grant',
					'hp.temp_set', 'inspiration.set', 'exhaustion.adjust',
					'resource.spend', 'resource.restore', 'pact_slot.spend', 'pact_slot.restore',
					'hit_dice.spend', 'hit_dice.restore', 'death_save.set'
				)
			)
			OR (
				version = 2
				AND status = 'applied'
				AND kind IN (
					'named_modifier.add', 'named_modifier.update', 'named_modifier.remove',
					'effect_group.apply', 'effect_group.remove', 'hp.temp_grant',
					'hp.temp_set', 'inspiration.set', 'exhaustion.adjust',
					'resource.spend', 'resource.restore', 'pact_slot.spend', 'pact_slot.restore',
					'hit_dice.spend', 'hit_dice.restore', 'death_save.set'
				)
				AND source_character_id IS NULL
				AND target_ref IS NULL
				AND target_set_version IS NULL
				AND candidate_count IS NULL
				AND source_cost_version IS NULL
				AND source_cost IS NULL
				AND source_cost_event_id IS NULL
				AND target_owner_account_id_at_proposal IS NULL
				AND rules_version_id IS NULL
				AND rules_pin IS NULL
				AND template_registry_version IS NULL
				AND effect_resolution_seed IS NULL
				AND source_revision_observed IS NULL
				AND target_revision_observed IS NULL
				AND resulting_source_character_revision IS NULL
				AND source_entity IS NULL
				AND effect_template_id IS NULL
				AND choice IS NULL
				AND source_display_snapshot IS NULL
				AND target_display_snapshot IS NULL
				AND effect_display_snapshot IS NULL
				AND private_failure_code IS NULL
				AND source_cost_invalidated = false
				AND CASE kind
					WHEN 'named_modifier.add' THEN
						jsonb_typeof(arguments) = 'object'
						AND arguments - ARRAY['modifier']::text[] = '{}'::jsonb
						AND CASE
							WHEN jsonb_typeof(arguments->'modifier') = 'object' THEN
								(arguments->'modifier') ?& ARRAY['id', 'name', 'type', 'value', 'note', 'enabled']::text[]
								AND (arguments->'modifier') - ARRAY[
									'id', 'name', 'type', 'value', 'note', 'enabled',
									'conditional', 'duration', 'advantage', 'disadvantage',
									'setMinimum', 'bonusDie', 'perLevel', 'proficiencyBonus',
									'halfProficiency', 'abilityMod'
								]::text[] = '{}'::jsonb
								AND jsonb_typeof(arguments->'modifier'->'id') = 'string'
								AND arguments->'modifier'->>'id' = id::text
								AND jsonb_typeof(arguments->'modifier'->'name') = 'string'
								AND length(arguments->'modifier'->>'name') BETWEEN 1 AND 100
								AND arguments->'modifier'->>'name' = btrim(arguments->'modifier'->>'name')
								AND arguments->'modifier'->>'name' !~ '[[:cntrl:]<>]'
								AND jsonb_typeof(arguments->'modifier'->'type') = 'string'
								AND arguments->'modifier'->>'type' IN (
									'd20:all', 'ac', 'initiative', 'attack', 'attack:melee', 'attack:ranged',
									'damage',
									'speed:walk', 'speed:fly', 'speed:swim', 'speed:climb', 'speed:burrow',
									'spellDc', 'spellAttack', 'concentration',
									'save:all', 'save:str', 'save:dex', 'save:con', 'save:int', 'save:wis', 'save:cha',
									'check:all', 'check:str', 'check:dex', 'check:con', 'check:int', 'check:wis', 'check:cha',
									'skill:all', 'passive:all', 'hp',
									'ability:str', 'ability:dex', 'ability:con', 'ability:int', 'ability:wis', 'ability:cha',
									'sense:darkvision', 'sense:blindsight', 'sense:tremorsense', 'sense:truesight',
									'proficiencyBonus', 'carryCapacity',
									'skill:acrobatics', 'passive:acrobatics', 'skill:animalhandling', 'passive:animalhandling',
									'skill:arcana', 'passive:arcana', 'skill:athletics', 'passive:athletics',
									'skill:deception', 'passive:deception', 'skill:history', 'passive:history',
									'skill:insight', 'passive:insight', 'skill:intimidation', 'passive:intimidation',
									'skill:investigation', 'passive:investigation', 'skill:medicine', 'passive:medicine',
									'skill:nature', 'passive:nature', 'skill:perception', 'passive:perception',
									'skill:performance', 'passive:performance', 'skill:persuasion', 'passive:persuasion',
									'skill:religion', 'passive:religion', 'skill:sleightofhand', 'passive:sleightofhand',
									'skill:stealth', 'passive:stealth', 'skill:survival', 'passive:survival'
								)
								AND jsonb_typeof(arguments->'modifier'->'value') = 'number'
								AND CASE
									WHEN jsonb_typeof(arguments->'modifier'->'value') = 'number'
										THEN (arguments->'modifier'->>'value')::numeric BETWEEN -1000 AND 1000
									ELSE false
								END
								AND jsonb_typeof(arguments->'modifier'->'note') = 'string'
								AND length(arguments->'modifier'->>'note') <= 500
								AND arguments->'modifier'->>'note' = btrim(arguments->'modifier'->>'note')
								AND arguments->'modifier'->>'note' !~ '[[:cntrl:]<>]'
								AND jsonb_typeof(arguments->'modifier'->'enabled') = 'boolean'
								AND (NOT ((arguments->'modifier') ? 'conditional') OR (
									jsonb_typeof(arguments->'modifier'->'conditional') = 'string'
									AND length(arguments->'modifier'->>'conditional') <= 200
									AND length(arguments->'modifier'->>'conditional') > 0
									AND arguments->'modifier'->>'conditional' = btrim(arguments->'modifier'->>'conditional')
									AND arguments->'modifier'->>'conditional' !~ '[[:cntrl:]<>]'
								))
								AND (NOT ((arguments->'modifier') ? 'duration') OR (
									jsonb_typeof(arguments->'modifier'->'duration') = 'string'
									AND length(arguments->'modifier'->>'duration') <= 200
									AND length(arguments->'modifier'->>'duration') > 0
									AND arguments->'modifier'->>'duration' = btrim(arguments->'modifier'->>'duration')
									AND arguments->'modifier'->>'duration' !~ '[[:cntrl:]<>]'
								))
								AND (NOT ((arguments->'modifier') ? 'advantage') OR jsonb_typeof(arguments->'modifier'->'advantage') = 'boolean')
								AND (NOT ((arguments->'modifier') ? 'disadvantage') OR jsonb_typeof(arguments->'modifier'->'disadvantage') = 'boolean')
								AND (NOT ((arguments->'modifier') ? 'perLevel') OR jsonb_typeof(arguments->'modifier'->'perLevel') = 'boolean')
								AND (NOT ((arguments->'modifier') ? 'proficiencyBonus') OR jsonb_typeof(arguments->'modifier'->'proficiencyBonus') = 'boolean')
								AND (NOT ((arguments->'modifier') ? 'halfProficiency') OR jsonb_typeof(arguments->'modifier'->'halfProficiency') = 'boolean')
								AND (NOT ((arguments->'modifier') ? 'setMinimum') OR (
									jsonb_typeof(arguments->'modifier'->'setMinimum') = 'number'
									AND CASE
										WHEN jsonb_typeof(arguments->'modifier'->'setMinimum') = 'number'
											THEN (arguments->'modifier'->>'setMinimum')::numeric BETWEEN -1000 AND 1000
										ELSE false
									END
								))
								AND (NOT ((arguments->'modifier') ? 'bonusDie') OR (
									jsonb_typeof(arguments->'modifier'->'bonusDie') = 'string'
									AND length(arguments->'modifier'->>'bonusDie') <= 40
									AND arguments->'modifier'->>'bonusDie' ~ '^([1-9]|1[0-9]|20)d(4|6|8|10|12|20|100)$'
								))
								AND (NOT ((arguments->'modifier') ? 'abilityMod') OR (
									jsonb_typeof(arguments->'modifier'->'abilityMod') = 'string'
									AND arguments->'modifier'->>'abilityMod' IN ('str', 'dex', 'con', 'int', 'wis', 'cha')
								))
								AND (
									NOT ((arguments->'modifier') ? 'conditional')
									OR arguments->'modifier'->>'type' IN (
										'd20:all', 'initiative', 'attack',
										'save:all', 'save:str', 'save:dex', 'save:con', 'save:int', 'save:wis', 'save:cha',
										'check:all', 'check:str', 'check:dex', 'check:con', 'check:int', 'check:wis', 'check:cha',
										'skill:all', 'skill:acrobatics', 'skill:animalhandling', 'skill:arcana', 'skill:athletics',
										'skill:deception', 'skill:history', 'skill:insight', 'skill:intimidation', 'skill:investigation',
										'skill:medicine', 'skill:nature', 'skill:perception', 'skill:performance', 'skill:persuasion',
										'skill:religion', 'skill:sleightofhand', 'skill:stealth', 'skill:survival'
									)
								)
								AND (
									(arguments->'modifier'->'advantage' IS DISTINCT FROM 'true'::jsonb
										AND arguments->'modifier'->'disadvantage' IS DISTINCT FROM 'true'::jsonb
										AND NOT ((arguments->'modifier') ? 'setMinimum')
										AND NOT ((arguments->'modifier') ? 'bonusDie'))
									OR arguments->'modifier'->>'type' IN (
										'd20:all', 'initiative', 'attack',
										'save:all', 'save:str', 'save:dex', 'save:con', 'save:int', 'save:wis', 'save:cha',
										'check:all', 'check:str', 'check:dex', 'check:con', 'check:int', 'check:wis', 'check:cha',
										'skill:all', 'skill:acrobatics', 'skill:animalhandling', 'skill:arcana', 'skill:athletics',
										'skill:deception', 'skill:history', 'skill:insight', 'skill:intimidation', 'skill:investigation',
										'skill:medicine', 'skill:nature', 'skill:perception', 'skill:performance', 'skill:persuasion',
										'skill:religion', 'skill:sleightofhand', 'skill:stealth', 'skill:survival'
									)
								)
								AND (
									arguments->'modifier'->>'type' <> 'damage'
									OR (
										arguments->'modifier'->'perLevel' IS DISTINCT FROM 'true'::jsonb
										AND arguments->'modifier'->'proficiencyBonus' IS DISTINCT FROM 'true'::jsonb
										AND arguments->'modifier'->'halfProficiency' IS DISTINCT FROM 'true'::jsonb
									)
								)
								AND (
									arguments->'modifier'->>'type' <> 'hp'
									OR arguments->'modifier'->'perLevel' IS DISTINCT FROM 'true'::jsonb
									OR (
										arguments->'modifier'->'proficiencyBonus' IS DISTINCT FROM 'true'::jsonb
										AND arguments->'modifier'->'halfProficiency' IS DISTINCT FROM 'true'::jsonb
									)
								)
								AND (
									NOT ((arguments->'modifier') ? 'abilityMod')
									OR (
										arguments->'modifier'->>'type' LIKE 'skill:%'
										AND arguments->'modifier'->>'type' <> 'skill:all'
									)
								)
							ELSE false
						END
					WHEN 'named_modifier.update' THEN
						jsonb_typeof(arguments) = 'object'
						AND arguments ?& ARRAY['modifierId', 'updates']::text[]
						AND arguments - ARRAY['modifierId', 'updates']::text[] = '{}'::jsonb
						AND jsonb_typeof(arguments->'modifierId') = 'string'
						AND length(arguments->>'modifierId') BETWEEN 1 AND 100
						AND arguments->>'modifierId' = btrim(arguments->>'modifierId')
						AND arguments->>'modifierId' !~ '[[:cntrl:]]'
						AND CASE
							WHEN jsonb_typeof(arguments->'updates') = 'object' THEN
								arguments->'updates' <> '{}'::jsonb
								AND (arguments->'updates') - ARRAY[
									'name', 'type', 'value', 'note', 'enabled', 'conditional',
									'duration', 'advantage', 'disadvantage', 'setMinimum',
									'bonusDie', 'perLevel', 'proficiencyBonus', 'halfProficiency',
									'abilityMod'
								]::text[] = '{}'::jsonb
								AND (NOT ((arguments->'updates') ? 'name') OR (
									jsonb_typeof(arguments->'updates'->'name') = 'string'
									AND length(arguments->'updates'->>'name') BETWEEN 1 AND 100
									AND arguments->'updates'->>'name' = btrim(arguments->'updates'->>'name')
									AND arguments->'updates'->>'name' !~ '[[:cntrl:]<>]'
								))
								AND (NOT ((arguments->'updates') ? 'type') OR (
									jsonb_typeof(arguments->'updates'->'type') = 'string'
									AND arguments->'updates'->>'type' IN (
										'd20:all', 'ac', 'initiative', 'attack', 'attack:melee', 'attack:ranged',
										'damage',
										'speed:walk', 'speed:fly', 'speed:swim', 'speed:climb', 'speed:burrow',
										'spellDc', 'spellAttack', 'concentration',
										'save:all', 'save:str', 'save:dex', 'save:con', 'save:int', 'save:wis', 'save:cha',
										'check:all', 'check:str', 'check:dex', 'check:con', 'check:int', 'check:wis', 'check:cha',
										'skill:all', 'passive:all', 'hp',
										'ability:str', 'ability:dex', 'ability:con', 'ability:int', 'ability:wis', 'ability:cha',
										'sense:darkvision', 'sense:blindsight', 'sense:tremorsense', 'sense:truesight',
										'proficiencyBonus', 'carryCapacity',
										'skill:acrobatics', 'passive:acrobatics', 'skill:animalhandling', 'passive:animalhandling',
										'skill:arcana', 'passive:arcana', 'skill:athletics', 'passive:athletics',
										'skill:deception', 'passive:deception', 'skill:history', 'passive:history',
										'skill:insight', 'passive:insight', 'skill:intimidation', 'passive:intimidation',
										'skill:investigation', 'passive:investigation', 'skill:medicine', 'passive:medicine',
										'skill:nature', 'passive:nature', 'skill:perception', 'passive:perception',
										'skill:performance', 'passive:performance', 'skill:persuasion', 'passive:persuasion',
										'skill:religion', 'passive:religion', 'skill:sleightofhand', 'passive:sleightofhand',
										'skill:stealth', 'passive:stealth', 'skill:survival', 'passive:survival'
									)
								))
								AND (NOT ((arguments->'updates') ? 'value') OR (
									jsonb_typeof(arguments->'updates'->'value') = 'number'
									AND CASE
										WHEN jsonb_typeof(arguments->'updates'->'value') = 'number'
											THEN (arguments->'updates'->>'value')::numeric BETWEEN -1000 AND 1000
										ELSE false
									END
								))
								AND (NOT ((arguments->'updates') ? 'note') OR (
									jsonb_typeof(arguments->'updates'->'note') IN ('string', 'null')
									AND (arguments->'updates'->'note' = 'null'::jsonb OR (
										length(arguments->'updates'->>'note') BETWEEN 1 AND 500
										AND arguments->'updates'->>'note' = btrim(arguments->'updates'->>'note')
										AND arguments->'updates'->>'note' !~ '[[:cntrl:]<>]'
									))
								))
								AND (NOT ((arguments->'updates') ? 'conditional') OR (
									jsonb_typeof(arguments->'updates'->'conditional') IN ('string', 'null')
									AND (arguments->'updates'->'conditional' = 'null'::jsonb OR (
										length(arguments->'updates'->>'conditional') BETWEEN 1 AND 200
										AND arguments->'updates'->>'conditional' = btrim(arguments->'updates'->>'conditional')
										AND arguments->'updates'->>'conditional' !~ '[[:cntrl:]<>]'
									))
								))
								AND (NOT ((arguments->'updates') ? 'duration') OR (
									jsonb_typeof(arguments->'updates'->'duration') IN ('string', 'null')
									AND (arguments->'updates'->'duration' = 'null'::jsonb OR (
										length(arguments->'updates'->>'duration') BETWEEN 1 AND 200
										AND arguments->'updates'->>'duration' = btrim(arguments->'updates'->>'duration')
										AND arguments->'updates'->>'duration' !~ '[[:cntrl:]<>]'
									))
								))
								AND (NOT ((arguments->'updates') ? 'enabled') OR jsonb_typeof(arguments->'updates'->'enabled') = 'boolean')
								AND (NOT ((arguments->'updates') ? 'advantage') OR jsonb_typeof(arguments->'updates'->'advantage') = 'boolean')
								AND (NOT ((arguments->'updates') ? 'disadvantage') OR jsonb_typeof(arguments->'updates'->'disadvantage') = 'boolean')
								AND (NOT ((arguments->'updates') ? 'perLevel') OR jsonb_typeof(arguments->'updates'->'perLevel') = 'boolean')
								AND (NOT ((arguments->'updates') ? 'proficiencyBonus') OR jsonb_typeof(arguments->'updates'->'proficiencyBonus') = 'boolean')
								AND (NOT ((arguments->'updates') ? 'halfProficiency') OR jsonb_typeof(arguments->'updates'->'halfProficiency') = 'boolean')
								AND (NOT ((arguments->'updates') ? 'setMinimum') OR (
									jsonb_typeof(arguments->'updates'->'setMinimum') IN ('number', 'null')
									AND (arguments->'updates'->'setMinimum' = 'null'::jsonb OR CASE
										WHEN jsonb_typeof(arguments->'updates'->'setMinimum') = 'number'
											THEN (arguments->'updates'->>'setMinimum')::numeric BETWEEN -1000 AND 1000
										ELSE false
									END)
								))
								AND (NOT ((arguments->'updates') ? 'bonusDie') OR (
									jsonb_typeof(arguments->'updates'->'bonusDie') IN ('string', 'null')
									AND (arguments->'updates'->'bonusDie' = 'null'::jsonb OR (
										length(arguments->'updates'->>'bonusDie') <= 40
										AND arguments->'updates'->>'bonusDie' ~ '^([1-9]|1[0-9]|20)d(4|6|8|10|12|20|100)$'
									))
								))
								AND (NOT ((arguments->'updates') ? 'abilityMod') OR (
									jsonb_typeof(arguments->'updates'->'abilityMod') IN ('string', 'null')
									AND (arguments->'updates'->'abilityMod' = 'null'::jsonb OR arguments->'updates'->>'abilityMod' IN ('str', 'dex', 'con', 'int', 'wis', 'cha'))
								))
								AND (
									NOT ((arguments->'updates') ? 'type')
									OR (
										(
											NOT ((arguments->'updates') ? 'conditional')
											OR arguments->'updates'->'conditional' = 'null'::jsonb
											OR arguments->'updates'->>'type' IN (
												'd20:all', 'initiative', 'attack',
												'save:all', 'save:str', 'save:dex', 'save:con', 'save:int', 'save:wis', 'save:cha',
												'check:all', 'check:str', 'check:dex', 'check:con', 'check:int', 'check:wis', 'check:cha',
												'skill:all', 'skill:acrobatics', 'skill:animalhandling', 'skill:arcana', 'skill:athletics',
												'skill:deception', 'skill:history', 'skill:insight', 'skill:intimidation', 'skill:investigation',
												'skill:medicine', 'skill:nature', 'skill:perception', 'skill:performance', 'skill:persuasion',
												'skill:religion', 'skill:sleightofhand', 'skill:stealth', 'skill:survival'
											)
										)
										AND (
											(
												arguments->'updates'->'advantage' IS DISTINCT FROM 'true'::jsonb
												AND arguments->'updates'->'disadvantage' IS DISTINCT FROM 'true'::jsonb
												AND (NOT ((arguments->'updates') ? 'setMinimum') OR arguments->'updates'->'setMinimum' = 'null'::jsonb)
												AND (NOT ((arguments->'updates') ? 'bonusDie') OR arguments->'updates'->'bonusDie' = 'null'::jsonb)
											)
											OR arguments->'updates'->>'type' IN (
												'd20:all', 'initiative', 'attack',
												'save:all', 'save:str', 'save:dex', 'save:con', 'save:int', 'save:wis', 'save:cha',
												'check:all', 'check:str', 'check:dex', 'check:con', 'check:int', 'check:wis', 'check:cha',
												'skill:all', 'skill:acrobatics', 'skill:animalhandling', 'skill:arcana', 'skill:athletics',
												'skill:deception', 'skill:history', 'skill:insight', 'skill:intimidation', 'skill:investigation',
												'skill:medicine', 'skill:nature', 'skill:perception', 'skill:performance', 'skill:persuasion',
												'skill:religion', 'skill:sleightofhand', 'skill:stealth', 'skill:survival'
											)
										)
										AND (
											arguments->'updates'->>'type' <> 'damage'
											OR (
												arguments->'updates'->'perLevel' IS DISTINCT FROM 'true'::jsonb
												AND arguments->'updates'->'proficiencyBonus' IS DISTINCT FROM 'true'::jsonb
												AND arguments->'updates'->'halfProficiency' IS DISTINCT FROM 'true'::jsonb
											)
										)
										AND (
											arguments->'updates'->>'type' <> 'hp'
											OR arguments->'updates'->'perLevel' IS DISTINCT FROM 'true'::jsonb
											OR (
												arguments->'updates'->'proficiencyBonus' IS DISTINCT FROM 'true'::jsonb
												AND arguments->'updates'->'halfProficiency' IS DISTINCT FROM 'true'::jsonb
											)
										)
										AND (
											NOT ((arguments->'updates') ? 'abilityMod')
											OR arguments->'updates'->'abilityMod' = 'null'::jsonb
											OR (
												arguments->'updates'->>'type' LIKE 'skill:%'
												AND arguments->'updates'->>'type' <> 'skill:all'
											)
										)
									)
								)
							ELSE false
						END
					WHEN 'named_modifier.remove' THEN
						jsonb_typeof(arguments) = 'object'
						AND arguments ? 'modifierId'
						AND arguments - ARRAY['modifierId']::text[] = '{}'::jsonb
						AND jsonb_typeof(arguments->'modifierId') = 'string'
						AND length(arguments->>'modifierId') BETWEEN 1 AND 100
						AND arguments->>'modifierId' = btrim(arguments->>'modifierId')
						AND arguments->>'modifierId' !~ '[[:cntrl:]]'
					WHEN 'effect_group.apply' THEN
						jsonb_typeof(arguments) = 'object'
						AND arguments ?& ARRAY['group', 'mechanicsVersion', 'modifiers']::text[]
						AND arguments - ARRAY['group', 'mechanicsVersion', 'choice', 'marker', 'modifiers', 'hpCurrentDelta']::text[] = '{}'::jsonb
						AND jsonb_typeof(arguments->'group') = 'object'
						AND (arguments->'group') ?& ARRAY['kind', 'ref', 'key']::text[]
						AND (arguments->'group') - ARRAY['kind', 'ref', 'key']::text[] = '{}'::jsonb
						AND arguments->'group'->>'kind' IN ('disease', 'spell')
						AND jsonb_typeof(arguments->'group'->'ref') = 'object'
						AND (arguments->'group'->'ref') ?& ARRAY['name', 'source']::text[]
						AND (arguments->'group'->'ref') - ARRAY['name', 'source']::text[] = '{}'::jsonb
						AND jsonb_typeof(arguments->'group'->'ref'->'name') = 'string'
						AND length(arguments->'group'->'ref'->>'name') BETWEEN 1 AND 100
						AND jsonb_typeof(arguments->'group'->'ref'->'source') = 'string'
						AND length(arguments->'group'->'ref'->>'source') BETWEEN 1 AND 30
						AND arguments->'group'->>'key' = (arguments->'group'->>'kind') || ':'
							|| lower((arguments->'group'->'ref'->>'name') || '|' || (arguments->'group'->'ref'->>'source'))
						AND jsonb_typeof(arguments->'mechanicsVersion') = 'string'
						AND length(arguments->>'mechanicsVersion') BETWEEN 1 AND 80
						AND (
							NOT (arguments ? 'choice')
							OR (
								jsonb_typeof(arguments->'choice') = 'object'
								AND (arguments->'choice') - ARRAY['castLevel']::text[] = '{}'::jsonb
								AND (
									NOT ((arguments->'choice') ? 'castLevel')
									OR (
										jsonb_typeof(arguments->'choice'->'castLevel') = 'number'
										AND (arguments->'choice'->>'castLevel') ~ '^[1-9]$'
									)
								)
							)
						)
						AND (
							CASE
								WHEN arguments->'group'->>'kind' = 'disease' THEN
									jsonb_typeof(arguments->'marker') = 'object'
									AND arguments->'marker' = arguments->'group'->'ref'
								ELSE NOT (arguments ? 'marker')
							END
						)
						AND (
							NOT (arguments ? 'hpCurrentDelta')
							OR (
								jsonb_typeof(arguments->'hpCurrentDelta') = 'number'
								AND (arguments->>'hpCurrentDelta') ~ '^[1-9][0-9]?$'
							)
						)
						AND jsonb_typeof(arguments->'modifiers') = 'array'
						AND jsonb_array_length(arguments->'modifiers') BETWEEN 1 AND 6
						-- Every member is an object linked to this row's group and server-assigned operation identity.
						AND NOT jsonb_path_exists(
							arguments->'modifiers',
							'$[*] ? (!(@.effectGroup.operationId == $id && @.effectGroup.key == $key && @.id starts with $prefix))',
							jsonb_build_object('id', id::text, 'key', arguments->'group'->'key', 'prefix', id::text || ':')
						)
					WHEN 'effect_group.remove' THEN
						jsonb_typeof(arguments) = 'object'
						AND arguments ?& ARRAY['group', 'mechanicsVersion']::text[]
						AND arguments - ARRAY['group', 'mechanicsVersion']::text[] = '{}'::jsonb
						AND jsonb_typeof(arguments->'group') = 'object'
						AND (arguments->'group') ?& ARRAY['kind', 'ref', 'key']::text[]
						AND (arguments->'group') - ARRAY['kind', 'ref', 'key']::text[] = '{}'::jsonb
						AND arguments->'group'->>'kind' IN ('disease', 'spell')
						AND jsonb_typeof(arguments->'group'->'ref') = 'object'
						AND (arguments->'group'->'ref') ?& ARRAY['name', 'source']::text[]
						AND (arguments->'group'->'ref') - ARRAY['name', 'source']::text[] = '{}'::jsonb
						AND jsonb_typeof(arguments->'group'->'ref'->'name') = 'string'
						AND length(arguments->'group'->'ref'->>'name') BETWEEN 1 AND 100
						AND jsonb_typeof(arguments->'group'->'ref'->'source') = 'string'
						AND length(arguments->'group'->'ref'->>'source') BETWEEN 1 AND 30
						AND arguments->'group'->>'key' = (arguments->'group'->>'kind') || ':'
							|| lower((arguments->'group'->'ref'->>'name') || '|' || (arguments->'group'->'ref'->>'source'))
						AND jsonb_typeof(arguments->'mechanicsVersion') = 'string'
						AND length(arguments->>'mechanicsVersion') BETWEEN 1 AND 80
					WHEN 'hp.temp_grant' THEN
						jsonb_typeof(arguments) = 'object'
						AND arguments ? 'amount'
						AND arguments - ARRAY['amount']::text[] = '{}'::jsonb
						AND jsonb_typeof(arguments->'amount') = 'number'
						AND (arguments->>'amount') ~ '^(?:[1-9][0-9]?|1[0-9][0-9]|200)$'
					WHEN 'hp.temp_set' THEN
						jsonb_typeof(arguments) = 'object'
						AND arguments ? 'amount'
						AND arguments - ARRAY['amount']::text[] = '{}'::jsonb
						AND jsonb_typeof(arguments->'amount') = 'number'
						AND (arguments->>'amount') ~ '^(?:0|[1-9][0-9]?|1[0-9][0-9]|200)$'
					WHEN 'inspiration.set' THEN
						jsonb_typeof(arguments) = 'object'
						AND arguments ? 'value'
						AND arguments - ARRAY['value']::text[] = '{}'::jsonb
						AND jsonb_typeof(arguments->'value') = 'boolean'
					WHEN 'exhaustion.adjust' THEN
						jsonb_typeof(arguments) = 'object'
						AND arguments ? 'delta'
						AND arguments - ARRAY['delta']::text[] = '{}'::jsonb
						AND jsonb_typeof(arguments->'delta') = 'number'
						AND (arguments->>'delta') ~ '^-?(?:[1-9]|10)$'
					WHEN 'resource.spend' THEN
						jsonb_typeof(arguments) = 'object'
						AND arguments ?& ARRAY['binding', 'amount']::text[]
						AND arguments - ARRAY['binding', 'amount']::text[] = '{}'::jsonb
						AND jsonb_typeof(arguments->'binding') = 'object'
						AND (arguments->'binding') ?& ARRAY['kind', 'id']::text[]
						AND (arguments->'binding') - ARRAY['kind', 'id']::text[] = '{}'::jsonb
						AND arguments->'binding'->>'kind' IN ('feature_use', 'item_charge')
						AND jsonb_typeof(arguments->'binding'->'id') = 'string'
						AND char_length(arguments->'binding'->>'id') BETWEEN 1 AND 200
						AND arguments->'binding'->>'id' = btrim(arguments->'binding'->>'id')
						AND arguments->'binding'->>'id' !~ '[[:cntrl:]]'
						AND jsonb_typeof(arguments->'amount') = 'number'
						AND (arguments->>'amount') ~ '^(?:[1-9][0-9]?|100)$'
					WHEN 'resource.restore' THEN
						jsonb_typeof(arguments) = 'object'
						AND arguments ?& ARRAY['binding', 'amount']::text[]
						AND arguments - ARRAY['binding', 'amount']::text[] = '{}'::jsonb
						AND jsonb_typeof(arguments->'binding') = 'object'
						AND (arguments->'binding') ?& ARRAY['kind', 'id']::text[]
						AND (arguments->'binding') - ARRAY['kind', 'id']::text[] = '{}'::jsonb
						AND arguments->'binding'->>'kind' IN ('feature_use', 'item_charge')
						AND jsonb_typeof(arguments->'binding'->'id') = 'string'
						AND char_length(arguments->'binding'->>'id') BETWEEN 1 AND 200
						AND arguments->'binding'->>'id' = btrim(arguments->'binding'->>'id')
						AND arguments->'binding'->>'id' !~ '[[:cntrl:]]'
						AND jsonb_typeof(arguments->'amount') = 'number'
						AND (arguments->>'amount') ~ '^(?:[1-9][0-9]?|100)$'
					WHEN 'pact_slot.spend' THEN
						jsonb_typeof(arguments) = 'object'
						AND arguments ? 'amount'
						AND arguments - ARRAY['amount']::text[] = '{}'::jsonb
						AND jsonb_typeof(arguments->'amount') = 'number'
						AND (arguments->>'amount') ~ '^[1-4]$'
					WHEN 'pact_slot.restore' THEN
						jsonb_typeof(arguments) = 'object'
						AND arguments ? 'amount'
						AND arguments - ARRAY['amount']::text[] = '{}'::jsonb
						AND jsonb_typeof(arguments->'amount') = 'number'
						AND (arguments->>'amount') ~ '^[1-4]$'
					WHEN 'hit_dice.spend' THEN
						jsonb_typeof(arguments) = 'object'
						AND arguments ?& ARRAY['die', 'amount']::text[]
						AND arguments - ARRAY['die', 'amount']::text[] = '{}'::jsonb
						AND jsonb_typeof(arguments->'die') = 'string'
						AND arguments->>'die' IN ('d6', 'd8', 'd10', 'd12')
						AND jsonb_typeof(arguments->'amount') = 'number'
						AND (arguments->>'amount') ~ '^(?:[1-9]|1[0-9]|20)$'
					WHEN 'hit_dice.restore' THEN
						jsonb_typeof(arguments) = 'object'
						AND arguments ?& ARRAY['die', 'amount']::text[]
						AND arguments - ARRAY['die', 'amount']::text[] = '{}'::jsonb
						AND jsonb_typeof(arguments->'die') = 'string'
						AND arguments->>'die' IN ('d6', 'd8', 'd10', 'd12')
						AND jsonb_typeof(arguments->'amount') = 'number'
						AND (arguments->>'amount') ~ '^(?:[1-9]|1[0-9]|20)$'
					WHEN 'death_save.set' THEN
						jsonb_typeof(arguments) = 'object'
						AND arguments ?& ARRAY['successes', 'failures']::text[]
						AND arguments - ARRAY['successes', 'failures']::text[] = '{}'::jsonb
						AND jsonb_typeof(arguments->'successes') = 'number'
						AND (arguments->>'successes') ~ '^[0-3]$'
						AND jsonb_typeof(arguments->'failures') = 'number'
						AND (arguments->>'failures') ~ '^[0-3]$'
					ELSE false
				END
			)
		) IS TRUE) NOT VALID;
