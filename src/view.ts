import { ItemView, WorkspaceLeaf, setIcon } from "obsidian";
import { eggHatchHint } from "./messages";
import { itemIconUrl, spriteUrl } from "./sprites";
import type { DisplayMon } from "./types";
import type PokemankiPlugin from "./main";

export const POKEMANKI_VIEW = "pokemanki-view";

export class PokemankiView extends ItemView {
	constructor(
		leaf: WorkspaceLeaf,
		private plugin: PokemankiPlugin,
	) {
		super(leaf);
	}

	getViewType(): string {
		return POKEMANKI_VIEW;
	}

	getDisplayText(): string {
		return "Pokemanki";
	}

	getIcon(): string {
		return "sparkles";
	}

	async onOpen(): Promise<void> {
		this.render();
		// Levels are stale until the vault has been scanned at least once.
		if (!this.plugin.lastMons) await this.plugin.refresh({ silent: true });
		else this.render();
	}

	render(): void {
		const root = this.containerEl.children[1] as HTMLElement;
		root.empty();
		root.addClass("pokemanki-view");

		const mons = this.plugin.lastMons;

		const header = root.createDiv({ cls: "pokemanki-header" });
		header.createEl("h2", { text: "Your Pokémon" });
		const actions = header.createDiv({ cls: "pokemanki-header-actions" });
		if (mons) {
			actions.createSpan({
				cls: "pokemanki-count",
				text: `${mons.length} Pokémon`,
			});
		}
		const refresh = actions.createEl("button", {
			cls: "pokemanki-refresh",
			attr: { "aria-label": "Recompute levels" },
		});
		setIcon(refresh, "refresh-cw");
		refresh.addEventListener("click", () => void this.plugin.refresh());

		if (!mons) {
			root.createDiv({ cls: "pokemanki-empty", text: "Scanning your vault…" });
			return;
		}

		if (!mons.length) {
			const empty = root.createDiv({ cls: "pokemanki-empty" });
			empty.createEl("p", { text: "No Pokémon yet." });
			empty.createEl("p", {
				text:
					"Pokemanki gives you a Pokémon for each tracked tag that has spaced-repetition cards in it. " +
					`Currently tracking: ${
						this.plugin.trackedTags.length
							? this.plugin.trackedTags.map((t) => `#${t}`).join(", ")
							: "nothing"
					}.`,
			});
			empty.createEl("p", {
				cls: "pokemanki-hint",
				text: "Check the tag settings, then review some cards with the Spaced Repetition plugin.",
			});
			return;
		}

		const grid = root.createDiv({ cls: "pokemanki-grid" });
		for (const mon of mons) this.renderMon(grid, mon);
	}

	private renderMon(grid: HTMLElement, mon: DisplayMon): void {
		const card = grid.createDiv({ cls: "pokemanki-card" });
		card.setAttribute(
			"aria-label",
			`#${mon.tag} — tier ${mon.tier}, ${mon.cardCount} cards`,
		);

		const art = card.createDiv({ cls: "pokemanki-art" });
		const url = spriteUrl(this.app, this.plugin.pluginDir, mon.spriteName);
		if (url) {
			art.createEl("img", { attr: { src: url, alt: mon.displaySpecies } });
		} else {
			art.createDiv({ cls: "pokemanki-art-missing", text: "?" });
		}

		const name = mon.nickname ?? mon.displaySpecies;
		const label = card.createDiv({ cls: "pokemanki-name" });

		if (mon.isEgg) {
			label.createSpan({ text: eggHatchHint(mon.level, mon.nickname ?? "Egg") });
		} else {
			const levelText = mon.prestiged
				? `${name} (Level ${Math.trunc(mon.shownLevel)}) · Prestiged`
				: `${name} (Level ${Math.trunc(mon.level)})`;
			label.createSpan({ text: levelText });
			this.renderHeldItems(label, mon);
		}

		card.createDiv({ cls: "pokemanki-tag", text: `#${mon.tag}` });

		// Progress towards the next level, matching the original's 20-step bar.
		if (!mon.isEgg) {
			const fraction = mon.level - Math.trunc(mon.level);
			const bar = card.createDiv({ cls: "pokemanki-progress" });
			const fill = bar.createDiv({ cls: "pokemanki-progress-fill" });
			fill.style.width = `${Math.round(fraction * 100)}%`;
			bar.setAttribute("aria-label", `${Math.round(fraction * 100)}% to next level`);
		}
	}

	private renderHeldItems(parent: HTMLElement, mon: DisplayMon): void {
		const items: Array<["Everstone" | "Mega_Stone" | "Alolan_Passport", string]> = [];
		if (mon.everstone) items.push(["Everstone", "Everstone"]);
		if (mon.megastone) items.push(["Mega_Stone", "Mega Stone"]);
		if (mon.alolan) items.push(["Alolan_Passport", "Alolan Passport"]);
		if (!items.length) return;

		const holder = parent.createSpan({ cls: "pokemanki-items" });
		for (const [key, title] of items) {
			const url = itemIconUrl(this.app, this.plugin.pluginDir, key);
			if (url) {
				holder.createEl("img", { attr: { src: url, alt: title, title } });
			} else {
				holder.createSpan({ text: ` (${title})` });
			}
		}
	}
}
