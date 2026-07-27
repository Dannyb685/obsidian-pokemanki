import { App, TFile, getAllTags } from "obsidian";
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
 *     The pre-1.6 format without the leading "!" is also accepted.
 *   - Note-level review, stored in frontmatter as sr-due / sr-interval / sr-ease.
 *
 * Cards that exist but have never been reviewed get interval 0, exactly as Anki
 * reports "new" cards - they count towards the group size and drag the average
 * level down until reviewed.
 */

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

/** Every interval, in days, recorded in inline SR scheduling comments. */
export function scheduledIntervals(content: string): number[] {
	const intervals: number[] = [];
	for (const match of content.matchAll(SR_COMMENT)) {
		for (const entry of match[1].split("!")) {
			const trimmed = entry.trim();
			if (!trimmed) continue;
			const parts = trimmed.split(",");
			if (parts.length < 2) continue;
			const ivl = Number.parseFloat(parts[1]);
			intervals.push(Number.isFinite(ivl) && ivl > 0 ? ivl : 0);
		}
	}
	return intervals;
}

/**
 * Counts how many flashcards the note defines, whether or not they've been
 * reviewed. This mirrors the Spaced Repetition plugin's card syntax closely
 * enough for sizing and averaging, without reimplementing its parser.
 */
export function countCardUnits(content: string, settings: PokemankiSettings): number {
	const text = stripNonCardContent(content).replace(SR_COMMENT, "");
	let count = 0;

	// Longest separators first, so ":::" isn't also counted as "::".
	const separators = [...settings.singleLineSeparators].sort((a, b) => b.length - a.length);

	for (const rawLine of text.split("\n")) {
		const line = rawLine.trim();
		if (!line || line.startsWith("#") || line.startsWith(">")) continue;

		// Multiline card separator: a line that is nothing but question marks.
		if (/^\?{1,3}$/.test(line)) {
			count++;
			continue;
		}
		// Single-line card: "question::answer" (or ":::" for a reversed pair).
		if (separators.some((sep) => line.includes(sep))) count++;
	}

	if (settings.countClozeCards) {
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
 * The tags that each get their own Pokémon. Under auto-discovery this is every
 * tag at or below the root tag, narrowed to the leaf-most ones - the analogue of
 * Anki's "deck without subdecks" rule that upstream used.
 */
export function resolveTrackedTags(app: App, settings: PokemankiSettings): string[] {
	if (!settings.autoDiscover) {
		return unique(settings.trackedTags.map(normalizeTag).filter(Boolean));
	}

	const root = normalizeTag(settings.autoDiscoverRoot);
	const found = new Set<string>();
	for (const file of app.vault.getMarkdownFiles()) {
		for (const tag of tagsOf(app, file)) {
			if (!root || tag === root || tag.startsWith(`${root}/`)) found.add(tag);
		}
	}

	let tags = [...found];
	if (settings.leafTagsOnly) {
		tags = tags.filter((tag) => !tags.some((other) => other.startsWith(`${tag}/`)));
	}
	return tags.sort();
}

function unique(values: string[]): string[] {
	return [...new Set(values)];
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
	settings: PokemankiSettings,
	tags: string[],
): Promise<TagStats[]> {
	const stats = new Map<string, TagStats>();
	for (const tag of tags) stats.set(tag, { tag, intervals: [], noteCount: 0 });

	for (const file of app.vault.getMarkdownFiles()) {
		const noteTags = tagsOf(app, file);
		if (!noteTags.length) continue;

		const matched = tags.filter((tag) => noteTags.some((nt) => tagMatches(nt, tag)));
		if (!matched.length) continue;

		const content = await app.vault.cachedRead(file);
		const scheduled = scheduledIntervals(content);
		const units = countCardUnits(content, settings);

		// A card can be scheduled without our parser recognising its syntax, and
		// vice versa; take the larger count and pad the remainder with new cards.
		const total = Math.max(units, scheduled.length);
		const intervals = scheduled.slice(0, total);
		while (intervals.length < total) intervals.push(0);

		if (settings.includeNoteLevelReviews) {
			const noteIvl = noteLevelInterval(app, file);
			if (noteIvl !== null) intervals.push(noteIvl);
		}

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
