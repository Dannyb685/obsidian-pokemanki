/*
 * Checks the ported game logic against the behaviour of the original Anki
 * add-on. Run with `npm test`.
 */
import { cardValue, computePokemon, isShiny, levelFromIntervals } from "../src/compute";
import { classifyChange, levelChangeMessage } from "../src/messages";
import {
	GENERATION_PRESETS,
	buildSpeciesPool,
	calibrateThresholds,
	detectGenerationPreset,
	generationFiles,
	randomSpeciesForTier,
	rowForSpecies,
	speciesRetiredBy,
	tierDistribution,
	tierForCardCount,
} from "../src/species";
import {
	assignmentTagsFor,
	countCardUnits,
	parseConfigFor,
	scheduledIntervals,
} from "../src/sr";
import { UNAVAILABLE_SR_CONFIG, type SrConfig } from "../src/srConfig";
import { generateTrades } from "../src/trades";
import { DEFAULT_SETTINGS, DisplayMon, MonState, PokemankiSettings } from "../src/types";

let failures = 0;
let checks = 0;

function check(name: string, condition: boolean, detail = ""): void {
	checks++;
	if (condition) {
		console.log(`  ok   ${name}`);
	} else {
		failures++;
		console.error(`  FAIL ${name}${detail ? ` — ${detail}` : ""}`);
	}
}

function equal<T>(name: string, actual: T, expected: T): void {
	check(name, actual === expected, `expected ${String(expected)}, got ${String(actual)}`);
}

function section(title: string): void {
	console.log(`\n${title}`);
}

function settingsWith(overrides: Partial<PokemankiSettings> = {}): PokemankiSettings {
	return {
		...DEFAULT_SETTINGS,
		tierThresholds: [...DEFAULT_SETTINGS.tierThresholds],
		singleLineSeparators: [...DEFAULT_SETTINGS.singleLineSeparators],
		// Fixtures are deliberately one or two cards; the real floor is covered
		// by its own section.
		minCardsPerTag: 1,
		pokemon: {},
		...overrides,
	};
}

const noStarter = async () => null;
const alwaysBulbasaur = async () => "Bulbasaur";

/** Runs one tag's worth of intervals through the engine. */
async function computeOne(
	intervals: number[],
	state: MonState | null,
	overrides: Partial<PokemankiSettings> = {},
	chooseStarter = noStarter,
): Promise<DisplayMon | undefined> {
	const settings = settingsWith({
		...overrides,
		pokemon: state ? { "flashcards/test": state } : {},
	});
	const pool = buildSpeciesPool(settings);
	const result = await computePokemon(
		[{ tag: "flashcards/test", intervals, noteCount: 1 }],
		settings,
		pool,
		chooseStarter,
	);
	return result.mons[0];
}

// ------------------------------------------------------------------ levelling

section("Classic level formula (100 * sqrt(ivl/100), averaged, +0.5)");
// Still available as a setting, so it keeps its own coverage.
const CLASSIC = { mode: "classic" as const, masteryDays: 3650 };
equal("no cards is level 0", levelFromIntervals([], CLASSIC), 0);
equal("a single 100-day card", levelFromIntervals([100], CLASSIC), 100.5);
equal("a single 25-day card", levelFromIntervals([25], CLASSIC), 50.5);
equal("all-new cards stay below level 1", levelFromIntervals([0, 0, 0], CLASSIC), 0.5);
equal("new cards drag the average down", levelFromIntervals([100, 0], CLASSIC), 50.5);
check(
	"a mature deck beats a young one",
	levelFromIntervals([400, 400], CLASSIC) > levelFromIntervals([100, 100], CLASSIC),
);

