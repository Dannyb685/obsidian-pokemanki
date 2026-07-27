import { Modal, Notice, Setting } from "obsidian";
import { chooseFrom, confirm, promptText } from "./modals";
import { randomSpeciesForTier, rowForSpecies } from "./species";
import { spriteUrl } from "./sprites";
import { generateTrades, tradesAreFresh } from "./trades";
import type { DisplayMon, MonState, TradeOffer } from "./types";
import type PokemankiPlugin from "./main";

export type HeldItem = "everstone" | "megastone" | "alolan";

const ITEM_LABELS: Record<HeldItem, string> = {
	everstone: "Everstone",
	megastone: "Mega Stone",
	alolan: "Alolan Passport",
};

function monLabel(mon: DisplayMon): string {
	const name = mon.nickname ? `${mon.nickname} the ${mon.displaySpecies}` : mon.displaySpecies;
	if (mon.isEgg) return `Egg from #${mon.tag}`;
	const level = Math.trunc(mon.prestiged ? mon.shownLevel : mon.level);
	return `${name} (Level ${level}) from #${mon.tag}`;
}

/** Picks one of the user's Pokémon, or null if there are none matching / the user cancels. */
async function pickMon(
	plugin: PokemankiPlugin,
	filter: (mon: DisplayMon) => boolean,
	placeholder: string,
	emptyMessage: string,
): Promise<DisplayMon | null> {
	const mons = plugin.lastMons;
	if (!mons) {
		plugin.sounds.play("denied");
		new Notice("Pokemanki: open the Pokémon view first to get your Pokémon.");
		return null;
	}
	const candidates = mons.filter(filter);
	if (!candidates.length) {
		plugin.sounds.play("denied");
		new Notice(`Pokemanki: ${emptyMessage}`);
		return null;
	}
	return chooseFrom(plugin.app, candidates, monLabel, placeholder);
}

async function updateState(
	plugin: PokemankiPlugin,
	tag: string,
	patch: Partial<MonState>,
): Promise<void> {
	const existing = plugin.settings.pokemon[tag];
	if (!existing) return;
	plugin.settings.pokemon[tag] = { ...existing, ...patch };
	await plugin.saveSettings();
	await plugin.refresh({ silent: true });
}

export async function nicknameCommand(plugin: PokemankiPlugin): Promise<void> {
	const mon = await pickMon(
		plugin,
		() => true,
		"Choose a Pokémon to nickname",
		"you have no Pokémon yet.",
	);
	if (!mon) return;

	const value = await promptText(
		plugin.app,
		"Nickname",
		`Enter a new nickname for ${monLabel(mon)}. Leave blank to remove it.`,
		mon.nickname ?? "",
	);
	if (value === null) return;

	await updateState(plugin, mon.tag, { nickname: value || undefined });
	plugin.sounds.play("select");
	new Notice(
		value
			? `New nickname given to ${mon.displaySpecies} — ${value}`
			: `Nickname removed from ${mon.displaySpecies}`,
	);
}

export async function giveItemCommand(
	plugin: PokemankiPlugin,
	item: HeldItem,
): Promise<void> {
	const label = ITEM_LABELS[item];
	const mon = await pickMon(
		plugin,
		(m) => !m.isEgg && !m[item],
		`Give the ${label} to…`,
		`no Pokémon can hold a ${label} right now.`,
	);
	if (!mon) return;

	const patch: Partial<MonState> = { [item]: true } as Partial<MonState>;
	// An everstone freezes the current form, so remember what it was.
	if (item === "everstone") patch.everstoneSpecies = mon.species;

	await updateState(plugin, mon.tag, patch);
	plugin.sounds.play("caught");
	new Notice(`${mon.nickname ?? mon.displaySpecies} is now holding the ${label}.`);
}

export async function takeItemCommand(
	plugin: PokemankiPlugin,
	item: HeldItem,
): Promise<void> {
	const label = ITEM_LABELS[item];
	const mon = await pickMon(
		plugin,
		(m) => Boolean(m[item]),
		`Take the ${label} from…`,
		`no Pokémon is holding a ${label}.`,
	);
	if (!mon) return;

	const patch: Partial<MonState> = { [item]: undefined } as Partial<MonState>;
	if (item === "everstone") patch.everstoneSpecies = undefined;

	await updateState(plugin, mon.tag, patch);
	plugin.sounds.play("select");
	new Notice(`Took the ${label} from ${mon.nickname ?? mon.displaySpecies}.`);
}

