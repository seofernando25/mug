import { describe, expect, it } from 'bun:test';
import { RhythmEngine } from '../engine';
import type { ChartHitObject } from '../types';

const GUITAR_CHART: ChartHitObject[] = [
	{
		id: 1,
		chartId: 'guitar-1',
		time: 1000,
		lane: 0,
		note_type: 'tap',
		duration: null,
		meta: { string: 6, fret: 0, midi: 40 } // E2
	},
	{
		id: 2,
		chartId: 'guitar-1',
		time: 2000,
		lane: 0,
		note_type: 'tap',
		duration: null,
		meta: { string: 6, fret: 0, midi: 40 } // E2 power chord root
	},
	{
		id: 3,
		chartId: 'guitar-1',
		time: 2000,
		lane: 1,
		note_type: 'tap',
		duration: null,
		meta: { string: 5, fret: 2, midi: 47, isChordMember: true } // B2 power chord 5th
	},
	{
		id: 4,
		chartId: 'guitar-1',
		time: 3000,
		lane: 1,
		note_type: 'hold',
		duration: 600,
		meta: { string: 5, fret: 0, midi: 45 } // A2 sustain
	}
];

describe('GuitarMode in RhythmEngine', () => {
	it('matches single note pitch within cents tolerance', () => {
		const engine = new RhythmEngine(GUITAR_CHART, { mode: 'guitar' });

		// Slightly sharp E2 (+20 cents -> 40.20 MIDI) within 45-cent tolerance
		const events = engine.processInput({
			kind: 'pitch_frame',
			midiNotes: [40.2],
			clarity: 0.92,
			rms: 0.1,
			timeMs: 1010
		});

		expect(events.length).toBe(1);
		expect(events[0].type).toBe('hit');
		expect(events[0].judgment).toBe('PERFECT');
		expect(engine.state.combo).toBe(1);
	});

	it('ignores low-clarity or wrong-pitch frames', () => {
		const engine = new RhythmEngine(GUITAR_CHART, { mode: 'guitar' });

		expect(
			engine.processInput({
				kind: 'pitch_frame',
				midiNotes: [40],
				clarity: 0.3,
				rms: 0.1,
				timeMs: 1000
			})
		).toEqual([]);

		expect(
			engine.processInput({
				kind: 'pitch_frame',
				midiNotes: [43], // G2 instead of E2
				clarity: 0.95,
				rms: 0.1,
				timeMs: 1000
			})
		).toEqual([]);
	});

	it('matches simultaneous chord notes from a polyphonic pitch frame', () => {
		const engine = new RhythmEngine(GUITAR_CHART, { mode: 'guitar' });
		// Advance past note 1
		engine.update(1300);

		const events = engine.processInput({
			kind: 'pitch_frame',
			midiNotes: [40.0, 47.0],
			clarity: 0.95,
			rms: 0.15,
			timeMs: 2005
		});

		expect(events.length).toBe(2);
		expect(events.every((e) => e.type === 'hit')).toBe(true);
	});

	it('satisfies sustained hold notes when pitch is held to endTime', () => {
		const engine = new RhythmEngine(GUITAR_CHART, { mode: 'guitar' });
		engine.update(2500);

		const startEvents = engine.processInput({
			kind: 'pitch_frame',
			midiNotes: [45.0],
			clarity: 0.95,
			rms: 0.12,
			timeMs: 3000
		});
		expect(startEvents.length).toBe(1);
		expect(engine.state.notes[3].isHolding).toBe(true);

		const sustainEvents = engine.processInput({
			kind: 'pitch_frame',
			midiNotes: [45.05],
			clarity: 0.9,
			rms: 0.08,
			timeMs: 3580
		});
		expect(sustainEvents.length).toBe(1);
		expect(engine.state.notes[3].holdSatisfied).toBe(true);
	});

	it('supports keyboard fallback via submitInput(lane, timeMs)', () => {
		const engine = new RhythmEngine(GUITAR_CHART, { mode: 'guitar' });
		const hit = engine.submitInput(0, 1005);
		expect(hit?.type).toBe('hit');
		expect(hit?.judgment).toBe('PERFECT');
	});
});
