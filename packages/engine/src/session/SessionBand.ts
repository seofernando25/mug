import { midiToFrequency } from '../audio-input/mpm';

export const NOTE_NAMES_SHARP = [
	'C',
	'C#',
	'D',
	'D#',
	'E',
	'F',
	'F#',
	'G',
	'G#',
	'A',
	'A#',
	'B'
] as const;

export type ScaleId =
	| 'minor_pentatonic'
	| 'major'
	| 'natural_minor'
	| 'dorian'
	| 'blues'
	| 'mixolydian'
	| 'harmonic_minor';

export interface ScaleDefinition {
	id: ScaleId;
	name: string;
	intervals: number[];
	/** Diatonic chord root intervals (relative to scale root) for 4-bar backing progression */
	progressionRoots: number[];
	/** Whether each chord in the progression is minor */
	progressionMinor: boolean[];
}

export const SCALE_DEFINITIONS: Record<ScaleId, ScaleDefinition> = {
	minor_pentatonic: {
		id: 'minor_pentatonic',
		name: 'Minor Pentatonic',
		intervals: [0, 3, 5, 7, 10],
		progressionRoots: [0, 5, 7, 10],
		progressionMinor: [true, true, true, false]
	},
	major: {
		id: 'major',
		name: 'Major (Ionian)',
		intervals: [0, 2, 4, 5, 7, 9, 11],
		progressionRoots: [0, 7, 9, 5],
		progressionMinor: [false, false, true, false]
	},
	natural_minor: {
		id: 'natural_minor',
		name: 'Natural Minor (Aeolian)',
		intervals: [0, 2, 3, 5, 7, 8, 10],
		progressionRoots: [0, 8, 3, 10],
		progressionMinor: [true, false, false, false]
	},
	dorian: {
		id: 'dorian',
		name: 'Dorian',
		intervals: [0, 2, 3, 5, 7, 9, 10],
		progressionRoots: [0, 5, 0, 10],
		progressionMinor: [true, false, true, false]
	},
	blues: {
		id: 'blues',
		name: 'Blues',
		intervals: [0, 3, 5, 6, 7, 10],
		progressionRoots: [0, 5, 0, 7],
		progressionMinor: [true, true, true, false]
	},
	mixolydian: {
		id: 'mixolydian',
		name: 'Mixolydian',
		intervals: [0, 2, 4, 5, 7, 9, 10],
		progressionRoots: [0, 10, 5, 0],
		progressionMinor: [false, false, false, false]
	},
	harmonic_minor: {
		id: 'harmonic_minor',
		name: 'Harmonic Minor',
		intervals: [0, 2, 3, 5, 7, 8, 11],
		progressionRoots: [0, 5, 7, 0],
		progressionMinor: [true, true, false, true]
	}
};

export interface GuitarTuningPreset {
	id: string;
	name: string;
	category: 'Standard' | 'Drop' | 'Open' | 'Alternate';
	/** Low-to-high open string MIDI numbers (6 strings) */
	midis: [number, number, number, number, number, number];
}

