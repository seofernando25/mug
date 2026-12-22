import { describe, expect, it } from 'bun:test';
import {
	buildRoutingPlan,
	createBitcrusherCurve,
	createDefaultNodeConfig,
	createFuzzCurve,
	createOverdriveCurve,
	createTubeAmpCurve,
	FACTORY_TONE_PRESETS,
	generateCabinetIrSamples,
	generateReverbIrSamples,
	TONE_NODE_DEFINITIONS,
	validateTonePreset
} from '../index';

describe('audio-fx presets & routing', () => {
	it('all 36 factory tone presets have valid schemas and known node types', () => {
		expect(FACTORY_TONE_PRESETS.length).toBe(36);
		for (const preset of FACTORY_TONE_PRESETS) {
			const validated = validateTonePreset(preset);
			expect(validated).not.toBeNull();
			expect(validated?.nodes.length).toBeGreaterThan(0);
			for (const node of preset.nodes) {
				expect(node.type in TONE_NODE_DEFINITIONS).toBe(true);
			}
		}
	});

	it('rejects invalid preset JSON payloads cleanly', () => {
		expect(validateTonePreset(null)).toBeNull();
		expect(validateTonePreset({ id: 'x', name: 'bad', layout: 'invalid', nodes: [] })).toBeNull();
		expect(
			validateTonePreset({
				id: 'x',
				name: 'bad-node',
				layout: 'series',
				nodes: [{ id: '1', type: 'nonexistent', stage: 'pre', bypassed: false, params: {} }]
			})
		).toBeNull();
	});

	it('compiles series, dual_amp, and parallel_wet_dry routing plans accurately', () => {
		const seriesPreset = FACTORY_TONE_PRESETS.find((p) => p.layout === 'series')!;
		const seriesPlan = buildRoutingPlan(seriesPreset);
		expect(seriesPlan.layout).toBe('series');
		expect(seriesPlan.ampAIds.length).toBeGreaterThan(0);
		expect(seriesPlan.ampBIds.length).toBe(0);

		const dualPreset = FACTORY_TONE_PRESETS.find((p) => p.layout === 'dual_amp')!;
		const dualPlan = buildRoutingPlan(dualPreset);
		expect(dualPlan.layout).toBe('dual_amp');
		expect(dualPlan.ampAIds.length).toBeGreaterThan(0);
		expect(dualPlan.ampBIds.length).toBeGreaterThan(0);
		expect(dualPlan.cabAIds.length).toBeGreaterThan(0);
		expect(dualPlan.cabBIds.length).toBeGreaterThan(0);

		const parallelPreset = FACTORY_TONE_PRESETS.find((p) => p.layout === 'parallel_wet_dry')!;
		const parallelPlan = buildRoutingPlan(parallelPreset);
		expect(parallelPlan.layout).toBe('parallel_wet_dry');
		expect(parallelPlan.loopIds.length).toBeGreaterThan(0);
		expect(parallelPlan.rackIds.length).toBeGreaterThan(0);
	});

	it('createDefaultNodeConfig populates all default parameter keys', () => {
		const cfg = createDefaultNodeConfig('amp_head', 'amp', 'B');
		expect(cfg.type).toBe('amp_head');
		expect(cfg.stage).toBe('amp');
		expect(cfg.channel).toBe('B');
		expect(cfg.params.voicing).toBe('clean');
		expect(typeof cfg.params.gain).toBe('number');
	});
});

describe('audio-fx waveshaper curves', () => {
	it('keeps overdrive, fuzz, and tube amp curves finite and bounded in [-1, 1]', () => {
		const curves = [
			createOverdriveCurve(0.8),
			createFuzzCurve(0.95),
			createBitcrusherCurve(4.5),
			createTubeAmpCurve(0.2, 'clean'),
			createTubeAmpCurve(0.6, 'crunch'),
			createTubeAmpCurve(0.95, 'high_gain'),
			createTubeAmpCurve(0.5, 'bass')
		];

		for (const curve of curves) {
			expect(curve.length).toBe(2048);
			let maxAbs = 0;
			for (let i = 0; i < curve.length; i++) {
				const v = curve[i];
				expect(Number.isFinite(v)).toBe(true);
				expect(v).toBeGreaterThanOrEqual(-1);
				expect(v).toBeLessThanOrEqual(1);
				if (Math.abs(v) > maxAbs) maxAbs = Math.abs(v);
			}
			expect(maxAbs).toBeGreaterThan(0.3);
		}
	});

	it('has strictly zero DC offset at silence (x = 0) across all amp voicings', () => {
		const voicings = ['clean', 'crunch', 'high_gain', 'bass'] as const;
		for (const v of voicings) {
			const curve = createTubeAmpCurve(0.85, v, 2049);
			const centerVal = curve[1024]; // exact x = 0 sample
			expect(Math.abs(centerVal)).toBeLessThan(1e-5);
		}
	});
});

describe('audio-fx procedural impulse responses', () => {
	it('generates finite, non-zero, decaying stereo cabinet IRs', () => {
		const cabTypes = ['1x12_open', '2x12_british', '4x12_v30', '4x10_bass'] as const;
		for (const type of cabTypes) {
			const [left, right] = generateCabinetIrSamples(type, 48000);
			expect(left.length).toBeGreaterThan(256);
			expect(right.length).toBe(left.length);

			let earlyEnergy = 0;
			let tailEnergy = 0;
			const split = Math.floor(left.length * 0.25);
			for (let i = 0; i < left.length; i++) {
				expect(Number.isFinite(left[i])).toBe(true);
				expect(Number.isFinite(right[i])).toBe(true);
				if (i < split) earlyEnergy += left[i] ** 2;
				else if (i > left.length - split) tailEnergy += left[i] ** 2;
			}
			expect(earlyEnergy).toBeGreaterThan(0.1);
			expect(earlyEnergy).toBeGreaterThan(tailEnergy);
		}
	});

	it('generates finite, non-zero, decaying stereo reverb IRs', () => {
		const verbTypes = ['spring', 'hall', 'shimmer'] as const;
		for (const type of verbTypes) {
			const [left, right] = generateReverbIrSamples(type, 48000);
			expect(left.length).toBeGreaterThan(10000);
			expect(right.length).toBe(left.length);

			let firstQuarter = 0;
			let lastQuarter = 0;
			const q = Math.floor(left.length / 4);
			for (let i = 0; i < left.length; i++) {
				expect(Number.isFinite(left[i])).toBe(true);
				expect(Number.isFinite(right[i])).toBe(true);
				if (i < q) firstQuarter += left[i] ** 2;
				if (i >= left.length - q) lastQuarter += left[i] ** 2;
			}
			expect(firstQuarter).toBeGreaterThan(1);
			expect(firstQuarter).toBeGreaterThan(lastQuarter);
		}
	});
});