section("Level curve");
{
	const classic = { mode: "classic" as const, masteryDays: 3650 };
	const log = { mode: "logarithmic" as const, masteryDays: 3650 };

	// The problem: the original curve is already maxed at a 100-day interval,
	// which a well-learned card reaches in a few months.
	equal("classic maxes out at 100 days", Math.round(cardValue(100, classic)), 100);
	check(
		"classic treats a year and a decade identically once capped",
		cardValue(365, classic) > 100 && cardValue(3650, classic) > 100,
	);

	// The fix keeps the early game and stretches the top.
	check("a 1-day card is worth about the same", Math.abs(cardValue(1, log) - 8) < 2);
	check("a 1-week card is worth about the same", Math.abs(cardValue(7, log) - 25) < 3);
	check("a month is meaningful but not maxed", cardValue(30, log) > 35 && cardValue(30, log) < 50);
	check("a year is high but short of 100", cardValue(365, log) > 65 && cardValue(365, log) < 80);
	equal("only the mastery interval reaches 100", Math.round(cardValue(3650, log)), 100);

	check(
		"the curve rises monotonically",
		[0, 1, 7, 30, 100, 365, 1000, 3650, 10000].every(
			(d, i, all) => i === 0 || cardValue(d, log) > cardValue(all[i - 1], log),
		),
	);
	equal("a brand new card is worth nothing", cardValue(0, log), 0);
	equal("negative intervals are clamped", cardValue(-5, log), 0);

	// A shorter mastery target makes 100 easier, as advertised.
	const lenient = { mode: "logarithmic" as const, masteryDays: 365 };
	check("a shorter target reaches 100 sooner", cardValue(365, lenient) >= 100);
	check("and is more generous throughout", cardValue(30, lenient) > cardValue(30, log));

	// Against the interval distribution of a real, well-used vault: under the
	// old curve this pins at 100, under the new one it doesn't.
	const mature = [1, 2, 3, 3, 20, 60, 120, 300, 900, 1958];
	check(
		"a mature tag no longer pins at the cap",
		levelFromIntervals(mature, log) < 70,
		`level ${levelFromIntervals(mature, log)}`,
	);
	check(
		"whereas the classic curve had it near the cap",
		levelFromIntervals(mature, classic) > 85,
		`level ${levelFromIntervals(mature, classic)}`,
	);
	check(
		"an all-mature tag can still approach 100",
		levelFromIntervals([3650, 3650, 3650], log) > 95,
	);
	equal("all-new cards still sit below level 1", levelFromIntervals([0, 0, 0], log), 0.5);
}

section("Rarity tiers from card count");
const thresholds = DEFAULT_SETTINGS.tierThresholds;
equal("99 cards", tierForCardCount(99, thresholds), "F");
equal("100 cards", tierForCardCount(100, thresholds), "E");
equal("250 cards", tierForCardCount(250, thresholds), "D");
equal("500 cards", tierForCardCount(500, thresholds), "C");
equal("750 cards", tierForCardCount(750, thresholds), "B");
equal("1000 cards", tierForCardCount(1000, thresholds), "A");

// ------------------------------------------------------------------- species

section("Species pool and generation selection");
const fullSettings = settingsWith();
const fullPool = buildSpeciesPool(fullSettings);
equal(
	"all generations enabled loads 7 tables",
	generationFiles(fullSettings).length,
	7,
);
equal(
	"gen 1 only, no gen-4 evolutions, loads 2 tables",
	generationFiles(
		settingsWith({ gen2: false, gen3: false, gen4: false, gen5: false, gen4Evolutions: false }),
	).length,
	2,
);
check("pool has species in every tier", ["A", "B", "C", "D", "E", "F"].every(
	(tier) => (fullPool.byTier[tier] ?? []).length > 0,
));
check(
	"no S-tier species is randomly assignable",
	Object.values(fullPool.byTier).every((list) => list.every((name) => {
		const row = fullPool.rowFor.get(name);
		return row?.tier !== "S";
	})),
);

section("Small tags are ignored");
{
	const tenCards = Array.from({ length: 10 }, () => 30);
	const nineCards = Array.from({ length: 9 }, () => 30);

	equal(
		"a tag under the floor gets no Pokémon",
		(await computeOne(nineCards, null, { minCardsPerTag: 10 }, alwaysBulbasaur)) === undefined,
		true,
	);
	check(
		"a tag on the floor does",
		(await computeOne(tenCards, null, { minCardsPerTag: 10 }, alwaysBulbasaur)) !== undefined,
	);
	check(
		"a floor of 1 keeps everything",
		(await computeOne([30], null, { minCardsPerTag: 1 }, alwaysBulbasaur)) !== undefined,
	);
	check(
		"the floor applies even to a tag that already has a Pokémon",
		(await computeOne(nineCards, { species: "Pidgey", level: 20 }, { minCardsPerTag: 10 })) ===
			undefined,
	);
}

section("Species assignment avoids duplicates");
{
	const pool = buildSpeciesPool(settingsWith());
	const tierF = pool.byTier.F ?? [];
	check("there is a tier to exhaust", tierF.length > 0);

	// Claim all but one, and the last unclaimed species must be the one handed out.
	const allButOne = new Set(tierF.slice(0, -1));
	const expected = tierF[tierF.length - 1];
	check(
		"the last unclaimed species is chosen",
		Array.from({ length: 20 }, () =>
			randomSpeciesForTier(pool, "F", allButOne),
		).every((name) => name === expected),
	);

	// Fully exhausted, it still returns something rather than giving up.
	const all = new Set(tierF);
	const exhausted = randomSpeciesForTier(pool, "F", all);
	check("an exhausted tier still yields a species", exhausted !== null);

	// Over many draws with nothing claimed, variety should be real.
	const drawn = new Set(
		Array.from({ length: 200 }, () => randomSpeciesForTier(pool, "F", new Set())),
	);
	check(
		"unconstrained draws still vary",
		drawn.size > 1,
		`${drawn.size} distinct species`,
	);
}

