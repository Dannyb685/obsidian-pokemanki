/*
 * Ties Pokemanki to a live Spaced Repetition review session.
 *
 * Detection is deliberately DOM-based and defensive, because the SR plugin
 * exposes no API. Three things are observed:
 *
 *   - `.sr-view`, added to both the modal (#sr-modal-view) and the tab view, is
 *     the marker for "a review UI is on screen".
 *   - Clicks on `.sr-again-button` / `.sr-hard-button` / `.sr-good-button` /
 *     `.sr-easy-button`, and the equivalent keys, tell us how a card was graded.
 *   - The note file being rewritten is the source of truth that a review
 *     actually happened; input events only refine which grade it was.
 *
 * That last split matters: SR's grading keys vary between versions and user
 * patches, so we never count a card from a keystroke alone unless the answer is
 * on screen, and levels only ever move when the vault actually changes.
 */
import { TAbstractFile, TFile } from "obsidian";
import { GRADE_SOUNDS } from "./audio";
import { deservesCinematic } from "./cinematic";
import { ReviewHud } from "./hud";
import { tagsForFile } from "./sr";
import { showSessionSummary } from "./summary";
import type { DisplayMon, PokemonEvent, ReviewGrade, SessionTotals } from "./types";
import type PokemankiPlugin from "./main";

const GRADES: ReviewGrade[] = ["again", "hard", "good", "easy"];
const GRADE_BUTTONS = GRADES.map((grade) => `.sr-${grade}-button`).join(", ");

/** How long to wait for the vault to settle after a review before recomputing. */
const RECOMPUTE_DELAY = 400;
/** How often to check whether a review UI is on screen. */
const POLL_INTERVAL = 400;
/** A streak chime every this many correct answers. */
const STREAK_MILESTONE = 5;

export class ReviewSession {
	private hud: ReviewHud;
	private active = false;

	private cards = 0;
	private streak = 0;
	private bestStreak = 0;
	private sessionXp = 0;

	/** Levels when the session started, for the summary. */
	private baseline = new Map<string, { level: number; species: string; sprite: string }>();
	/** Levels as of the last recomputation, for per-answer XP. */
	private lastLevels = new Map<string, number>();
	/** Evolutions and hatches held back until the session ends. */
	private queued: PokemonEvent[] = [];

	private dirtyPaths = new Set<string>();
	private recomputeTimer: number | null = null;
	private pollTimer: number | null = null;

	private onClick: ((evt: MouseEvent) => void) | null = null;
	private onKeyDown: ((evt: KeyboardEvent) => void) | null = null;

	constructor(private plugin: PokemankiPlugin) {
		this.hud = new ReviewHud(() => ({
			app: this.plugin.app,
			pluginDir: this.plugin.pluginDir,
			position: this.plugin.settings.hudPosition,
			animate: this.plugin.animationsEnabled,
			onPoke: (mon) => this.plugin.sounds.playCry(mon.spriteName),
		}));
	}

	get isActive(): boolean {
		return this.active;
	}

	start(): void {
		this.onClick = (evt) => this.handleClick(evt);
		this.onKeyDown = (evt) => this.handleKeyDown(evt);
		// Capture phase, because SR calls stopPropagation on its own hotkeys.
		document.addEventListener("click", this.onClick, true);
		document.addEventListener("keydown", this.onKeyDown, true);

		this.pollTimer = window.setInterval(() => this.poll(), POLL_INTERVAL);

		this.plugin.registerEvent(
			this.plugin.app.vault.on("modify", (file) => this.handleModify(file)),
		);
	}

	stop(): void {
		if (this.onClick) document.removeEventListener("click", this.onClick, true);
		if (this.onKeyDown) document.removeEventListener("keydown", this.onKeyDown, true);
		this.onClick = null;
		this.onKeyDown = null;

		if (this.pollTimer !== null) window.clearInterval(this.pollTimer);
		if (this.recomputeTimer !== null) window.clearTimeout(this.recomputeTimer);
		this.pollTimer = null;
		this.recomputeTimer = null;

		this.hud.unmount();
		this.active = false;
	}

	// ------------------------------------------------------------- detection

	/** True when a review UI is on screen and visible (not a background tab). */
	private reviewUiVisible(): boolean {
		const el = document.querySelector(".sr-view");
		if (!(el instanceof HTMLElement)) return false;
		// Obsidian hides inactive leaves, which zeroes out offsetParent.
		return el.offsetParent !== null || el.id === "sr-modal-view";
	}

