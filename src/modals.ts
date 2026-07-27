import { App, Modal, Setting, SuggestModal } from "obsidian";

/** Fuzzy-free picker over a fixed list, standing in for Qt's QInputDialog.getItem. */
class ListSuggestModal<T> extends SuggestModal<T> {
	private resolved = false;

	constructor(
		app: App,
		private items: T[],
		private label: (item: T) => string,
		placeholder: string,
		private done: (item: T | null) => void,
	) {
		super(app);
		this.setPlaceholder(placeholder);
	}

	getSuggestions(query: string): T[] {
		const needle = query.toLowerCase();
		return this.items.filter((item) => this.label(item).toLowerCase().includes(needle));
	}

	renderSuggestion(item: T, el: HTMLElement): void {
		el.setText(this.label(item));
	}

	onChooseSuggestion(item: T): void {
		this.resolved = true;
		this.done(item);
	}

	onClose(): void {
		// Fires after onChooseSuggestion, so only report a cancel if nothing was picked.
		window.setTimeout(() => {
			if (!this.resolved) this.done(null);
		}, 0);
	}
}

export function chooseFrom<T>(
	app: App,
	items: T[],
	label: (item: T) => string,
	placeholder: string,
): Promise<T | null> {
	if (!items.length) return Promise.resolve(null);
	return new Promise((resolve) => {
		new ListSuggestModal(app, items, label, placeholder, resolve).open();
	});
}

class TextPromptModal extends Modal {
	private value: string;
	private submitted = false;

	constructor(
		app: App,
		private title: string,
		private description: string,
		initial: string,
		private done: (value: string | null) => void,
	) {
		super(app);
		this.value = initial;
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.createEl("h3", { text: this.title });
		if (this.description) contentEl.createEl("p", { text: this.description });

		new Setting(contentEl).setName("Nickname").addText((text) =>
			text
				.setValue(this.value)
				.setPlaceholder("Leave blank to remove")
				.onChange((v) => (this.value = v))
				.inputEl.addEventListener("keydown", (evt) => {
					if (evt.key === "Enter") {
						evt.preventDefault();
						this.submit();
					}
				}),
		);

		new Setting(contentEl)
			.addButton((btn) =>
				btn
					.setButtonText("Save")
					.setCta()
					.onClick(() => this.submit()),
			)
			.addButton((btn) => btn.setButtonText("Cancel").onClick(() => this.close()));
	}

	private submit(): void {
		this.submitted = true;
		this.done(this.value.trim());
		this.close();
	}

	onClose(): void {
		if (!this.submitted) this.done(null);
	}
}

export function promptText(
	app: App,
	title: string,
	description: string,
	initial = "",
): Promise<string | null> {
	return new Promise((resolve) => {
		new TextPromptModal(app, title, description, initial, resolve).open();
	});
}

class ConfirmModal extends Modal {
	private answered = false;

	constructor(
		app: App,
		private title: string,
		private body: string[],
		private confirmLabel: string,
		private done: (ok: boolean) => void,
	) {
		super(app);
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.createEl("h3", { text: this.title });
		for (const line of this.body) contentEl.createEl("p", { text: line });

		new Setting(contentEl)
			.addButton((btn) =>
				btn
					.setButtonText(this.confirmLabel)
					.setWarning()
					.onClick(() => {
						this.answered = true;
						this.done(true);
						this.close();
					}),
			)
			.addButton((btn) => btn.setButtonText("Cancel").onClick(() => this.close()));
	}

	onClose(): void {
		if (!this.answered) this.done(false);
	}
}

export function confirm(
	app: App,
	title: string,
	body: string[],
	confirmLabel = "Confirm",
): Promise<boolean> {
	return new Promise((resolve) => {
		new ConfirmModal(app, title, body, confirmLabel, resolve).open();
	});
}

/** Starter picker for a tier-A group, mirroring the original's three-button box. */
class StarterModal extends Modal {
	private chosen: string | null = null;

	constructor(
		app: App,
		private tag: string,
		private options: string[],
		private spriteUrlFor: (species: string) => string | null,
		private done: (species: string | null) => void,
	) {
		super(app);
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.addClass("pokemanki-starter-modal");
		contentEl.createEl("h3", { text: "Choose a starter Pokémon" });
		contentEl.createEl("p", {
			text: `#${this.tag} is big enough for a starter. Pick one to raise.`,
		});

		const row = contentEl.createDiv({ cls: "pokemanki-starter-row" });
		for (const species of this.options) {
			const card = row.createDiv({ cls: "pokemanki-starter-card" });
			const url = this.spriteUrlFor(species);
			if (url) card.createEl("img", { attr: { src: url, alt: species } });
			card.createDiv({ cls: "pokemanki-starter-name", text: species });
			card.addEventListener("click", () => {
				this.chosen = species;
				this.done(species);
				this.close();
			});
		}
	}

	onClose(): void {
		if (this.chosen === null) this.done(null);
	}
}

export function chooseStarter(
	app: App,
	tag: string,
	options: string[],
	spriteUrlFor: (species: string) => string | null,
): Promise<string | null> {
	return new Promise((resolve) => {
		new StarterModal(app, tag, options, spriteUrlFor, resolve).open();
	});
}