section("Evolution rows resolve from any stage of a line");
equal("base name", rowForSpecies(fullPool, "Pidgey")?.pokemon, "Pidgey");
equal("first evolution", rowForSpecies(fullPool, "Pidgeotto")?.pokemon, "Pidgey");
equal("second evolution", rowForSpecies(fullPool, "Pidgeot")?.pokemon, "Pidgey");
equal(
	"the Tyranitar typo is fixed",
	rowForSpecies(fullPool, "Tyranitar")?.pokemon,
	"Larvitar",
);
equal("unknown species", rowForSpecies(fullPool, "Missingno"), null);
check(
	"random tier pick stays in tier",
	Array.from({ length: 50 }, () => randomSpeciesForTier(fullPool, "F")).every(
		(name) => name !== null && fullPool.rowFor.get(name)?.tier === "F",
	),
);

// ------------------------------------------------------------------- forms

section("Eggs, evolution and level cap");
// A group you've barely started - one card reviewed, the rest still new -
// averages out to level 1.5, which is the egg band. This is how Anki's
// fractional learning intervals used to land you an egg.
const barelyStarted = [1, 0, 0, 0, 0, 0, 0, 0, 0, 0];
const eggState: MonState = { species: "Pidgey", level: 0 };

const egg = await computeOne(barelyStarted, eggState);
check(
	"a barely-started group lands in the egg band",
	(egg?.level ?? 0) >= 1 && (egg?.level ?? 0) < 5,
	`level ${egg?.level}`,
);
equal("level under 5 is an egg", egg?.displaySpecies, "Egg");
equal("egg sprite", egg?.spriteName, "Egg");
check("egg is flagged", egg?.isEgg === true);

const untouched = await computeOne([0, 0, 0, 0], null);
equal(
	"a group with nothing reviewed yet gets no Pokémon",
	untouched,
	undefined,
);

const hatched = await computeOne([100], { species: "Pidgey", level: 3 });
equal("above the first threshold it evolves", hatched?.displaySpecies, "Pidgeot");

const midEvolution = await computeOne([Math.pow(0.25, 2) * 100], {
	species: "Pidgey",
	level: 3,
});
equal("level 25.5 is the first evolution", midEvolution?.displaySpecies, "Pidgeotto");

const capped = await computeOne([100000], { species: "Pidgey", level: 50 });
equal("level is capped at 100", capped?.level, 100);

const prestiged = await computeOne([100000], {
	species: "Pidgey",
	level: 50,
	prestiged: true,
});
check("prestige lifts the cap", (prestiged?.level ?? 0) > 100);
equal(
	"prestige shows 50 levels lower",
	prestiged?.shownLevel,
	(prestiged?.level ?? 0) - 50,
);

section("Held items");
const everstoned = await computeOne([100], {
	species: "Pidgey",
	level: 30,
	everstone: true,
	everstoneSpecies: "Pidgeotto",
});
equal("an everstone freezes the form", everstoned?.displaySpecies, "Pidgeotto");

const mega = await computeOne([100], {
	species: "Charizard",
	level: 90,
	megastone: true,
});
equal("mega form uses the X sprite by default", mega?.spriteName, "Charizard_MegaX");

const megaY = await computeOne(
	[100],
	{ species: "Charizard", level: 90, megastone: true },
	{ megaXOrY: "Y" },
);
equal("mega Y is selectable", megaY?.spriteName, "Charizard_MegaY");

const alolan = await computeOne([100], {
	species: "Ninetales",
	level: 90,
	alolan: true,
});
equal(
	"Alolan form resolves (upstream looked for _Alolan and never matched)",
	alolan?.spriteName,
	"Ninetales_Alola",
);

const noMega = await computeOne([100], {
	species: "Caterpie",
	level: 90,
	megastone: true,
	everstone: true,
	everstoneSpecies: "Caterpie",
});
equal(
	"a species with no mega form keeps its normal sprite",
	noMega?.spriteName,
	"Caterpie",
);

section("Numbered variants keep their evolution line");
// One card at a 1-day interval puts the group at level 10.5 - hatched, but
// below Eevee's level-36 and Tyrogue's level-20 evolution thresholds.
const eevee = await computeOne([1], { species: "Eevee3", level: 6 });
equal("Eevee is displayed collapsed", eevee?.displaySpecies, "Eevee");
equal("but keeps its variant sprite", eevee?.spriteName, "Eevee3");
equal("and stores the variant, not the collapsed name", eevee?.species, "Eevee3");