export const GUITAR_TUNINGS: GuitarTuningPreset[] = [
	{ id: 'e_standard', name: 'E Standard', category: 'Standard', midis: [40, 45, 50, 55, 59, 64] },
	{ id: 'drop_d', name: 'Drop D', category: 'Drop', midis: [38, 45, 50, 55, 59, 64] },
	{ id: 'eb_standard', name: 'Eb Standard', category: 'Standard', midis: [39, 44, 49, 54, 58, 63] },
	{ id: 'drop_db', name: 'Drop C# / Db', category: 'Drop', midis: [37, 44, 49, 54, 58, 63] },
	{ id: 'd_standard', name: 'D Standard', category: 'Standard', midis: [38, 43, 48, 53, 57, 62] },
	{ id: 'drop_c', name: 'Drop C', category: 'Drop', midis: [36, 43, 48, 53, 57, 62] },
	{ id: 'c_sharp_standard', name: 'C# Standard', category: 'Standard', midis: [37, 42, 47, 52, 56, 61] },
	{ id: 'drop_b', name: 'Drop B', category: 'Drop', midis: [35, 42, 47, 52, 56, 61] },
	{ id: 'c_standard', name: 'C Standard', category: 'Standard', midis: [36, 41, 46, 51, 55, 60] },
	{ id: 'drop_a_sharp', name: 'Drop A#', category: 'Drop', midis: [34, 41, 46, 51, 55, 60] },
	{ id: 'b_standard', name: 'B Standard (Baritone)', category: 'Standard', midis: [35, 40, 45, 50, 54, 59] },
	{ id: 'drop_a', name: 'Drop A', category: 'Drop', midis: [33, 40, 45, 50, 54, 59] },
	{ id: 'dadgad', name: 'DADGAD', category: 'Alternate', midis: [38, 45, 50, 55, 57, 62] },
	{ id: 'open_d', name: 'Open D', category: 'Open', midis: [38, 45, 50, 54, 57, 62] },
	{ id: 'open_g', name: 'Open G', category: 'Open', midis: [38, 43, 50, 55, 59, 62] },
	{ id: 'open_e', name: 'Open E', category: 'Open', midis: [40, 47, 52, 56, 59, 64] },
	{ id: 'open_a', name: 'Open A', category: 'Open', midis: [40, 45, 52, 57, 61, 64] },
	{ id: 'open_c', name: 'Open C', category: 'Open', midis: [36, 43, 48, 55, 60, 64] },
	{ id: 'all_fourths', name: 'All Fourths (E A D G C F)', category: 'Alternate', midis: [40, 45, 50, 55, 60, 65] },
	{ id: 'double_drop_d', name: 'Double Drop D', category: 'Drop', midis: [38, 45, 50, 55, 59, 62] }
];

export function getScalePitchClasses(rootPitchClass: number, scaleId: ScaleId): number[] {
	const root = ((rootPitchClass % 12) + 12) % 12;
	return SCALE_DEFINITIONS[scaleId].intervals.map((i) => (root + i) % 12);
}

export function getScaleNoteNames(rootPitchClass: number, scaleId: ScaleId): string[] {
	return getScalePitchClasses(rootPitchClass, scaleId).map((pc) => NOTE_NAMES_SHARP[pc]);
}

export function isMidiInScale(midi: number, rootPitchClass: number, scaleId: ScaleId): boolean {
	const pc = ((Math.round(midi) % 12) + 12) % 12;
	return getScalePitchClasses(rootPitchClass, scaleId).includes(pc);
}

export type HarmonicRole = 'chord_root' | 'chord_tone' | 'scale_color' | 'tension' | 'outside';

export interface ActiveChordInfo {
	rootPc: number;
	isMinor: boolean;
	label: string;
	chordTones: number[];
}

/** Returns the active chord for the given bar index in the scale's 4-bar backing progression. */
export function getActiveChordInfo(
	rootPitchClass: number,
	scaleId: ScaleId,
	barIndex: number
): ActiveChordInfo {
	const root = ((rootPitchClass % 12) + 12) % 12;
	const scale = SCALE_DEFINITIONS[scaleId];
	const idx = ((barIndex % scale.progressionRoots.length) + scale.progressionRoots.length) % scale.progressionRoots.length;
	const chordRootPc = (root + scale.progressionRoots[idx]) % 12;
	const isMinor = scale.progressionMinor[idx];
	const third = (chordRootPc + (isMinor ? 3 : 4)) % 12;
	const fifth = (chordRootPc + 7) % 12;
	const seventh = (chordRootPc + (isMinor ? 10 : 11)) % 12;
	const label = `${NOTE_NAMES_SHARP[chordRootPc]}${isMinor ? 'm7' : 'maj7'}`;
	return {
		rootPc: chordRootPc,
		isMinor,
		label,
		chordTones: [chordRootPc, third, fifth, seventh]
	};
}

/**
 * Classifies a pitch class for Rocksmith-style consonance & dissonance guidance
 * against the currently sounding backing chord and key scale.
 */