export async function prestigeCommand(plugin: PokemankiPlugin): Promise<void> {
	const mon = await pickMon(
		plugin,
		(m) => !m.prestiged && m.level >= 60,
		"Prestige which Pokémon? (lowers displayed level by 50)",
		"you have no Pokémon at level 60 or above.",
	);
	if (!mon) return;

	await updateState(plugin, mon.tag, { prestiged: true });
	plugin.sounds.play("evolveFanfare");
	new Notice(`${mon.nickname ?? mon.displaySpecies} has prestiged!`);
}

export async function unprestigeCommand(plugin: PokemankiPlugin): Promise<void> {
	const mon = await pickMon(
		plugin,
		(m) => m.prestiged,
		"Unprestige which Pokémon?",
		"you have no prestiged Pokémon.",
	);
	if (!mon) return;

	await updateState(plugin, mon.tag, { prestiged: undefined });
	plugin.sounds.play("select");
	new Notice(`${mon.nickname ?? mon.displaySpecies} is no longer prestiged.`);
}

/**
 * Gives a fresh species to every Pokémon that shares one with another tag.
 *
 * Duplicate avoidance only applies when a species is first handed out, so a
 * collection built before it existed stays repetitive. This fixes it in place:
 * levels are recomputed from your cards anyway, and nicknames, held items and
 * prestige are kept.
 */
export async function rerollDuplicatesCommand(plugin: PokemankiPlugin): Promise<void> {
	const mons = plugin.lastMons;
	if (!mons?.length) {
		plugin.sounds.play("denied");
		new Notice("Pokemanki: no Pokémon to reroll yet.");
		return;
	}

	// Group by base species, so an evolved form counts as its own line.
	const byBase = new Map<string, string[]>();
	for (const mon of mons) {
		const row = rowForSpecies(plugin.pool, mon.species);
		const base = row?.pokemon ?? mon.species;
		byBase.set(base, [...(byBase.get(base) ?? []), mon.tag]);
	}

	// The highest-level holder of each species keeps it; the rest get rerolled.
	const level = new Map(mons.map((mon) => [mon.tag, mon.level]));
	const keep = new Set<string>();
	const reroll: string[] = [];
	for (const tags of byBase.values()) {
		const sorted = [...tags].sort((a, b) => (level.get(b) ?? 0) - (level.get(a) ?? 0));
		keep.add(sorted[0]);
		reroll.push(...sorted.slice(1));
	}

	if (!reroll.length) {
		new Notice("Pokemanki: every Pokémon is already a different species.");
		return;
	}

	const ok = await confirm(
		plugin.app,
		"Reroll duplicate Pokémon?",
		[
			`${reroll.length} of your ${mons.length} Pokémon share a species with another tag.`,
			"Each duplicate gets a new species of the same rarity, preferring one nobody has. " +
				"The highest-level holder of each species keeps it.",
			"Levels, nicknames, held items and prestige are all kept.",
		],
		"Reroll",
	);
	if (!ok) return;

	// Seed the taken set with the keepers, then let compute fill the gaps.
	const taken = new Set<string>();
	for (const tag of keep) {
		const mon = mons.find((m) => m.tag === tag);
		if (!mon) continue;
		const row = rowForSpecies(plugin.pool, mon.species);
		if (row) taken.add(row.pokemon);
	}

	let rerolled = 0;
	for (const tag of reroll) {
		const mon = mons.find((m) => m.tag === tag);
		const existing = plugin.settings.pokemon[tag];
		if (!mon || !existing) continue;

		const species = randomSpeciesForTier(plugin.pool, mon.tier, taken);
		if (!species) continue;

		const row = rowForSpecies(plugin.pool, species);
		if (row) taken.add(row.pokemon);

		plugin.settings.pokemon[tag] = {
			...existing,
			species,
			// An everstone froze a species that no longer applies.
			everstoneSpecies: undefined,
			everstone: undefined,
		};
		rerolled++;
	}

	await plugin.saveSettings();
	await plugin.refresh({ silent: true, quiet: true, deferStarters: true });
	plugin.sounds.play("trade");
	new Notice(`Pokemanki: rerolled ${rerolled} duplicate ${rerolled === 1 ? "Pokémon" : "Pokémon"}.`);
}

