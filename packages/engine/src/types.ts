import type { ChartHitObject as DbChartHitObject } from '@mug/db';

export type ChartHitObject = DbChartHitObject;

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
	string: number;
	fret: number;
	midi: number;
	finger?: number;
	technique?: GuitarTechnique;
	isChordMember?: boolean;
	bendCents?: number;
}

export type Judgment = 'PERFECT' | 'EXCELLENT' | 'GOOD' | 'MEH' | 'MISS';

export type GameInput =
	| { kind: 'lane_press'; lane: number; timeMs: number }
	| { kind: 'lane_release'; lane: number; timeMs: number }
	| { kind: 'pitch_frame'; midiNotes: number[]; clarity: number; rms: number; timeMs: number };

export interface ModeContext {
	state: GameState;
	config: GameConfig;
	upcomingIndex: number;
	applyHit: (note: EngineNote, judgment: Judgment) => GameEvent;
	applyHoldRelease: (note: EngineNote, judgment: Judgment) => GameEvent;
	applyMiss: (note: EngineNote, events: GameEvent[]) => void;
	breakHold: (note: EngineNote, events: GameEvent[]) => GameEvent;
}

export interface IGameMode {
	readonly id: string;
	handleInput(input: GameInput, ctx: ModeContext): GameEvent[];
	onUpdate?(timeMs: number, ctx: ModeContext, events: GameEvent[]): void;
}

export interface GameConfig {
	mode?: GameModeId;
	customMode?: IGameMode;
	timingWindows: {
		perfect: number;
		excellent: number;
		good: number;
		meh: number;
	};
	scrollSpeed?: number;
	/** Pitch tolerance in cents for GuitarMode (default 45 cents) */
	pitchToleranceCents?: number;
	/** Minimum pitch clarity (0..1) to accept a pitch frame (default 0.65) */
	minPitchClarity?: number;
	/** Minimum RMS amplitude to accept a pitch frame (default 0.01) */
	minPitchRms?: number;
}

export interface EngineNote extends Omit<ChartHitObject, 'id' | 'meta'> {
	id: string | number;
	meta?: GuitarNoteMeta | null;
	isHit: boolean;
	isMissed: boolean;
	isHolding: boolean;
	holdSatisfied: boolean;
	holdBroken: boolean;
}

export interface GameState {
	score: number;
	combo: number;
	maxCombo: number;
	notes: EngineNote[];
}

export interface GameEvent {
	type: 'hit' | 'miss' | 'hold_broken';
	noteId: string | number;
	judgment?: Judgment;
	scoreDelta?: number;
	lane: number;
}
