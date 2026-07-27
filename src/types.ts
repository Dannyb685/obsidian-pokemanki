/** Rarity tier. "S" species are excluded from random assignment, as in the original. */
export type Tier = "A" | "B" | "C" | "D" | "E" | "F" | "S";

/** One row of the original pokemon_evolutions CSVs. */
export interface SpeciesRow {
	pokemon: string;
	tier: string;
	ev1Level: number | null;
	ev1: string | null;
	ev2Level: number | null;
	ev2: string | null;
}

/** A species plus the level window in which it is the current form. Used by trades. */
export interface SpeciesWindow {
	pokemon: string;
	tier: string;
	loLevel: number;
	hiLevel: number;
}

/** Persisted state for one tracked tag. */
export interface MonState {
	/** Stored species, which may be a numbered variant such as "Eevee3". */
	species: string;
	/** Level at the previous computation, used to decide which notices to show. */
	level: number;
	nickname?: string;
	prestiged?: boolean;
	everstone?: boolean;
	/** Species frozen in place when the everstone was given. */
	everstoneSpecies?: string;
	megastone?: boolean;
	alolan?: boolean;
}

/** One trade offer: give up `have`, receive `want`. */
export interface TradeOffer {
	/** The tag whose Pokémon is being offered by the other trainer. */
	tag: string;
	have: SpeciesWindow;
	want: SpeciesWindow;
}

export interface TradeState {
	/** ISO date (YYYY-MM-DD) the offers were generated. */
	date: string;
	offers: TradeOffer[];
	/** Indices of offers already accepted today. */
	accepted: number[];
}

export interface PokemankiSettings {
	/** Tags to track. Each gets its own Pokémon, like a deck in Anki. */
	trackedTags: string[];
	/** Auto-discover tags under `autoDiscoverRoot` instead of using trackedTags. */
	autoDiscover: boolean;
	/** Root tag for auto-discovery, e.g. "flashcards" (no leading #). */
	autoDiscoverRoot: string;
	/** With auto-discovery, only track leaf-most tags - the analogue of Anki's
	 *  "lowest-level deck" rule. */
	leafTagsOnly: boolean;

	/** Card-count cutoffs for rarity tiers F/E/D/C/B/A. */
	tierThresholds: [number, number, number, number, number];

	gen2: boolean;
	gen3: boolean;
	gen4: boolean;
	gen5: boolean;
	gen4Evolutions: boolean;
	/** Which mega form to show for Charizard and Mewtwo. */
	megaXOrY: "X" | "Y";

	/** Count note-level spaced repetition (sr-interval frontmatter) as a card. */
	includeNoteLevelReviews: boolean;
	/** Extra inline separators treated as single-line card markers. */
	singleLineSeparators: string[];
	/** Treat ==highlights== and {{curly}} as cloze cards. */
	countClozeCards: boolean;

	/** Recompute levels automatically when the vault changes. */
	autoRefresh: boolean;
	/** Show notices for level ups, hatches and evolutions. */
	showNotices: boolean;

	/** Persisted Pokémon, keyed by tag (without the leading #). */
	pokemon: Record<string, MonState>;
	trades: TradeState | null;
}

export const DEFAULT_SETTINGS: PokemankiSettings = {
	trackedTags: [],
	autoDiscover: true,
	autoDiscoverRoot: "flashcards",
	leafTagsOnly: true,

	tierThresholds: [100, 250, 500, 750, 1000],

	gen2: true,
	gen3: true,
	gen4: true,
	gen5: true,
	gen4Evolutions: true,
	megaXOrY: "X",

	includeNoteLevelReviews: true,
	singleLineSeparators: ["::", ":::"],
	countClozeCards: true,

	autoRefresh: true,
	showNotices: true,

	pokemon: {},
	trades: null,
};

/** Result of computing one tag's Pokémon, ready for display. */
export interface DisplayMon {
	tag: string;
	/** Stored species (may be a numbered variant). */
	species: string;
	/** Species after evolution and egg rules - what to name and draw. */
	displaySpecies: string;
	/** Sprite base name including _Mega / _Alola / _Ash suffixes. */
	spriteName: string;
	nickname?: string;
	level: number;
	/** Level shown to the user: 50 lower than `level` when prestiged. */
	shownLevel: number;
	isEgg: boolean;
	prestiged: boolean;
	everstone: boolean;
	megastone: boolean;
	alolan: boolean;
	tier: string;
	cardCount: number;
}
