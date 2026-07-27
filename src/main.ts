import { Notice, Plugin, debounce } from "obsidian";
import {
	giveItemCommand,
	nicknameCommand,
	prestigeCommand,
	resetCommand,
	takeItemCommand,
	tradesCommand,
	unprestigeCommand,
} from "./actions";
import { SoundBoard } from "./audio";
import { CinematicPlayer, deservesCinematic } from "./cinematic";
import { computePokemon } from "./compute";
import { chooseStarter } from "./modals";
import { PokemankiSettingTab } from "./settings";
import { SpeciesPool, buildSpeciesPool } from "./species";
import { spriteUrl } from "./sprites";
import { collectTagStats, resolveTrackedTags } from "./sr";
import { DEFAULT_SETTINGS, DisplayMon, PokemankiSettings, PokemonEvent } from "./types";
import { POKEMANKI_VIEW, PokemankiView } from "./view";

export default class PokemankiPlugin extends Plugin {
	settings!: PokemankiSettings;
	pool!: SpeciesPool;
	sounds!: SoundBoard;
	cinematics!: CinematicPlayer;

	/** Last computed Pokémon, or null before the first vault scan. */
	lastMons: DisplayMon[] | null = null;
	trackedTags: string[] = [];

	private refreshing = false;
	private refreshQueued = false;
	private reducedMotion: MediaQueryList | null = null;

