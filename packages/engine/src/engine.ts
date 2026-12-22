import { GuitarMode } from './modes/GuitarMode';
import { VsrgMode } from './modes/VsrgMode';
import { DEFAULT_CONFIG, SCORING } from './rules';
import type {
	ChartHitObject,
	EngineNote,
	GameConfig,
	GameEvent,
	GameInput,
	GameState,
	GuitarNoteMeta,
	IGameMode,
	Judgment,
	ModeContext
} from './types';

export class RhythmEngine {
	public state: GameState;
	public config: GameConfig;
	public readonly mode: IGameMode;

	private upcomingIndex = 0;

	constructor(chart: ChartHitObject[], config?: Partial<GameConfig>) {
		this.config = { ...DEFAULT_CONFIG, ...config };
		this.mode =
			this.config.customMode ??
			(this.config.mode === 'guitar' ? new GuitarMode() : new VsrgMode());

		const notes: EngineNote[] = [...chart]
			.sort((a, b) => a.time - b.time)
			.map((n, idx) => ({
				...n,
				id: n.id ?? idx,
				meta: (n.meta as GuitarNoteMeta | null | undefined) ?? null,
				isHit: false,
				isMissed: false,
				isHolding: false,
				holdSatisfied: false,
				holdBroken: false
			}));

		this.state = {
			score: 0,
			combo: 0,
			maxCombo: 0,
			notes
		};
	}

	private createModeContext(): ModeContext {
		return {
			state: this.state,
			config: this.config,
			upcomingIndex: this.upcomingIndex,
			applyHit: (note, judgment) => this.applyHit(note, judgment),
			applyHoldRelease: (note, judgment) => this.applyHoldRelease(note, judgment),
			applyMiss: (note, events) => this.applyMiss(note, events),
			breakHold: (note, events) => this.breakHold(note, events)
		};
	}

	update(timeMs: number): GameEvent[] {
		const events: GameEvent[] = [];
		const missWindow = this.config.timingWindows.meh;

		while (this.upcomingIndex < this.state.notes.length) {
			const note = this.state.notes[this.upcomingIndex];
			if (note.time > timeMs + missWindow) break;

			if (!note.isHit && !note.isMissed && !note.isHolding) {
				if (timeMs > note.time + missWindow) {
					this.applyMiss(note, events);
					this.upcomingIndex++;
					continue;
				}
			}

			if (note.isHit || note.isMissed) {
				this.upcomingIndex++;
				continue;
			}
			break;
		}

		for (const note of this.state.notes) {
			if (note.note_type !== 'hold') continue;

			const endTime = note.time + (note.duration ?? 0);
			if (note.isHolding && timeMs > endTime + missWindow) {
				this.breakHold(note, events);
			} else if (!note.isHit && !note.isMissed && timeMs > endTime + missWindow) {
				this.applyMiss(note, events);
			}
		}

		this.mode.onUpdate?.(timeMs, this.createModeContext(), events);
		return events;
	}

	processInput(input: GameInput): GameEvent[] {
		return this.mode.handleInput(input, this.createModeContext());
	}

	submitInput(lane: number, timeMs: number): GameEvent | null {
		const events = this.processInput({ kind: 'lane_press', lane, timeMs });
		return events[0] ?? null;
	}

	releaseInput(lane: number, timeMs: number): GameEvent | null {
		const events = this.processInput({ kind: 'lane_release', lane, timeMs });
		return events[0] ?? null;
	}

	/**
	 * Resets note hit/miss state at or after `timeMs` and rewinds `upcomingIndex`
	 * so Practice Mode can cleanly loop any region repeatedly.
	 */
	resetForSeek(timeMs: number): void {
		let firstUpcoming = this.state.notes.length;
		for (let i = 0; i < this.state.notes.length; i++) {
			const note = this.state.notes[i];
			if (note.time >= timeMs - 50) {
				note.isHit = false;
				note.isMissed = false;
				note.isHolding = false;
				note.holdSatisfied = false;
				note.holdBroken = false;
				if (firstUpcoming === this.state.notes.length) {
					firstUpcoming = i;
				}
			}
		}
		this.upcomingIndex = firstUpcoming;
	}

	private applyHit(note: EngineNote, judgment: Judgment): GameEvent {
		note.isHit = true;
		note.isMissed = false;
		if (note.note_type === 'hold') note.isHolding = true;

		const score = SCORING.tap[judgment];
		this.addScore(score);

		return {
			type: 'hit',
			noteId: note.id,
			judgment,
			scoreDelta: score,
			lane: note.lane
		};
	}

	private applyHoldRelease(note: EngineNote, judgment: Judgment): GameEvent {
		note.holdSatisfied = true;
		note.isHit = true;
		note.isHolding = false;
		const score = SCORING.holdRelease[judgment];
		this.addScore(score);

		return {
			type: 'hit',
			noteId: note.id,
			judgment,
			scoreDelta: score,
			lane: note.lane
		};
	}

	private applyMiss(note: EngineNote, events: GameEvent[]): void {
		if (note.isMissed) return;
		note.isMissed = true;
		note.isHit = false;
		note.isHolding = false;
		this.state.combo = 0;
		events.push({ type: 'miss', noteId: note.id, lane: note.lane });
	}

	private breakHold(note: EngineNote, events: GameEvent[]): GameEvent {
		note.holdBroken = true;
		note.isMissed = true;
		note.isHolding = false;
		this.state.combo = 0;
		const event: GameEvent = {
			type: 'hold_broken',
			noteId: note.id,
			lane: note.lane
		};
		events.push(event);
		return event;
	}

	private addScore(amount: number): void {
		this.state.score += amount;
		this.state.combo += 1;
		if (this.state.combo > this.state.maxCombo) this.state.maxCombo = this.state.combo;
	}
}
