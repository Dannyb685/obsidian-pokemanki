/*
 * A tiny chiptune synthesiser.
 *
 * Every sound is generated with the Web Audio API rather than shipped as a
 * file: no audio assets to bundle, nothing extra borrowed from Nintendo, and it
 * works offline. Sounds are short square/triangle blips with a plucky envelope,
 * which is what gives them their 8-bit character.
 */

export type SoundName =
	| "select"
	| "open"
	| "caught"
	| "levelUp"
	| "evolveCharge"
	| "evolveFanfare"
	| "eggWiggle"
	| "hatch"
	| "trade"
	| "shiny"
	| "denied"
	| "answerAgain"
	| "answerHard"
	| "answerGood"
	| "answerEasy"
	| "sessionComplete";

type Wave = OscillatorType | "noise";

interface Tone {
	/** Scientific pitch ("C4", "F#5") or a raw frequency in Hz. */
	note: string | number;
	/** Seconds from the start of the sound. */
	at: number;
	dur: number;
	wave?: Wave;
	gain?: number;
	/** Glide to this pitch over the tone's duration. */
	slideTo?: string | number;
	/** Cents of detune, layered as a second oscillator for a fuller sound. */
	detune?: number;
}

const SEMITONES: Record<string, number> = {
	C: 0,
	"C#": 1,
	D: 2,
	"D#": 3,
	E: 4,
	F: 5,
	"F#": 6,
	G: 7,
	"G#": 8,
	A: 9,
	"A#": 10,
	B: 11,
};