// Flareon needs level > 36; on the default curve that is a ~60-day interval.
const flareon = await computeOne([60], {
	species: "Eevee3",
	level: 10,
});
equal("Eevee3 evolves into Flareon", flareon?.displaySpecies, "Flareon");

const tyrogue = await computeOne([1], { species: "Tyrogue2", level: 6 });
equal("Tyrogue displays collapsed", tyrogue?.displaySpecies, "Tyrogue");
equal("Tyrogue keeps its variant sprite", tyrogue?.spriteName, "Tyrogue2");
equal(
	"Tyrogue stores its variant (upstream clobbered this)",
	tyrogue?.species,
	"Tyrogue2",
);

section("Assignment");
const skipped = await computeOne(Array(1200).fill(100), null);
equal("declining a starter skips the tag", skipped, undefined);

const starter = await computeOne(Array(1200).fill(100), null, {}, alwaysBulbasaur);
check("a tier-A tag is offered a starter", starter !== undefined);
equal("chosen starter is used", rowForSpecies(fullPool, starter!.species)?.pokemon, "Bulbasaur");

const reassigned = await computeOne([100], { species: "Missingno", level: 40 });
check("an unknown stored species is replaced", reassigned !== undefined);
check("replacement is a real species", rowForSpecies(fullPool, reassigned!.species) !== null);

// ------------------------------------------------------------------ notices

section("Notices");
equal(
	"first catch",
	levelChangeMessage({
		storedSpecies: "Pidgey",
		displaySpecies: "Pidgey",
		level: 12,
		previousLevel: 0,
		prestiged: false,
		alreadyAssigned: false,
	}),
	"You caught a Pidgey (Level 12)",
);
equal(
	"first egg",
	levelChangeMessage({
		storedSpecies: "Pidgey",
		displaySpecies: "Egg",
		level: 2,
		previousLevel: 0,
		prestiged: false,
		alreadyAssigned: false,
	}),
	"You found an egg!",
);
equal(
	"egg progress",
	levelChangeMessage({
		storedSpecies: "Pidgey",
		displaySpecies: "Egg",
		level: 3,
		previousLevel: 2,
		prestiged: false,
		alreadyAssigned: true,
	}),
	"Your egg moves occasionally. It should hatch soon.",
);
equal(
	"hatching",
	levelChangeMessage({
		storedSpecies: "Pidgey",
		displaySpecies: "Pidgey",
		level: 5,
		previousLevel: 4,
		prestiged: false,
		alreadyAssigned: true,
	}),
	"Your egg has hatched! It's a Pidgey!",
);
equal(
	"evolution",
	levelChangeMessage({
		storedSpecies: "Pidgey",
		displaySpecies: "Pidgeotto",
		level: 19,
		previousLevel: 18,
		prestiged: false,
		alreadyAssigned: true,
	}),
	"Your Pidgey has evolved into a Pidgeotto (Level 19)! (+1)",
);
equal(
	"level up with a nickname",
	levelChangeMessage({
		storedSpecies: "Pidgey",
		displaySpecies: "Pidgey",
		nickname: "Rocky",
		level: 12,
		previousLevel: 10,
		prestiged: false,
		alreadyAssigned: true,
	}),
	"Your Rocky is now level 12! (+2)",
);
equal(
	"prestiged level up counts from the shown level",
	levelChangeMessage({
		storedSpecies: "Pidgeot",
		displaySpecies: "Pidgeot",
		level: 70,
		previousLevel: 69,
		prestiged: true,
		alreadyAssigned: true,
	}),
	"Pidgeot is now level 20! (+1)",
);
equal(
	"no change is silent",
	levelChangeMessage({
		storedSpecies: "Pidgey",
		displaySpecies: "Pidgey",
		level: 12,
		previousLevel: 12,
		prestiged: false,
		alreadyAssigned: true,
	}),
	null,
);

// ------------------------------------------------------------------ events

section("Change classification (drives which animation plays)");
const kindOf = (ctx: Parameters<typeof classifyChange>[0]) => classifyChange(ctx)?.kind ?? null;
const base = { prestiged: false, alreadyAssigned: true };

