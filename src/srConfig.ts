/*
 * Reads the Spaced Repetition plugin's own settings so card parsing matches
 * whatever the user configured over there.
 *
 * The file is read straight off disk rather than reaching into the plugin
 * instance, because `app.plugins.plugins[...]` internals move between releases
 * while `data.json` has been stable.
 */
import { App, normalizePath } from "obsidian";

export const SR_PLUGIN_ID = "obsidian-spaced-repetition";

/** Where the SR plugin keeps its scheduling data. */
export type SrDataStore = "notes" | "external";

export interface SrConfig {
	/** True when the SR plugin is installed and its settings were readable. */
	available: boolean;
	/** Root flashcard tags, without the leading "#". */
	flashcardTags: string[];
	/** Note-review tags, without the leading "#". */
	noteTags: string[];
	/** Inline separators for single-line cards, longest first. */
	singleLineSeparators: string[];
	/** Lines consisting only of these mark a multiline card. */
	multilineSeparators: string[];
	/** True when any cloze conversion is enabled. */
	clozeEnabled: boolean;
	/** Scheduling written as `> [!sr|card-metadata]` callouts instead of HTML comments. */
	useCallouts: boolean;
	/**
	 * "external" means schedules live in the SR plugin's own store rather than in
	 * the notes, and Pokemanki cannot read intervals from note text.
	 */
	dataStore: SrDataStore;
}

export const UNAVAILABLE_SR_CONFIG: SrConfig = {
	available: false,
	flashcardTags: ["flashcards"],
	noteTags: ["review"],
	singleLineSeparators: ["::", ":::"],
	multilineSeparators: ["?", "??"],
	clozeEnabled: false,
	useCallouts: false,
	dataStore: "notes",
};

function stripHash(tag: unknown): string {
	return String(tag ?? "")
		.trim()
		.replace(/^#/, "")
		.replace(/\/+$/, "");
}

function asTagList(value: unknown, fallback: string[]): string[] {
	if (!Array.isArray(value)) return fallback;
	const tags = value.map(stripHash).filter(Boolean);
	return tags.length ? tags : fallback;
}

function asSeparator(value: unknown): string | null {
	const text = typeof value === "string" ? value.trim() : "";
	return text || null;
}

/** Reads and normalises the SR plugin's settings. Never throws. */
export async function readSrConfig(app: App): Promise<SrConfig> {
	const path = normalizePath(`${app.vault.configDir}/plugins/${SR_PLUGIN_ID}/data.json`);

	let raw: string;
	try {
		if (!(await app.vault.adapter.exists(path))) return UNAVAILABLE_SR_CONFIG;
		raw = await app.vault.adapter.read(path);
	} catch (error) {
		console.warn("Pokemanki: could not read Spaced Repetition settings", error);
		return UNAVAILABLE_SR_CONFIG;
	}

	let settings: Record<string, unknown>;
	try {
		const parsed = JSON.parse(raw) as { settings?: Record<string, unknown> };
		settings = parsed.settings ?? {};
	} catch (error) {
		console.warn("Pokemanki: Spaced Repetition settings were not valid JSON", error);
		return UNAVAILABLE_SR_CONFIG;
	}

	// Longest first, so ":::" is tested before "::".
	const singleLine = [
		asSeparator(settings.singleLineReversedCardSeparator) ?? ":::",
		asSeparator(settings.singleLineCardSeparator) ?? "::",
	]
		.filter((sep, index, all) => all.indexOf(sep) === index)
		.sort((a, b) => b.length - a.length);

	const multiline = [
		asSeparator(settings.multilineReversedCardSeparator) ?? "??",
		asSeparator(settings.multilineCardSeparator) ?? "?",
	]
		.filter((sep, index, all) => all.indexOf(sep) === index)
		.sort((a, b) => b.length - a.length);

	const clozeEnabled =
		settings.convertHighlightsToClozes === true ||
		settings.convertBoldTextToClozes === true ||
		settings.convertCurlyBracketsToClozes === true ||
		(Array.isArray(settings.clozePatterns) && settings.clozePatterns.length > 0);

	// The setting is an enum whose "NOTES" value means schedules live in note text.
	const store = String(settings.dataStore ?? "NOTES").toUpperCase();

	return {
		available: true,
		flashcardTags: asTagList(settings.flashcardTags, ["flashcards"]),
		noteTags: asTagList(settings.tagsToReview, ["review"]),
		singleLineSeparators: singleLine,
		multilineSeparators: multiline,
		clozeEnabled,
		useCallouts: settings.useCalloutsForSchedulingComments === true,
		dataStore: store === "NOTES" ? "notes" : "external",
	};
}
