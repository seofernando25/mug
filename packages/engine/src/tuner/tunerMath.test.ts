import { describe, expect, test } from 'bun:test';
import { midiToFrequency } from '../audio-input/mpm';
import {
	AutoStringSelector,
	centsToNeedleDeg,
	centsToTarget,
	findNearestString,
	isInTune,
	PitchSmoother,
	TuningLockTracker
} from './tunerMath';

const STANDARD = [40, 45, 50, 55, 59, 64];

describe('findNearestString', () => {
	test('picks the open string whose pitch is closest', () => {
		const a2 = midiToFrequency(45);
		const result = findNearestString(a2 * 1.002, STANDARD);
		expect(result.index).toBe(1);
		expect(result.centsFromString).toBeCloseTo(3.46, 1);
	});

	test('reports flat pitch as a negative cents value', () => {
		const g3 = midiToFrequency(55);
		const result = findNearestString(g3 * 0.99, STANDARD);
		expect(result.index).toBe(3);
		expect(result.centsFromString).toBeLessThan(0);
	});
});

describe('centsToTarget', () => {
	test('is zero when the frequency equals the target', () => {
		expect(centsToTarget(midiToFrequency(64), 64)).toBeCloseTo(0, 6);
	});
});

describe('centsToNeedleDeg', () => {
	test('centers at zero and clamps at the range limits', () => {
		expect(centsToNeedleDeg(0, 50)).toBe(0);
		expect(centsToNeedleDeg(25, 50)).toBeCloseTo(35, 6);
		expect(centsToNeedleDeg(-500, 50)).toBe(-70);
		expect(centsToNeedleDeg(500, 50)).toBe(70);
	});
});

describe('isInTune', () => {
	test('uses the standard window by default and the tighter window in precision mode', () => {
		expect(isInTune(4.9, false)).toBe(true);
		expect(isInTune(-5.1, false)).toBe(false);
		expect(isInTune(3, true)).toBe(false);
		expect(isInTune(2.4, true)).toBe(true);
	});
});

describe('TuningLockTracker', () => {
	test('locks only after the string stays in tune for the hold time', () => {
		const t = new TuningLockTracker(600);
		expect(t.update(true, 0)).toBe(false);
		expect(t.update(true, 300)).toBe(false);
		expect(t.update(true, 600)).toBe(true);
	});

	test('a drop out of tune restarts the hold timer', () => {
		const t = new TuningLockTracker(600);
		t.update(true, 0);
		t.update(false, 400);
		expect(t.update(true, 500)).toBe(false);
		expect(t.update(true, 1100)).toBe(true);
	});

	test('brief micro-glitches within the grace window do not reset progress', () => {
		const t = new TuningLockTracker(600, 75);
		t.update(true, 0);
		t.update(true, 300);
		expect(t.getProgress(300)).toBeCloseTo(0.5, 2);
		// Single 30ms noisy frame
		expect(t.update(false, 330)).toBe(false);
		expect(t.update(true, 360)).toBe(false);
		expect(t.update(true, 600)).toBe(true);
	});
});

describe('PitchSmoother', () => {
	test('rejects a single-frame octave spike via median filter', () => {
		const s = new PitchSmoother(5);
		s.push(110.0);
		s.push(110.1);
		s.push(220.0); // octave glitch
		const out = s.push(109.9);
		expect(Math.abs(out - 110)).toBeLessThan(0.5);
	});
});

describe('AutoStringSelector', () => {
	test('requires consecutive stable frames before switching strings and respects cooldown', () => {
		const sel = new AutoStringSelector(3);
		const locked = [false, false, false, false, false, false];
		const a2 = midiToFrequency(45);

		expect(sel.evaluate(a2, STANDARD, locked, 0, 100)).toBe(0);
		expect(sel.evaluate(a2, STANDARD, locked, 0, 120)).toBe(0);
		expect(sel.evaluate(a2, STANDARD, locked, 0, 140)).toBe(1);

		// Cooldown prevents immediate switch back
		sel.triggerCooldown(200, 400);
		const e2 = midiToFrequency(40);
		expect(sel.evaluate(e2, STANDARD, locked, 1, 300)).toBe(1);
		expect(sel.evaluate(e2, STANDARD, locked, 1, 400)).toBe(1);
		expect(sel.evaluate(e2, STANDARD, locked, 1, 500)).toBe(1);
	});
});