	/** True when the grade buttons are showing, i.e. the answer is revealed. */
	private answerShown(): boolean {
		return Boolean(document.querySelector(".sr-good-button:not(.sr-is-hidden)"));
	}

	private poll(): void {
		const visible = this.reviewUiVisible();
		if (visible && !this.active) this.begin();
		else if (!visible && this.active) void this.end();
		else if (visible && this.active) this.hud.setPosition(this.plugin.settings.hudPosition);
	}

	private begin(): void {
		this.active = true;
		this.cards = 0;
		this.streak = 0;
		this.bestStreak = 0;
		this.sessionXp = 0;
		this.queued = [];
		this.baseline.clear();
		this.lastLevels.clear();

		for (const mon of this.plugin.lastMons ?? []) {
			this.baseline.set(mon.tag, {
				level: mon.level,
				species: mon.displaySpecies,
				sprite: mon.spriteName,
			});
			this.lastLevels.set(mon.tag, mon.level);
		}

		if (!this.plugin.settings.reviewHud) return;
		this.hud.mount();

		// Show whichever Pokémon the review is about to be about, if we can work
		// it out from the deck header; otherwise the first answer will set it.
		const mon = this.monForDeckHeader();
		if (mon) this.hud.showMon(mon);
	}

	private async end(): Promise<void> {
		this.active = false;
		this.hud.unmount();

		// Any writes still in flight should land before the recap.
		if (this.recomputeTimer !== null) {
			window.clearTimeout(this.recomputeTimer);
			this.recomputeTimer = null;
			await this.recompute();
		}

		const totals = this.totals();
		const queued = this.queued;
		this.queued = [];

		if (totals.cards > 0 && this.plugin.settings.showSessionSummary) {
			this.plugin.sounds.play("sessionComplete");
			await showSessionSummary(this.plugin, totals);
		}
		if (queued.length) this.plugin.cinematics.enqueue(queued);
	}

	private totals(): SessionTotals {
		const levels: SessionTotals["levels"] = {};
		for (const mon of this.plugin.lastMons ?? []) {
			const before = this.baseline.get(mon.tag);
			// A tag with no baseline is one that appeared during the session.
			const from = before?.level ?? 0;
			if (Math.trunc(from) === Math.trunc(mon.level)) continue;
			levels[mon.tag] = {
				from,
				to: mon.level,
				species: mon.nickname ?? mon.displaySpecies,
				sprite: mon.spriteName,
			};
		}
		return {
			cards: this.cards,
			bestStreak: this.bestStreak,
			xp: this.sessionXp,
			levels,
		};
	}

	// ----------------------------------------------------------------- input

	private handleClick(evt: MouseEvent): void {
		if (!this.active) return;
		const target = evt.target;
		if (!(target instanceof Element)) return;

		const button = target.closest(GRADE_BUTTONS);
		if (!(button instanceof HTMLElement)) return;

		const grade = GRADES.find((g) => button.hasClass(`sr-${g}-button`));
		if (grade) this.registerAnswer(grade);
	}

	/**
	 * Mirrors SR's own key handling: Space/Enter grades Good once the answer is
	 * up, and 1-4 map to the four grades. Both are gated on the answer actually
	 * being shown, so keys that do nothing in a given SR build can't register a
	 * phantom review.
	 */
	private handleKeyDown(evt: KeyboardEvent): void {
		if (!this.active || evt.repeat) return;
		if (!this.answerShown()) return;

		const active = document.activeElement;
		if (active && (active.nodeName === "INPUT" || active.nodeName === "TEXTAREA")) return;

		let grade: ReviewGrade | null = null;
		switch (evt.code) {
			case "Space":
			case "Enter":
			case "NumpadEnter":
				grade = "good";
				break;
			case "Digit1":
			case "Numpad1":
				grade = "again";
				break;
			case "Digit2":
			case "Numpad2":
				grade = "hard";
				break;
			case "Digit3":
			case "Numpad3":
				grade = "good";
				break;
			case "Digit4":
			case "Numpad4":
				grade = "easy";
				break;
		}
		if (grade) this.registerAnswer(grade);
	}

	/** Immediate feedback. The level change follows when the note is rewritten. */
	private registerAnswer(grade: ReviewGrade): void {
		this.cards++;

		if (grade === "again") {
			this.streak = 0;
			this.hud.setStreak(0, false);
		} else {
			this.streak++;
			this.bestStreak = Math.max(this.bestStreak, this.streak);
			const milestone = this.streak % STREAK_MILESTONE === 0;
			this.hud.setStreak(this.streak, milestone);
			if (milestone) this.plugin.sounds.playStreak(this.streak / STREAK_MILESTONE);
		}

		if (this.streak === 0 || this.streak % STREAK_MILESTONE !== 0) {
			this.plugin.sounds.play(GRADE_SOUNDS[grade]);
		}
		this.hud.react(grade);
	}

