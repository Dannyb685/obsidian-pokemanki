import { classifyChange, describeChange } from "./messages";
import {
	SpeciesPool,
	randomSpeciesForTier,
	randomStarters,
	rowForSpecies,
	tierForCardCount,
} from "./species";
import { specialSuffix } from "./sprites";
import type { TagStats } from "./sr";
import type {
	LevelCurveMode,
	DisplayMon,
	MonState,
	PokemankiSettings,
	PokemonEvent,
	SpeciesRow,
} from "./types";

/**
 * Families whose sprites are split across numbered variants. The number picks
 * the evolution line (Eevee3 -> Flareon, Tyrogue2 -> Hitmonchan), so it must be
 * preserved in storage and only collapsed for display.
 */
const COLLAPSED_FAMILIES = ["Eevee", "Slowpoke", "Tyrogue"];

function collapseDisplayName(species: string): string {
	for (const family of COLLAPSED_FAMILIES) {
		if (species.startsWith(family)) return family;
	}
	return species;
}

function round2(value: number): number {
	return Math.round(value * 100) / 100;
}

function hash(text: string): number {
	let h = 0;
	for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) | 0;
	return Math.abs(h);
}

/**
 * Shininess is rolled from the tag rather than the species, so a shiny stays
 * shiny across its whole evolution line instead of flickering when it evolves.
 */
export function isShiny(tag: string, shinyRate: number): boolean {
	if (shinyRate <= 0) return false;
	return hash(`shiny:${tag}`) % shinyRate === 0;
}

export interface LevelCurve {
	mode: LevelCurveMode;
	/** Interval, in days, at which a card is worth a full 100 levels. */
	masteryDays: number;
}

const DEFAULT_CURVE: LevelCurve = { mode: "logarithmic", masteryDays: 3650 };

/**
 * What one card at a given interval is worth.
 *
 * `classic` is the original Anki formula, `100 * sqrt(ivl / 100)`. It tops out
 * at a 100-day interval, which in Anki was fine - a deck of thousands, mostly
 * new, averaged far below that. In a vault of a few hundred cards it means a
 * card you have merely learned properly is already worth full marks, and whole
 * tags pin at level 100 within months.
 *
 * `logarithmic` keeps the first week almost identical (a 1-day card is worth 8
 * rather than 10, a 1-week card 25 rather than 27) and then stretches the top
 * out: a month is ~42, a year ~72, and only a decade-long interval is worth
 * 100. Level 100 becomes a claim about long-term retention rather than about
 * having got through the material once.
 */
export function cardValue(intervalDays: number, curve: LevelCurve): number {
	const ivl = Math.max(0, intervalDays);
	if (curve.mode === "classic") return 100 * Math.sqrt(ivl / 100);

	const mastery = Math.max(2, curve.masteryDays);
	return (100 * Math.log(1 + ivl)) / Math.log(1 + mastery);
}

/**
 * Level from a group's card intervals: the mean card value, plus the original's
 * half-level offset. New cards count as interval 0 and hold the average down.
 */
export function levelFromIntervals(
	intervals: number[],
	curve: LevelCurve = DEFAULT_CURVE,
): number {
	if (!intervals.length) return 0;
	let sum = 0;
	for (const ivl of intervals) sum += cardValue(ivl, curve);
	return round2(sum / intervals.length + 0.5);
}

export function curveFor(settings: PokemankiSettings): LevelCurve {
	return { mode: settings.levelCurve, masteryDays: settings.masteryDays };
}

/** Which form of a line is active at a given level. */
function formAtLevel(row: SpeciesRow, level: number, frozenAs?: string): string {
	if (level < 5) return "Egg";
	if (frozenAs) return frozenAs;

	let form = row.pokemon;
	if (row.ev1Level !== null && row.ev1 !== null && level > row.ev1Level) form = row.ev1;
	if (row.ev2Level !== null && row.ev2 !== null && level > row.ev2Level) form = row.ev2;
	return form;
}

/** Asked when a tier-A group needs its first Pokémon. Return null to skip the tag. */
export type StarterChooser = (tag: string, options: string[]) => Promise<string | null>;

export interface ComputeResult {
	mons: DisplayMon[];
	/** Updated state to persist, keyed by tag. */
	states: Record<string, MonState>;
	/** Hatches, evolutions and level ups worth announcing. */
	events: PokemonEvent[];
}