/** "A4" -> 440. Numbers pass straight through. */
export function toFrequency(note: string | number): number {
	if (typeof note === "number") return note;
	const match = /^([A-G]#?)(-?\d)$/.exec(note);
	if (!match) return 440;
	const midi = SEMITONES[match[1]] + (Number(match[2]) + 1) * 12;
	return 440 * Math.pow(2, (midi - 69) / 12);
}

const BLIP: Tone[] = [{ note: "E5", at: 0, dur: 0.07, wave: "square", gain: 0.35 }];

/**
 * A rising major arpeggio is the classic "something good happened" shape; the
 * evolution charge is a long dissonant climb that resolves into the fanfare.
 */
const SOUNDS: Record<SoundName, Tone[]> = {
	select: BLIP,

	open: [
		{ note: "C4", at: 0, dur: 0.06, wave: "triangle", gain: 0.3 },
		{ note: "G4", at: 0.05, dur: 0.08, wave: "triangle", gain: 0.3 },
	],

	// Sparkly ascending run, then a held major third.
	caught: [
		{ note: "C5", at: 0, dur: 0.08, wave: "square", gain: 0.3 },
		{ note: "E5", at: 0.08, dur: 0.08, wave: "square", gain: 0.3 },
		{ note: "G5", at: 0.16, dur: 0.08, wave: "square", gain: 0.3 },
		{ note: "C6", at: 0.24, dur: 0.28, wave: "square", gain: 0.34, detune: 8 },
		{ note: "E6", at: 0.24, dur: 0.28, wave: "triangle", gain: 0.2 },
	],

	levelUp: [
		{ note: "G4", at: 0, dur: 0.07, wave: "square", gain: 0.3 },
		{ note: "C5", at: 0.07, dur: 0.07, wave: "square", gain: 0.3 },
		{ note: "E5", at: 0.14, dur: 0.2, wave: "square", gain: 0.32, detune: 7 },
	],

	// Accelerating tremolo climbing a whole tone - tension for the flashes.
	evolveCharge: [
		{ note: "C4", at: 0, dur: 0.5, wave: "square", gain: 0.16, slideTo: "G4" },
		{ note: "C3", at: 0, dur: 1.4, wave: "triangle", gain: 0.14, slideTo: "B3" },
		{ note: "G4", at: 0.5, dur: 0.45, wave: "square", gain: 0.17, slideTo: "D5" },
		{ note: "D5", at: 0.95, dur: 0.45, wave: "square", gain: 0.18, slideTo: "A5" },
	],

	evolveFanfare: [
		{ note: 180, at: 0, dur: 0.35, wave: "noise", gain: 0.28 },
		{ note: "C5", at: 0.05, dur: 0.1, wave: "square", gain: 0.32 },
		{ note: "E5", at: 0.15, dur: 0.1, wave: "square", gain: 0.32 },
		{ note: "G5", at: 0.25, dur: 0.1, wave: "square", gain: 0.32 },
		{ note: "C6", at: 0.35, dur: 0.5, wave: "square", gain: 0.36, detune: 9 },
		{ note: "G5", at: 0.35, dur: 0.5, wave: "triangle", gain: 0.24 },
		{ note: "E5", at: 0.35, dur: 0.5, wave: "triangle", gain: 0.2 },
	],

	// Muffled thud - noise through a short envelope, no pitch.
	eggWiggle: [{ note: 90, at: 0, dur: 0.12, wave: "noise", gain: 0.3 }],

	hatch: [
		{ note: 220, at: 0, dur: 0.08, wave: "noise", gain: 0.34 },
		{ note: 260, at: 0.12, dur: 0.1, wave: "noise", gain: 0.36 },
		{ note: "E5", at: 0.3, dur: 0.09, wave: "square", gain: 0.3 },
		{ note: "A5", at: 0.39, dur: 0.09, wave: "square", gain: 0.3 },
		{ note: "C6", at: 0.48, dur: 0.36, wave: "square", gain: 0.34, detune: 8 },
	],

	trade: [
		{ note: "E5", at: 0, dur: 0.12, wave: "triangle", gain: 0.3, slideTo: "B5" },
		{ note: "B4", at: 0.14, dur: 0.12, wave: "triangle", gain: 0.3, slideTo: "E5" },
		{ note: "E5", at: 0.3, dur: 0.26, wave: "square", gain: 0.28, detune: 6 },
	],

	// Twinkle: high, quick, slightly detuned.
	shiny: [
		{ note: "B6", at: 0, dur: 0.06, wave: "triangle", gain: 0.22 },
		{ note: "E7", at: 0.06, dur: 0.06, wave: "triangle", gain: 0.22 },
		{ note: "B7", at: 0.12, dur: 0.22, wave: "triangle", gain: 0.2, detune: 12 },
	],

	denied: [{ note: "E4", at: 0, dur: 0.16, wave: "square", gain: 0.26, slideTo: "A3" }],

	/*
	 * Answer feedback. These fire on every card, so they're deliberately short
	 * and quiet - a texture rather than a fanfare. They rise with the grade:
	 * "Again" falls, "Hard" sits flat, "Good" lifts a fourth, "Easy" a sixth.
	 */
	answerAgain: [{ note: "D4", at: 0, dur: 0.13, wave: "triangle", gain: 0.16, slideTo: "A3" }],

	answerHard: [{ note: "A4", at: 0, dur: 0.09, wave: "triangle", gain: 0.15 }],

	answerGood: [
		{ note: "A4", at: 0, dur: 0.05, wave: "square", gain: 0.15 },
		{ note: "D5", at: 0.05, dur: 0.1, wave: "square", gain: 0.16 },
	],

	answerEasy: [
		{ note: "A4", at: 0, dur: 0.045, wave: "square", gain: 0.15 },
		{ note: "D5", at: 0.045, dur: 0.045, wave: "square", gain: 0.16 },
		{ note: "F#5", at: 0.09, dur: 0.13, wave: "square", gain: 0.17, detune: 6 },
	],

	sessionComplete: [
		{ note: "D5", at: 0, dur: 0.11, wave: "square", gain: 0.28 },
		{ note: "F#5", at: 0.11, dur: 0.11, wave: "square", gain: 0.28 },
		{ note: "A5", at: 0.22, dur: 0.11, wave: "square", gain: 0.28 },
		{ note: "D6", at: 0.33, dur: 0.44, wave: "square", gain: 0.32, detune: 8 },
		{ note: "A5", at: 0.33, dur: 0.44, wave: "triangle", gain: 0.2 },
	],
};

export const GRADE_SOUNDS: Record<string, SoundName> = {
	again: "answerAgain",
	hard: "answerHard",
	good: "answerGood",
	easy: "answerEasy",
};

const NOISE_SECONDS = 1;

export class SoundBoard {
	private ctx: AudioContext | null = null;
	private master: GainNode | null = null;
	private noise: AudioBuffer | null = null;

	constructor(
		private isEnabled: () => boolean,
		private getVolume: () => number,
	) {}

	/** Created lazily so a muted user never spins up an audio context. */
	private ensureContext(): AudioContext | null {
		if (this.ctx) return this.ctx;
		const Ctor =
			window.AudioContext ??
			(window as unknown as { webkitAudioContext?: typeof AudioContext })
				.webkitAudioContext;
		if (!Ctor) return null;

		try {
			this.ctx = new Ctor();
			this.master = this.ctx.createGain();
			this.master.connect(this.ctx.destination);
			return this.ctx;
		} catch (error) {
			console.error("Pokemanki: could not start audio", error);
			return null;
		}
	}

	private noiseBuffer(ctx: AudioContext): AudioBuffer {
		if (this.noise) return this.noise;
		const length = Math.floor(ctx.sampleRate * NOISE_SECONDS);
		const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
		const data = buffer.getChannelData(0);
		for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
		this.noise = buffer;
		return buffer;
	}

	play(name: SoundName): void {
		this.playTones(SOUNDS[name]);
	}

	/**
	 * The streak chime, climbing a pentatonic scale as the run gets longer so a
	 * long streak audibly builds. Caps out rather than becoming a dog whistle.
	 */
	playStreak(streak: number): void {
		const scale = [0, 3, 5, 7, 10, 12, 15, 17, 19, 22, 24];
		const step = scale[Math.min(streak - 1, scale.length - 1)];
		const base = 523.25; // C5
		const root = base * Math.pow(2, step / 12);

		this.playTones([
			{ note: root, at: 0, dur: 0.07, wave: "square", gain: 0.2 },
			{ note: root * 1.5, at: 0.07, dur: 0.16, wave: "square", gain: 0.22, detune: 7 },
		]);
	}

	/**
	 * A short chirp whose pitch is derived from the species name, so every
	 * Pokémon answers with its own little voice when you poke it.
	 */
	playCry(species: string): void {
		let hash = 0;
		for (let i = 0; i < species.length; i++) hash = (hash * 31 + species.charCodeAt(i)) | 0;
		hash = Math.abs(hash);

		// Two notes from a pentatonic scale, so any pair sounds intentional.
		const scale = [0, 2, 4, 7, 9, 12, 14, 16];
		const base = 300 + (hash % 260);
		const first = scale[hash % scale.length];
		const second = scale[(hash >> 3) % scale.length];
		const wave: Wave = hash % 3 === 0 ? "triangle" : "square";

		this.playTones([
			{
				note: base * Math.pow(2, first / 12),
				at: 0,
				dur: 0.1,
				wave,
				gain: 0.26,
				slideTo: base * Math.pow(2, (first + 2) / 12),
			},
			{
				note: base * Math.pow(2, second / 12),
				at: 0.1,
				dur: 0.16,
				wave,
				gain: 0.24,
				slideTo: base * Math.pow(2, (second - 3) / 12),
			},
		]);
	}

	private playTones(tones: Tone[]): void {
		if (!this.isEnabled()) return;
		const ctx = this.ensureContext();
		if (!ctx || !this.master) return;

		// Browsers suspend contexts created outside a gesture; nudge it awake.
		if (ctx.state === "suspended") void ctx.resume();

		this.master.gain.setValueAtTime(clamp(this.getVolume(), 0, 1), ctx.currentTime);
		const start = ctx.currentTime + 0.02;

		for (const tone of tones) {
			this.scheduleTone(ctx, tone, start);
			if (tone.detune) {
				this.scheduleTone(ctx, { ...tone, detune: undefined }, start, tone.detune);
			}
		}
	}

	private scheduleTone(ctx: AudioContext, tone: Tone, start: number, detune = 0): void {
		if (!this.master) return;

		const at = start + tone.at;
		const end = at + tone.dur;
		const peak = tone.gain ?? 0.3;

		const envelope = ctx.createGain();
		envelope.connect(this.master);
		// Fast attack, exponential decay: a plucked, chiptune-ish shape.
		envelope.gain.setValueAtTime(0.0001, at);
		envelope.gain.linearRampToValueAtTime(peak, at + 0.006);
		envelope.gain.exponentialRampToValueAtTime(0.0001, end);

		if (tone.wave === "noise") {
			const source = ctx.createBufferSource();
			source.buffer = this.noiseBuffer(ctx);
			// Band-pass turns white noise into a "crack" rather than a hiss.
			const filter = ctx.createBiquadFilter();
			filter.type = "bandpass";
			filter.frequency.setValueAtTime(toFrequency(tone.note), at);
			filter.Q.setValueAtTime(1.2, at);
			source.connect(filter).connect(envelope);
			source.start(at);
			source.stop(end);
			return;
		}

		const osc = ctx.createOscillator();
		osc.type = tone.wave ?? "square";
		osc.detune.setValueAtTime(detune, at);
		osc.frequency.setValueAtTime(toFrequency(tone.note), at);
		if (tone.slideTo !== undefined) {
			osc.frequency.exponentialRampToValueAtTime(
				Math.max(1, toFrequency(tone.slideTo)),
				end,
			);
		}
		osc.connect(envelope);
		osc.start(at);
		osc.stop(end);
	}

	dispose(): void {
		void this.ctx?.close();
		this.ctx = null;
		this.master = null;
		this.noise = null;
	}
}

function clamp(value: number, min: number, max: number): number {
	return Math.min(max, Math.max(min, value));
}