	// ------------------------------------------------------- recomputation

	private handleModify(file: TAbstractFile): void {
		if (!(file instanceof TFile) || file.extension !== "md") return;
		// The cache is keyed by mtime, but drop the entry eagerly so a same-tick
		// rewrite can't be served stale.
		this.plugin.parseCache.invalidate(file.path);
		if (!this.active) return;

		this.dirtyPaths.add(file.path);
		if (this.recomputeTimer !== null) window.clearTimeout(this.recomputeTimer);
		this.recomputeTimer = window.setTimeout(() => {
			this.recomputeTimer = null;
			void this.recompute();
		}, RECOMPUTE_DELAY);
	}

	private async recompute(): Promise<void> {
		const paths = [...this.dirtyPaths];
		this.dirtyPaths.clear();

		// Starters need a modal, which must never interrupt a review.
		const result = await this.plugin.refresh({
			silent: true,
			quiet: true,
			deferStarters: true,
		});
		if (!result) return;

		let gained = 0;
		for (const mon of result.mons) {
			const previous = this.lastLevels.get(mon.tag);
			this.lastLevels.set(mon.tag, mon.level);
			if (previous === undefined) continue;
			// XP is the real level change, scaled up so a single card in a large
			// deck still reads as a number rather than 0.02.
			gained += Math.round((mon.level - previous) * 100);
		}
		if (gained > 0) {
			this.sessionXp += gained;
			this.hud.addXp(gained);
		}

		const mon = this.monForPaths(paths) ?? this.monForDeckHeader();
		if (mon) this.hud.showMon(mon);

		this.consumeEvents(result.events);
	}

	private consumeEvents(events: PokemonEvent[]): void {
		for (const event of events) {
			if (event.kind === "level-up") {
				this.hud.banner(
					event.nickname
						? `${event.nickname} reached Lv ${Math.trunc(event.shownLevel)}!`
						: `${event.toName} reached Lv ${Math.trunc(event.shownLevel)}!`,
				);
				this.plugin.sounds.play("levelUp");
				continue;
			}
			if (!deservesCinematic(event)) continue;

			if (this.plugin.settings.evolveTiming === "immediate") {
				this.plugin.cinematics.enqueue([event]);
			} else {
				// Held until the recap, the way evolution follows a battle.
				this.queued.push(event);
				this.hud.banner(
					event.kind === "evolved" ? "Something's happening…" : "Your egg is stirring…",
				);
			}
		}
	}

	// ------------------------------------------------------------- targeting

	/** The Pokémon owning the notes that were just rewritten. */
	private monForPaths(paths: string[]): DisplayMon | null {
		const mons = this.plugin.lastMons;
		if (!mons?.length) return null;

		for (const path of paths) {
			const file = this.plugin.app.vault.getAbstractFileByPath(path);
			if (!(file instanceof TFile)) continue;
			const tags = tagsForFile(
				this.plugin.app,
				file,
				this.plugin.trackedTags,
				this.plugin.settings.groupByMostSpecificTag,
			);
			for (const tag of tags) {
				const mon = mons.find((m) => m.tag === tag);
				if (mon) return mon;
			}
		}
		return null;
	}

	/**
	 * Best-effort match from the deck header the SR plugin renders. Deck names
	 * are tag path segments, so the chosen and current deck names together
	 * usually reconstruct enough of the tag to identify it.
	 */
	private monForDeckHeader(): DisplayMon | null {
		const mons = this.plugin.lastMons;
		if (!mons?.length) return null;

		const names = Array.from(document.querySelectorAll(".sr-deck-name"))
			.map((el) => el.textContent?.trim() ?? "")
			.filter(Boolean);
		if (!names.length) return null;

		// Most specific first: the deepest deck name is the likeliest match.
		for (const name of [...names].reverse()) {
			const needle = name.toLowerCase();
			const exact = mons.find((m) => {
				const segments = m.tag.toLowerCase().split("/");
				return segments[segments.length - 1] === needle;
			});
			if (exact) return exact;
		}

		const joined = names.join("/").toLowerCase();
		return mons.find((m) => joined.endsWith(m.tag.toLowerCase())) ?? null;
	}
}
