/*
 * Full-screen sequences for the three moments worth stopping for: catching a
 * Pokémon, hatching an egg, and evolving. Everything else is handled inline on
 * the card.
 *
 * Sequences are queued and played one at a time, and any of them can be skipped
 * with a click or Escape.
 */
import { App } from "obsidian";
import type { SoundBoard } from "./audio";
import { spriteUrl } from "./sprites";
import type { PokemonEvent } from "./types";

export interface CinematicDeps {
	app: App;
	pluginDir: string;
	sounds: SoundBoard;
	/** When false, sequences resolve instantly and only the sound plays. */
	animate: boolean;
}

const CINEMATIC_KINDS = new Set(["caught", "hatched", "evolved"]);

export function deservesCinematic(event: PokemonEvent): boolean {
	return CINEMATIC_KINDS.has(event.kind);
}

export class CinematicPlayer {
	private queue: PokemonEvent[] = [];
	private running = false;
	private skipped = false;
	private overlay: HTMLElement | null = null;
	private onKey: ((evt: KeyboardEvent) => void) | null = null;

	constructor(private deps: () => CinematicDeps) {}

	enqueue(events: PokemonEvent[]): void {
		const worthy = events.filter(deservesCinematic);
		if (!worthy.length) return;

		// A first-ever scan can catch dozens at once; showing every one would
		// hold the user hostage, so play the best few and let notices cover
		// the rest.
		const limit = 3;
		this.queue.push(...worthy.slice(0, limit));
		void this.drain();
	}

	private async drain(): Promise<void> {
		if (this.running) return;
		this.running = true;
		try {
			while (this.queue.length) {
				const event = this.queue.shift();
				if (event) await this.play(event);
			}
		} finally {
			this.running = false;
			this.teardown();
		}
	}

	private async play(event: PokemonEvent): Promise<void> {
		const deps = this.deps();
		if (!deps.animate) {
			// Still give the moment its sound, just without the theatre.
			deps.sounds.play(event.kind === "evolved" ? "evolveFanfare" : "caught");
			return;
		}

		this.skipped = false;
		const stage = this.buildOverlay(event);

		try {
			switch (event.kind) {
				case "evolved":
					await this.playEvolution(stage, event, deps);
					break;
				case "hatched":
					await this.playHatch(stage, event, deps);
					break;
				default:
					await this.playCatch(stage, event, deps);
					break;
			}
		} finally {
			await this.fadeOut();
		}
	}

	// ------------------------------------------------------------- sequences

	private async playEvolution(
		stage: Stage,
		event: PokemonEvent,
		deps: CinematicDeps,
	): Promise<void> {
		const subject = event.nickname ?? event.fromName;
		stage.caption.setText(`What? ${subject} is evolving!`);
		deps.sounds.play("evolveCharge");
		await this.wait(700);

		// Alternate silhouettes, accelerating - the shape everyone remembers.
		const flashes = 12;
		for (let i = 0; i < flashes && !this.skipped; i++) {
			const showingNew = i % 2 === 1;
			stage.from.toggleClass("is-hidden", showingNew);
			stage.to.toggleClass("is-hidden", !showingNew);
			stage.sprites.addClass("is-silhouette");
			// 240ms down to ~60ms.
			await this.wait(240 - (i / flashes) * 180);
		}

		stage.sprites.removeClass("is-silhouette");
		stage.from.addClass("is-hidden");
		stage.to.removeClass("is-hidden");

		this.flash(stage);
		deps.sounds.play("evolveFanfare");
		stage.to.addClass("is-revealed");
		this.sparkle(stage, 22);

		stage.caption.setText(
			event.nickname
				? `Congratulations! ${event.nickname} evolved into ${event.toName}!`
				: `Congratulations! Your ${event.fromName} evolved into ${event.toName}!`,
		);
		this.announceShiny(stage, event, deps);
		await this.wait(2400);
	}

	private async playHatch(
		stage: Stage,
		event: PokemonEvent,
		deps: CinematicDeps,
	): Promise<void> {
		stage.caption.setText("Huh? The egg is moving!");
		stage.to.addClass("is-hidden");

		for (let i = 0; i < 3 && !this.skipped; i++) {
			stage.from.addClass("is-wiggling");
			deps.sounds.play("eggWiggle");
			await this.wait(560);
			stage.from.removeClass("is-wiggling");
			await this.wait(180);
		}

		this.flash(stage);
		deps.sounds.play("hatch");
		stage.from.addClass("is-hidden");
		stage.to.removeClass("is-hidden");
		stage.to.addClass("is-revealed");
		this.sparkle(stage, 18);

		stage.caption.setText(
			event.nickname
				? `${event.nickname} hatched! It's a ${event.toName}!`
				: `Your egg hatched! It's a ${event.toName}!`,
		);
		this.announceShiny(stage, event, deps);
		await this.wait(2200);
	}

