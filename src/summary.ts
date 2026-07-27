/*
 * The end-of-session recap: what the review actually earned you.
 *
 * Shown once a Spaced Repetition session closes, before any evolutions that
 * were held back during it.
 */
import { Modal, Setting } from "obsidian";
import { spriteUrl } from "./sprites";
import type { SessionTotals } from "./types";
import type PokemankiPlugin from "./main";

class SessionSummaryModal extends Modal {
	private done: (() => void) | null = null;

	constructor(
		private plugin: PokemankiPlugin,
		private totals: SessionTotals,
	) {
		super(plugin.app);
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.addClass("pokemanki-summary");

		contentEl.createEl("h2", {
			cls: "pokemanki-summary-title",
			text: "Session complete!",
		});

		const stats = contentEl.createDiv({ cls: "pokemanki-summary-stats" });
		const stat = (value: string, label: string, cls = ""): void => {
			const el = stats.createDiv({ cls: `pokemanki-summary-stat ${cls}`.trim() });
			el.createDiv({ cls: "pokemanki-summary-stat-value", text: value });
			el.createDiv({ cls: "pokemanki-summary-stat-label", text: label });
		};

		stat(String(this.totals.cards), this.totals.cards === 1 ? "card" : "cards");
		stat(`+${this.totals.xp}`, "XP earned");
		if (this.totals.bestStreak >= 2) {
			stat(`🔥 ${this.totals.bestStreak}`, "best streak", "is-streak");
		}

		const gained = Object.entries(this.totals.levels);
		if (gained.length) {
			contentEl.createEl("h3", {
				cls: "pokemanki-summary-subtitle",
				text: gained.length === 1 ? "Your Pokémon grew" : "Your Pokémon grew",
			});

			const list = contentEl.createDiv({ cls: "pokemanki-summary-list" });
			gained
				.sort((a, b) => b[1].to - b[1].from - (a[1].to - a[1].from))
				.forEach(([tag, entry], index) => {
					const row = list.createDiv({ cls: "pokemanki-summary-row" });
					row.style.setProperty("--enter-delay", `${index * 70}ms`);

					const url = spriteUrl(this.app, this.plugin.pluginDir, entry.sprite);
					if (url) {
						row.createEl("img", { attr: { src: url, alt: entry.species } });
					}

					const text = row.createDiv({ cls: "pokemanki-summary-row-text" });
					text.createDiv({ cls: "pokemanki-summary-row-name", text: entry.species });
					text.createDiv({ cls: "pokemanki-summary-row-tag", text: `#${tag}` });

					const jump = row.createDiv({ cls: "pokemanki-summary-jump" });
					jump.createSpan({ text: `Lv ${Math.trunc(entry.from)}` });
					jump.createSpan({ cls: "pokemanki-summary-arrow", text: "→" });
					jump.createSpan({
						cls: "pokemanki-summary-to",
						text: `Lv ${Math.trunc(entry.to)}`,
					});
				});
		} else {
			contentEl.createEl("p", {
				cls: "pokemanki-summary-empty",
				text: "No level ups this time — but every review counts towards the next one.",
			});
		}

		new Setting(contentEl)
			.addButton((btn) =>
				btn
					.setButtonText("Open my Pokémon")
					.onClick(() => {
						this.close();
						void this.plugin.activateView();
					}),
			)
			.addButton((btn) =>
				btn
					.setButtonText("Done")
					.setCta()
					.onClick(() => this.close()),
			);
	}

	onClose(): void {
		this.contentEl.empty();
		this.done?.();
	}

	/** Resolves once the recap is dismissed, so cinematics can follow it. */
	waitForClose(): Promise<void> {
		return new Promise((resolve) => {
			this.done = resolve;
		});
	}
}

export async function showSessionSummary(
	plugin: PokemankiPlugin,
	totals: SessionTotals,
): Promise<void> {
	const modal = new SessionSummaryModal(plugin, totals);
	const closed = modal.waitForClose();
	modal.open();
	await closed;
}
