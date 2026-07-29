import { App, Notice, PluginSettingTab, Setting } from "obsidian";
import { rerollMonCommand, resetSetting } from "./actions";
import { cardValue, curveFor } from "./compute";
import { confirm } from "./modals";
import {
	GENERATION_PRESETS,
	GENERATION_PRESET_LABELS,
	GenerationPreset,
	buildSpeciesPool,
	calibrateThresholds,
	detectGenerationPreset,
	speciesRetiredBy,
	tierDistribution,
} from "./species";
import { normalizeTag } from "./sr";
import type { SrConfig } from "./srConfig";
import {
	HUD_POSITION_LABELS,
	HudPosition,
	LEVEL_CURVE_LABELS,
	LevelCurveMode,
	PokemankiSettings,
} from "./types";
import type PokemankiPlugin from "./main";

const THRESHOLD_TIERS = ["E", "D", "C", "B", "A"] as const;

/** How many distinct species the current generation span can produce. */
function countSpecies(settings: PokemankiSettings): number {
	const pool = buildSpeciesPool(settings);
	return pool.rowFor.size;
}

/** "9 common, 6 uncommon, 1 starter" - only the tiers that actually have tags. */
function describeDistribution(distribution: Record<string, number>): string {
	const names: Record<string, string> = {
		F: "common",
		E: "uncommon",
		D: "rare",
		C: "very rare",
		B: "legendary",
		A: "starter",
	};
	const parts = ["F", "E", "D", "C", "B", "A"]
		.filter((tier) => distribution[tier] > 0)
		.map((tier) => `${distribution[tier]} ${names[tier]}`);
	return parts.join(", ") || "nothing yet";
}

/** One-line summary of what was picked up from the Spaced Repetition plugin. */
function describeSr(sr: SrConfig): string {
	const parts = [
		`tags ${sr.flashcardTags.map((t) => `#${t}`).join(", ")}`,
		`separators ${sr.singleLineSeparators.join(" ")}`,
		sr.clozeEnabled ? "clozes on" : "clozes off",
	];
	return parts.join(", ");
}

export class PokemankiSettingTab extends PluginSettingTab {
	constructor(
		app: App,
		private plugin: PokemankiPlugin,
	) {
		super(app, plugin);
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();

		this.addTagSettings(containerEl);
		this.addReviewSettings(containerEl);
		this.addCardSettings(containerEl);
		this.addTierSettings(containerEl);
		this.addGenerationSettings(containerEl);
		this.addFeelSettings(containerEl);
		this.addBehaviourSettings(containerEl);

		new Setting(containerEl).setName("Danger zone").setHeading();
		resetSetting(this.plugin, containerEl);
	}

	private async commit(rerender = false): Promise<void> {
		await this.plugin.saveSettings();
		await this.plugin.refresh({ silent: true });
		if (rerender) this.display();
	}

