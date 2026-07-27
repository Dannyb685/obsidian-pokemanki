/**
 * Level-up, hatch and evolution notices. Port of `alertMsgText` from the
 * original compute.py, including its message wording.
 */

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

export function levelChangeMessage(ctx: NoticeContext): string | null {
	const { storedSpecies, displaySpecies, nickname, prestiged } = ctx;
	const level = Math.trunc(ctx.level);
	let previousLevel = Math.trunc(ctx.previousLevel);

	if (!ctx.alreadyAssigned) {
		if (displaySpecies === "Egg") return "You found an egg!";
		return `You caught a ${displaySpecies} (Level ${level})`;
	}

	let message: string | null = null;

	if (displaySpecies === "Egg") {
		const subject = nickname ?? "Your egg";
		if (level === 2 && previousLevel < 2) {
			message = nickname
				? `${subject} needs more time to hatch.`
				: "Your egg needs more time to hatch.";
		} else if (level === 3 && previousLevel < 3) {
			message = nickname
				? `${subject} moves occasionally. It should hatch soon.`
				: "Your egg moves occasionally. It should hatch soon.";
		} else if (level === 4 && previousLevel < 4) {
			message = nickname
				? `${subject} is making sounds! It's about to hatch!`
				: "Your egg is making sounds! It's about to hatch!";
		}
		return message;
	}

	if (previousLevel < 5) {
		message = nickname
			? `${nickname} has hatched! It's a ${storedSpecies}!`
			: `Your egg has hatched! It's a ${storedSpecies}!`;
		// Upstream suppresses the level-up line on the hatch tick.
		previousLevel = level;
	}

	const gain = level - previousLevel;

	if (displaySpecies !== storedSpecies && previousLevel < level) {
		return nickname
			? `${nickname} has evolved into a ${displaySpecies} (Level ${level})! (+${gain})`
			: `Your ${storedSpecies} has evolved into a ${displaySpecies} (Level ${level})! (+${gain})`;
	}

	if (previousLevel < level) {
		const name = nickname ?? displaySpecies;
		if (prestiged) return `${name} is now level ${level - 50}! (+${gain})`;
		return `Your ${name} is now level ${level}! (+${gain})`;
	}

	return message;
}

export function eggHatchHint(level: number, name: string): string {
	if (level < 2) return `${name} (needs a lot more time to hatch)`;
	if (level < 3) return `${name} (will take some time to hatch)`;
	if (level < 4) return `${name} (moves around inside sometimes)`;
	return `${name} (making sounds inside)`;
}
