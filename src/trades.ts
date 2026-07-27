import type { SpeciesPool } from "./species";
import type { DisplayMon, SpeciesWindow, TradeOffer, TradeState } from "./types";

/**
 * Which rarity tiers another trainer will offer for a Pokémon of a given tier.
 * Straight from the original trades.py - it is not symmetric, and tier D
 * deliberately reaches up to C rather than B.
 */
const TIER_OFFERS: Record<string, string[]> = {
	F: ["F", "E"],
	E: ["F", "E", "D"],
	D: ["C", "E", "D"],
	C: ["C", "B", "D"],
	B: ["C", "B", "A"],
	A: ["B", "A"],
};

const OFFER_COUNT = 3;

export function todayIso(): string {
	const now = new Date();
	const month = `${now.getMonth() + 1}`.padStart(2, "0");
	const day = `${now.getDate()}`.padStart(2, "0");
	return `${now.getFullYear()}-${month}-${day}`;
}

function randomOf<T>(items: T[]): T {
	return items[Math.floor(Math.random() * items.length)];
}

/**
 * Builds today's trade offers. Each offer pairs one of your Pokémon (`want`,
 * from the other trainer's point of view) with a species of a neighbouring tier
 * that would plausibly be at the same level (`have`).
 */
export function generateTrades(mons: DisplayMon[], pool: SpeciesPool): TradeState {
	const eligible = mons.filter((mon) => !mon.isEgg && mon.level >= 5);
	const offers: TradeOffer[] = [];

	// Bounded, because a small species pool can leave some picks with no
	// valid counterpart at all - upstream could spin forever here.
	const maxAttempts = OFFER_COUNT * 20;
	for (let attempt = 0; offers.length < OFFER_COUNT && attempt < maxAttempts; attempt++) {
		if (!eligible.length) break;
		const mon = randomOf(eligible);
		const want = pool.windows.get(mon.species);
		if (!want) continue;

		const allowedTiers = TIER_OFFERS[want.tier] ?? [want.tier];
		const level = Math.trunc(mon.level);
		const candidates: SpeciesWindow[] = [];
		for (const window of pool.windows.values()) {
			if (!allowedTiers.includes(window.tier)) continue;
			if (window.loLevel < level && level < window.hiLevel) candidates.push(window);
		}
		if (!candidates.length) continue;

		offers.push({ tag: mon.tag, have: randomOf(candidates), want });
	}

	return { date: todayIso(), offers, accepted: [] };
}

/** True when the stored offers were generated today and still match the pool. */
export function tradesAreFresh(trades: TradeState | null): trades is TradeState {
	return Boolean(trades && trades.date === todayIso());
}
