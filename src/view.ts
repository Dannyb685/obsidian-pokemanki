import { ItemView, Menu, WorkspaceLeaf, setIcon } from "obsidian";
import { rerollMonCommand } from "./actions";
import { eggHatchHint } from "./messages";
import { itemIconUrl, spriteUrl } from "./sprites";
import { DisplayMon, PokemonEvent, SORT_LABELS, SortOrder } from "./types";
import type PokemankiPlugin from "./main";

export const POKEMANKI_VIEW = "pokemanki-view";

/** Rarity ordering, commonest first, used for the tier ribbon. */
const TIER_NAMES: Record<string, string> = {
	F: "Common",
	E: "Uncommon",
	D: "Rare",
	C: "Very rare",
	B: "Legendary",
	A: "Starter",
};

export class PokemankiView extends ItemView {
	private filter = "";
	/** Events from the most recent refresh, so changed cards can celebrate. */
	private pendingEvents: PokemonEvent[] = [];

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
		if (!this.plugin.lastMons) await this.plugin.refresh({ silent: true });
	}

	/** Called by the plugin after a refresh so the affected cards can react. */
	setEvents(events: PokemonEvent[]): void {
		this.pendingEvents = events;
	}

	render(): void {
		const root = this.containerEl.children[1] as HTMLElement;
		root.empty();
		root.addClass("pokemanki-view");
		root.toggleClass("pokemanki-no-motion", !this.plugin.animationsEnabled);

		this.renderHeader(root);

		const mons = this.plugin.lastMons;
		if (!mons) {
			root.createDiv({ cls: "pokemanki-empty", text: "Scanning your vault…" });
			return;
		}
		if (!mons.length) {
			this.renderEmptyState(root);
			return;
		}

		const visible = this.sortMons(this.filterMons(mons));
		if (!visible.length) {
			root.createDiv({
				cls: "pokemanki-empty",
				text: `Nothing matches "${this.filter}".`,
			});
			return;
		}

		const grid = root.createDiv({ cls: "pokemanki-grid" });
		visible.forEach((mon, index) => this.renderMon(grid, mon, index));

		this.celebrate(grid);
	}

	// ---------------------------------------------------------------- header

	private renderHeader(root: HTMLElement): void {
		const header = root.createDiv({ cls: "pokemanki-header" });

		const titleRow = header.createDiv({ cls: "pokemanki-title-row" });
		titleRow.createEl("h2", { text: "Your Pokémon" });

		const refresh = titleRow.createEl("button", {
			cls: "pokemanki-icon-button",
			attr: { "aria-label": "Recompute levels" },
		});
		setIcon(refresh, "refresh-cw");
		refresh.addEventListener("click", () => {
			this.plugin.sounds.play("select");
			void this.plugin.refresh();
		});

		const mons = this.plugin.lastMons;
		if (!mons?.length) return;

		this.renderStats(header, mons);
		this.renderControls(header);
	}

	private renderStats(header: HTMLElement, mons: DisplayMon[]): void {
		const totalLevels = mons.reduce((sum, mon) => sum + Math.trunc(mon.shownLevel), 0);
		const highest = mons.reduce((best, mon) => Math.max(best, mon.shownLevel), 0);
		const eggs = mons.filter((mon) => mon.isEgg).length;
		const shinies = mons.filter((mon) => mon.shiny).length;

		const stats = header.createDiv({ cls: "pokemanki-stats" });
		const chip = (label: string, value: string, cls = ""): void => {
			const el = stats.createDiv({ cls: `pokemanki-chip ${cls}`.trim() });
			el.createSpan({ cls: "pokemanki-chip-value", text: value });
			el.createSpan({ cls: "pokemanki-chip-label", text: label });
		};

		chip("caught", String(mons.length));
		chip("total levels", String(totalLevels));
		chip("best", `Lv ${Math.trunc(highest)}`);
		if (eggs) chip(eggs === 1 ? "egg" : "eggs", String(eggs));
		if (shinies) chip(shinies === 1 ? "shiny" : "shinies", String(shinies), "is-shiny-chip");
	}

	private renderControls(header: HTMLElement): void {
		const controls = header.createDiv({ cls: "pokemanki-controls" });

		const search = controls.createEl("input", {
			cls: "pokemanki-search",
			attr: { type: "search", placeholder: "Filter by name or tag…" },
		});
		search.value = this.filter;
		search.addEventListener("input", () => {
			this.filter = search.value;
			this.render();
			// Re-focus, since render() rebuilt the input underneath us.
			const next = this.containerEl.querySelector<HTMLInputElement>(".pokemanki-search");
			next?.focus();
			next?.setSelectionRange(next.value.length, next.value.length);
		});

		const sort = controls.createEl("select", { cls: "pokemanki-sort dropdown" });
		for (const [value, label] of Object.entries(SORT_LABELS)) {
			sort.createEl("option", { value, text: label });
		}
		sort.value = this.plugin.settings.sortOrder;
		sort.addEventListener("change", () => {
			this.plugin.settings.sortOrder = sort.value as SortOrder;
			this.plugin.sounds.play("select");
			void this.plugin.saveSettings();
			this.render();
		});
	}

	private renderEmptyState(root: HTMLElement): void {
		const empty = root.createDiv({ cls: "pokemanki-empty pokemanki-empty-hero" });
		const art = empty.createDiv({ cls: "pokemanki-empty-art" });
		const url = spriteUrl("Egg");
		if (url) art.createEl("img", { attr: { src: url, alt: "A Pokémon egg" } });

		empty.createEl("h3", { text: "No Pokémon yet" });
		empty.createEl("p", {
			text:
				"Every tracked tag with spaced-repetition cards gets its own Pokémon. " +
				"Review a few cards and one will turn up.",
		});
		empty.createEl("p", {
			cls: "pokemanki-hint",
			text: this.plugin.trackedTags.length
				? `Tracking: ${this.plugin.trackedTags.map((t) => `#${t}`).join(", ")}`
				: "No tags are being tracked yet — check the Pokemanki settings.",
		});
	}

	// ------------------------------------------------------------------ grid

	private filterMons(mons: DisplayMon[]): DisplayMon[] {
		const needle = this.filter.trim().toLowerCase();
		if (!needle) return mons;
		return mons.filter((mon) =>
			[mon.displaySpecies, mon.nickname ?? "", mon.tag].some((field) =>
				field.toLowerCase().includes(needle),
			),
		);
	}

	private sortMons(mons: DisplayMon[]): DisplayMon[] {
		const sorted = [...mons];
		switch (this.plugin.settings.sortOrder) {
			case "level-asc":
				return sorted.sort((a, b) => a.level - b.level);
			case "name":
				return sorted.sort((a, b) =>
					(a.nickname ?? a.displaySpecies).localeCompare(b.nickname ?? b.displaySpecies),
				);
			case "tag":
				return sorted.sort((a, b) => a.tag.localeCompare(b.tag));
			case "cards-desc":
				return sorted.sort((a, b) => b.cardCount - a.cardCount);
			default:
				return sorted.sort((a, b) => b.level - a.level);
		}
	}

	private renderMon(grid: HTMLElement, mon: DisplayMon, index: number): void {
		const card = grid.createDiv({ cls: "pokemanki-card" });
		card.dataset.tag = mon.tag;
		card.dataset.tier = mon.tier;
		card.toggleClass("is-shiny", mon.shiny);
		card.toggleClass("is-egg", mon.isEgg);
		// Staggered entrance, capped so a large collection doesn't crawl in.
		card.style.setProperty("--enter-delay", `${Math.min(index, 24) * 35}ms`);

		const ribbon = card.createDiv({ cls: "pokemanki-tier" });
		ribbon.setText(TIER_NAMES[mon.tier] ?? mon.tier);

		if (mon.shiny) card.createDiv({ cls: "pokemanki-shiny-star", text: "✦" });

		const art = card.createDiv({ cls: "pokemanki-art" });
		const url = spriteUrl(mon.spriteName);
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
			const line = label.createSpan({ cls: "pokemanki-name-line" });
			line.createSpan({ cls: "pokemanki-species", text: name });
			line.createSpan({
				cls: "pokemanki-level",
				text: `Lv ${Math.trunc(mon.shownLevel)}`,
			});
			if (mon.prestiged) label.createSpan({ cls: "pokemanki-prestige", text: "★ Prestiged" });
			this.renderHeldItems(label, mon);
		}

		this.renderProgress(card, mon);

		const footer = card.createDiv({ cls: "pokemanki-footer" });
		footer.createSpan({ cls: "pokemanki-tag", text: `#${mon.tag}` });
		footer.createSpan({
			cls: "pokemanki-cards",
			text: `${mon.cardCount} ${mon.cardCount === 1 ? "card" : "cards"}`,
		});

		// Poke it and it answers - a chirp derived from its name, plus a hop.
		card.addEventListener("click", () => {
			this.plugin.sounds.playCry(mon.spriteName);
			if (!this.plugin.animationsEnabled) return;
			card.removeClass("is-poked");
			// Force a reflow so the animation restarts on repeated clicks.
			void card.offsetWidth;
			card.addClass("is-poked");
			window.setTimeout(() => card.removeClass("is-poked"), 600);
		});

		// Right-click is where a single Pokémon can be swapped out, so a species
		// you dislike doesn't need a command that touches the whole collection.
		card.addEventListener("contextmenu", (evt) => {
			evt.preventDefault();
			const menu = new Menu();
			menu.addItem((item) =>
				item
					.setTitle("Reroll this Pokémon")
					.setIcon("dices")
					.onClick(() => void rerollMonCommand(this.plugin, mon)),
			);
			menu.showAtMouseEvent(evt);
		});
	}

	private renderProgress(card: HTMLElement, mon: DisplayMon): void {
		// Eggs fill towards hatching at level 5; everyone else towards their
		// next whole level.
		const fraction = mon.isEgg
			? Math.min(1, mon.level / 5)
			: mon.level - Math.trunc(mon.level);
		const percent = Math.round(fraction * 100);

		const wrap = card.createDiv({ cls: "pokemanki-progress-wrap" });
		const bar = wrap.createDiv({ cls: "pokemanki-progress" });
		bar.setAttribute("role", "progressbar");
		bar.setAttribute("aria-valuenow", String(percent));
		bar.setAttribute("aria-valuemin", "0");
		bar.setAttribute("aria-valuemax", "100");
		bar.setAttribute(
			"aria-label",
			mon.isEgg ? `${percent}% to hatching` : `${percent}% to the next level`,
		);

		const fill = bar.createDiv({ cls: "pokemanki-progress-fill" });
		// Start empty and grow, so the bar animates in on every render.
		if (this.plugin.animationsEnabled) {
			fill.style.width = "0%";
			window.setTimeout(() => (fill.style.width = `${percent}%`), 40);
		} else {
			fill.style.width = `${percent}%`;
		}

		wrap.createSpan({ cls: "pokemanki-progress-text", text: `${percent}%` });
	}

	private renderHeldItems(parent: HTMLElement, mon: DisplayMon): void {
		const items: Array<["Everstone" | "Mega_Stone" | "Alolan_Passport", string]> = [];
		if (mon.everstone) items.push(["Everstone", "Everstone"]);
		if (mon.megastone) items.push(["Mega_Stone", "Mega Stone"]);
		if (mon.alolan) items.push(["Alolan_Passport", "Alolan Passport"]);
		if (!items.length) return;

		const holder = parent.createSpan({ cls: "pokemanki-items" });
		for (const [key, title] of items) {
			const url = itemIconUrl(key);
			if (url) {
				holder.createEl("img", { attr: { src: url, alt: title, title } });
			} else {
				holder.createSpan({ text: ` (${title})` });
			}
		}
	}

	/** Marks cards that changed this refresh and floats a "+N" off them. */
	private celebrate(grid: HTMLElement): void {
		const events = this.pendingEvents;
		this.pendingEvents = [];
		if (!events.length || !this.plugin.animationsEnabled) return;

		for (const event of events) {
			const card = grid.querySelector<HTMLElement>(
				`.pokemanki-card[data-tag="${CSS.escape(event.tag)}"]`,
			);
			if (!card) continue;

			card.addClass("is-celebrating");
			window.setTimeout(() => card.removeClass("is-celebrating"), 1600);

			if (event.gain > 0) {
				const chip = card.createDiv({
					cls: "pokemanki-gain",
					text: `+${event.gain}`,
				});
				window.setTimeout(() => chip.remove(), 1600);
			}
		}
	}
}
