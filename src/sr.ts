import { App, TFile, getAllTags } from "obsidian";
import type { SrConfig } from "./srConfig";
import type { PokemankiSettings } from "./types";

/**
 * Reads scheduling data written by the Obsidian Spaced Repetition plugin
 * (st3v3nmw/obsidian-spaced-repetition) and reduces it to the same shape
 * Pokemanki got from Anki: a list of card intervals per group.
 *
 * Two sources are read:
 *   - Flashcards, scheduled with an inline comment after the card:
 *       <!--SR:!2021-08-11,4,270-->
 *     A block that generates several cards carries several entries:
 *       <!--SR:!2021-08-11,4,270!2021-08-13,5,270-->
 *     The pre-1.6 format without the leading "!" is also accepted, as is the
 *     `> [!sr|card-metadata]` callout form.
 *   - Note-level review, stored in frontmatter as sr-due / sr-interval / sr-ease.
 *
 * Cards that exist but have never been reviewed get interval 0, exactly as Anki
 * reports "new" cards - they count towards the group size and drag the average
 * level down until reviewed.
 */

/** How to read cards out of note text. Derived from both plugins' settings. */
export interface ParseConfig {
	/** Inline separators for single-line cards, longest first. */
	singleLineSeparators: string[];
	/** A line consisting only of one of these marks a multiline card. */
	multilineSeparators: string[];
	countClozeCards: boolean;
	includeNoteLevelReviews: boolean;
	/** Also look for scheduling inside `> [!sr|card-metadata]` callouts. */
	useCallouts: boolean;
}

/**
 * The Spaced Repetition plugin's own settings win when syncing is on, so card
 * counts stay correct without the user configuring the same thing twice.
 */
export function parseConfigFor(
	settings: PokemankiSettings,
	srConfig: SrConfig,
): ParseConfig {
	const synced = settings.syncFromSrPlugin && srConfig.available;
	return {
		singleLineSeparators: synced
			? srConfig.singleLineSeparators
			: [...settings.singleLineSeparators].sort((a, b) => b.length - a.length),
		multilineSeparators: synced ? srConfig.multilineSeparators : ["??", "?"],
		countClozeCards: synced ? srConfig.clozeEnabled : settings.countClozeCards,
		includeNoteLevelReviews: settings.includeNoteLevelReviews,
		useCallouts: synced ? srConfig.useCallouts : true,
	};
}

/** Identity of a parse config, used to drop cached results when it changes. */
export function parseConfigSignature(config: ParseConfig): string {
	return JSON.stringify([
		config.singleLineSeparators,
		config.multilineSeparators,
		config.countClozeCards,
		config.includeNoteLevelReviews,
		config.useCallouts,
	]);
}