export function classifyHarmonicRole(
	pitchClass: number,
	keyRootPc: number,
	scaleId: ScaleId,
	chord: ActiveChordInfo
): { role: HarmonicRole; intervalLabel: string } {
	const pc = ((pitchClass % 12) + 12) % 12;
	const relChord = (pc - chord.rootPc + 12) % 12;
	const relKey = (pc - (((keyRootPc % 12) + 12) % 12) + 12) % 12;
	const scaleSet = new Set(getScalePitchClasses(keyRootPc, scaleId));

	const INTERVAL_NAMES = [
		'ROOT',
		'b2 TENSION',
		'9TH COLOR',
		'm3 SWEET',
		'M3 SWEET',
		'4TH SUSP',
		'b5 BLUE NOTE',
		'5TH POWER',
		'b6 TENSION',
		'6TH COLOR',
		'b7 GROOVE',
		'M7 LEADING'
	] as const;

	if (relChord === 0) return { role: 'chord_root', intervalLabel: 'CHORD ROOT' };
	if (relChord === 7) return { role: 'chord_tone', intervalLabel: 'PERFECT 5TH' };
	if (chord.isMinor && relChord === 3) return { role: 'chord_tone', intervalLabel: 'MINOR 3RD' };
	if (!chord.isMinor && relChord === 4) return { role: 'chord_tone', intervalLabel: 'MAJOR 3RD' };
	if (chord.isMinor && relChord === 10) return { role: 'chord_tone', intervalLabel: 'MINOR 7TH' };
	if (!chord.isMinor && relChord === 11) return { role: 'chord_tone', intervalLabel: 'MAJOR 7TH' };

	// Blue note (b5 of key) or semitone approach tension
	if (relKey === 6) return { role: 'tension', intervalLabel: 'BLUE NOTE (TENSION)' };
	if (scaleSet.has(pc)) return { role: 'scale_color', intervalLabel: INTERVAL_NAMES[relChord] };

	// Chromatic half-step below chord root or 3rd/5th = expressive dissonance / approach tone
	if (relChord === 11 || relChord === 6 || relChord === 1) {
		return { role: 'tension', intervalLabel: `${INTERVAL_NAMES[relChord]} (DISSONANT)` };
	}

	return { role: 'outside', intervalLabel: 'OUTSIDE (DISSONANT)' };
}

export interface EstimatedHandPosition {
	/** Lowest fret of the estimated 4-fret hand box (1..20). */
	anchorFret: number;
	/** Most likely (stringIndex, fret) of the last played note. */
	stringIndex: number | null;
	fret: number | null;
}

/**
 * Estimates where the guitarist's fretting hand is on the neck from monophonic
 * MIDI pitch input by minimizing fret jump distance from the current 4-fret hand box.
 */
export class HandPositionEstimator {
	private anchorFret: number;
	private lastString: number | null = null;
	private lastFret: number | null = null;

	constructor(initialAnchorFret = 5) {
		this.anchorFret = Math.max(1, Math.min(20, initialAnchorFret));
	}

	setAnchor(fret: number): void {
		this.anchorFret = Math.max(1, Math.min(20, Math.round(fret)));
	}

	getPosition(): EstimatedHandPosition {
		return {
			anchorFret: this.anchorFret,
			stringIndex: this.lastString,
			fret: this.lastFret
		};
	}

	/**
	 * Given a newly detected MIDI note, picks the most ergonomically plausible
	 * (string, fret) and smoothly shifts the 4-fret hand window if needed.
	 */
	update(midi: number, tuningMidis: readonly number[], maxFret = 24): EstimatedHandPosition {
		const rounded = Math.round(midi);
		const candidates: { stringIndex: number; fret: number; score: number }[] = [];
		const boxCenter = this.anchorFret + 1.5;

		for (let s = 0; s < tuningMidis.length; s++) {
			const fret = rounded - tuningMidis[s];
			if (fret < 0 || fret > maxFret) continue;

			let score: number;
			if (fret === 0) {
				// Open strings are easy to play near the nut, slightly penalized if hand is high up the neck
				score = this.anchorFret <= 4 ? 0.4 : 2.8;
			} else {
				const distFromBox =
					fret < this.anchorFret
						? this.anchorFret - fret
						: fret > this.anchorFret + 3
							? fret - (this.anchorFret + 3)
							: 0;
				const distFromCenter = Math.abs(fret - boxCenter) * 0.15;
				const highFretPenalty = fret > 17 ? (fret - 17) * 0.35 : 0;
				const stringContinuity =
					this.lastString !== null ? Math.abs(s - this.lastString) * 0.12 : 0;
				score = distFromBox * 1.4 + distFromCenter + highFretPenalty + stringContinuity;
			}
			candidates.push({ stringIndex: s, fret, score });
		}

		if (candidates.length === 0) {
			return this.getPosition();
		}

		candidates.sort((a, b) => a.score - b.score);
		const best = candidates[0];
		this.lastString = best.stringIndex;
		this.lastFret = best.fret;

		// Shift the 4-fret hand box smoothly only when a fretted note falls outside it
		if (best.fret > 0) {
			if (best.fret < this.anchorFret) {
				this.anchorFret = Math.max(1, best.fret);
			} else if (best.fret > this.anchorFret + 3) {
				this.anchorFret = Math.min(maxFret - 3, best.fret - 3);
			}
		}

		return this.getPosition();
	}

