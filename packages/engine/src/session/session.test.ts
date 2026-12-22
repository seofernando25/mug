import { describe, expect, it } from 'bun:test';
import {
	classifyHarmonicRole,
	getActiveChordInfo,
	GUITAR_TUNINGS,
	HandPositionEstimator
} from './SessionBand';

const E_STD = GUITAR_TUNINGS[0].midis;

describe('Session Mode Harmony & Consonance Engine', () => {
	it('computes active 4-bar chord progression and chord tones accurately', () => {
		// Key A (9), Minor Pentatonic -> Bar 0 = Am7 (A, C, E, G)
		const bar0 = getActiveChordInfo(9, 'minor_pentatonic', 0);
		expect(bar0.label).toBe('Am7');
		expect(bar0.rootPc).toBe(9);
		expect(bar0.isMinor).toBe(true);
		expect(bar0.chordTones).toEqual([9, 0, 4, 7]);
	});

	it('classifies chord root, consonant chord tones, scale passing, and blue-note tension', () => {
		const chord = getActiveChordInfo(9, 'minor_pentatonic', 0); // Am7
		expect(classifyHarmonicRole(9, 9, 'minor_pentatonic', chord).role).toBe('chord_root'); // A
		expect(classifyHarmonicRole(0, 9, 'minor_pentatonic', chord).role).toBe('chord_tone'); // C (m3)
		expect(classifyHarmonicRole(4, 9, 'minor_pentatonic', chord).role).toBe('chord_tone'); // E (5th)
		expect(classifyHarmonicRole(2, 9, 'minor_pentatonic', chord).role).toBe('scale_color'); // D (4th)
		expect(classifyHarmonicRole(3, 9, 'minor_pentatonic', chord).role).toBe('tension'); // D# (b5 blue note)
	});
});

describe('HandPositionEstimator', () => {
	it('keeps played notes inside the current 4-fret box when playable there', () => {
		const est = new HandPositionEstimator(5); // Frets 5..8
		// A3 (MIDI 57) is playable at String 6 fret 17, String 5 fret 12, String 4 fret 7, String 3 fret 2
		const pos = est.update(57, E_STD);
		expect(pos.stringIndex).toBe(2); // D string (open 50) + fret 7 = 57
		expect(pos.fret).toBe(7);
		expect(pos.anchorFret).toBe(5);
	});

	it('smoothly slides the hand box when the guitarist moves higher up the neck', () => {
		const est = new HandPositionEstimator(5);
		// E5 (MIDI 76) -> High e string (64) fret 12
		const pos = est.update(76, E_STD);
		expect(pos.stringIndex).toBe(5);
		expect(pos.fret).toBe(12);
		expect(pos.anchorFret).toBe(9); // Box slides to 9..12
	});
});
