import { describe, expect, it } from 'bun:test';
import { Container } from 'pixi.js';
import type { EngineNote } from '../types';
import {
	createEditorProjection,
	createGameplayProjection,
	DEFAULT_SKIN,
	type RenderContext
} from './contracts';
import { HoldNote } from './HoldNote';
import { computeHighwayMetrics } from './metrics';
import { NotePool } from './NotePool';
import { collectVisibleNotes } from './visibility';
import { detectChordName } from './Fretboard3DRenderer';

function makeTapNote(id: number, time: number, lane = 0): EngineNote {
	return {
		id,
		time,
		lane,
		note_type: 'tap',
		duration: null,
		chartId: 'test-chart',
		isHit: false,
		isMissed: false,
		isHolding: false,
		holdSatisfied: false,
		holdBroken: false
	};
}

function makeHoldNote(id: number, time: number, duration: number, lane = 0): EngineNote {
	return {
		id,
		time,
		lane,
		note_type: 'hold',
		duration,
		chartId: 'test-chart',
		isHit: false,
		isMissed: false,
		isHolding: false,
		holdSatisfied: false,
		holdBroken: false
	};
}

describe('computeHighwayMetrics', () => {
	it('computes desktop proportions for 4, 6, and 7 lanes', () => {
		const m4 = computeHighwayMetrics(4, 1280, 1000);
		expect(m4.width).toBe(640);
		expect(m4.x).toBe(320);
		expect(m4.laneWidth).toBe(160);
		expect(m4.noteWidth).toBe(160 * DEFAULT_SKIN.noteWidthRatio);
		expect(m4.noteHeight).toBe(30);
		expect(m4.receptorYPosition).toBe(850);

		const m6 = computeHighwayMetrics(6, 1000, 1000);
		expect(m6.width).toBe(600);
		expect(m6.laneWidth).toBe(100);

		const m7 = computeHighwayMetrics(7, 1400, 1000);
		expect(m7.width).toBe(1050);
		expect(m7.laneWidth).toBe(150);
	});

	it('scales highway width up on narrow portrait mobile viewports (< 640px)', () => {
		const mobile4 = computeHighwayMetrics(4, 390, 844);
		expect(mobile4.width).toBeCloseTo(390 * 0.9);
		expect(mobile4.x).toBeCloseTo((390 - mobile4.width) / 2);
		expect(mobile4.laneWidth).toBeCloseTo(mobile4.width / 4);
		expect(mobile4.noteHeight).toBeCloseTo(844 * 0.03);

		const mobile6 = computeHighwayMetrics(6, 390, 844);
		expect(mobile6.width).toBeCloseTo(390 * 0.95);
	});

	it('clamps noteHeight between 18 and 34', () => {
		const tiny = computeHighwayMetrics(4, 320, 400);
		expect(tiny.noteHeight).toBe(18);

		const huge = computeHighwayMetrics(4, 2560, 1440);
		expect(huge.noteHeight).toBe(34);
	});
});

describe('TimeProjection', () => {
	const metrics = computeHighwayMetrics(4, 1280, 1000);

	it('createGameplayProjection maps currentTimeMs to receptorYPosition and lead-in above', () => {
		const proj = createGameplayProjection(1.0);
		expect(proj(1000, 1000, metrics)).toBe(metrics.receptorYPosition);
		// 1000ms in the future at 1.0x speed = 60% of 1000px = 600px above receptor
		expect(proj(2000, 1000, metrics)).toBe(metrics.receptorYPosition - 600);

		const fastProj = createGameplayProjection(2.0);
		expect(fastProj(1500, 1000, metrics)).toBe(metrics.receptorYPosition - 600);
	});

	it('createEditorProjection maps currentTimeMs to vertical center and scales by pixelsPerSecond', () => {
		const proj = createEditorProjection(200);
		expect(proj(5000, 5000, metrics)).toBe(500);
		expect(proj(6000, 5000, metrics)).toBe(700);
		expect(proj(4000, 5000, metrics)).toBe(300);
	});
});

describe('collectVisibleNotes', () => {
	it('returns empty array for empty chart or invalid window', () => {
		expect(collectVisibleNotes([], 0, 1000)).toEqual([]);
		expect(collectVisibleNotes([makeTapNote(1, 500)], 1000, 500)).toEqual([]);
	});

	it('binary searches the visible window [minTimeMs, maxTimeMs]', () => {
		const notes = [
			makeTapNote(1, 100),
			makeTapNote(2, 500),
			makeTapNote(3, 1000),
			makeTapNote(4, 1500),
			makeTapNote(5, 2500)
		];

		const visible = collectVisibleNotes(notes, 500, 1500);
		expect(visible.map((n) => n.id)).toEqual([2, 3, 4]);
	});

	it('includes earlier hold notes whose tail extends into minTimeMs', () => {
		const notes = [
			makeHoldNote(1, 100, 200), // ends at 300 < 500 (excluded)
			makeHoldNote(2, 200, 600), // ends at 800 >= 500 (included)
			makeTapNote(3, 600),
			makeTapNote(4, 2000)
		];

		const visible = collectVisibleNotes(notes, 500, 1200);
		expect(visible.map((n) => n.id)).toEqual([2, 3]);
	});
});

describe('NotePool', () => {
	it('reuses pooled notes without leaks and propagates resize', () => {
		const stage = new Container();
		const metrics = computeHighwayMetrics(4, 1280, 1000);
		const pool = new NotePool(stage, metrics, DEFAULT_SKIN, 2);

		expect(pool.pooledTapCount).toBe(2);
		expect(pool.pooledHoldCount).toBe(2);
		expect(pool.activeCount).toBe(0);

		const tapData = makeTapNote(10, 1000, 1);
		const holdData = makeHoldNote(11, 1200, 500, 2);

		const tapNote = pool.getNote(tapData);
		const holdNote = pool.getNote(holdData);

		expect(pool.activeCount).toBe(2);
		expect(pool.pooledTapCount).toBe(1);
		expect(pool.pooledHoldCount).toBe(1);
		expect(holdNote).toBeInstanceOf(HoldNote);
		expect(stage.children.length).toBe(4); // 1 tap head + 3 hold parts

		const newMetrics = computeHighwayMetrics(4, 390, 844);
		const ctx: RenderContext = {
			currentTimeMs: 1000,
			deltaMs: 16,
			metrics: newMetrics,
			projectY: createGameplayProjection(1.0),
			isEditorMode: false,
			skin: DEFAULT_SKIN
		};
		pool.resize(ctx);

		expect(tapNote.headGraphics.x).toBeCloseTo(
			newMetrics.x + 1 * newMetrics.laneWidth + newMetrics.laneWidth / 2
		);
		expect((holdNote as HoldNote).bodyGraphics.height).toBeGreaterThan(0);

		pool.releaseNote(tapNote);
		pool.releaseNote(holdNote);

		expect(pool.activeCount).toBe(0);
		expect(pool.pooledTapCount).toBe(2);
		expect(pool.pooledHoldCount).toBe(2);
		expect(stage.children.length).toBe(0);

		pool.destroy();
	});
});

describe('detectChordName', () => {
	it('identifies power chords, triads, and seventh chords', () => {
		expect(detectChordName([40, 47])).toBe('E5');
		expect(detectChordName([40, 47, 52])).toBe('E5');
		expect(detectChordName([48, 52, 55])).toBe('C');
		expect(detectChordName([45, 52, 57, 60, 64])).toBe('Am');
		expect(detectChordName([43, 47, 50, 53])).toBe('G7');
		expect(detectChordName([50, 52, 57])).toBe('Dsus2');
	});
});