	clearActiveNote(): void {
		this.lastString = null;
		this.lastFret = null;
	}
}

export interface FretboardNoteCell {
	stringIndex: number;
	fret: number;
	midi: number;
	pitchClass: number;
	noteName: string;
	inScale: boolean;
	isRoot: boolean;
}

export function getFretboardScaleMap(
	tuningMidis: readonly number[],
	numFrets: number,
	rootPitchClass: number,
	scaleId: ScaleId
): FretboardNoteCell[][] {
	const root = ((rootPitchClass % 12) + 12) % 12;
	const scaleSet = new Set(getScalePitchClasses(root, scaleId));

	return tuningMidis.map((openMidi, stringIndex) => {
		const row: FretboardNoteCell[] = [];
		for (let fret = 0; fret <= numFrets; fret++) {
			const midi = openMidi + fret;
			const pc = ((midi % 12) + 12) % 12;
			row.push({
				stringIndex,
				fret,
				midi,
				pitchClass: pc,
				noteName: NOTE_NAMES_SHARP[pc],
				inScale: scaleSet.has(pc),
				isRoot: pc === root
			});
		}
		return row;
	});
}

/** Smoothly damp band intensity in [0, 1] with faster rise and slower decay */
export function smoothIntensity(current: number, target: number, dtSec: number): number {
	const clampedTarget = Math.max(0, Math.min(1, target));
	const rate = clampedTarget > current ? 2.4 : 0.75;
	const alpha = Math.min(1, Math.max(0, dtSec * rate));
	return Math.max(0, Math.min(1, current + (clampedTarget - current) * alpha));
}

export type BandInstrument = 'drums' | 'bass' | 'keys';

export interface SessionBandState {
	isPlaying: boolean;
	bpm: number;
	rootPitchClass: number;
	scaleId: ScaleId;
	intensity: number;
	currentStep: number;
	currentBar: number;
}

/**
 * Pure Web Audio procedural reactive backing band for Session Mode.
 * Uses a lookahead scheduler to synthesize Drums, Bass, and Keys/Pad
 * that dynamically respond to the guitarist's playing intensity.
 */
export class SessionBand {
	private ctx: AudioContext | null = null;
	private ownsContext = false;
	private masterGain: GainNode | null = null;
	private instrumentGains: Record<BandInstrument, GainNode | null> = {
		drums: null,
		bass: null,
		keys: null
	};
	private volumes: Record<BandInstrument, number> = {
		drums: 0.85,
		bass: 0.8,
		keys: 0.6
	};
	private muted: Record<BandInstrument, boolean> = {
		drums: false,
		bass: false,
		keys: false
	};

	private noiseBuffer: AudioBuffer | null = null;
	private isPlaying = false;
	private bpm = 110;
	private rootPitchClass = 9; // A
	private scaleId: ScaleId = 'minor_pentatonic';
	private intensity = 0.25;
	private targetIntensity = 0.25;

	private currentStep = 0; // 16th-note step (0..63 = 4 bars)
	private nextNoteTime = 0;
	private schedulerTimer: ReturnType<typeof setInterval> | null = null;
	private lastIntensityUpdateMs = 0;
	private onStepCb: ((step: number, bar: number, intensity: number) => void) | null = null;

	setOnStep(cb: ((step: number, bar: number, intensity: number) => void) | null): void {
		this.onStepCb = cb;
	}

