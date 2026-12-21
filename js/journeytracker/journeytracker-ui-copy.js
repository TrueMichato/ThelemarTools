
/* Plain-language copy for the Help drawer: how a day flows, then the keyboard map. Strings are static and trusted
 * (they carry <b>/<kbd> markup), never user text. */

export const GUIDE = [
	{h: "The board and the spotlight",
		body: [
			"The board shows the whole party's plan at a glance. Whenever a roll is needed, one big card (the spotlight) slides in above the board and walks you through the rolls one hero at a time. Nothing asks “are you sure?” — everything can be undone with <kbd class=\"kbd\">Z</kbd>.",
		]},
	{h: "Setting up",
		list: "ul",
		items: [
			"<b>Setup</b> (top right) holds the area (name, base DC, segment names, Risk ranges), the weather table for the area, your own weather types, and — when the Party Tracker has no party — a manual party.",
			"<b>The party</b> comes from the Party Tracker automatically and updates live. Bonuses change from the next roll; rolls already made keep their numbers. A hero removed mid-day shows as “left the party”.",
			"<b>Journeys.</b> Click the journey name to start a new journey, switch between them, rename, delete, or export and import one as a file.",
		]},
	{h: "How a day flows",
		list: "ol",
		items: [
			"<b>Dawn.</b> Set the day's pace, roll or confirm the weather, plan rest stops, check supplies and the party, and write where you're heading. Then “Start the day”.",
			"<b>Plan.</b> Put each hero on a job: drag them, or click the hero and then a job (or press its number). Press <kbd class=\"kbd\">C</kbd> to copy the last segment's jobs. The 💬 button on a hero adds banter — on top of a job, or on its own.",
			"<b>Rolls.</b> Press <kbd class=\"kbd\">N</kbd>. The spotlight opens on the first roll: the DC, the hero's bonus, any advantage and the number they need. Type the total they call out and press Enter, or press <kbd class=\"kbd\">Space</kbd> to let the tracker roll.",
			"The result shows for about a second, then the spotlight moves to the next hero by itself. Click any result on the board to jump back to it.",
			"<b>Party stealth</b> (only at Slow pace) is one group check. A live tally shows passes vs fails against the thresholds: all pass −2 · at least half −1 · under half ±0 · all fail +2.",
			"<b>Risk.</b> The right column always shows the Risk number, the odds and the Roll Risk button (<kbd class=\"kbd\">R</kbd>). Then <kbd class=\"kbd\">N</kbd> moves on.",
			"<b>Camp:</b> set up (fire, watches, jobs) → the fire roll, then camp jobs → Night Risk roll → the night, one watch at a time → Day's end.",
		]},
	{h: "Rest stops",
		list: "ul",
		items: [
			"Add one before the Morning (an extra morning hour) or between segments (a midday pause), at Dawn or with the “+ rest” buttons on the rail.",
			"Heroes take any camp job (Cook, Rest, Repair, Hide Camp…), plus <b>Campfire</b> and <b>Guard</b> as ordinary jobs, or just banter. The one difference from camp: <b>no weather Risk</b> at a stop. There is no separate Risk roll — any Risk change carries into the next segment's roll.",
			"Cook still needs a fire: put someone on Campfire (a lit fire is +1 Risk), or press “Cook without fire…” for an ability or item. A lookout who crit-fails here adds no Risk — the stop is short.",
			"<b>Every 3 rest stops cost one travel segment</b> — the last one still to come (usually the Afternoon). The rail warns you ahead: “2 of 3 — one more stop costs the Afternoon”. The day's distance drops with each stop.",
		]},
	{h: "Camp and the night",
		list: "ul",
		items: [
			"<b>The campfire is a rolled job.</b> Pick who builds it (or “No campfire”). They roll Survival or Nature. A great fire gives Cook advantage. A failed fire sputters out. A critical failure fails completely, makes smoke (+2 Risk) and means no Cook. A lit fire still adds +1 Risk and makes Hide Camp harder.",
			"<b>Cook without fire.</b> If an ability or item lets the party cook with no campfire, press “Cook without fire…” on Cook and (optionally) say why. It shows on the Cook job while it's on.",
			"<b>The night is played one watch at a time.</b> After the Night Risk roll, the guard on watch 1 rolls Perception, then you press “Next watch →” and the next guard rolls, until dawn. If something comes, its watch is marked ⚡ <i>the roll that matters</i>. An Intense event is flagged, not a wall: run it, or step past it and it stays on the day-end summary. “Roll the rest of the night” skips ahead. Their result only decides surprise if something comes during their watch: critical success = the party gets advantage on initiative · success = not surprised · fail = surprised · critical failure = the guard fell asleep and enemies get a free round. <b>Guards never change Risk.</b> Rain or fog gives disadvantage; a critical Scout at camp gives advantage.",
			"<b>The night bar.</b> The night (10 pm – 6 am) is split evenly between the guards in watch order. Drag the blocks or use ◀ ▶ to reorder.",
			"<b>Which watch?</b> If the Night Risk roll isn't Quiet, the tracker also rolls one die with a side for each guard to decide whose watch it happens in. You can type the number you rolled at the table, or reroll it. When the night reaches that watch, the event waits for that guard's Perception.",
		]},
];

export const HELP_KEYS = [
	["N", "Do the next step (the big button at the top) — at Dawn: start the day"],
	["R", "Roll Risk"],
	["C", "Copy last segment's jobs"],
	["Z", "Undo (also Ctrl/Cmd+Z)"],
	["Space", "In the spotlight: let the tracker roll"],
	["0–9", "In the spotlight: type the total (Enter commits)"],
	["← →", "In the spotlight: previous / next roll"],
	["1–9", "With a hero selected: place them on that job"],
	["Enter", "After a result: go to the next roll now"],
	["Esc", "Close the spotlight, a drawer or a popover"],
	["?", "This help"],
];
