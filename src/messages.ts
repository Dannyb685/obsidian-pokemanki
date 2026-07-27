/**
 * Decides what just happened to a Pokémon and how to word it. Port of
 * `alertMsgText` from the original compute.py, split into a classifier (so the
 * UI knows which animation to play) and a formatter (so the wording stays
 * exactly as it was in Anki).
 */
import type { PokemonEventKind } from "./types";

export interface NoticeContext {
	/** Species stored before this computation, i.e. what the egg will hatch into. */
	storedSpecies: string;
	/** Current form after evolution and egg rules. */
	displaySpecies: string;
	nickname?: string;
	level: number;
	previousLevel: number;
	prestiged: boolean;
	/** False the first time a tag gets a Pokémon. */
	alreadyAssigned: boolean;
}

export interface Change {
	kind: PokemonEventKind;
	/** Levels gained, after the hatch tick is accounted for. */
	gain: number;
}

/** Returns null when nothing changed that's worth mentioning. */
export function classifyChange(ctx: NoticeContext): Change | null {
	const level = Math.trunc(ctx.level);
	let previousLevel = Math.trunc(ctx.previousLevel);

	if (!ctx.alreadyAssigned) {
		return ctx.displaySpecies === "Egg"
			? { kind: "egg-found", gain: 0 }
			: { kind: "caught", gain: 0 };
	}

	if (ctx.displaySpecies === "Egg") {
		// Only the three "getting closer" beats are announced.
		const crossed =
			(level === 2 && previousLevel < 2) ||
			(level === 3 && previousLevel < 3) ||
			(level === 4 && previousLevel < 4);
		return crossed ? { kind: "egg-progress", gain: level - previousLevel } : null;
	}

	if (previousLevel < 5) {
		// Upstream suppresses the level-up line on the hatch tick.
		return { kind: "hatched", gain: 0 };
	}

	if (ctx.displaySpecies !== ctx.storedSpecies && previousLevel < level) {
		return { kind: "evolved", gain: level - previousLevel };
	}

	if (previousLevel < level) {
		return { kind: "level-up", gain: level - previousLevel };
	}

	return null;
}

export function describeChange(ctx: NoticeContext, change: Change): string {
	const { storedSpecies, displaySpecies, nickname, prestiged } = ctx;
	const level = Math.trunc(ctx.level);

	switch (change.kind) {
		case "caught":
			return `You caught a ${displaySpecies} (Level ${level})`;

		case "egg-found":
			return "You found an egg!";

		case "egg-progress":
			if (level === 2) {
				return nickname
					? `${nickname} needs more time to hatch.`
					: "Your egg needs more time to hatch.";
			}
			if (level === 3) {
				return nickname
					? `${nickname} moves occasionally. It should hatch soon.`
					: "Your egg moves occasionally. It should hatch soon.";
			}
			return nickname
				? `${nickname} is making sounds! It's about to hatch!`
				: "Your egg is making sounds! It's about to hatch!";

		case "hatched":
			return nickname
				? `${nickname} has hatched! It's a ${storedSpecies}!`
				: `Your egg has hatched! It's a ${storedSpecies}!`;

		case "evolved":
			return nickname
				? `${nickname} has evolved into a ${displaySpecies} (Level ${level})! (+${change.gain})`
				: `Your ${storedSpecies} has evolved into a ${displaySpecies} (Level ${level})! (+${change.gain})`;

		case "level-up": {
			const name = nickname ?? displaySpecies;
			return prestiged
				? `${name} is now level ${level - 50}! (+${change.gain})`
				: `Your ${name} is now level ${level}! (+${change.gain})`;
		}
	}
}

/** Convenience wrapper: classify and word a change in one step. */
export function levelChangeMessage(ctx: NoticeContext): string | null {
	const change = classifyChange(ctx);
	return change ? describeChange(ctx, change) : null;
}

export function eggHatchHint(level: number, name: string): string {
	if (level < 2) return `${name} (needs a lot more time to hatch)`;
	if (level < 3) return `${name} (will take some time to hatch)`;
	if (level < 4) return `${name} (moves around inside sometimes)`;
	return `${name} (making sounds inside)`;
}