	async start(sharedContext?: AudioContext): Promise<void> {
		if (this.isPlaying) return;

		if (sharedContext) {
			this.ctx = sharedContext;
			this.ownsContext = false;
		} else {
			this.ctx = new AudioContext({ latencyHint: 'interactive' });
			this.ownsContext = true;
		}

		if (this.ctx.state === 'suspended') {
			await this.ctx.resume();
		}

		this.masterGain = this.ctx.createGain();
		this.masterGain.gain.value = 0.85;
		this.masterGain.connect(this.ctx.destination);

		for (const inst of ['drums', 'bass', 'keys'] as const) {
			const g = this.ctx.createGain();
			g.gain.value = this.muted[inst] ? 0 : this.volumes[inst];
			g.connect(this.masterGain);
			this.instrumentGains[inst] = g;
		}

		this.noiseBuffer = this.createNoiseBuffer(this.ctx);
		this.currentStep = 0;
		this.nextNoteTime = this.ctx.currentTime + 0.06;
		this.lastIntensityUpdateMs = performance.now();
		this.isPlaying = true;

		this.schedulerTimer = setInterval(() => this.schedulerTick(), 25);
	}

	stop(): void {
		this.isPlaying = false;
		if (this.schedulerTimer) {
			clearInterval(this.schedulerTimer);
			this.schedulerTimer = null;
		}
		for (const inst of ['drums', 'bass', 'keys'] as const) {
			this.instrumentGains[inst]?.disconnect();
			this.instrumentGains[inst] = null;
		}
		this.masterGain?.disconnect();
		this.masterGain = null;
		if (this.ownsContext && this.ctx) {
			this.ctx.close().catch(() => {});
		}
		this.ctx = null;
		this.ownsContext = false;
	}

	setBpm(bpm: number): void {
		this.bpm = Math.max(50, Math.min(220, Math.round(bpm)));
	}

	setKey(rootPitchClass: number): void {
		this.rootPitchClass = ((rootPitchClass % 12) + 12) % 12;
	}

	setScale(scaleId: ScaleId): void {
		this.scaleId = scaleId;
	}

	setVolume(inst: BandInstrument, volume: number): void {
		this.volumes[inst] = Math.max(0, Math.min(1.2, volume));
		const g = this.instrumentGains[inst];
		if (g && this.ctx) {
			g.gain.setTargetAtTime(
				this.muted[inst] ? 0 : this.volumes[inst],
				this.ctx.currentTime,
				0.015
			);
		}
	}

	setMuted(inst: BandInstrument, muted: boolean): void {
		this.muted[inst] = muted;
		const g = this.instrumentGains[inst];
		if (g && this.ctx) {
			g.gain.setTargetAtTime(muted ? 0 : this.volumes[inst], this.ctx.currentTime, 0.015);
		}
	}

	/**
	 * Feed guitarist's live RMS loudness and recent note onset density (notes/sec)
	 * to dynamically drive band energy (0.0 -> 1.0).
	 */
	updatePlayerActivity(rms: number, noteDensity: number): void {
		const loudnessScore = Math.min(1, rms * 6.5);
		const densityScore = Math.min(1, noteDensity / 6.0);
		// Baseline 0.18 so band never goes completely dead
		this.targetIntensity = Math.min(1, 0.18 + loudnessScore * 0.52 + densityScore * 0.35);

		const now = performance.now();
		const dt = Math.max(0.001, (now - this.lastIntensityUpdateMs) / 1000);
		this.lastIntensityUpdateMs = now;
		this.intensity = smoothIntensity(this.intensity, this.targetIntensity, dt);
	}

	getState(): SessionBandState {
		return {
			isPlaying: this.isPlaying,
			bpm: this.bpm,
			rootPitchClass: this.rootPitchClass,
			scaleId: this.scaleId,
			intensity: this.intensity,
			currentStep: this.currentStep,
			currentBar: Math.floor(this.currentStep / 16)
		};
	}

	private createNoiseBuffer(ctx: AudioContext): AudioBuffer {
		const length = Math.floor(ctx.sampleRate * 0.5);
		const buf = ctx.createBuffer(1, length, ctx.sampleRate);
		const data = buf.getChannelData(0);
		for (let i = 0; i < length; i++) {
			data[i] = Math.random() * 2 - 1;
		}
		return buf;
	}