	/** Folder this plugin was installed into, used to resolve bundled sprites. */
	get pluginDir(): string {
		return this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`;
	}

	/** The system's reduced-motion preference always wins over the setting. */
	get animationsEnabled(): boolean {
		if (this.reducedMotion?.matches) return false;
		return this.settings.animations;
	}

	async onload(): Promise<void> {
		await this.loadSettings();
		this.rebuildPool();

		this.reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
		this.sounds = new SoundBoard(
			() => this.settings.sounds,
			() => this.settings.volume,
		);
		this.cinematics = new CinematicPlayer(() => ({
			app: this.app,
			pluginDir: this.pluginDir,
			sounds: this.sounds,
			animate: this.animationsEnabled && this.settings.showCinematics,
		}));

		this.registerView(POKEMANKI_VIEW, (leaf) => new PokemankiView(leaf, this));
		this.addSettingTab(new PokemankiSettingTab(this.app, this));

		this.addRibbonIcon("sparkles", "Pokemanki", () => {
			this.sounds.play("open");
			void this.activateView();
		});
		this.registerCommands();

		const autoRefresh = debounce(
			() => {
				if (this.settings.autoRefresh) void this.refresh({ silent: true });
			},
			4000,
			true,
		);
		this.registerEvent(this.app.metadataCache.on("changed", autoRefresh));

		this.app.workspace.onLayoutReady(() => void this.refresh({ silent: true, quiet: true }));
	}

	onunload(): void {
		this.cinematics?.dispose();
		this.sounds?.dispose();
	}

	private registerCommands(): void {
		this.addCommand({
			id: "open-view",
			name: "Open Pokémon view",
			callback: () => void this.activateView(),
		});
		this.addCommand({
			id: "refresh",
			name: "Refresh Pokémon",
			callback: () => void this.refresh(),
		});
		this.addCommand({
			id: "nickname",
			name: "Nickname a Pokémon",
			callback: () => void nicknameCommand(this),
		});
		this.addCommand({
			id: "trade",
			name: "Trade Pokémon",
			callback: () => void tradesCommand(this),
		});
		this.addCommand({
			id: "prestige",
			name: "Prestige a Pokémon",
			callback: () => void prestigeCommand(this),
		});
		this.addCommand({
			id: "unprestige",
			name: "Unprestige a Pokémon",
			callback: () => void unprestigeCommand(this),
		});

		const items = [
			["everstone", "Everstone"],
			["megastone", "Mega Stone"],
			["alolan", "Alolan Passport"],
		] as const;
		for (const [key, label] of items) {
			this.addCommand({
				id: `give-${key}`,
				name: `Give ${label}`,
				callback: () => void giveItemCommand(this, key),
			});
			this.addCommand({
				id: `take-${key}`,
				name: `Take ${label}`,
				callback: () => void takeItemCommand(this, key),
			});
		}

		this.addCommand({
			id: "reset",
			name: "Reset Pokémon",
			callback: () => void resetCommand(this),
		});
	}

	async activateView(): Promise<void> {
		const existing = this.app.workspace.getLeavesOfType(POKEMANKI_VIEW);
		if (existing.length) {
			await this.app.workspace.revealLeaf(existing[0]);
			return;
		}
		const leaf = this.app.workspace.getLeaf("tab");
		await leaf.setViewState({ type: POKEMANKI_VIEW, active: true });
	}

	rebuildPool(): void {
		this.pool = buildSpeciesPool(this.settings);
	}

	/**
	 * Rescans the vault, recomputes every tracked tag's Pokémon and persists the
	 * result. `silent` suppresses the "levels updated" confirmation; `quiet` also
	 * suppresses the celebrations, so a fresh Obsidian session doesn't open with
	 * a queue of cinematics for things that happened days ago.
	 */
	async refresh(options: { silent?: boolean; quiet?: boolean } = {}): Promise<void> {
		if (this.refreshing) {
			this.refreshQueued = true;
			return;
		}
		this.refreshing = true;

		try {
			this.trackedTags = resolveTrackedTags(this.app, this.settings);
			const stats = await collectTagStats(this.app, this.settings, this.trackedTags);

			const result = await computePokemon(stats, this.settings, this.pool, (tag, options2) =>
				chooseStarter(this.app, tag, options2, (species) =>
					spriteUrl(this.app, this.pluginDir, species),
				),
			);

			// Keep state for tags that aren't tracked right now, so re-enabling a
			// tag brings its Pokémon back rather than rerolling it.
			this.settings.pokemon = { ...this.settings.pokemon, ...result.states };
			await this.saveSettings();

			this.lastMons = result.mons;

			const events = options.quiet ? [] : result.events;
			this.renderViews(events);
			this.cinematics.enqueue(events);

			// Cinematics already cover catches, hatches and evolutions; the notice
			// only has to carry what they didn't.
			const remaining = this.settings.showCinematics
				? events.filter((event) => !deservesCinematic(event))
				: events;

			if (remaining.length) {
				const lines = remaining.map((event) => event.message);
				if (remaining.some((event) => event.kind === "level-up")) {
					this.sounds.play("levelUp");
				}
				new Notice(`Pokemanki\n${lines.join("\n")}`, 8000);
			} else if (!options.silent && !events.length) {
				new Notice(
					result.mons.length
						? `Pokemanki: ${result.mons.length} Pokémon up to date.`
						: "Pokemanki: no tracked tags have cards yet.",
				);
			}
		} catch (error) {
			console.error("Pokemanki: refresh failed", error);
			if (!options.silent) new Notice("Pokemanki: refresh failed, see the console.");
		} finally {
			this.refreshing = false;
			if (this.refreshQueued) {
				this.refreshQueued = false;
				await this.refresh({ silent: true });
			}
		}
	}

	renderViews(events: PokemonEvent[] = []): void {
		for (const leaf of this.app.workspace.getLeavesOfType(POKEMANKI_VIEW)) {
			const view = leaf.view;
			if (!(view instanceof PokemankiView)) continue;
			view.setEvents(events);
			view.render();
		}
	}

	async loadSettings(): Promise<void> {
		const stored = (await this.loadData()) as Partial<PokemankiSettings> | null;
		this.settings = {
			...DEFAULT_SETTINGS,
			...(stored ?? {}),
			// Nested values need their own merge, and a stored array of the wrong
			// length would break the tier lookup.
			pokemon: { ...(stored?.pokemon ?? {}) },
			tierThresholds:
				stored?.tierThresholds && stored.tierThresholds.length === 5
					? ([...stored.tierThresholds] as PokemankiSettings["tierThresholds"])
					: [...DEFAULT_SETTINGS.tierThresholds],
			singleLineSeparators: stored?.singleLineSeparators?.length
				? [...stored.singleLineSeparators]
				: [...DEFAULT_SETTINGS.singleLineSeparators],
			trackedTags: [...(stored?.trackedTags ?? DEFAULT_SETTINGS.trackedTags)],
		};
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
	}
}
