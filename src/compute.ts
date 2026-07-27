import { levelChangeMessage } from "./messages";
import {
	SpeciesPool,
	randomSpeciesForTier,
	randomStarters,
	rowForSpecies,
	tierForCardCount,
} from "./species";
import { specialSuffix } from "./sprites";
import type { TagStats } from "./sr";
import type { DisplayMon, MonState, PokemankiSettings } from "./types";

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

/** Asked when a tier-A group needs its first Pokémon. Return null to skip the tag. */
export type StarterChooser = (tag: string, options: string[]) => Promise<string | null>;

export interface ComputeResult {
	mons: DisplayMon[];
	/** Updated state to persist, keyed by tag. */
	states: Record<string, MonState>;
	/** Hatch / level-up / evolution lines to show the user. */
	notices: string[];
}

export async function computePokemon(
	stats: TagStats[],
	settings: PokemankiSettings,
	pool: SpeciesPool,
	chooseStarter: StarterChooser,
): Promise<ComputeResult> {
	const mons: DisplayMon[] = [];
	const states: Record<string, MonState> = {};
	const notices: string[] = [];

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

		// Current form: egg below level 5, otherwise walk the evolution line -
		// unless an everstone has frozen it in place.
		let form = row.pokemon;
		const isEgg = level < 5;
		if (isEgg) {
			form = "Egg";
		} else if (existing?.everstone && existing.everstoneSpecies) {
			form = existing.everstoneSpecies;
		} else {
			if (row.ev1Level !== null && row.ev1 !== null && level > row.ev1Level) form = row.ev1;
			if (row.ev2Level !== null && row.ev2 !== null && level > row.ev2Level) form = row.ev2;
		}

		const displaySpecies = collapseDisplayName(form);

		if (settings.showNotices) {
			const notice = levelChangeMessage({
				storedSpecies: collapseDisplayName(storedSpecies),
				displaySpecies,
				nickname,
				level,
				previousLevel: existing?.level ?? 0,
				prestiged,
				alreadyAssigned,
			});
			if (notice) notices.push(notice);
		}

		// Persist the evolved form so the line keeps advancing. `form` already
		// carries any variant number, so storing it keeps the line intact; an egg
		// has no form of its own yet, so it holds on to what it will hatch into.
		const nextStored = form === "Egg" ? storedSpecies : form;

		const state: MonState = {
			...existing,
			species: nextStored,
			level,
		};
		states[stat.tag] = state;

		// Item forms are keyed off the real species name, not the collapsed
		// display name, so "_Mega" lookups hit the right sprite.
		const suffix = isEgg
			? ""
			: specialSuffix(
					form,
					{
						everstone: Boolean(existing?.everstone),
						megastone: Boolean(existing?.megastone),
						alolan: Boolean(existing?.alolan),
					},
					settings,
					stat.tag,
				);

		mons.push({
			tag: stat.tag,
			species: nextStored,
			displaySpecies,
			spriteName: `${form}${suffix}`,
			nickname,
			level,
			shownLevel: prestiged ? level - 50 : level,
			isEgg,
			prestiged,
			everstone: Boolean(existing?.everstone),
			megastone: Boolean(existing?.megastone),
			alolan: Boolean(existing?.alolan),
			tier,
			cardCount,
		});
	}

	mons.sort((a, b) => b.level - a.level);
	return { mons, states, notices };
}