	private schedulerTick(): void {
		if (!this.ctx || !this.isPlaying) return;
		const lookaheadSec = 0.11;
		const secondsPer16th = 60 / this.bpm / 4;

		while (this.nextNoteTime < this.ctx.currentTime + lookaheadSec) {
			this.scheduleStep(this.currentStep, this.nextNoteTime, secondsPer16th);
			this.onStepCb?.(this.currentStep, Math.floor(this.currentStep / 16), this.intensity);
			this.nextNoteTime += secondsPer16th;
			this.currentStep = (this.currentStep + 1) % 64;
		}
	}

	private scheduleStep(step: number, time: number, stepDur: number): void {
		if (!this.ctx) return;
		const stepInBar = step % 16;
		const bar = Math.floor(step / 16);
		const energy = this.intensity;

		const scale = SCALE_DEFINITIONS[this.scaleId];
		const chordOffset = scale.progressionRoots[bar % scale.progressionRoots.length];
		const isMinorChord = scale.progressionMinor[bar % scale.progressionMinor.length];
		const chordRootPc = (this.rootPitchClass + chordOffset) % 12;

		// --- DRUMS ---
		const drumOut = this.instrumentGains.drums;
		if (drumOut) {
			// Kick on 0, 8, plus syncopated kicks at higher energy
			const kickHit =
				stepInBar === 0 ||
				stepInBar === 8 ||
				(energy > 0.45 && stepInBar === 10) ||
				(energy > 0.72 && stepInBar === 14);
			if (kickHit) this.triggerKick(time, drumOut, 0.75 + energy * 0.25);

			// Snare on 4, 12, plus bar-4 fill when intensity is high
			const snareHit =
				stepInBar === 4 ||
				stepInBar === 12 ||
				(bar === 3 && energy > 0.65 && (stepInBar === 14 || stepInBar === 15));
			if (snareHit) this.triggerSnare(time, drumOut, 0.55 + energy * 0.35);

			// Hi-hat / Ride: 8ths at low energy, 16ths when energy > 0.55
			if (stepInBar % 2 === 0 || energy > 0.55) {
				const accent = stepInBar % 4 === 0 ? 1.0 : 0.55;
				const openHat = energy > 0.75 && stepInBar === 14;
				this.triggerHat(time, drumOut, accent * (0.28 + energy * 0.3), openHat);
			}
		}

		// --- BASS ---
		const bassOut = this.instrumentGains.bass;
		if (bassOut) {
			const bassMidiBase = 36 + chordRootPc; // C2..B2 range
			const playBass =
				stepInBar === 0 ||
				stepInBar === 6 ||
				stepInBar === 8 ||
				(energy > 0.5 && (stepInBar === 10 || stepInBar === 14));
			if (playBass) {
				const interval =
					stepInBar === 6 ? 7 : stepInBar === 14 ? 12 : stepInBar === 10 ? 5 : 0;
				const dur = stepDur * (energy > 0.6 ? 1.6 : 2.4);
				this.triggerBass(time, midiToFrequency(bassMidiBase + interval), dur, bassOut, 0.55 + energy * 0.3);
			}
		}

		// --- KEYS / PAD ---
		const keysOut = this.instrumentGains.keys;
		if (keysOut) {
			if (stepInBar === 0 || (energy > 0.62 && stepInBar === 8)) {
				const rootMidi = 48 + chordRootPc; // C3..B3
				const triad = isMinorChord
					? [rootMidi, rootMidi + 3, rootMidi + 7, rootMidi + 10]
					: [rootMidi, rootMidi + 4, rootMidi + 7, rootMidi + 11];
				const dur = stepDur * (energy > 0.62 ? 7.5 : 15);
				this.triggerKeysChord(
					time,
					triad.map((m) => midiToFrequency(m)),
					dur,
					keysOut,
					0.16 + energy * 0.14
				);
			}
		}
	}

	private triggerKick(time: number, dest: AudioNode, velocity: number): void {
		if (!this.ctx) return;
		const osc = this.ctx.createOscillator();
		const gain = this.ctx.createGain();
		osc.type = 'sine';
		osc.frequency.setValueAtTime(145, time);
		osc.frequency.exponentialRampToValueAtTime(42, time + 0.09);

		gain.gain.setValueAtTime(velocity, time);
		gain.gain.exponentialRampToValueAtTime(0.001, time + 0.24);

		osc.connect(gain);
		gain.connect(dest);
		osc.start(time);
		osc.stop(time + 0.26);
	}

