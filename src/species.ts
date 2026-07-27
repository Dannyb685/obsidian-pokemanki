import { GENERATIONS, GenerationKey } from "./data/evolutions";
import type { PokemankiSettings, SpeciesRow, SpeciesWindow } from "./types";

/** Tiers eligible for random assignment. "S" species are reserved, as upstream. */
const RANDOM_TIERS = ["A", "B", "C", "D", "E", "F"] as const;

export interface SpeciesPool {
	rows: SpeciesRow[];
	/** Tier -> base species names available for random assignment. */
	byTier: Record<string, string[]>;
	/** Species name (base, first or second evolution) -> owning row. */
	rowFor: Map<string, SpeciesRow>;
	/** Species name -> the level band in which it is the active form. */
	windows: Map<string, SpeciesWindow>;
}

/**
 * Selects which evolution tables are in play, mirroring `load_pokemon_gen_all`
 * in the original compute.py. The gen-4 evolution lines that touch gen 1 mostly
 * also introduce gen-2 stages, so upstream folds gen 2 in for those lines even
 * when gen 2 is otherwise disabled.
 */
export function generationFiles(settings: PokemankiSettings): GenerationKey[] {
	const files: GenerationKey[] = ["gen1"];
	if (settings.gen2) {
		files.push("gen2");
		if (settings.gen4Evolutions) {
			files.push("gen1_plus2_plus4", "gen2_plus4");
		} else {
			files.push("gen1_plus2_no4", "gen2_no4");
		}
	} else if (settings.gen4Evolutions) {
		files.push("gen1_plus2_plus4");
	} else {
		files.push("gen1_no2_no4");
	}
	if (settings.gen3) files.push("gen3");
	if (settings.gen4) files.push("gen4");
	if (settings.gen5) files.push("gen5");
	return files;
}

/**
 * Level band during which each species is the active form. Port of
 * `pokemonLevelRangesFromCsv`; used by the trade generator to offer a species
 * that would plausibly be at your Pokémon's level.
 */
function windowsForRow(row: SpeciesRow): SpeciesWindow[] {
	const out: SpeciesWindow[] = [];
	const baseHi = row.ev1Level ?? 100;
	out.push({ pokemon: row.pokemon, tier: row.tier, loLevel: 0, hiLevel: baseHi });

	if (row.ev1 !== null) {
		const ev1Hi = row.ev2Level ?? 100;
		out.push({ pokemon: row.ev1, tier: row.tier, loLevel: baseHi, hiLevel: ev1Hi });
		if (row.ev2 !== null) {
			out.push({ pokemon: row.ev2, tier: row.tier, loLevel: ev1Hi, hiLevel: 100 });
		}
	}
	return out;
}

export function buildSpeciesPool(settings: PokemankiSettings): SpeciesPool {
	const rows: SpeciesRow[] = [];
	for (const key of generationFiles(settings)) rows.push(...GENERATIONS[key]);

	const byTier: Record<string, string[]> = {};
	for (const tier of RANDOM_TIERS) byTier[tier] = [];
	for (const row of rows) {
		if (row.tier !== "S" && byTier[row.tier]) byTier[row.tier].push(row.pokemon);
	}

	// Base names win over evolution names, and earlier rows win over later ones -
	// this reproduces the `getPokemonIndex` lookup order (base list, then first
	// evolutions, then second evolutions, each resolved with `.index()`).
	const rowFor = new Map<string, SpeciesRow>();
	for (const row of rows) if (!rowFor.has(row.pokemon)) rowFor.set(row.pokemon, row);
	for (const row of rows) {
		if (row.ev1 !== null && !rowFor.has(row.ev1)) rowFor.set(row.ev1, row);
	}
	for (const row of rows) {
		if (row.ev2 !== null && !rowFor.has(row.ev2)) rowFor.set(row.ev2, row);
	}

	const windows = new Map<string, SpeciesWindow>();
	for (const row of rows) {
		for (const w of windowsForRow(row)) if (!windows.has(w.pokemon)) windows.set(w.pokemon, w);
	}

	return { rows, byTier, rowFor, windows };
}

/**
 * Resolves a stored species to its evolution row. A stored name may be any
 * stage of a line ("Pidgeotto"), and the current form is always recomputed from
 * the row plus the level - so this deliberately hands back the base row.
 */
export function rowForSpecies(pool: SpeciesPool, species: string): SpeciesRow | null {
	return pool.rowFor.get(species) ?? null;
}

/** The three starters offered for a tier-A tag, from a random enabled generation. */
export function randomStarters(settings: PokemankiSettings): string[] {
	const gens = [1];
	if (settings.gen2) gens.push(2);
	if (settings.gen3) gens.push(3);
	if (settings.gen4) gens.push(4);
	if (settings.gen5) gens.push(5);

	const pick = gens[Math.floor(Math.random() * gens.length)];
	switch (pick) {
		case 2:
			return ["Chikorita", "Cyndaquil", "Totodile"];
		case 3:
			return ["Treecko", "Torchic", "Mudkip"];
		case 4:
			return ["Turtwig", "Chimchar", "Piplup"];
		case 5:
			// Upstream omitted a comma here, yielding the single name
			// "TepigOshawott"; the three real Unova starters are used instead.
			return ["Snivy", "Tepig", "Oshawott"];
		default:
			return ["Bulbasaur", "Charmander", "Squirtle"];
	}
}

/** Rarity tier from card count, using the configured thresholds. */
export function tierForCardCount(
	count: number,
	thresholds: PokemankiSettings["tierThresholds"],
): string {
	if (count < thresholds[0]) return "F";
	if (count < thresholds[1]) return "E";
	if (count < thresholds[2]) return "D";
	if (count < thresholds[3]) return "C";
	if (count < thresholds[4]) return "B";
	return "A";
}

/** A random species from a tier, falling back through rarer tiers if empty. */
export function randomSpeciesForTier(pool: SpeciesPool, tier: string): string | null {
	const order = ["F", "E", "D", "C", "B", "A"];
	const start = order.indexOf(tier);
	const candidates = start === -1 ? order : [tier, ...order.slice(start + 1), ...order];
	for (const t of candidates) {
		const list = pool.byTier[t];
		if (list && list.length) return list[Math.floor(Math.random() * list.length)];
	}
	return null;
}
