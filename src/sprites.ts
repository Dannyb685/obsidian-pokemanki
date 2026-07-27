import { App, normalizePath } from "obsidian";
import { SPRITE_FILES } from "./data/sprites";
import type { MonState, PokemankiSettings } from "./types";

const SPRITE_DIR = "assets/pokemon_images";

/** Stable small hash, so a Pokémon keeps the same random variant between renders. */
function hash(text: string): number {
	let h = 0;
	for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) | 0;
	return Math.abs(h);
}

export function spriteExists(base: string): boolean {
	return base in SPRITE_FILES;
}

/**
 * Finds a usable sprite for a species name. Numbered variants exist for species
 * whose sprite set is split by form (Eevee1..Eevee7, Tyrogue1..Tyrogue3), so an
 * exact miss falls back to the first variant, then to the de-numbered name.
 */
export function resolveSpriteBase(name: string): string | null {
	if (spriteExists(name)) return name;
	if (spriteExists(`${name}1`)) return `${name}1`;
	const stripped = name.replace(/\d+$/, "");
	if (stripped !== name && spriteExists(stripped)) return stripped;
	return null;
}

/**
 * Suffix for a held-item form. Upstream concatenated every applicable suffix,
 * which could name a file that doesn't exist; here the first suffix that
 * actually resolves to a sprite wins, and plain form is the fallback.
 */
export function specialSuffix(
	species: string,
	state: Pick<MonState, "everstone" | "megastone" | "alolan">,
	settings: PokemankiSettings,
	tag: string,
): string {
	const candidates: string[] = [];

	// An everstoned Pikachu wears one of Ash's caps.
	if (state.everstone && species === "Pikachu") {
		candidates.push(`_Ash${(hash(tag) % 5) + 1}`);
	}
	if (state.megastone) {
		const mega = species === "Charizard" || species === "Mewtwo"
			? `_Mega${settings.megaXOrY}`
			: "_Mega";
		candidates.push(mega);
	}
	if (state.alolan) {
		// Files are named "_Alola"; upstream tested for "_Alolan" and so never
		// matched, leaving Alolan forms unreachable.
		candidates.push("_Alola");
	}

	for (const suffix of candidates) {
		if (spriteExists(`${species}${suffix}`)) return suffix;
	}
	return "";
}

/** Vault resource URL for a sprite, or null when the asset is missing. */
export function spriteUrl(app: App, pluginDir: string, base: string): string | null {
	const resolved = resolveSpriteBase(base);
	if (!resolved) return null;
	const file = SPRITE_FILES[resolved];
	const path = normalizePath(`${pluginDir}/${SPRITE_DIR}/${file}`);
	return app.vault.adapter.getResourcePath(path);
}

export function itemIconUrl(
	app: App,
	pluginDir: string,
	item: "Everstone" | "Mega_Stone" | "Alolan_Passport",
): string | null {
	return spriteUrl(app, pluginDir, `item_${item}`);
}
