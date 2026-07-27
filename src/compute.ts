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

/**
 * Level from a group's card intervals. The square-root weighting is upstream's:
 * long intervals still raise the level, but with diminishing returns, so a deck
 * of mature cards doesn't run away from one you're actively learning.
 */
export function levelFromIntervals(intervals: number[]): number {
	if (!intervals.length) return 0;
	let sum = 0;
	for (const ivl of intervals) sum += 100 * Math.sqrt(Math.max(0, ivl) / 100);
	return round2(sum / intervals.length + 0.5);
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

	for (const stat of stats) {
		const cardCount = stat.intervals.length;
		if (cardCount === 0) continue;

		let level = levelFromIntervals(stat.intervals);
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
				const random = randomSpeciesForTier(pool, tier);
				if (!random) continue;
				storedSpecies = random;
			}
		}

		const row = rowForSpecies(pool, storedSpecies);
		if (!row) continue;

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
