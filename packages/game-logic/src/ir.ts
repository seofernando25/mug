export type GameModeId = 'vsrg' | 'guitar';

export type GuitarTechnique =
	| 'normal'
	| 'hammer_on'
	| 'pull_off'
	| 'slide'
	| 'bend'
	| 'palm_mute'
	| 'harmonic'
	| 'tap';

export interface GuitarNoteMeta {
	/** 1-indexed MusicXML string (1 = highest pitch string, 6 = lowest pitch string) */
	string: number;
	/** 0 = open string, 1..24 = fretted */
	fret: number;
	/** Standard MIDI note number (e.g., E2 = 40, A2 = 45, E4 = 64) */
	midi: number;
	/** Optional left-hand finger number (1..4) */
	finger?: number;
	technique?: GuitarTechnique;
	isChordMember?: boolean;
	bendCents?: number;
}

export interface UnifiedNote {
	timeMs: number;
	durationMs: number;
	/** For VSRG: 0..lanes-1. For Guitar: 0-indexed string (0 = lowest string, lanes-1 = highest string). */
	lane: number;
	type: 'tap' | 'hold';
	meta?: GuitarNoteMeta;
}

export interface UnifiedChart {
	mode: GameModeId;
	difficultyName: string;
	lanes: number;
	noteScrollSpeed: number;
	/** MIDI note numbers of open strings from lowest string (lane 0) to highest string */
	tuningMidi?: number[];
	notes: UnifiedNote[];
	lyrics?: { time: number; text: string }[] | null;
}

export interface ParsedMusicXmlResult {
	metadata: {
		title: string;
		artist: string;
		bpm: number;
	};
	charts: UnifiedChart[];
}

const STEP_TO_SEMITONE: Record<string, number> = {
	C: 0,
	D: 2,
	E: 4,
	F: 5,
	G: 7,
	A: 9,
	B: 11
};

export function pitchToMidi(step: string, octave: number, alter = 0): number {
	const semi = STEP_TO_SEMITONE[step.toUpperCase()] ?? 0;
	return (octave + 1) * 12 + semi + alter;
}

export function midiToFrequency(midi: number): number {
	return 440 * Math.pow(2, (midi - 69) / 12);
}

export function frequencyToMidi(freqHz: number): number {
	return 69 + 12 * Math.log2(freqHz / 440);
}

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;

export function midiToNoteName(midi: number): string {
	const rounded = Math.round(midi);
	const octave = Math.floor(rounded / 12) - 1;
	const name = NOTE_NAMES[((rounded % 12) + 12) % 12];
	return `${name}${octave}`;
}

/** Standard E2-A2-D3-G3-B3-E4 tuning in MIDI (low to high) */
export const STANDARD_GUITAR_TUNING_MIDI = [40, 45, 50, 55, 59, 64] as const;