/** Strips YAML frontmatter and fenced code blocks so their contents can't look like cards. */
function stripNonCardContent(content: string): string {
	let text = content;
	// Leading frontmatter only.
	text = text.replace(/^---\r?\n[\s\S]*?\r?\n---(\r?\n|$)/, "");
	// Fenced code blocks (``` or ~~~), any info string.
	text = text.replace(/^[ \t]*(```|~~~)[^\n]*\n[\s\S]*?^[ \t]*\1[^\n]*$/gm, "");
	return text;
}

const SR_COMMENT = /<!--SR:(.+?)-->/g;
/** A single `!date,interval,ease` triple, as written inside callouts. */
const CALLOUT_SCHEDULE = /^>\s*.*?!(\d[\d-]*),(\d+),(\d+)/gm;

function pushInterval(into: number[], raw: string): void {
	const ivl = Number.parseFloat(raw);
	into.push(Number.isFinite(ivl) && ivl > 0 ? ivl : 0);
}

/** Every interval, in days, recorded in inline SR scheduling comments. */
export function scheduledIntervals(content: string, useCallouts = true): number[] {
	const intervals: number[] = [];

	for (const match of content.matchAll(SR_COMMENT)) {
		for (const entry of match[1].split("!")) {
			const trimmed = entry.trim();
			if (!trimmed) continue;
			const parts = trimmed.split(",");
			if (parts.length < 2) continue;
			pushInterval(intervals, parts[1]);
		}
	}

	if (useCallouts) {
		for (const match of content.matchAll(CALLOUT_SCHEDULE)) {
			pushInterval(intervals, match[2]);
		}
	}

	return intervals;
}

/**
 * Counts how many flashcards the note defines, whether or not they've been
 * reviewed. This mirrors the Spaced Repetition plugin's card syntax closely
 * enough for sizing and averaging, without reimplementing its parser.
 */
export function countCardUnits(content: string, config: ParseConfig): number {
	const text = stripNonCardContent(content).replace(SR_COMMENT, "");
	let count = 0;

	for (const rawLine of text.split("\n")) {
		const line = rawLine.trim();
		// Blockquotes are skipped, which also excludes callout scheduling blocks.
		if (!line || line.startsWith("#") || line.startsWith(">")) continue;

		if (config.multilineSeparators.includes(line)) {
			count++;
			continue;
		}
		if (config.singleLineSeparators.some((sep) => line.includes(sep))) count++;
	}

	if (config.countClozeCards) {
		count += [...text.matchAll(/==([^=\n]+)==/g)].length;
		count += [...text.matchAll(/\{\{([^}\n]+)\}\}/g)].length;
	}

	return count;
}

/** Note-level review interval, or null when the note isn't in note-review rotation. */
function noteLevelInterval(app: App, file: TFile): number | null {
	const fm = app.metadataCache.getFileCache(file)?.frontmatter;
	if (!fm) return null;
	const hasNoteReview = "sr-due" in fm || "sr-interval" in fm;
	if (!hasNoteReview) return null;
	const raw = fm["sr-interval"];
	const ivl = typeof raw === "number" ? raw : Number.parseFloat(String(raw));
	return Number.isFinite(ivl) && ivl > 0 ? ivl : 0;
}

/** Tags on a note, without the leading "#", from both inline tags and frontmatter. */
function tagsOf(app: App, file: TFile): string[] {
	const cache = app.metadataCache.getFileCache(file);
	if (!cache) return [];
	const all = getAllTags(cache) ?? [];
	return all.map((t) => (t.startsWith("#") ? t.slice(1) : t));
}

/** True when `noteTag` is `tag` itself or one of its subtags. */
function tagMatches(noteTag: string, tag: string): boolean {
	return noteTag === tag || noteTag.startsWith(`${tag}/`);
}

export function normalizeTag(tag: string): string {
	return tag.trim().replace(/^#/, "").replace(/\/+$/, "");
}

/**
 * The tags that each get their own Pokémon: every tag at or below the root
 * tags.
 *
 * Unlike Anki, where a parent deck's cards were simply skipped, no tag is
 * filtered out here - a note tagged plainly `#flashcards` alongside notes in
 * `#flashcards/renal` still deserves a Pokémon. Which tag a given note counts
 * towards is decided per note by `assignmentTagsFor`.
 */
export function resolveTrackedTags(
	app: App,
	settings: PokemankiSettings,
	srConfig?: SrConfig,
): string[] {
	if (!settings.autoDiscover) {
		return unique(settings.trackedTags.map(normalizeTag).filter(Boolean));
	}

	/*
	 * Only the flashcard tags are treated as decks. The Spaced Repetition
	 * plugin's note-review tags (`#review/...`) are a topic axis, not a deck
	 * one: a single note is routinely filed under both, so tracking them
	 * together double-counts its cards and buries you in one-card Pokémon.
	 */
	const roots =
		settings.syncFromSrPlugin && srConfig?.available
			? unique([
					...srConfig.flashcardTags,
					...(settings.includeNoteReviewTags ? srConfig.noteTags : []),
				])
			: [normalizeTag(settings.autoDiscoverRoot)];
	const active = roots.filter(Boolean);

	const found = new Set<string>();
	for (const file of app.vault.getMarkdownFiles()) {
		for (const tag of tagsOf(app, file)) {
			if (!active.length) {
				found.add(tag);
				continue;
			}
			if (active.some((root) => tag === root || tag.startsWith(`${root}/`))) found.add(tag);
		}
	}

	return [...found].sort();
}

/**
 * Which tracked tags a note's cards count towards.
 *
 * By default a note goes to its most specific tag only, so `#flashcards/renal`
 * notes train the renal Pokémon while notes tagged plainly `#flashcards` train
 * the parent one - every note has exactly one home and nothing is counted
 * twice. A note carrying two unrelated tags trains both.
 *
 * With `mostSpecific` off, the old prefix behaviour applies instead: a parent
 * tag also absorbs everything beneath it.
 */
export function assignmentTagsFor(
	noteTags: string[],
	tracked: ReadonlySet<string>,
	mostSpecific: boolean,
): string[] {
	if (!mostSpecific) {
		const out = new Set<string>();
		for (const tag of tracked) {
			if (noteTags.some((nt) => tagMatches(nt, tag))) out.add(tag);
		}
		return [...out];
	}

	const own = noteTags.filter((tag) => tracked.has(tag));
	// Drop any tag that another of this note's tags sits beneath.
	return own.filter((tag) => !own.some((other) => other !== tag && other.startsWith(`${tag}/`)));
}

function unique(values: string[]): string[] {
	return [...new Set(values)];
}

/**
 * Remembers each note's parsed intervals, keyed by modification time.
 *
 * This is what makes per-answer updates cheap during a review session: only the
 * note the Spaced Repetition plugin just rewrote is re-read, instead of every
 * note carrying a tracked tag.
 */
export class NoteParseCache {
	private signature = "";
	private entries = new Map<string, { mtime: number; size: number; intervals: number[] }>();

	/** Drops everything if the way notes are parsed has changed. */
	configure(config: ParseConfig): void {
		const signature = parseConfigSignature(config);
		if (signature === this.signature) return;
		this.signature = signature;
		this.entries.clear();
	}

	invalidate(path: string): void {
		this.entries.delete(path);
	}

	clear(): void {
		this.entries.clear();
	}

	async intervalsFor(app: App, file: TFile, config: ParseConfig): Promise<number[]> {
		const cached = this.entries.get(file.path);
		if (cached && cached.mtime === file.stat.mtime && cached.size === file.stat.size) {
			return cached.intervals;
		}

		const content = await app.vault.cachedRead(file);
		const scheduled = scheduledIntervals(content, config.useCallouts);
		const units = countCardUnits(content, config);

		// A card can be scheduled without our parser recognising its syntax, and
		// vice versa; take the larger count and pad the remainder with new cards.
		const total = Math.max(units, scheduled.length);
		const intervals = scheduled.slice(0, total);
		while (intervals.length < total) intervals.push(0);

		if (config.includeNoteLevelReviews) {
			const noteIvl = noteLevelInterval(app, file);
			if (noteIvl !== null) intervals.push(noteIvl);
		}

		this.entries.set(file.path, {
			mtime: file.stat.mtime,
			size: file.stat.size,
			intervals,
		});
		return intervals;
	}
}

export interface TagStats {
	tag: string;
	/** One entry per card, in days. Unreviewed cards contribute 0. */
	intervals: number[];
	noteCount: number;
}

/** Gathers card intervals for each tracked tag. */
export async function collectTagStats(
	app: App,
	tags: string[],
	config: ParseConfig,
	cache: NoteParseCache,
	mostSpecific = true,
): Promise<TagStats[]> {
	cache.configure(config);

	const stats = new Map<string, TagStats>();
	for (const tag of tags) stats.set(tag, { tag, intervals: [], noteCount: 0 });
	const tracked = new Set(tags);

	for (const file of app.vault.getMarkdownFiles()) {
		const noteTags = tagsOf(app, file);
		if (!noteTags.length) continue;

		const matched = assignmentTagsFor(noteTags, tracked, mostSpecific);
		if (!matched.length) continue;

		const intervals = await cache.intervalsFor(app, file, config);
		if (!intervals.length) continue;

		for (const tag of matched) {
			const entry = stats.get(tag);
			if (!entry) continue;
			entry.intervals.push(...intervals);
			entry.noteCount++;
		}
	}

	return [...stats.values()];
}

/** Tracked tags a note belongs to. Used to attribute a single review to a Pokémon. */
export function tagsForFile(
	app: App,
	file: TFile,
	tags: string[],
	mostSpecific = true,
): string[] {
	const noteTags = tagsOf(app, file);
	if (!noteTags.length) return [];
	return assignmentTagsFor(noteTags, new Set(tags), mostSpecific);
}