	private async playCatch(
		stage: Stage,
		event: PokemonEvent,
		deps: CinematicDeps,
	): Promise<void> {
		stage.from.addClass("is-hidden");
		stage.to.removeClass("is-hidden");
		stage.to.addClass("is-revealed");

		deps.sounds.play("caught");
		this.sparkle(stage, 16);
		stage.caption.setText(event.message);
		this.announceShiny(stage, event, deps);
		await this.wait(1900);
	}

	private announceShiny(stage: Stage, event: PokemonEvent, deps: CinematicDeps): void {
		if (!event.shiny) return;
		stage.sprites.addClass("is-shiny");
		stage.badge.removeClass("is-hidden");
		window.setTimeout(() => deps.sounds.play("shiny"), 320);
	}

	// ----------------------------------------------------------------- parts

	private buildOverlay(event: PokemonEvent): Stage {
		this.teardown();
		const deps = this.deps();

		const overlay = document.body.createDiv({ cls: "pokemanki-cinematic" });
		this.overlay = overlay;

		const stageEl = overlay.createDiv({ cls: "pokemanki-cinematic-stage" });
		const sprites = stageEl.createDiv({ cls: "pokemanki-cinematic-sprites" });

		const fromUrl = spriteUrl(deps.app, deps.pluginDir, event.fromSprite);
		const toUrl = spriteUrl(deps.app, deps.pluginDir, event.toSprite);
		const from = sprites.createEl("img", {
			cls: "pokemanki-cinematic-sprite",
			attr: { src: fromUrl ?? "", alt: event.fromName },
		});
		const to = sprites.createEl("img", {
			cls: "pokemanki-cinematic-sprite",
			attr: { src: toUrl ?? "", alt: event.toName },
		});
		const badge = sprites.createDiv({
			cls: "pokemanki-shiny-badge is-hidden",
			text: "✦ Shiny!",
		});

		const caption = stageEl.createDiv({ cls: "pokemanki-cinematic-caption" });
		stageEl.createDiv({
			cls: "pokemanki-cinematic-skip",
			text: "Click anywhere to skip",
		});

		overlay.addEventListener("click", () => this.skip());
		this.onKey = (evt: KeyboardEvent) => {
			if (evt.key === "Escape") this.skip();
		};
		document.addEventListener("keydown", this.onKey);

		return { overlay, sprites, from, to, caption, badge };
	}

	/** Burst of particles flung out at even angles with jittered distance. */
	private sparkle(stage: Stage, count: number): void {
		const burst = stage.sprites.createDiv({ cls: "pokemanki-sparkles" });
		for (let i = 0; i < count; i++) {
			const angle = (i / count) * 360 + Math.random() * 12;
			const distance = 90 + Math.random() * 90;
			const particle = burst.createDiv({ cls: "pokemanki-sparkle" });
			particle.style.setProperty("--angle", `${angle}deg`);
			particle.style.setProperty("--distance", `${distance}px`);
			particle.style.setProperty("--delay", `${Math.random() * 180}ms`);
		}
		window.setTimeout(() => burst.remove(), 1400);
	}

	private flash(stage: Stage): void {
		const flash = stage.overlay.createDiv({ cls: "pokemanki-cinematic-flash" });
		window.setTimeout(() => flash.remove(), 700);
	}

	private skip(): void {
		this.skipped = true;
		// Dropping the rest of the queue means one click gets you back to work.
		this.queue = [];
	}

	private async fadeOut(): Promise<void> {
		const overlay = this.overlay;
		if (!overlay) return;
		overlay.addClass("is-closing");
		await this.wait(this.skipped ? 0 : 220, true);
		this.teardown();
	}

	/** Resolves early when the user skips, unless `ignoreSkip` is set. */
	private wait(ms: number, ignoreSkip = false): Promise<void> {
		if (this.skipped && !ignoreSkip) return Promise.resolve();
		return new Promise((resolve) => {
			const timer = window.setTimeout(resolve, ms);
			if (ignoreSkip) return;
			// Poll rather than wiring another listener; the interval is tiny and
			// always cleared with the timeout.
			const poll = window.setInterval(() => {
				if (!this.skipped) return;
				window.clearTimeout(timer);
				window.clearInterval(poll);
				resolve();
			}, 40);
			window.setTimeout(() => window.clearInterval(poll), ms + 60);
		});
	}

	private teardown(): void {
		this.overlay?.remove();
		this.overlay = null;
		if (this.onKey) {
			document.removeEventListener("keydown", this.onKey);
			this.onKey = null;
		}
	}

	dispose(): void {
		this.queue = [];
		this.skipped = true;
		this.teardown();
	}
}

interface Stage {
	overlay: HTMLElement;
	sprites: HTMLElement;
	from: HTMLElement;
	to: HTMLElement;
	caption: HTMLElement;
	badge: HTMLElement;
}
