import { describe, expect, it } from 'bun:test';
import { detectPitchMpm, frequencyToMidi, getTunerReadout } from './mpm';

function synthesizeGuitarTone(freqHz: number, sampleRate: number, numSamples: number): Float32Array {
	const buf = new Float32Array(numSamples);
	for (let i = 0; i < numSamples; i++) {
		const t = i / sampleRate;
		// Fundamental + realistic 2nd & 3rd harmonics
		buf[i] =
			0.6 * Math.sin(2 * Math.PI * freqHz * t) +
			0.25 * Math.sin(2 * Math.PI * freqHz * 2 * t) +
			0.15 * Math.sin(2 * Math.PI * freqHz * 3 * t);
	}
	return buf;
}

describe('detectPitchMpm (McLeod Pitch Method)', () => {
	const SAMPLE_RATE = 48000;
	const WINDOW_SIZE = 2048;

	const STANDARD_STRINGS = [
		{ name: 'E2', freq: 82.4069 },
		{ name: 'A2', freq: 110.0 },
		{ name: 'D3', freq: 146.8324 },
		{ name: 'G3', freq: 195.9977 },
		{ name: 'B3', freq: 246.9417 },
		{ name: 'E4', freq: 329.6276 }
	];

	for (const str of STANDARD_STRINGS) {
		it(`detects ${str.name} (${str.freq.toFixed(2)} Hz) within 2 cents`, () => {
			const samples = synthesizeGuitarTone(str.freq, SAMPLE_RATE, WINDOW_SIZE);
			const res = detectPitchMpm(samples, SAMPLE_RATE);

			expect(res.clarity).toBeGreaterThan(0.95);
			const expectedMidi = frequencyToMidi(str.freq);
			const centsError = Math.abs(res.midiFloat - expectedMidi) * 100;
			expect(centsError).toBeLessThan(2);

			const readout = getTunerReadout(res.frequencyHz);
			expect(readout.noteName).toBe(str.name);
		});
	}

	it('handles strong 2nd harmonic without jumping up an octave', () => {
		const freq = 82.4069; // Low E2
		const buf = new Float32Array(4096);
		for (let i = 0; i < buf.length; i++) {
			const t = i / SAMPLE_RATE;
			// Realistic fresh guitar pluck where 2nd harmonic is slightly stronger than fundamental + DC offset
			buf[i] =
				0.15 +
				0.42 * Math.sin(2 * Math.PI * freq * t) +
				0.55 * Math.sin(2 * Math.PI * freq * 2 * t) +
				0.2 * Math.sin(2 * Math.PI * freq * 3 * t);
		}
		const res = detectPitchMpm(buf, SAMPLE_RATE);
		const expectedMidi = frequencyToMidi(freq);
		const centsError = Math.abs(res.midiFloat - expectedMidi) * 100;
		expect(centsError).toBeLessThan(1.5);
	});

	it('detects Drop C / Low B1 (61.74 Hz) accurately with 4096-sample window', () => {
		const freq = 61.7354;
		const samples = synthesizeGuitarTone(freq, SAMPLE_RATE, 4096);
		const res = detectPitchMpm(samples, SAMPLE_RATE);
		expect(res.clarity).toBeGreaterThan(0.95);
		const centsError = Math.abs(res.midiFloat - frequencyToMidi(freq)) * 100;
		expect(centsError).toBeLessThan(1.5);
	});

	it('returns clarity 0 for silence', () => {
		const silence = new Float32Array(WINDOW_SIZE);
		const res = detectPitchMpm(silence, SAMPLE_RATE);
		expect(res.frequencyHz).toBe(0);
		expect(res.clarity).toBe(0);
	});
});
