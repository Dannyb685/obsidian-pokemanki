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
	/**
	 * Count each note towards its most specific tag only, so a note tagged
	 * #flashcards/renal trains the renal Pokémon and one tagged plainly
	 * #flashcards trains the parent. Off, a parent tag also absorbs every note
	 * beneath it.
	 */
	groupByMostSpecificTag: boolean;
	/**
	 * Also treat the Spaced Repetition plugin's note-review tags as decks. Off by
	 * default: those tags are a topic axis, and notes routinely carry both, which
	 * double-counts their cards.
	 */
	includeNoteReviewTags: boolean;
	/** Tags with fewer cards than this get no Pokémon at all. */
	minCardsPerTag: number;

	/** Card-count cutoffs for rarity tiers F/E/D/C/B/A. */
	tierThresholds: [number, number, number, number, number];

	/** How a card's review interval converts into levels. */
	levelCurve: LevelCurveMode;
	/** Logarithmic curve only: the interval worth a full 100 levels. */
	masteryDays: number;

	gen2: boolean;
	gen3: boolean;
	gen4: boolean;
	gen5: boolean;
	gen4Evolutions: boolean;
	/** Which mega form to show for Charizard and Mewtwo. */
	megaXOrY: "X" | "Y";

	/**
	 * Take card separators, cloze settings and flashcard tags from the Spaced
	 * Repetition plugin instead of configuring them here.
	 */
	syncFromSrPlugin: boolean;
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
	/** Play the full-screen hatch, evolution and catch sequences. */
	showCinematics: boolean;
	/** Animate sprites, cards and progress bars. */
	animations: boolean;
	/** Play synthesised chiptune sound effects. */
	sounds: boolean;
	/** Sound effect volume, 0 to 1. */
	volume: number;
	/** One in N tags gets a shiny Pokémon. 0 disables shinies. */
	shinyRate: number;
	/** How the grid is ordered. */
	sortOrder: SortOrder;

	/** Show the companion panel while reviewing in the Spaced Repetition plugin. */
	reviewHud: boolean;
	/** Which corner the companion sits in. */
	hudPosition: HudPosition;
	/**
	 * Whether evolutions and hatches interrupt the review or wait for the
	 * summary. Waiting mirrors the games, where evolution follows the battle.
	 */
	evolveTiming: "immediate" | "session-end";
	/** Show the recap when a review session ends. */
	showSessionSummary: boolean;
	/** Show the top Pokémon in Obsidian's status bar. */
	statusBar: boolean;

	/** Persisted Pokémon, keyed by tag (without the leading #). */
	pokemon: Record<string, MonState>;
	trades: TradeState | null;
}

export const DEFAULT_SETTINGS: PokemankiSettings = {
	trackedTags: [],
	autoDiscover: true,
	autoDiscoverRoot: "flashcards",
	groupByMostSpecificTag: true,
	includeNoteReviewTags: false,
	minCardsPerTag: 10,

	tierThresholds: [100, 250, 500, 750, 1000],
	levelCurve: "logarithmic",
	masteryDays: 3650,

	gen2: true,
	gen3: true,
	gen4: true,
	gen5: true,
	gen4Evolutions: true,
	megaXOrY: "X",

	syncFromSrPlugin: true,
	includeNoteLevelReviews: true,
	singleLineSeparators: ["::", ":::"],
	countClozeCards: true,

	autoRefresh: true,
	showNotices: true,
	showCinematics: true,
	animations: true,
	sounds: true,
	volume: 0.5,
	shinyRate: 40,
	sortOrder: "level-desc",

	reviewHud: true,
	hudPosition: "bottom-right",
	evolveTiming: "session-end",
	showSessionSummary: true,
	statusBar: true,

	pokemon: {},
	trades: null,
};

/** "classic" is the original Anki formula; "logarithmic" stretches the top out. */
export type LevelCurveMode = "classic" | "logarithmic";

export const LEVEL_CURVE_LABELS: Record<LevelCurveMode, string> = {
	logarithmic: "Long-term retention (recommended)",
	classic: "Classic (original Anki formula)",
};

export type SortOrder = "level-desc" | "level-asc" | "name" | "tag" | "cards-desc";

export type HudPosition = "bottom-right" | "bottom-left" | "top-right" | "top-left";

export const HUD_POSITION_LABELS: Record<HudPosition, string> = {
	"bottom-right": "Bottom right",
	"bottom-left": "Bottom left",
	"top-right": "Top right",
	"top-left": "Top left",
};

/** How a card was graded, from the Spaced Repetition response buttons. */
export type ReviewGrade = "again" | "hard" | "good" | "easy";

/** What one review session added up to. */
export interface SessionTotals {
	cards: number;
	/** Correct answers in a row, at their highest this session. */
	bestStreak: number;
	/** Sum of level gains across every Pokémon, times 100. */
	xp: number;
	/** Level before and after, keyed by tag, for Pokémon that changed. */
	levels: Record<string, { from: number; to: number; species: string; sprite: string }>;
}

export const SORT_LABELS: Record<SortOrder, string> = {
	"level-desc": "Highest level",
	"level-asc": "Lowest level",
	name: "Name",
	tag: "Tag",
	"cards-desc": "Most cards",
};

/** Something worth telling the user about, and worth animating. */
export type PokemonEventKind =
	| "caught"
	| "egg-found"
	| "egg-progress"
	| "hatched"
	| "evolved"
	| "level-up";

export interface PokemonEvent {
	kind: PokemonEventKind;
	tag: string;
	nickname?: string;
	/** Sprite before the change - the egg, or the pre-evolution form. */
	fromSprite: string;
	/** Sprite after the change. */
	toSprite: string;
	/** Display name before the change. */
	fromName: string;
	/** Display name after the change. */
	toName: string;
	level: number;
	shownLevel: number;
	previousLevel: number;
	gain: number;
	shiny: boolean;
	/** The line shown in notices, matching the original add-on's wording. */
	message: string;
}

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
	/** Rare alternate colouring, rolled deterministically from the tag. */
	shiny: boolean;
}