export async function computePokemon(
	stats: TagStats[],
	settings: PokemankiSettings,
	pool: SpeciesPool,
	chooseStarter: StarterChooser,
): Promise<ComputeResult> {
	const mons: DisplayMon[] = [];
	const states: Record<string, MonState> = {};
	const events: PokemonEvent[] = [];

	// Base species already spoken for, so a fresh assignment can avoid handing
	// out a duplicate while the tier still has something unclaimed. Evolved forms
	// resolve back to their base row, so an owned Pidgeot also blocks Pidgey.
	const taken = new Set<string>();
	for (const state of Object.values(settings.pokemon)) {
		const row = rowForSpecies(pool, state.species);
		if (row) taken.add(row.pokemon);
	}

	for (const stat of stats) {
		const cardCount = stat.intervals.length;
		if (cardCount === 0) continue;
		// A tag with a handful of cards isn't a deck, it's a label. Without a
		// floor, every stray one-card tag claims a Pokémon and the collection
		// fills with near-identical commons.
		if (cardCount < settings.minCardsPerTag) continue;

		let level = levelFromIntervals(stat.intervals, curveFor(settings));
		if (level < 1) continue;

		const tier = tierForCardCount(cardCount, settings.tierThresholds);
		const existing = settings.pokemon[stat.tag];
		const alreadyAssigned = Boolean(existing);
		const prestiged = Boolean(existing?.prestiged);
		const nickname = existing?.nickname;

		// Assign a species if this tag has none, or its stored species is no
		// longer in the enabled generations.
		let storedSpecies = existing?.species ?? "";
		if (!storedSpecies || !rowForSpecies(pool, storedSpecies)) {
			if (tier === "A") {
				const chosen = await chooseStarter(stat.tag, randomStarters(settings));
				if (!chosen) continue;
				storedSpecies = chosen;
			} else {
				const random = randomSpeciesForTier(pool, tier, taken);
				if (!random) continue;
				storedSpecies = random;
			}
		}

		const row = rowForSpecies(pool, storedSpecies);
		if (!row) continue;
		taken.add(row.pokemon);

		if (level > 100 && !prestiged) level = 100;

		const frozenAs = existing?.everstone ? existing.everstoneSpecies : undefined;
		const form = formAtLevel(row, level, frozenAs);
		const previousLevel = existing?.level ?? 0;
		const previousForm = formAtLevel(row, previousLevel, frozenAs);

		const isEgg = form === "Egg";
		const displaySpecies = collapseDisplayName(form);
		const shiny = isShiny(stat.tag, settings.shinyRate);

		const items = {
			everstone: Boolean(existing?.everstone),
			megastone: Boolean(existing?.megastone),
			alolan: Boolean(existing?.alolan),
		};

		// Item forms are keyed off the real species name, not the collapsed
		// display name, so "_Mega" lookups hit the right sprite.
		const suffix = isEgg ? "" : specialSuffix(form, items, settings, stat.tag);
		const spriteName = `${form}${suffix}`;

		const noticeContext = {
			storedSpecies: collapseDisplayName(storedSpecies),
			displaySpecies,
			nickname,
			level,
			previousLevel,
			prestiged,
			alreadyAssigned,
		};
		const change = classifyChange(noticeContext);
		if (change && settings.showNotices) {
			events.push({
				kind: change.kind,
				tag: stat.tag,
				nickname,
				fromSprite: previousForm === "Egg" ? "Egg" : `${previousForm}${suffix}`,
				toSprite: spriteName,
				fromName: collapseDisplayName(previousForm),
				toName: displaySpecies,
				level,
				shownLevel: prestiged ? level - 50 : level,
				previousLevel,
				gain: change.gain,
				shiny,
				message: describeChange(noticeContext, change),
			});
		}

		// Persist the evolved form so the line keeps advancing. `form` already
		// carries any variant number, so storing it keeps the line intact; an egg
		// has no form of its own yet, so it holds on to what it will hatch into.
		states[stat.tag] = {
			...existing,
			species: isEgg ? storedSpecies : form,
			level,
		};

		mons.push({
			tag: stat.tag,
			species: isEgg ? storedSpecies : form,
			displaySpecies,
			spriteName,
			nickname,
			level,
			shownLevel: prestiged ? level - 50 : level,
			isEgg,
			prestiged,
			...items,
			tier,
			cardCount,
			shiny,
		});
	}

	mons.sort((a, b) => b.level - a.level);
	return { mons, states, events };
}
