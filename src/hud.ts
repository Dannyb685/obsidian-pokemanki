/*
 * The review companion: a small panel pinned to a corner of the window while a
 * Spaced Repetition session is running.
 *
 * It is deliberately non-interactive apart from the sprite, so it can never
 * swallow a click meant for the review buttons.
 */
import { App } from "obsidian";
import { spriteUrl } from "./sprites";
import type { DisplayMon, HudPosition, ReviewGrade } from "./types";

export interface HudDeps {
	app: App;
	pluginDir: string;
	position: HudPosition;
	animate: boolean;
	onPoke: (mon: DisplayMon) => void;
}

export class ReviewHud {
	private root: HTMLElement | null = null;
	private spriteEl: HTMLImageElement | null = null;
	private nameEl: HTMLElement | null = null;
	private levelEl: HTMLElement | null = null;
	private fillEl: HTMLElement | null = null;
	private tagEl: HTMLElement | null = null;
	private xpEl: HTMLElement | null = null;
	private streakEl: HTMLElement | null = null;
	private streakCountEl: HTMLElement | null = null;
	private bannerEl: HTMLElement | null = null;

	private mon: DisplayMon | null = null;
	private sessionXp = 0;

	constructor(private deps: () => HudDeps) {}

	get isMounted(): boolean {
		return this.root !== null;
	}

	mount(): void {
		if (this.root) return;
		const deps = this.deps();

		const root = document.body.createDiv({ cls: "pokemanki-hud" });
		root.dataset.position = deps.position;
		root.toggleClass("pokemanki-no-motion", !deps.animate);
		this.root = root;

		const sprite = root.createDiv({ cls: "pokemanki-hud-sprite" });
		this.spriteEl = sprite.createEl("img", { attr: { alt: "" } });
		sprite.addEventListener("click", () => {
			if (this.mon) deps.onPoke(this.mon);
			this.react("good");
		});

		const body = root.createDiv({ cls: "pokemanki-hud-body" });
		const title = body.createDiv({ cls: "pokemanki-hud-title" });
		this.nameEl = title.createSpan({ cls: "pokemanki-hud-name", text: "Ready" });
		this.levelEl = title.createSpan({ cls: "pokemanki-hud-level" });

		const bar = body.createDiv({ cls: "pokemanki-hud-bar" });
		this.fillEl = bar.createDiv({ cls: "pokemanki-hud-bar-fill" });

		const meta = body.createDiv({ cls: "pokemanki-hud-meta" });
		this.tagEl = meta.createSpan({
			cls: "pokemanki-hud-tag",
			text: "Answer a card to begin",
		});
		this.xpEl = meta.createSpan({ cls: "pokemanki-hud-xp" });

		this.streakEl = root.createDiv({ cls: "pokemanki-hud-streak is-hidden" });
		this.streakEl.createSpan({ cls: "pokemanki-hud-flame", text: "🔥" });
		this.streakCountEl = this.streakEl.createSpan({ cls: "pokemanki-hud-streak-count" });

		this.bannerEl = root.createDiv({ cls: "pokemanki-hud-banner is-hidden" });

		root.addClass("is-entering");
		window.setTimeout(() => root?.removeClass("is-entering"), 400);
	}

	unmount(): void {
		const root = this.root;
		this.root = null;
		if (!root) return;

		root.addClass("is-leaving");
		window.setTimeout(() => root.remove(), 240);
		this.mon = null;
		this.sessionXp = 0;
	}

	setPosition(position: HudPosition): void {
		if (this.root) this.root.dataset.position = position;
	}

	/** Points the companion at a different Pokémon, cross-fading if it changed. */
	showMon(mon: DisplayMon): void {
		if (!this.root || !this.spriteEl) return;
		const changed = this.mon?.tag !== mon.tag || this.mon?.spriteName !== mon.spriteName;
		this.mon = mon;

		const deps = this.deps();
		const url = spriteUrl(deps.app, deps.pluginDir, mon.spriteName);
		if (url && this.spriteEl.getAttribute("src") !== url) {
			if (changed && deps.animate) {
				this.spriteEl.addClass("is-swapping");
				window.setTimeout(() => this.spriteEl?.removeClass("is-swapping"), 260);
			}
			this.spriteEl.setAttribute("src", url);
			this.spriteEl.setAttribute("alt", mon.displaySpecies);
		}

		this.root.toggleClass("is-shiny", mon.shiny);
		this.root.dataset.tier = mon.tier;

		if (this.nameEl) {
			this.nameEl.setText(mon.isEgg ? "Egg" : (mon.nickname ?? mon.displaySpecies));
		}
		if (this.levelEl) {
			this.levelEl.setText(mon.isEgg ? "" : `Lv ${Math.trunc(mon.shownLevel)}`);
		}
		if (this.tagEl) this.tagEl.setText(`#${mon.tag}`);

		const fraction = mon.isEgg
			? Math.min(1, mon.level / 5)
			: mon.level - Math.trunc(mon.level);
		if (this.fillEl) this.fillEl.style.width = `${Math.round(fraction * 100)}%`;
	}

	/** Immediate feedback on an answer, before any recomputation lands. */
	react(grade: ReviewGrade): void {
		if (!this.root || !this.spriteEl || !this.deps().animate) return;
		const cls = grade === "again" ? "is-wincing" : "is-cheering";
		this.spriteEl.removeClass("is-wincing");
		this.spriteEl.removeClass("is-cheering");
		// Force a reflow so the animation restarts on consecutive answers.
		void this.spriteEl.offsetWidth;
		this.spriteEl.addClass(cls);
		window.setTimeout(() => this.spriteEl?.removeClass(cls), 700);
	}

	addXp(amount: number): void {
		if (amount <= 0) return;
		this.sessionXp += amount;
		if (this.xpEl) this.xpEl.setText(`+${this.sessionXp} XP`);
		if (!this.root || !this.deps().animate) return;

		const chip = this.root.createDiv({ cls: "pokemanki-hud-gain", text: `+${amount}` });
		window.setTimeout(() => chip.remove(), 1200);
	}

	setStreak(streak: number, milestone: boolean): void {
		if (!this.streakEl || !this.streakCountEl) return;
		this.streakEl.toggleClass("is-hidden", streak < 2);
		this.streakCountEl.setText(String(streak));
		// Warmer and larger as the run gets longer, capping so it stays in bounds.
		this.streakEl.style.setProperty("--streak", String(Math.min(streak, 20)));

		if (milestone && this.deps().animate) {
			this.streakEl.removeClass("is-milestone");
			void this.streakEl.offsetWidth;
			this.streakEl.addClass("is-milestone");
			window.setTimeout(() => this.streakEl?.removeClass("is-milestone"), 900);
		}
	}

	banner(text: string): void {
		if (!this.bannerEl) return;
		this.bannerEl.setText(text);
		this.bannerEl.removeClass("is-hidden");
		this.bannerEl.removeClass("is-showing");
		void this.bannerEl.offsetWidth;
		this.bannerEl.addClass("is-showing");
		window.setTimeout(() => this.bannerEl?.addClass("is-hidden"), 2600);
	}
}