equal(
	"a brand new Pokémon is caught",
	kindOf({
		...base,
		alreadyAssigned: false,
		storedSpecies: "Pidgey",
		displaySpecies: "Pidgey",
		level: 12,
		previousLevel: 0,
	}),
	"caught",
);
equal(
	"a brand new egg is found",
	kindOf({
		...base,
		alreadyAssigned: false,
		storedSpecies: "Pidgey",
		displaySpecies: "Egg",
		level: 2,
		previousLevel: 0,
	}),
	"egg-found",
);
equal(
	"an egg crossing a beat reports progress",
	kindOf({ ...base, storedSpecies: "Pidgey", displaySpecies: "Egg", level: 3, previousLevel: 2 }),
	"egg-progress",
);
equal(
	"an egg that hasn't crossed a beat is silent",
	kindOf({ ...base, storedSpecies: "Pidgey", displaySpecies: "Egg", level: 3, previousLevel: 3 }),
	null,
);
equal(
	"crossing level 5 hatches",
	kindOf({ ...base, storedSpecies: "Pidgey", displaySpecies: "Pidgey", level: 6, previousLevel: 4 }),
	"hatched",
);
equal(
	"a changed form evolves",
	kindOf({
		...base,
		storedSpecies: "Pidgey",
		displaySpecies: "Pidgeotto",
		level: 19,
		previousLevel: 18,
	}),
	"evolved",
);
equal(
	"a same-form gain is a level up",
	kindOf({ ...base, storedSpecies: "Pidgey", displaySpecies: "Pidgey", level: 14, previousLevel: 12 }),
	"level-up",
);

section("Events carry both sprites, so cinematics can cross-fade");
async function eventsFor(
	intervals: number[],
	state: MonState,
	overrides: Partial<PokemankiSettings> = {},
) {
	const settings = settingsWith({ ...overrides, pokemon: { "flashcards/test": state } });
	const result = await computePokemon(
		[{ tag: "flashcards/test", intervals, noteCount: 1 }],
		settings,
		buildSpeciesPool(settings),
		noStarter,
	);
	return result.events;
}

// Pidgeotto is the form between levels 18 and 36.
const evolveEvents = await eventsFor([6.5], { species: "Pidgey", level: 10 });
equal("one event", evolveEvents.length, 1);
equal("kind", evolveEvents[0]?.kind, "evolved");
equal("from sprite is the previous form", evolveEvents[0]?.fromSprite, "Pidgey");
equal("to sprite is the new form", evolveEvents[0]?.toSprite, "Pidgeotto");
equal("gain is reported", evolveEvents[0]?.gain, 15);

const hatchEvents = await eventsFor([1], { species: "Pidgey", level: 4 });
equal("hatching animates out of the egg", hatchEvents[0]?.fromSprite, "Egg");
equal("and into the species", hatchEvents[0]?.toSprite, "Pidgey");

equal(
	"notices can be switched off entirely",
	(await eventsFor([6.25], { species: "Pidgey", level: 10 }, { showNotices: false })).length,
	0,
);

section("Shinies");
check(
	"the roll is deterministic for a tag",
	isShiny("flashcards/spanish", 40) === isShiny("flashcards/spanish", 40),
);
equal("a rate of 0 disables shinies", isShiny("flashcards/spanish", 0), false);
equal("a rate of 1 makes everything shiny", isShiny("flashcards/anything", 1), true);
{
	// Roughly one in N, over enough tags to be meaningful.
	const sample = 4000;
	const rate = 40;
	let shinies = 0;
	for (let i = 0; i < sample; i++) if (isShiny(`tag/${i}`, rate)) shinies++;
	const ratio = shinies / sample;
	check(
		"a rate of 40 lands near 1-in-40",
		ratio > 0.012 && ratio < 0.038,
		`got ${(ratio * 100).toFixed(2)}%`,
	);
}

// ------------------------------------------------------- SR data extraction

section("Spaced Repetition scheduling comments");
equal(
	"single card",
	JSON.stringify(scheduledIntervals("Q::A\n<!--SR:!2021-08-11,4,270-->")),
	JSON.stringify([4]),
);
equal(
	"several cards in one block",
	JSON.stringify(
		scheduledIntervals("<!--SR:!2021-08-11,4,270!2021-08-13,15,270-->"),
	),
	JSON.stringify([4, 15]),
);
equal(
	"legacy format without the bang",
	JSON.stringify(scheduledIntervals("<!--SR:2021-08-11,7,270-->")),
	JSON.stringify([7]),
);
equal(
	"unscheduled note",
	JSON.stringify(scheduledIntervals("Q::A")),
	JSON.stringify([]),
);
equal(
	"multiple comments across the note",
	JSON.stringify(
		scheduledIntervals("a::b\n<!--SR:!2021-01-01,3,250-->\nc::d\n<!--SR:!2021-01-02,9,250-->"),
	),
	JSON.stringify([3, 9]),
);