	private addTagSettings(containerEl: HTMLElement): void {
		new Setting(containerEl).setName("Tags").setHeading();
		containerEl.createEl("p", {
			cls: "setting-item-description",
			text:
				"Each tracked tag gets its own Pokémon, the way each deck did in Anki. " +
				"The number of cards under a tag decides how rare its Pokémon can be.",
		});

		new Setting(containerEl)
			.setName("Discover tags automatically")
			.setDesc("Track every tag under a root tag instead of listing them by hand.")
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.autoDiscover).onChange(async (value) => {
					this.plugin.settings.autoDiscover = value;
					await this.commit(true);
				}),
			);

		if (this.plugin.settings.autoDiscover) {
			new Setting(containerEl)
				.setName("Root tag")
				.setDesc(
					'Tag to search under, without the "#". Leave blank to track every tag in the vault.',
				)
				.addText((text) =>
					text
						.setPlaceholder("flashcards")
						.setValue(this.plugin.settings.autoDiscoverRoot)
						.onChange(async (value) => {
							this.plugin.settings.autoDiscoverRoot = normalizeTag(value);
							await this.commit();
						}),
				);

			new Setting(containerEl)
				.setName("Group by the most specific tag")
				.setDesc(
					"A note tagged #flashcards/renal trains the renal Pokémon, while one tagged " +
						"plainly #flashcards trains the parent — every note has exactly one home. " +
						"Turn this off to let a parent tag absorb everything beneath it as well.",
				)
				.addToggle((toggle) =>
					toggle
						.setValue(this.plugin.settings.groupByMostSpecificTag)
						.onChange(async (value) => {
							this.plugin.settings.groupByMostSpecificTag = value;
							await this.commit();
						}),
				);
		} else {
			new Setting(containerEl)
				.setName("Tracked tags")
				.setDesc('One tag per line, without the "#". Subtags count towards their parent.')
				.addTextArea((area) => {
					area
						.setPlaceholder("flashcards/spanish\nflashcards/anatomy")
						.setValue(this.plugin.settings.trackedTags.join("\n"))
						.onChange(async (value) => {
							this.plugin.settings.trackedTags = value
								.split("\n")
								.map(normalizeTag)
								.filter(Boolean);
							await this.commit();
						});
					area.inputEl.rows = 6;
				});
		}

		new Setting(containerEl)
			.setName("Minimum cards per tag")
			.setDesc(
				"Tags with fewer cards than this get no Pokémon. Without a floor every " +
					"one-card tag claims one, and the collection fills with near-identical commons.",
			)
			.addText((text) =>
				text
					.setPlaceholder("10")
					.setValue(String(this.plugin.settings.minCardsPerTag))
					.onChange(async (value) => {
						const parsed = Number.parseInt(value, 10);
						if (!Number.isFinite(parsed) || parsed < 1) return;
						this.plugin.settings.minCardsPerTag = parsed;
						await this.commit();
					}),
			);

		if (this.plugin.settings.syncFromSrPlugin && this.plugin.srConfig.available) {
			new Setting(containerEl)
				.setName("Also track note-review tags")
				.setDesc(
					`Treat the Spaced Repetition plugin's note-review tags (${this.plugin.srConfig.noteTags
						.map((t) => `#${t}`)
						.join(", ")}) as decks too. Usually a bad idea: they are a topic axis, and a ` +
						"note filed under both gets its cards counted twice.",
				)
				.addToggle((toggle) =>
					toggle
						.setValue(this.plugin.settings.includeNoteReviewTags)
						.onChange(async (value) => {
							this.plugin.settings.includeNoteReviewTags = value;
							await this.commit(true);
						}),
				);
		}

		new Setting(containerEl)
			.setName("Reroll a Pokémon")
			.setDesc(
				"Swap one Pokémon for another of the same rarity, keeping its level, " +
					"nickname, held items and prestige. The picker marks any species you " +
					"hold on more than one tag. You can also right-click a Pokémon in the " +
					"collection to reroll it directly.",
			)
			.addButton((btn) =>
				btn.setButtonText("Reroll").onClick(() => void rerollMonCommand(this.plugin)),
			);

		const tracked = this.plugin.trackedTags;
		new Setting(containerEl).setName("Currently tracking").setDesc(
			tracked.length ? tracked.map((t) => `#${t}`).join(", ") : "Nothing yet.",
		);
	}

	private addReviewSettings(containerEl: HTMLElement): void {
		new Setting(containerEl).setName("While reviewing").setHeading();
		containerEl.createEl("p", {
			cls: "setting-item-description",
			text:
				"Pokemanki follows along with the Spaced Repetition plugin: a companion panel " +
				"shows the Pokémon for the deck you're on, reacts to each answer and fills its " +
				"XP bar as you go.",
		});

		new Setting(containerEl)
			.setName("Show the review companion")
			.setDesc("A small panel pinned to a corner while a review session is open.")
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.reviewHud).onChange(async (value) => {
					this.plugin.settings.reviewHud = value;
					await this.plugin.saveSettings();
					this.display();
				}),
			);

		if (this.plugin.settings.reviewHud) {
			new Setting(containerEl).setName("Companion position").addDropdown((dropdown) =>
				dropdown
					.addOptions(HUD_POSITION_LABELS)
					.setValue(this.plugin.settings.hudPosition)
					.onChange(async (value) => {
						this.plugin.settings.hudPosition = value as HudPosition;
						await this.plugin.saveSettings();
					}),
			);
		}

		new Setting(containerEl)
			.setName("When evolutions play")
			.setDesc(
				"Holding them until the session ends keeps the review uninterrupted, the way " +
					"evolution follows a battle in the games.",
			)
			.addDropdown((dropdown) =>
				dropdown
					.addOptions({
						"session-end": "After the session",
						immediate: "Straight away",
					})
					.setValue(this.plugin.settings.evolveTiming)
					.onChange(async (value) => {
						this.plugin.settings.evolveTiming =
							value === "immediate" ? "immediate" : "session-end";
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName("Session recap")
			.setDesc("Show cards reviewed, XP earned and level ups when a session ends.")
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.showSessionSummary)
					.onChange(async (value) => {
						this.plugin.settings.showSessionSummary = value;
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName("Status bar")
			.setDesc("Show your best Pokémon in Obsidian's status bar. Takes effect on reload.")
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.statusBar).onChange(async (value) => {
					this.plugin.settings.statusBar = value;
					await this.plugin.saveSettings();
				}),
			);
	}

	private addCardSettings(containerEl: HTMLElement): void {
		new Setting(containerEl).setName("Cards").setHeading();
		containerEl.createEl("p", {
			cls: "setting-item-description",
			text:
				"Levels come from the review intervals recorded by the Spaced Repetition plugin. " +
				"Cards that exist but have never been reviewed count as new and hold the level down, " +
				"exactly as they did in Anki.",
		});

		const sr = this.plugin.srConfig;
		new Setting(containerEl)
			.setName("Match the Spaced Repetition plugin")
			.setDesc(
				sr.available
					? `Read card separators, cloze settings and flashcard tags from that plugin, so you only set them up once. Currently: ${describeSr(sr)}.`
					: "The Spaced Repetition plugin's settings could not be read, so card parsing is configured by hand below.",
			)
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.syncFromSrPlugin && sr.available)
					.setDisabled(!sr.available)
					.onChange(async (value) => {
						this.plugin.settings.syncFromSrPlugin = value;
						await this.plugin.reloadSrConfig();
						await this.commit(true);
					}),
			);

		if (sr.available && sr.dataStore === "external") {
			const warning = containerEl.createEl("p", { cls: "setting-item-description" });
			warning.createEl("strong", { text: "Heads up: " });
			warning.appendText(
				"the Spaced Repetition plugin is storing schedules outside your notes, so " +
					"Pokemanki cannot read review intervals and your Pokémon will not level up. " +
					"Switch its data store back to notes to fix this.",
			);
		}

		const synced = this.plugin.settings.syncFromSrPlugin && sr.available;

		new Setting(containerEl)
			.setName("Count note-level reviews")
			.setDesc(
				"Treat a note with sr-due / sr-interval frontmatter as one extra card. " +
					"Notes that have never been reviewed at note level are ignored either way.",
			)
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.includeNoteLevelReviews)
					.onChange(async (value) => {
						this.plugin.settings.includeNoteLevelReviews = value;
						await this.commit();
					}),
			);

		// Both of these come from the Spaced Repetition plugin while syncing is on.
		if (synced) return;

		new Setting(containerEl)
			.setName("Single-line card separators")
			.setDesc(
				"Comma-separated. Match these to the separators configured in the Spaced Repetition plugin.",
			)
			.addText((text) =>
				text
					.setPlaceholder("::, :::")
					.setValue(this.plugin.settings.singleLineSeparators.join(", "))
					.onChange(async (value) => {
						const separators = value
							.split(",")
							.map((s) => s.trim())
							.filter(Boolean);
						this.plugin.settings.singleLineSeparators = separators.length
							? separators
							: ["::", ":::"];
						await this.commit();
					}),
			);

		new Setting(containerEl)
			.setName("Count cloze deletions")
			.setDesc("Treat ==highlights== and {{curly braces}} as cards.")
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.countClozeCards).onChange(async (value) => {
					this.plugin.settings.countClozeCards = value;
					await this.commit();
				}),
			);
	}

	private addTierSettings(containerEl: HTMLElement): void {
		new Setting(containerEl).setName("Rarity").setHeading();
		containerEl.createEl("p", {
			cls: "setting-item-description",
			text:
				"Card counts at which a tag earns a rarer Pokémon. A tag below the first threshold " +
				"gets a common (tier F) species; a tag at or above the last gets a starter. " +
				"The defaults come from Anki, where decks of several thousand cards are ordinary — " +
				"in a smaller vault every tag lands in the commonest tier and only a handful of " +
				"species can ever turn up.",
		});

		const counts = (this.plugin.lastMons ?? []).map((mon) => mon.cardCount);
		if (counts.length) {
			const now = tierDistribution(counts, this.plugin.settings.tierThresholds);
			new Setting(containerEl)
				.setName("Calibrate to this vault")
				.setDesc(
					`Your ${counts.length} tags currently sit at ${describeDistribution(now)}. ` +
						"Calibrating spreads them across the full range so rarer Pokémon become " +
						"reachable. Pokémon you already have keep their species.",
				)
				.addButton((btn) =>
					btn
						.setButtonText("Calibrate")
						.setCta()
						.onClick(() => void this.calibrate(counts)),
				);
		}

		this.addCurveSettings(containerEl);

		THRESHOLD_TIERS.forEach((tier, index) => {
			new Setting(containerEl)
				.setName(`Tier ${tier} threshold`)
				.setDesc(`Cards needed for a tier ${tier} Pokémon.`)
				.addText((text) =>
					text
						.setValue(String(this.plugin.settings.tierThresholds[index]))
						.onChange(async (value) => {
							const parsed = Number.parseInt(value, 10);
							if (!Number.isFinite(parsed) || parsed < 1) return;
							this.plugin.settings.tierThresholds[index] = parsed;
							await this.commit();
						}),
				);
		});
	}

	private addGenerationSettings(containerEl: HTMLElement): void {
		new Setting(containerEl).setName("Generations").setHeading();
		containerEl.createEl("p", {
			cls: "setting-item-description",
			text:
				"Which Pokémon can turn up. Narrowing this retires the species outside the range: " +
				"any you already have is replaced by one of the same rarity, keeping its level.",
		});

		const current = detectGenerationPreset(this.plugin.settings);
		new Setting(containerEl)
			.setName("Which generations")
			.setDesc(
				current === "custom"
					? "Your toggles don't match a preset. Pick one to reset them, or keep tuning below."
					: `${countSpecies(this.plugin.settings)} species can appear.`,
			)
			.addDropdown((dropdown) => {
				// "Custom" is only offered while it is what you actually have.
				const options: Partial<Record<GenerationPreset, string>> = {
					...GENERATION_PRESET_LABELS,
				};
				if (current !== "custom") delete options.custom;
				dropdown
					.addOptions(options as Record<string, string>)
					.setValue(current)
					.onChange(async (value) => {
						if (value === "custom") return;
						await this.applyGenerationPreset(value as Exclude<GenerationPreset, "custom">);
					});
			});

		const toggles: Array<[keyof typeof this.plugin.settings, string, string]> = [
			["gen2", "Generation 2", "Johto species."],
			["gen3", "Generation 3", "Hoenn species."],
			["gen4", "Generation 4", "Sinnoh species."],
			["gen5", "Generation 5", "Unova species."],
			[
				"gen4Evolutions",
				"Generation 4 evolutions",
				"Later evolutions of earlier species, such as Magmortar and Roserade.",
			],
		];

		for (const [key, name, desc] of toggles) {
			new Setting(containerEl)
				.setName(name)
				.setDesc(desc)
				.addToggle((toggle) =>
					toggle.setValue(this.plugin.settings[key] as boolean).onChange(async (value) => {
						(this.plugin.settings[key] as boolean) = value;
						this.plugin.rebuildPool();
						await this.commit();
					}),
				);
		}

		new Setting(containerEl)
			.setName("Mega evolution form")
			.setDesc("Which mega form to show for Charizard and Mewtwo.")
			.addDropdown((dropdown) =>
				dropdown
					.addOptions({ X: "X", Y: "Y" })
					.setValue(this.plugin.settings.megaXOrY)
					.onChange(async (value) => {
						this.plugin.settings.megaXOrY = value === "Y" ? "Y" : "X";
						await this.commit();
					}),
			);
	}

	private addCurveSettings(containerEl: HTMLElement): void {
		new Setting(containerEl).setName("Levelling").setHeading();
		containerEl.createEl("p", {
			cls: "setting-item-description",
			text:
				"A Pokémon's level is the average of what its cards are worth, and a card is " +
				"worth more the longer its review interval. The original Anki curve maxes out at " +
				"a 100-day interval, which a well-learned card passes in a few months — so whole " +
				"tags pin at level 100 and stop growing.",
		});

		new Setting(containerEl)
			.setName("Level curve")
			.addDropdown((dropdown) =>
				dropdown
					.addOptions(LEVEL_CURVE_LABELS)
					.setValue(this.plugin.settings.levelCurve)
					.onChange(async (value) => {
						this.plugin.settings.levelCurve = value as LevelCurveMode;
						await this.commit(true);
					}),
			);

		if (this.plugin.settings.levelCurve === "logarithmic") {
			new Setting(containerEl)
				.setName("Interval worth level 100")
				.setDesc(
					"How long a card's review interval must be to count as fully mastered. " +
						"Higher makes level 100 rarer. 3650 days is ten years.",
				)
				.addText((text) =>
					text
						.setPlaceholder("3650")
						.setValue(String(this.plugin.settings.masteryDays))
						.onChange(async (value) => {
							const parsed = Number.parseInt(value, 10);
							if (!Number.isFinite(parsed) || parsed < 2) return;
							this.plugin.settings.masteryDays = parsed;
							await this.commit();
						}),
				);
		}

		// Show what the curve actually means, since the numbers are unintuitive.
		const curve = curveFor(this.plugin.settings);
		const samples: Array<[string, number]> = [
			["1 day", 1],
			["1 week", 7],
			["1 month", 30],
			["6 months", 182],
			["1 year", 365],
			["5 years", 1825],
			["10 years", 3650],
		];
		const preview = containerEl.createDiv({ cls: "pokemanki-curve-preview" });
		preview.createDiv({
			cls: "pokemanki-curve-caption",
			text: "One card at this interval is worth:",
		});
		const row = preview.createDiv({ cls: "pokemanki-curve-row" });
		for (const [label, days] of samples) {
			const cell = row.createDiv({ cls: "pokemanki-curve-cell" });
			cell.createDiv({
				cls: "pokemanki-curve-value",
				text: String(Math.min(100, Math.round(cardValue(days, curve)))),
			});
			cell.createDiv({ cls: "pokemanki-curve-label", text: label });
		}
	}

	/** Fits the rarity thresholds to the vault's actual tag sizes. */
	private async calibrate(counts: number[]): Promise<void> {
		const next = calibrateThresholds(counts);
		const before = tierDistribution(counts, this.plugin.settings.tierThresholds);
		const after = tierDistribution(counts, next);

		const ok = await confirm(
			this.app,
			"Calibrate rarity to this vault?",
			[
				`Thresholds would change from ${this.plugin.settings.tierThresholds.join(" / ")} to ${next.join(" / ")} cards.`,
				`Your tags would go from ${describeDistribution(before)} to ${describeDistribution(after)}.`,
				"This only affects Pokémon you get from here on — the ones you already have keep " +
					"their species and level. Use Reset if you want to reroll everything under the " +
					"new tiers.",
			],
			"Calibrate",
		);
		if (!ok) return;

		this.plugin.settings.tierThresholds = next;
		await this.commit(true);
		new Notice(`Pokemanki: rarity calibrated to ${next.join(" / ")} cards.`);
	}

	/** Applies a generation span, saying up front what it will cost you. */
	private async applyGenerationPreset(
		preset: Exclude<GenerationPreset, "custom">,
	): Promise<void> {
		const flags = GENERATION_PRESETS[preset];
		const owned = Object.values(this.plugin.settings.pokemon).map((mon) => mon.species);
		const retired = speciesRetiredBy(owned, this.plugin.settings, flags);

		if (retired.length) {
			const names = [...new Set(retired)].sort();
			const shown = names.slice(0, 6).join(", ");
			const ok = await confirm(
				this.app,
				"Change generations?",
				[
					`${retired.length} of your Pokémon ${retired.length === 1 ? "is" : "are"} outside ${GENERATION_PRESET_LABELS[preset].toLowerCase()}: ${shown}${names.length > 6 ? `, and ${names.length - 6} more` : ""}.`,
					"Each will be replaced by a new species of the same rarity and keep its level. Nicknames, held items and prestige are kept too.",
				],
				"Change anyway",
			);
			// Re-render either way, so the dropdown snaps back if you decline.
			if (!ok) {
				this.display();
				return;
			}
		}

		Object.assign(this.plugin.settings, flags);
		this.plugin.rebuildPool();
		await this.commit(true);

		if (retired.length) {
			new Notice(
				`Pokemanki: ${retired.length} Pokémon replaced to fit ${GENERATION_PRESET_LABELS[preset].toLowerCase()}.`,
			);
		}
	}

	private addFeelSettings(containerEl: HTMLElement): void {
		new Setting(containerEl).setName("Sound and motion").setHeading();

		new Setting(containerEl)
			.setName("Sound effects")
			.setDesc(
				"Chiptune blips for catches, level ups, evolutions and trades. " +
					"They're synthesised on the fly, so nothing is downloaded or bundled.",
			)
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.sounds).onChange(async (value) => {
					this.plugin.settings.sounds = value;
					await this.plugin.saveSettings();
					if (value) this.plugin.sounds.play("levelUp");
				}),
			);

		new Setting(containerEl)
			.setName("Volume")
			.setDesc("Preview plays as you drag.")
			.addSlider((slider) =>
				slider
					.setLimits(0, 100, 5)
					.setValue(Math.round(this.plugin.settings.volume * 100))
					.setDynamicTooltip()
					.onChange(async (value) => {
						this.plugin.settings.volume = value / 100;
						await this.plugin.saveSettings();
						this.plugin.sounds.play("select");
					}),
			);

		new Setting(containerEl)
			.setName("Animations")
			.setDesc(
				"Idle sprite motion, entrance transitions and level-up flourishes. " +
					"Your system's reduced-motion preference overrides this.",
			)
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.animations).onChange(async (value) => {
					this.plugin.settings.animations = value;
					await this.plugin.saveSettings();
					this.plugin.renderViews();
				}),
			);

		new Setting(containerEl)
			.setName("Cinematics")
			.setDesc(
				"Full-screen sequences when a Pokémon is caught, hatches or evolves. " +
					"Click or press Escape to skip one.",
			)
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.showCinematics).onChange(async (value) => {
					this.plugin.settings.showCinematics = value;
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl)
			.setName("Shiny rate")
			.setDesc(
				"Roughly one tag in this many gets a shiny Pokémon, recoloured and marked " +
					"with a star. Set to 0 to turn shinies off. Rolled from the tag name, so a " +
					"shiny stays shiny as it evolves.",
			)
			.addText((text) =>
				text
					.setPlaceholder("40")
					.setValue(String(this.plugin.settings.shinyRate))
					.onChange(async (value) => {
						const parsed = Number.parseInt(value, 10);
						if (!Number.isFinite(parsed) || parsed < 0) return;
						this.plugin.settings.shinyRate = parsed;
						await this.commit();
					}),
			);
	}

	private addBehaviourSettings(containerEl: HTMLElement): void {
		new Setting(containerEl).setName("Behaviour").setHeading();

		new Setting(containerEl)
			.setName("Refresh automatically")
			.setDesc("Recompute levels shortly after your notes change.")
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.autoRefresh).onChange(async (value) => {
					this.plugin.settings.autoRefresh = value;
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl)
			.setName("Show notices")
			.setDesc("Announce level ups, hatches and evolutions.")
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.showNotices).onChange(async (value) => {
					this.plugin.settings.showNotices = value;
					await this.plugin.saveSettings();
				}),
			);
	}
}
