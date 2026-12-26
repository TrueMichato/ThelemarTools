# Journey & Camp Activities

Every hero has one or more **journey actions** (tokens) per step — the number comes from the Party Tracker roster (`journeyActions`, 1–4) or the manual party, plus any **extra actions** the DM grants for one step (＋ Extra action on the board) or for the whole journey (Setup → Extra actions; see [Extra Actions](./01-journey-tracker.md#extra-actions)). Each token goes on one job, and a hero may hold different jobs with different tokens. This page lists every job the tracker knows, what it rolls, how it moves **Risk**, and how pace, weather and other jobs change its DC.

Source of truth: `js/journeytracker/journeytracker-rules.js` (`JOURNEY_ACTIVITIES`, `CAMP_ACTIVITIES`, `computeEffectiveDc`, `evaluateGroupCheck`, `computeActivityGroupRm`) and the engine's `advantage()`, `dc()` and `segmentEntries()` in `journeytracker-engine.js`. If this page and the code disagree, the code wins — please fix the page.

## How a Job Is Rolled

- **DC** = the area's base DC (default 10) + the weather's DC modifier + any job-specific modifier below.
- **Bonus** = the hero's skill bonus for the chosen skill (the job's first skill by default; jobs with several skills offer a choice). A matching **tool** proficiency adds the proficiency bonus **only if the hero isn't already proficient** in that skill (see [Tool bonuses](#tool-bonuses)).
- **Outcome:** total ≥ DC passes. A pass with a **natural 20** is a critical success; a fail with a **natural 1** is a critical failure. When the DM types a total, they can flag the nat 20 / nat 1 themselves.
- **Advantage / disadvantage** come from pace and weather (see each job). If a job has both, they cancel.
- **Impossible** jobs (for example Map at fast pace) show why and are never rolled.
- **Custom…** has no roll and no Risk — name it and adjudicate it yourself. Use it for things like resting or repairing gear.

## Journey Activities (travel segments)

| Job | Skill(s) | Crit success | Success | Fail | Crit fail | Always | DC / restrictions |
|---|---|---|---|---|---|---|---|
| 🧭 Navigate | Survival | 0 | 0 | 0 | 0 | — | Fast +2 DC · Slow −2 DC |
| 👁 Scout | Perception, Survival | **−1 per scout** | −1 | 0 | +1 | — | Slow: advantage · Fast, fog, rain, heavy rain: disadvantage |
| 🗺 Map | Investigation | 0 | 0 | 0 | 0 | — | Impossible at fast pace or in a blizzard |
| 🌿 Forage | Survival, Nature | 0 | 0 | 0 | +1 | — | Impossible at fast pace or in a blizzard |
| 👣 Hide Tracks | Survival, Stealth | −2 | −1 | 0 | +1 | — | +2 DC per hero Scouting, Foraging or Entertaining · Fast +2 · Slow −2 |
| 🎵 Entertain | Performance | 0 | 0 | 0 | +2 | **+1 each** | Noise: +1 Risk per entertainer, rolled or not |
| 🐾 Track | Survival | — | — | — | — | — | Terrain DC (below) · Normal pace: disadvantage · Fast: impossible · never changes Risk |
| ✎ Custom… | — | — | — | — | — | — | No roll |

What success *means* (all text-only — the DM applies it):

- **Navigate:** success = on course; crit = a shortcut or a hazard avoided; fail = no progress or off course (+1d6 hours); crit fail = badly lost.
- **Map:** success = advantage on the next Navigation check here; crit = on all of them this journey; crit fail = the next one at disadvantage.
- **Forage:** success = **1d4 rations**; crit = **1d4 + proficiency bonus** (2 if unknown). These are rolled automatically and added to Rations when the segment finishes.
- **Hide Tracks:** a critical success also gives trackers disadvantage for 24 hours.
- **Entertain:** success grants Heroic Inspiration to all allies.

## Camp Activities

At **Camp**, Campfire and Guard are not jobs — they are part of camp setup (pick a fire-builder or "No campfire"; put guards on the night bar). Every other camp job is a token job. Building the fire uses the builder's camp action — give them an extra camp action and they also take a camp job. Other heroes can **help build the fire** (Primary and helpers, [below](#primary-and-helpers)); helping uses their camp action. Guarding costs no action.

| Job | Skill(s) | Crit success | Success | Fail | Crit fail | Always | DC / restrictions |
|---|---|---|---|---|---|---|---|
| 🔥 Campfire *(setup)* | Survival, Nature | 0 | 0 | 0 | **+2** (smoke, fire fails) | — | A lit fire adds **+1 Risk** ("Campfire is lit"); a plain failure still lights it (sputters after an hour) |
| 🌿 Forage | Survival, Nature | 0 | 0 | 0 | +1 | **+1 each** | Leaving camp: +1 Risk per forager · blizzard: impossible (pace doesn't block it at camp) |
| 🍲 Cook | — (no roll) | — | — | — | — | — | Needs a lit fire, unless "Cook without fire" is switched on for an ability or item |
| 🙏 Pray | Religion | 0 | 0 | 0 | 0 | — | Ritual components may add Risk (DM, via Adjust Risk) |
| 🩹 Tend | Medicine | 0 | 0 | 0 | 0 | — | DM adjudicates the benefit |
| 🎵 Entertain | Performance | 0 | 0 | 0 | +2 | **+1 each** | |
| 👁 Scout | Perception, Survival | **−1 per scout** | −1 | 0 | +1 | — | A critical camp Scout gives every guard advantage tonight |
| 📖 Research | Arcana, Nature, Religion, Investigation | 0 | 0 | 0 | 0 | — | DM may add Risk for loud experiments |
| ⛺ Hide Camp | Survival, Stealth | −2 | −1 | 0 | +1 | — | +2 DC per Scout/Forage/Entertain · +2 if a campfire is set |
| 🛡 Guard *(setup)* | Perception | — | — | — | — | — | **Never changes Risk** — decides surprise only (below) |

A critical-success campfire gives Cook advantage in the rules text, but Cook has no roll in the tracker, so this is informational.

### Guards and the night

Guards roll Perception (area DC + weather) one watch at a time, after the Night Risk roll. Rain, heavy rain, acid rain, storm and fog give disadvantage; a critical camp Scout gives advantage. The result only matters if the night's event lands on their watch:

| Guard result | If something comes on their watch |
|---|---|
| Critical success | The party gains advantage on initiative |
| Success | The party is not surprised |
| Fail | The party is surprised |
| Critical failure | The guard fell asleep — enemies get a free round |

The rules data still lists `rmOnCritFail: 2` for Guard; the engine deliberately ignores it.

**Shared watches.** Guards never take helpers. Two or more heroes can share one watch ("+ Share this watch…" on the night bar) — the night keeps one watch per *leader*, so sharing adds no time slot and doesn't change the shift die. Everyone on the watch rolls Perception against the same DC, and the watch gets **one** result once all have rolled: all pass = critical success, all fail = critical failure, otherwise at least half pass (`passes ≥ ceil(n/2)`) = success, fewer = fail. That result is what the night event reads. Separate watches stay independent, and a lone guard rolls exactly as before. Taking a watch's leader off promotes the next guard on that watch.

## Rest Stop Activities

A rest stop offers every camp job **plus** Campfire and Guard (as a "lookout") as ordinary token jobs. There is no Risk roll at a rest stop: its Risk changes carry into the next segment's roll.

- A lit rest-stop fire adds **+1** ("A fire is lit"); its roll results count like any other job (crit fail +2). Campfire takes helpers like any job.
- The lookout's critical failure adds **no** Risk ("dozes off; anything that comes gets a free round"). The lookout keeps the old group check (there are no watches at a rest stop) and takes no helpers.
- Forage at a rest stop is the camp version (+1 Risk each) and its rations are added when the rest stop finishes.
- Cook needs the rest stop's fire, with the same "Cook without fire" override.

## Primary and helpers

Every rolled journey, camp and rest-stop job — including the camp Campfire, Hide Tracks and Hide Camp — is made by one **Primary** and any number of **helpers** (Secondaries). Party Stealth and Guard are the exceptions.

- **Primary** — the first hero placed on the job, or whoever the DM marks with "Make primary" (`slot.lead`). The camp fire's Primary is its builder (`fire.by`). Rolls normally against the job's effective DC.
- **Helpers** — every other hero on the job. Each uses one of their actions (a slot) and picks any skill the job allows, independently of the Primary. Their DC is the job's effective DC **− 5** (tracking: the Primary's terrain DC − 5), unless the DM types a **Helper DC** on the job (`seg.assistDc[actId]`; the camp fire uses `camp.assistDc.campfire`). Helpers use the job's advantage and weather bonus.
- **Helper result** (`assistModifier`), by proficiency tier in the skill they rolled (`assistTier`: a manual hero's `skillTiers` first, else the roster's `skillProficiencies`; tools never count):

| Tier | Meets / beats the helper DC | Natural 1 (even if the DC is met) |
|---|---|---|
| None | +2 | −6 |
| Proficient | +4 | −4 |
| Expertise | +6 | −2 |

  Any other miss adds 0, and a helper's natural 20 adds nothing extra.
- **One result** (`resolveAssistedCheck`) — the helpers' modifiers are added to the Primary's total and the job resolves once against its DC. The Primary's own natural 20 / natural 1 still makes it a critical success / failure. The job stays **pending** until every assigned hero has rolled (typed or auto); the board shows "Waiting for N rolls" and no Risk entry in the meantime.
- **Applied once** — the Risk change, tracking degree, forage rations (for the Primary only) and the fire's result come from the single resolved job. Scout's critical success is still −1 per hero on the job, and `rmAlways` (Entertain, camp Forage) still counts per hero.
- A job with one hero, or with no roll (Cook, Custom), works as before.
- **Old saves** — a step that already had rolled jobs when it was loaded keeps the old group checks (`seg.assist === false`) so its results don't change; untouched steps switch to Primary and helpers (`seg.assist === true`).

### Legacy group checks

Steps from before Primary and helpers (and the rest-stop lookout) still use the group check when two or more heroes share a job:

| Group result | Condition |
|---|---|
| Critical success | Everyone passed |
| Success | At least half passed (`passes ≥ ceil(n/2)`) |
| Fail | Fewer than half passed |
| Critical failure | Everyone failed |

- The job's Risk change applies **once** for the group — except Scout's critical success, which is −1 **per scout**.
- While only some have rolled, the board shows an interim sum of each individual result; it settles when the last hero rolls.
- `rmAlways` (Entertain, camp Forage) always counts per hero.

## Party Stealth

On a travel segment at **slow pace**, the DM can switch on party stealth: every hero rolls Stealth against the area's **base DC** plus any universal weather DC adjustment. Rain and Acid Rain add +2 to the roll; Storm and Fog grant advantage. The group result, once everyone has rolled: all pass **−2**, at least half **−1**, under half **±0**, all fail **+2**. Party Stealth is unchanged by Primary and helpers; Hide Tracks / Hide Camp are separate jobs and do take helpers even when rolled with Stealth.

## Pace

| Pace | Speed | Navigate DC | Effects |
|---|---|---|---|
| Slow | ⅔× (2 mph) | −2 | Scouts at advantage · party stealth possible · Hide Tracks/Camp −2 |
| Normal | 1× (3 mph) | +0 | Track at disadvantage |
| Fast | 1⅓× (4 mph) | +2 | Scouts at disadvantage · no Map, Forage or Track · Hide Tracks/Camp +2 |

Snow and Blizzard force Slow pace. Distance on the board assumes 8 travel hours split over 3 segments.

## Weather

Weather can change the roll bonus, DC, advantage, availability or Risk. Entered totals should already include the listed weather bonus or penalty; automatic rolls apply it for you. See [Weather](./01-journey-tracker.md#weather) for the full rules.

## Tracking

Track replaces Navigation for the segment and uses a terrain DC instead of the area's base DC, plus any universal weather DC adjustment. Fog blocks tracking, and Rain or Acid Rain subtract 2 from the roll. Pick the terrain on the token:

| Terrain | DC | Examples |
|---|---|---|
| Soft surface | 10 | Fresh snow, thick mud, wet sand |
| Common terrain | 15 | Dirt, grass, forest floor |
| Hard surface | 20 | Rocky ground, ice, bare wood |
| Barren surface | 25 | Scrubbed stone, flowing water |

Degrees of success, by how much the total beats the DC:

| Margin | Degree | You learn |
|---|---|---|
| +15 | Master — *The Unseen* | Minute details; known individuals |
| +10 | Expert — *The Story* | Time of passage (±1 hour), species |
| +5 | Solid — *The Quarry* | Creature type, exact number, pace |
| +0 | Success — *The Path* | Direction; follow for a segment |
| < 0 | Lost | Search 10 min (confined) / 1 hour (outdoors) to retry |

Circumstance modifiers (crowd, blood trail, quarry hiding, age of trail, weather since passage, poor visibility, over-tracked area) are listed as advice; the DM applies them.

## Tool Bonuses

A hero's `toolProficiencies` are matched case-insensitively against these fragments. A match adds the proficiency bonus only if the hero isn't proficient in the job's skill.

| Job | Tool keyword(s) |
|---|---|
| Navigate, Track | navigator |
| Map | cartographer |
| Forage | herbalism |
| Tend | healer, herbalism |
| Campfire | tinker |
| Research | calligrapher, forgery |
| Entertain | instrument, gaming |
| Cook | cook (no roll in the tracker, so informational) |