section("Card counting");
const cardConfig = parseConfigFor(settingsWith(), UNAVAILABLE_SR_CONFIG);
const cardSettings = cardConfig;
equal("single-line card", countCardUnits("Capital of France::Paris", cardSettings), 1);
equal(
	"reversed card",
	countCardUnits("Capital of France:::Paris", cardSettings),
	1,
);
equal(
	"multiline card",
	countCardUnits("Question text\n?\nAnswer text", cardSettings),
	1,
);
equal(
	"cloze deletions",
	countCardUnits("The ==mitochondria== is the ==powerhouse==", cardSettings),
	2,
);
equal(
	"curly cloze",
	countCardUnits("The {{mitochondria}} is the powerhouse", cardSettings),
	1,
);
equal(
	"cloze counting can be switched off",
	countCardUnits(
		"The ==mitochondria== is the powerhouse",
		parseConfigFor(settingsWith({ countClozeCards: false }), UNAVAILABLE_SR_CONFIG),
	),
	0,
);
equal(
	"frontmatter is ignored",
	countCardUnits("---\ntags::: x\nsr-due: 2021-01-01\n---\nQ::A", cardSettings),
	1,
);
equal(
	"fenced code is ignored",
	countCardUnits("```ts\nconst a::b = 1;\ntype X = {{y}}\n```\nQ::A", cardSettings),
	1,
);
equal(
	"headings and quotes are ignored",
	countCardUnits("# Heading::with colons\n> quote::here\nQ::A", cardSettings),
	1,
);
equal(
	"scheduling comments don't count as cards",
	countCardUnits("Q::A\n<!--SR:!2021-08-11,4,270-->", cardSettings),
	1,
);

section("Callout scheduling (used when SR writes metadata as callouts)");
equal(
	"callout schedule is read",
	JSON.stringify(scheduledIntervals("Q::A\n> [!sr|card-metadata]\n> !2021-08-11,6,270", true)),
	JSON.stringify([6]),
);
equal(
	"callout schedules are ignored when the format is off",
	JSON.stringify(scheduledIntervals("> [!sr|card-metadata]\n> !2021-08-11,6,270", false)),
	JSON.stringify([]),
);
equal(
	"callout lines are not counted as cards",
	countCardUnits("Q::A\n> [!sr|card-metadata]\n> !2021-08-11,6,270", cardConfig),
	1,
);

section("Rarity calibration");
{
	// The real shape of a medium Obsidian vault: one big tag and a long tail.
	const vault = [
		963, 184, 176, 136, 126, 103, 77, 45, 41, 38, 21, 19, 16, 9, 9, 6, 5, 4, 4, 2, 1, 1, 1, 1,
	];

	const stock = tierDistribution(vault, [100, 250, 500, 750, 1000]);
	check(
		"stock Anki thresholds bunch a small vault into the commonest tier",
		stock.F >= vault.length * 0.6,
		`${stock.F} of ${vault.length} tags are tier F`,
	);
	equal("and nothing reaches starter tier", stock.A, 0);

	const tuned = calibrateThresholds(vault);
	const after = tierDistribution(vault, tuned);
	check(
		"calibration puts the biggest tag at starter tier",
		after.A >= 1,
		JSON.stringify(after),
	);
	check(
		"every tier gets used",
		["F", "E", "D", "C", "B", "A"].every((t) => after[t] > 0),
		JSON.stringify(after),
	);
	check(
		"common is still the most common",
		after.F >= after.E && after.E >= after.C,
		JSON.stringify(after),
	);

	check(
		"thresholds strictly increase",
		tuned.every((n, i) => i === 0 || n > tuned[i - 1]),
		tuned.join(" / "),
	);
	check("thresholds stay positive", tuned.every((n) => n >= 1), tuned.join(" / "));

	// Degenerate inputs must not produce an unusable ladder.
	check(
		"a single tag still yields a usable ladder",
		calibrateThresholds([40]).every((n, i, all) => n >= 1 && (i === 0 || n > all[i - 1])),
		calibrateThresholds([40]).join(" / "),
	);
	check(
		"an empty vault falls back to the defaults",
		JSON.stringify(calibrateThresholds([])) === JSON.stringify([100, 250, 500, 750, 1000]),
	);
	check(
		"tags with no cards are ignored",
		JSON.stringify(calibrateThresholds([0, 0, 50])) ===
			JSON.stringify(calibrateThresholds([50])),
	);
	check(
		"identical tag sizes still separate",
		calibrateThresholds([20, 20, 20, 20, 20, 20]).every(
			(n, i, all) => i === 0 || n > all[i - 1],
		),
	);

	// A big, gappy Anki-shaped collection. With only ten tags and wide gaps some
	// tier is bound to sit empty, but the biggest tag must still earn a starter.
	const anki = [4000, 2200, 1800, 1200, 900, 700, 500, 300, 150, 80];
	const ankiTuned = calibrateThresholds(anki);
	const ankiAfter = tierDistribution(anki, ankiTuned);
	equal("the biggest collection earns exactly one starter", ankiAfter.A, 1);
	check(
		"and the rest still spread over most tiers",
		["F", "E", "D", "C", "B", "A"].filter((t) => ankiAfter[t] > 0).length >= 4,
		JSON.stringify(ankiAfter),
	);
	check(
		"the starter threshold never exceeds the biggest tag",
		ankiTuned[4] <= Math.max(...anki),
		`${ankiTuned[4]} vs ${Math.max(...anki)}`,
	);
}

