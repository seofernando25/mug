import { frequencyToMidi, midiToFrequency } from '../audio-input/mpm';

/** In-tune window for standard and precision modes, in cents. */
export const TUNER_IN_TUNE_CENTS = { standard: 5, precision: 2.5 } as const;
/** Time a string must stay in tune before it locks, in milliseconds. */
export const TUNER_LOCK_HOLD_MS = 600;
/** Minimum MPM clarity before a pitch frame is trusted. */
export const TUNER_MIN_CLARITY = 0.72;
/** Largest distance from a string's open pitch that still auto-selects it. */
export const TUNER_AUTO_SELECT_CENTS = 240;

export interface NearestString {
	index: number;
	/** Signed cents between the detected pitch and this string's open pitch. */
	centsFromString: number;
}

/** Returns the open string closest to `freqHz`, measured in cents. */
export function findNearestString(
	freqHz: number,
	openMidis: readonly number[],
	referencePitchHz = 440
): NearestString {
	let best: NearestString = { index: 0, centsFromString: Infinity };
	for (let i = 0; i < openMidis.length; i++) {
		const cents = 1200 * Math.log2(freqHz / midiToFrequency(openMidis[i], referencePitchHz));
		if (Math.abs(cents) < Math.abs(best.centsFromString)) {
			best = { index: i, centsFromString: cents };
		}
	}
	return best;
}

/** Signed cents between a detected pitch and a target MIDI note. */
export function centsToTarget(freqHz: number, targetMidi: number, referencePitchHz = 440): number {
	return (frequencyToMidi(freqHz, referencePitchHz) - targetMidi) * 100;
}

/** Maps signed cents to a needle angle. Flat is negative, sharp is positive, clamped to ±maxDeg. */
export function centsToNeedleDeg(cents: number, rangeCents: number, maxDeg = 70): number {
	const normalized = Math.max(-1, Math.min(1, cents / rangeCents));
	return normalized * maxDeg;
}

export function isInTune(cents: number, precisionMode: boolean): boolean {
	const limit = precisionMode ? TUNER_IN_TUNE_CENTS.precision : TUNER_IN_TUNE_CENTS.standard;
	return Math.abs(cents) <= limit;
}

/**
 * Tracks how long a string has stayed in tune. `update` returns true on the
 * frame the hold time is reached, then resets so the next string starts fresh.
 * Includes a short grace window so a single noisy pitch frame doesn't reset progress.
 */
export class TuningLockTracker {
	private holdStartMs: number | null = null;
	private lastInTuneMs: number | null = null;

	constructor(
		private readonly holdMs = TUNER_LOCK_HOLD_MS,
		private readonly graceMs = 75
	) {}

	update(inTune: boolean, nowMs: number): boolean {
		if (!inTune) {
			if (this.lastInTuneMs !== null && nowMs - this.lastInTuneMs <= this.graceMs) {
				return false;
			}
			this.holdStartMs = null;
			this.lastInTuneMs = null;
			return false;
		}
		this.lastInTuneMs = nowMs;
		if (this.holdStartMs === null) {
			this.holdStartMs = nowMs;
			return false;
		}
		if (nowMs - this.holdStartMs >= this.holdMs) {
			this.holdStartMs = null;
			this.lastInTuneMs = null;
			return true;
		}
		return false;
	}

	/** Current lock progress in [0, 1] for UI hold-ring feedback. */
	getProgress(nowMs: number): number {
		if (this.holdStartMs === null) return 0;
		return Math.max(0, Math.min(1, (nowMs - this.holdStartMs) / this.holdMs));
	}

	reset(): void {
		this.holdStartMs = null;
		this.lastInTuneMs = null;
	}
}

/**
 * Stabilizes raw pitch readings with a rolling median filter (kills single-frame
 * octave/transient spikes) followed by adaptive EMA smoothing (snappy when turning
 * the peg, rock-steady when close to target).
 */
export class PitchSmoother {
	private readonly ring: number[] = [];
	private smoothedHz = 0;

	constructor(private readonly windowSize = 5) {}

	push(freqHz: number): number {
		if (!Number.isFinite(freqHz) || freqHz <= 0) {
			this.reset();
			return 0;
		}
		this.ring.push(freqHz);
		if (this.ring.length > this.windowSize) this.ring.shift();

		const sorted = [...this.ring].sort((a, b) => a - b);
		const median = sorted[Math.floor(sorted.length / 2)];

		if (this.smoothedHz <= 0) {
			this.smoothedHz = median;
			return median;
		}

		// Large pitch jump (e.g., new string plucked) snaps immediately
		const centsDelta = Math.abs(1200 * Math.log2(median / this.smoothedHz));
		if (centsDelta > 80) {
			this.smoothedHz = median;
			return median;
		}

		// Adaptive EMA: faster when far from previous, smoother when fine-tuning
		const alpha = centsDelta > 15 ? 0.45 : 0.24;
		this.smoothedHz = this.smoothedHz + alpha * (median - this.smoothedHz);
		return this.smoothedHz;
	}

	reset(): void {
		this.ring.length = 0;
		this.smoothedHz = 0;
	}
}

/**
 * Rocksmith-style auto-string selector: requires consecutive stable frames near
 * another unlocked string before switching focus, and enforces a brief cooldown
 * right after a string locks so its decaying ring doesn't pull focus back.
 */
export class AutoStringSelector {
	private candidateIdx = -1;
	private candidateStreak = 0;
	private cooldownUntilMs = 0;

	constructor(
		private readonly requiredStreak = 4,
		private readonly autoSelectCents = TUNER_AUTO_SELECT_CENTS
	) {}

	triggerCooldown(nowMs: number, durationMs = 450): void {
		this.cooldownUntilMs = nowMs + durationMs;
		this.candidateIdx = -1;
		this.candidateStreak = 0;
	}

	/**
	 * Returns the string index to focus, or `currentIndex` if no switch should happen.
	 */
	evaluate(
		freqHz: number,
		openMidis: readonly number[],
		locked: readonly boolean[],
		currentIndex: number,
		nowMs: number,
		referencePitchHz = 440
	): number {
		if (nowMs < this.cooldownUntilMs || freqHz <= 0) {
			this.candidateIdx = -1;
			this.candidateStreak = 0;
			return currentIndex;
		}

		const nearest = findNearestString(freqHz, openMidis, referencePitchHz);
		if (Math.abs(nearest.centsFromString) > this.autoSelectCents) {
			this.candidateIdx = -1;
			this.candidateStreak = 0;
			return currentIndex;
		}

		// Stay on the current string if it's already the nearest match
		if (nearest.index === currentIndex) {
			this.candidateIdx = -1;
			this.candidateStreak = 0;
			return currentIndex;
		}

		// Prefer not to jump back onto an already-locked string when untuned strings remain
		const hasUnlocked = locked.some((l) => !l);
		if (hasUnlocked && locked[nearest.index]) {
			return currentIndex;
		}

		if (nearest.index === this.candidateIdx) {
			this.candidateStreak++;
		} else {
			this.candidateIdx = nearest.index;
			this.candidateStreak = 1;
		}

		if (this.candidateStreak >= this.requiredStreak) {
			this.candidateIdx = -1;
			this.candidateStreak = 0;
			return nearest.index;
		}

		return currentIndex;
	}

	reset(): void {
		this.candidateIdx = -1;
		this.candidateStreak = 0;
		this.cooldownUntilMs = 0;
	}
}