export async function resetCommand(plugin: PokemankiPlugin): Promise<void> {
	const ok = await confirm(
		plugin.app,
		"Reset your Pokémon?",
		[
			"Every Pokémon, nickname, held item and prestige will be lost.",
			"Your notes and spaced-repetition data are not touched.",
			"This cannot be undone.",
		],
		"Reset everything",
	);
	if (!ok) return;

	plugin.settings.pokemon = {};
	plugin.settings.trades = null;
	await plugin.saveSettings();
	await plugin.refresh({ silent: true });
	new Notice("Pokemanki: Pokémon reset.");
}

class TradeModal extends Modal {
	constructor(
		private plugin: PokemankiPlugin,
		private offers: TradeOffer[],
		private accepted: number[],
	) {
		super(plugin.app);
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.addClass("pokemanki-trade-modal");
		contentEl.createEl("h3", { text: "Today's trade offers" });
		contentEl.createEl("p", {
			text: "Another trainer will swap their Pokémon for yours. Offers refresh daily.",
		});

		this.offers.forEach((offer, index) => {
			const mon = this.plugin.lastMons?.find((m) => m.tag === offer.tag);
			const row = contentEl.createDiv({ cls: "pokemanki-trade-row" });

			this.renderSide(row, offer.have.pokemon, "They offer");
			row.createDiv({ cls: "pokemanki-trade-arrow", text: "⇄" });
			this.renderSide(row, offer.want.pokemon, `Your #${offer.tag}`);

			const controls = row.createDiv({ cls: "pokemanki-trade-controls" });
			if (this.accepted.includes(index)) {
				controls.createSpan({ cls: "pokemanki-trade-done", text: "Traded" });
				return;
			}
			if (!mon) {
				controls.createSpan({ cls: "pokemanki-trade-done", text: "Unavailable" });
				return;
			}
			const button = controls.createEl("button", { text: "Accept", cls: "mod-cta" });
			button.addEventListener("click", () => void this.accept(offer, index));
		});
	}

	private renderSide(parent: HTMLElement, species: string, caption: string): void {
		const side = parent.createDiv({ cls: "pokemanki-trade-side" });
		const url = spriteUrl(this.app, this.plugin.pluginDir, species);
		if (url) side.createEl("img", { attr: { src: url, alt: species } });
		side.createDiv({ cls: "pokemanki-trade-name", text: species });
		side.createDiv({ cls: "pokemanki-trade-caption", text: caption });
	}

	private async accept(offer: TradeOffer, index: number): Promise<void> {
		const existing = this.plugin.settings.pokemon[offer.tag];
		if (!existing) {
			new Notice("Pokemanki: that Pokémon is no longer available.");
			return;
		}

		// The level stays with the tag; only the species changes hands. Held
		// items and nicknames belonged to the traded-away Pokémon, so they go too.
		this.plugin.settings.pokemon[offer.tag] = {
			species: offer.have.pokemon,
			level: existing.level,
			prestiged: existing.prestiged,
		};
		const trades = this.plugin.settings.trades;
		if (trades) trades.accepted.push(index);

		await this.plugin.saveSettings();
		await this.plugin.refresh({ silent: true });
		this.plugin.sounds.play("trade");
		new Notice(`Traded your ${offer.want.pokemon} for a ${offer.have.pokemon}!`);
		this.close();
	}
}

export async function tradesCommand(plugin: PokemankiPlugin): Promise<void> {
	const mons = plugin.lastMons;
	if (!mons) {
		plugin.sounds.play("denied");
		new Notice("Pokemanki: open the Pokémon view first to get your Pokémon.");
		return;
	}
	if (!mons.some((m) => !m.isEgg && m.level >= 5)) {
		plugin.sounds.play("denied");
		new Notice("Pokemanki: you need a hatched Pokémon before anyone will trade with you.");
		return;
	}

	if (!tradesAreFresh(plugin.settings.trades)) {
		plugin.settings.trades = generateTrades(mons, plugin.pool);
		await plugin.saveSettings();
	}

	const trades = plugin.settings.trades;
	if (!trades || !trades.offers.length) {
		new Notice("Pokemanki: no trades available today.");
		return;
	}

	new TradeModal(plugin, trades.offers, trades.accepted).open();
}

/** Adds the "reset" affordance used by the settings tab. */
export function resetSetting(plugin: PokemankiPlugin, container: HTMLElement): void {
	new Setting(container)
		.setName("Reset Pokémon")
		.setDesc("Forget every Pokémon, nickname, held item and prestige, then start over.")
		.addButton((btn) =>
			btn
				.setButtonText("Reset")
				.setWarning()
				.onClick(() => void resetCommand(plugin)),
		);
}