section("Generation presets");
{
	const flagsOf = (preset: keyof typeof GENERATION_PRESETS) => GENERATION_PRESETS[preset];

	equal(
		"gen 1-2 turns off gen 4 evolutions too",
		JSON.stringify(flagsOf("gen1-2")),
		JSON.stringify({
			gen2: true,
			gen3: false,
			gen4: false,
			gen5: false,
			gen4Evolutions: false,
		}),
	);
	equal(
		"gen 1-4 brings the gen 4 evolutions with it",
		flagsOf("gen1-4").gen4Evolutions,
		true,
	);

	// Round-trip: applying a preset must be detected as that same preset.
	for (const preset of Object.keys(GENERATION_PRESETS) as Array<
		keyof typeof GENERATION_PRESETS
	>) {
		equal(
			`${preset} round-trips through detection`,
			detectGenerationPreset({ ...DEFAULT_SETTINGS, ...GENERATION_PRESETS[preset] }),
			preset,
		);
	}
	equal(
		"a mismatched combination reads as custom",
		detectGenerationPreset({
			...DEFAULT_SETTINGS,
			gen2: false,
			gen3: true,
			gen4: false,
			gen5: false,
			gen4Evolutions: false,
		}),
		"custom",
	);

	// The whole point: no later-generation species can appear.
	const later = buildSpeciesPool({ ...DEFAULT_SETTINGS, ...GENERATION_PRESETS.all });
	const classic = buildSpeciesPool({ ...DEFAULT_SETTINGS, ...GENERATION_PRESETS["gen1-2"] });
	const kanto = buildSpeciesPool({ ...DEFAULT_SETTINGS, ...GENERATION_PRESETS.gen1 });

	check(
		"gen 1-2 is a strict subset of everything",
		[...classic.rowFor.keys()].every((name) => later.rowFor.has(name)),
	);
	check(
		"gen 1 is a strict subset of gen 1-2",
		[...kanto.rowFor.keys()].every((name) => classic.rowFor.has(name)),
	);
	check(
		"narrowing actually removes species",
		kanto.rowFor.size < classic.rowFor.size && classic.rowFor.size < later.rowFor.size,
		`${kanto.rowFor.size} < ${classic.rowFor.size} < ${later.rowFor.size}`,
	);

	// Species introduced after Johto must not survive into the classic pool.
	const johtoOnly = ["Treecko", "Turtwig", "Snivy", "Magmortar", "Leafeon", "Magnezone"];
	for (const name of johtoOnly) {
		check(`${name} is absent from gen 1-2`, !classic.rowFor.has(name));
		check(`${name} is present in the full pool`, later.rowFor.has(name));
	}
	for (const name of ["Bulbasaur", "Pikachu", "Chikorita", "Umbreon", "Tyranitar"]) {
		check(`${name} survives in gen 1-2`, classic.rowFor.has(name));
	}
	check("Johto starters are gone from gen 1 only", !kanto.rowFor.has("Chikorita"));

	// Every tier still has something to draw from, or assignment would fall back.
	for (const tier of ["F", "E", "D", "C", "B", "A"]) {
		check(
			`gen 1-2 can still fill tier ${tier}`,
			(classic.byTier[tier]?.length ?? 0) > 0,
			`${classic.byTier[tier]?.length ?? 0} species`,
		);
	}

	// Retiring is reported accurately.
	equal(
		"a gen 3 species is reported as retired by gen 1-2",
		JSON.stringify(
			speciesRetiredBy(["Treecko", "Pikachu"], DEFAULT_SETTINGS, GENERATION_PRESETS["gen1-2"]),
		),
		JSON.stringify(["Treecko"]),
	);
	equal(
		"nothing is retired when widening",
		JSON.stringify(
			speciesRetiredBy(["Treecko", "Pikachu"], DEFAULT_SETTINGS, GENERATION_PRESETS.all),
		),
		JSON.stringify([]),
	);
}