	private triggerSnare(time: number, dest: AudioNode, velocity: number): void {
		if (!this.ctx || !this.noiseBuffer) return;
		// Noise burst
		const noise = this.ctx.createBufferSource();
		noise.buffer = this.noiseBuffer;
		const bp = this.ctx.createBiquadFilter();
		bp.type = 'bandpass';
		bp.frequency.value = 1800;
		const nGain = this.ctx.createGain();
		nGain.gain.setValueAtTime(velocity * 0.65, time);
		nGain.gain.exponentialRampToValueAtTime(0.001, time + 0.16);
		noise.connect(bp);
		bp.connect(nGain);
		nGain.connect(dest);
		noise.start(time);
		noise.stop(time + 0.18);

		// Snare body tone
		const osc = this.ctx.createOscillator();
		osc.type = 'triangle';
		osc.frequency.setValueAtTime(210, time);
		osc.frequency.exponentialRampToValueAtTime(110, time + 0.07);
		const oGain = this.ctx.createGain();
		oGain.gain.setValueAtTime(velocity * 0.45, time);
		oGain.gain.exponentialRampToValueAtTime(0.001, time + 0.1);
		osc.connect(oGain);
		oGain.connect(dest);
		osc.start(time);
		osc.stop(time + 0.11);
	}

	private triggerHat(time: number, dest: AudioNode, velocity: number, open: boolean): void {
		if (!this.ctx || !this.noiseBuffer) return;
		const noise = this.ctx.createBufferSource();
		noise.buffer = this.noiseBuffer;
		const hp = this.ctx.createBiquadFilter();
		hp.type = 'highpass';
		hp.frequency.value = 6800;
		const gain = this.ctx.createGain();
		const dur = open ? 0.22 : 0.055;
		gain.gain.setValueAtTime(velocity, time);
		gain.gain.exponentialRampToValueAtTime(0.001, time + dur);
		noise.connect(hp);
		hp.connect(gain);
		gain.connect(dest);
		noise.start(time);
		noise.stop(time + dur + 0.02);
	}

	private triggerBass(
		time: number,
		freq: number,
		duration: number,
		dest: AudioNode,
		velocity: number
	): void {
		if (!this.ctx) return;
		const osc = this.ctx.createOscillator();
		osc.type = 'sawtooth';
		osc.frequency.setValueAtTime(freq, time);

		const lp = this.ctx.createBiquadFilter();
		lp.type = 'lowpass';
		lp.frequency.setValueAtTime(520 + this.intensity * 650, time);
		lp.frequency.exponentialRampToValueAtTime(180, time + duration);

		const gain = this.ctx.createGain();
		gain.gain.setValueAtTime(0.001, time);
		gain.gain.linearRampToValueAtTime(velocity * 0.45, time + 0.012);
		gain.gain.exponentialRampToValueAtTime(0.001, time + duration);

		osc.connect(lp);
		lp.connect(gain);
		gain.connect(dest);
		osc.start(time);
		osc.stop(time + duration + 0.03);
	}

	private triggerKeysChord(
		time: number,
		freqs: number[],
		duration: number,
		dest: AudioNode,
		velocity: number
	): void {
		if (!this.ctx) return;
		const chordGain = this.ctx.createGain();
		const lp = this.ctx.createBiquadFilter();
		lp.type = 'lowpass';
		lp.frequency.setValueAtTime(900 + this.intensity * 2200, time);

		chordGain.gain.setValueAtTime(0.001, time);
		chordGain.gain.linearRampToValueAtTime(velocity, time + 0.04);
		chordGain.gain.exponentialRampToValueAtTime(0.001, time + duration);

		lp.connect(chordGain);
		chordGain.connect(dest);

		for (const f of freqs) {
			const osc = this.ctx.createOscillator();
			osc.type = 'triangle';
			osc.frequency.setValueAtTime(f, time);
			osc.connect(lp);
			osc.start(time);
			osc.stop(time + duration + 0.04);
		}
	}
}
