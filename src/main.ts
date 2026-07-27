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
import { computePokemon } from "./compute";
import { chooseStarter } from "./modals";
import { PokemankiSettingTab } from "./settings";
import { SpeciesPool, buildSpeciesPool } from "./species";
import { spriteUrl } from "./sprites";
import { collectTagStats, resolveTrackedTags } from "./sr";
import { DEFAULT_SETTINGS, DisplayMon, PokemankiSettings } from "./types";
import { POKEMANKI_VIEW, PokemankiView } from "./view";

export default class PokemankiPlugin extends Plugin {
	settings!: PokemankiSettings;
	pool!: SpeciesPool;
	/** Last computed Pokémon, or null before the first vault scan. */
	lastMons: DisplayMon[] | null = null;
	trackedTags: string[] = [];

	private refreshing = false;
	private refreshQueued = false;

	/** Folder this plugin was installed into, used to resolve bundled sprites. */
	get pluginDir(): string {
		return this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`;
	}

	async onload(): Promise<void> {
		await this.loadSettings();
		this.rebuildPool();

		this.registerView(POKEMANKI_VIEW, (leaf) => new PokemankiView(leaf, this));
		this.addSettingTab(new PokemankiSettingTab(this.app, this));

		this.addRibbonIcon("sparkles", "Pokemanki", () => void this.activateView());
		this.registerCommands();

		const autoRefresh = debounce(
			() => {
				if (this.settings.autoRefresh) void this.refresh({ silent: true });
			},
			4000,
			true,
		);
		this.registerEvent(this.app.metadataCache.on("changed", autoRefresh));

		this.app.workspace.onLayoutReady(() => void this.refresh({ silent: true }));
	}

	onunload(): void {
		// Obsidian tears down registered views and events for us.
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
	 * result. `silent` suppresses the "levels updated" confirmation; level-up,
	 * hatch and evolution notices always show, since they're the point.
	 */
	async refresh(options: { silent?: boolean } = {}): Promise<void> {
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
			this.renderViews();

			if (result.notices.length) {
				new Notice(`Pokemanki\n${result.notices.join("\n")}`, 8000);
			} else if (!options.silent) {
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

	private renderViews(): void {
		for (const leaf of this.app.workspace.getLeavesOfType(POKEMANKI_VIEW)) {
			const view = leaf.view;
			if (view instanceof PokemankiView) view.render();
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