section("Tag grouping gives every note exactly one home");
{
	// The shape of a real vault: a bare root tag alongside nested subtags.
	const tracked = new Set([
		"flashcards",
		"flashcards/renal",
		"flashcards/languages/spanish",
		"flashcards/languages/spanish/vocab/week1",
	]);
	const assign = (tags: string[]) => assignmentTagsFor(tags, tracked, true).sort();

	equal(
		"a note tagged only with the root trains the root",
		JSON.stringify(assign(["flashcards"])),
		JSON.stringify(["flashcards"]),
	);
	equal(
		"a subtagged note trains the subtag, not the root",
		JSON.stringify(assign(["flashcards/renal"])),
		JSON.stringify(["flashcards/renal"]),
	);
	equal(
		"carrying both, the most specific wins",
		JSON.stringify(assign(["flashcards", "flashcards/renal"])),
		JSON.stringify(["flashcards/renal"]),
	);
	equal(
		"the deepest of a chain wins",
		JSON.stringify(
			assign(["flashcards/languages/spanish", "flashcards/languages/spanish/vocab/week1"]),
		),
		JSON.stringify(["flashcards/languages/spanish/vocab/week1"]),
	);
	equal(
		"two unrelated tags train both",
		JSON.stringify(assign(["flashcards/renal", "flashcards/languages/spanish"])),
		JSON.stringify(["flashcards/languages/spanish", "flashcards/renal"]),
	);
	equal(
		"untracked tags are ignored",
		JSON.stringify(assign(["someday", "flashcards/renal"])),
		JSON.stringify(["flashcards/renal"]),
	);
	equal(
		"an untracked deep tag falls through to nothing",
		JSON.stringify(assign(["flashcards/unknownsub"])),
		JSON.stringify([]),
	);

	// The opposite mode: parents absorb everything beneath them.
	equal(
		"with grouping off, a parent also absorbs its subtags",
		JSON.stringify(assignmentTagsFor(["flashcards/renal"], tracked, false).sort()),
		JSON.stringify(["flashcards", "flashcards/renal"]),
	);
}

section("Parse config follows the Spaced Repetition plugin");
const srAvailable: SrConfig = {
	...UNAVAILABLE_SR_CONFIG,
	available: true,
	singleLineSeparators: ["==>", "=>"],
	multilineSeparators: ["???"],
	clozeEnabled: true,
	useCallouts: true,
};
{
	const synced = parseConfigFor(settingsWith({ syncFromSrPlugin: true }), srAvailable);
	equal(
		"separators come from SR",
		JSON.stringify(synced.singleLineSeparators),
		JSON.stringify(["==>", "=>"]),
	);
	equal("clozes come from SR", synced.countClozeCards, true);
	equal(
		"a custom separator is honoured",
		countCardUnits("Capital of France=>Paris", synced),
		1,
	);
	equal(
		"a custom multiline separator is honoured",
		countCardUnits("Question\n???\nAnswer", synced),
		1,
	);

	const manual = parseConfigFor(
		settingsWith({ syncFromSrPlugin: false, countClozeCards: false }),
		srAvailable,
	);
	equal("syncing can be turned off", manual.countClozeCards, false);
	equal(
		"and then Pokemanki's own separators are used",
		JSON.stringify(manual.singleLineSeparators),
		JSON.stringify([":::", "::"]),
	);
	equal(
		"an unavailable SR plugin falls back to manual",
		parseConfigFor(settingsWith({ syncFromSrPlugin: true }), UNAVAILABLE_SR_CONFIG)
			.countClozeCards,
		true,
	);
}

// ---------------------------------------------------------------- trades

section("Trades");
const tradeMons: DisplayMon[] = [
	{
		tag: "flashcards/a",
		species: "Pidgeotto",
		displaySpecies: "Pidgeotto",
		spriteName: "Pidgeotto",
		level: 25,
		shownLevel: 25,
		isEgg: false,
		prestiged: false,
		everstone: false,
		megastone: false,
		alolan: false,
		tier: "D",
		cardCount: 300,
	},
];
const trades = generateTrades(tradeMons, fullPool);
equal("three offers a day", trades.offers.length, 3);
check(
	"every offer is for a Pokémon you own",
	trades.offers.every((offer) => offer.tag === "flashcards/a"),
);
check(
	"offered species could plausibly be at your level",
	trades.offers.every((offer) => offer.have.loLevel < 25 && 25 < offer.have.hiLevel),
);
check(
	"offered tiers are neighbours of yours",
	trades.offers.every((offer) => ["C", "D", "E"].includes(offer.have.tier)),
);
equal(
	"eggs get no offers",
	generateTrades(
		[{ ...tradeMons[0], isEgg: true, level: 3 }],
		fullPool,
	).offers.length,
	0,
);

// ---------------------------------------------------------------- summary

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) {
	console.error(`${failures} failing`);
	process.exit(1);
}
