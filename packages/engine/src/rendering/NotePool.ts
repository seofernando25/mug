import type { Container } from 'pixi.js';
import type { EngineNote } from '../types';
import { DEFAULT_SKIN, type HighwayMetrics, type RenderContext, type RenderSkin } from './contracts';
import { GameNote } from './GameNote';
import { HoldNote } from './HoldNote';

const DUMMY_TAP_NOTE: EngineNote = {
	id: -1,
	time: 0,
	lane: 0,
	note_type: 'tap',
	duration: null,
	chartId: '',
	isHit: false,
	isMissed: false,
	isHolding: false,
	holdSatisfied: false,
	holdBroken: false
};

const DUMMY_HOLD_NOTE: EngineNote = {
	id: -1,
	time: 0,
	lane: 0,
	note_type: 'hold',
	duration: 100,
	chartId: '',
	isHit: false,
	isMissed: false,
	isHolding: false,
	holdSatisfied: false,
	holdBroken: false
};

export class NotePool {
	private tapNotePool: GameNote[] = [];
	private holdNotePool: HoldNote[] = [];
	private activeNotes: Map<string | number, GameNote> = new Map();

	private pixiStage: Container;
	private currentMetrics: HighwayMetrics;
	private skin: RenderSkin;

	constructor(
		stage: Container,
		initialMetrics: HighwayMetrics,
		skin: RenderSkin = DEFAULT_SKIN,
		initialPoolSize: number = 30
	) {
		this.pixiStage = stage;
		this.currentMetrics = initialMetrics;
		this.skin = skin;
		this._prepopulatePools(initialPoolSize);
	}

	private _prepopulatePools(size: number): void {
		for (let i = 0; i < size; i++) {
			this.tapNotePool.push(new GameNote(DUMMY_TAP_NOTE, this.currentMetrics, this.skin));
			this.holdNotePool.push(new HoldNote(DUMMY_HOLD_NOTE, this.currentMetrics, this.skin));
		}
	}

	getNote(noteData: EngineNote): GameNote {
		let note: GameNote;

		if (noteData.note_type === 'tap') {
			const pooledNote = this.tapNotePool.pop();
			if (!pooledNote) {
				note = new GameNote(noteData, this.currentMetrics, this.skin);
			} else {
				pooledNote.reset(noteData, this.currentMetrics, this.skin);
				note = pooledNote;
			}
		} else {
			const pooledHoldNote = this.holdNotePool.pop();
			if (!pooledHoldNote) {
				note = new HoldNote(noteData, this.currentMetrics, this.skin);
			} else {
				pooledHoldNote.reset(noteData, this.currentMetrics, this.skin);
				note = pooledHoldNote;
			}
		}

		note.addToStage(this.pixiStage);
		this.activeNotes.set(note.id, note);
		return note;
	}

	releaseNote(note: GameNote): void {
		if (!this.activeNotes.has(note.id)) return;

		note.hide();
		note.removeFromStage();
		this.activeNotes.delete(note.id);
		note.isJudged = false;
		note.isActivelyHeld = false;

		if (note instanceof HoldNote) {
			this.holdNotePool.push(note);
		} else {
			this.tapNotePool.push(note);
		}
	}

	getActiveNoteById(id: string | number): GameNote | undefined {
		return this.activeNotes.get(id);
	}

	getActiveNotes(): IterableIterator<GameNote> {
		return this.activeNotes.values();
	}

	get activeCount(): number {
		return this.activeNotes.size;
	}

	get pooledTapCount(): number {
		return this.tapNotePool.length;
	}

	get pooledHoldCount(): number {
		return this.holdNotePool.length;
	}

	resize(ctx: RenderContext): void {
		this.currentMetrics = ctx.metrics;
		this.skin = ctx.skin;

		for (const note of this.activeNotes.values()) {
			note.onResize(ctx);
		}
		for (const note of this.tapNotePool) {
			note.updateMetrics(ctx.metrics, ctx.skin);
		}
		for (const note of this.holdNotePool) {
			note.updateMetrics(ctx.metrics, ctx.skin);
		}
	}

	destroy(): void {
		for (const note of this.activeNotes.values()) {
			note.headGraphics.destroy();
			if (note instanceof HoldNote) {
				note.bodyGraphics.destroy();
				note.tailGraphics.destroy();
			}
		}
		this.activeNotes.clear();

		for (const note of this.tapNotePool) {
			note.headGraphics.destroy();
		}
		this.tapNotePool = [];

		for (const note of this.holdNotePool) {
			note.headGraphics.destroy();
			note.bodyGraphics.destroy();
			note.tailGraphics.destroy();
		}
		this.holdNotePool = [];
	}
}
