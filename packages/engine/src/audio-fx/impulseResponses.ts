import type { CabinetIrType, ReverbIrType } from './types';

/** Deterministic PRNG (Mulberry32) so procedural IRs are identical across runs */
function mulberry32(seed: number): () => number {
	let a = seed >>> 0;
	return () => {
		a |= 0;
		a = (a + 0x6d2b79f5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/** Simple one-pole lowpass filter helper for shaping procedural IRs */
function applyOnePoleLowpass(buf: Float32Array, cutoffHz: number, sampleRate: number): void {
	const rc = 1 / (2 * Math.PI * cutoffHz);
	const dt = 1 / sampleRate;
	const alpha = dt / (rc + dt);
	let prev = 0;
	for (let i = 0; i < buf.length; i++) {
		prev += alpha * (buf[i] - prev);
		buf[i] = prev;
	}
}

/** Simple one-pole highpass filter helper for removing DC & rumble */
function applyOnePoleHighpass(buf: Float32Array, cutoffHz: number, sampleRate: number): void {
	const rc = 1 / (2 * Math.PI * cutoffHz);
	const dt = 1 / sampleRate;
	const alpha = rc / (rc + dt);
	let prevY = 0;
	let prevX = 0;
	for (let i = 0; i < buf.length; i++) {
		const y = alpha * (prevY + buf[i] - prevX);
		prevX = buf[i];
		prevY = y;
		buf[i] = y;
	}
}

/** Normalize an array of channel buffers to target peak amplitude */
function normalizeChannels(channels: Float32Array[], targetPeak = 0.85): void {
	let peak = 0;
	for (const ch of channels) {
		for (let i = 0; i < ch.length; i++) {
			const a = Math.abs(ch[i]);
			if (a > peak) peak = a;
		}
	}
	if (peak <= 1e-8) return;
	const scale = targetPeak / peak;
	for (const ch of channels) {
		for (let i = 0; i < ch.length; i++) {
			ch[i] *= scale;
		}
	}
}

interface CabinetProfile {
	durationSec: number;
	hpHz: number;
	lpHz: number;
	resonances: { freqHz: number; decaySec: number; gain: number }[];
	earlyReflectionsMs: { ms: number; gain: number }[];
	seed: number;
}

const CABINET_PROFILES: Record<Exclude<CabinetIrType, 'custom'>, CabinetProfile> = {
	'1x12_open': {
		durationSec: 0.045,
		hpHz: 95,
		lpHz: 6200,
		resonances: [
			{ freqHz: 130, decaySec: 0.014, gain: 0.35 },
			{ freqHz: 950, decaySec: 0.008, gain: 0.25 },
			{ freqHz: 2900, decaySec: 0.006, gain: 0.4 }
		],
		earlyReflectionsMs: [
			{ ms: 1.2, gain: 0.28 },
			{ ms: 2.9, gain: -0.18 },
			{ ms: 5.4, gain: 0.12 }
		],
		seed: 11201
	},
	'2x12_british': {
		durationSec: 0.05,
		hpHz: 85,
		lpHz: 5400,
		resonances: [
			{ freqHz: 115, decaySec: 0.016, gain: 0.45 },
			{ freqHz: 780, decaySec: 0.009, gain: 0.42 },
			{ freqHz: 2200, decaySec: 0.007, gain: 0.32 }
		],
		earlyReflectionsMs: [
			{ ms: 1.5, gain: 0.32 },
			{ ms: 3.3, gain: -0.22 },
			{ ms: 6.1, gain: 0.14 }
		],
		seed: 21202
	},
	'4x12_v30': {
		durationSec: 0.055,
		hpHz: 75,
		lpHz: 5500,
		resonances: [
			{ freqHz: 105, decaySec: 0.018, gain: 0.58 },
			{ freqHz: 420, decaySec: 0.01, gain: -0.22 },
			{ freqHz: 2650, decaySec: 0.007, gain: 0.48 }
		],
		earlyReflectionsMs: [
			{ ms: 1.8, gain: 0.36 },
			{ ms: 3.9, gain: -0.24 },
			{ ms: 7.2, gain: 0.16 }
		],
		seed: 41203
	},
	'4x10_bass': {
		durationSec: 0.06,
		hpHz: 42,
		lpHz: 4200,
		resonances: [
			{ freqHz: 68, decaySec: 0.024, gain: 0.65 },
			{ freqHz: 220, decaySec: 0.014, gain: 0.38 },
			{ freqHz: 1450, decaySec: 0.007, gain: 0.25 }
		],
		earlyReflectionsMs: [
			{ ms: 2.0, gain: 0.3 },
			{ ms: 4.5, gain: -0.2 }
		],
		seed: 41004
	}
};

/**
 * Pure-TS procedural cabinet speaker IR generator (returns stereo Float32Array pair).
 */
export function generateCabinetIrSamples(
	type: Exclude<CabinetIrType, 'custom'>,
	sampleRate = 48000
): [Float32Array, Float32Array] {
	const profile = CABINET_PROFILES[type] ?? CABINET_PROFILES['2x12_british'];
	const length = Math.max(256, Math.floor(profile.durationSec * sampleRate));
	const left = new Float32Array(length);
	const right = new Float32Array(length);
	const rand = mulberry32(profile.seed);

	// Direct speaker impulse
	left[0] = 1.0;
	right[0] = 0.98;

	// Cabinet body resonances + damped cone breakup noise
	for (let i = 0; i < length; i++) {
		const t = i / sampleRate;
		let res = 0;
		for (const r of profile.resonances) {
			res += r.gain * Math.sin(2 * Math.PI * r.freqHz * t) * Math.exp(-t / r.decaySec);
		}
		const env = Math.exp(-t / (profile.durationSec * 0.22));
		const noiseL = (rand() * 2 - 1) * 0.14 * env;
		const noiseR = (rand() * 2 - 1) * 0.14 * env;
		left[i] += res + noiseL;
		right[i] += res * 0.97 + noiseR;
	}

	// Internal box reflections
	for (const ref of profile.earlyReflectionsMs) {
		const idx = Math.floor((ref.ms / 1000) * sampleRate);
		if (idx > 0 && idx < length - 2) {
			left[idx] += ref.gain;
			right[Math.min(length - 1, idx + 2)] += ref.gain * 0.92;
		}
	}

	// Speaker cone physical roll-off (2-pass LP for steeper 12dB/oct slope)
	applyOnePoleHighpass(left, profile.hpHz, sampleRate);
	applyOnePoleHighpass(right, profile.hpHz, sampleRate);
	applyOnePoleLowpass(left, profile.lpHz, sampleRate);
	applyOnePoleLowpass(left, profile.lpHz, sampleRate);
	applyOnePoleLowpass(right, profile.lpHz, sampleRate);
	applyOnePoleLowpass(right, profile.lpHz, sampleRate);

	normalizeChannels([left, right], 0.8);
	return [left, right];
}

/**
 * Pure-TS procedural stereo reverb IR generator (Spring, Hall, Shimmer).
 */
export function generateReverbIrSamples(
	type: ReverbIrType,
	sampleRate = 48000
): [Float32Array, Float32Array] {
	const cfg =
		type === 'spring'
			? { durationSec: 1.35, decaySec: 0.34, lpHz: 4600, hpHz: 220, seed: 9101 }
			: type === 'shimmer'
				? { durationSec: 3.4, decaySec: 1.15, lpHz: 7400, hpHz: 180, seed: 9303 }
				: { durationSec: 2.1, decaySec: 0.62, lpHz: 5600, hpHz: 120, seed: 9202 };

	const length = Math.max(1024, Math.floor(cfg.durationSec * sampleRate));
	const left = new Float32Array(length);
	const right = new Float32Array(length);
	const rand = mulberry32(cfg.seed);

	for (let i = 0; i < length; i++) {
		const t = i / sampleRate;
		// Smooth pre-delay & attack ramp prevents harsh click and comb coloration
		const attack = Math.min(1, t / 0.018);
		const decay = Math.exp(-t / cfg.decaySec);
		// Smooth diffuse stereo tail (no metallic ring-modulation chirps)
		const tailEnv = attack * decay;
		left[i] = (rand() * 2 - 1) * tailEnv;
		right[i] = (rand() * 2 - 1) * tailEnv;
	}

	applyOnePoleHighpass(left, cfg.hpHz, sampleRate);
	applyOnePoleHighpass(right, cfg.hpHz, sampleRate);
	// 2-pass lowpass for silky, natural studio reverb damping
	applyOnePoleLowpass(left, cfg.lpHz, sampleRate);
	applyOnePoleLowpass(left, cfg.lpHz, sampleRate);
	applyOnePoleLowpass(right, cfg.lpHz, sampleRate);
	applyOnePoleLowpass(right, cfg.lpHz, sampleRate);

	normalizeChannels([left, right], 0.5);
	return [left, right];
}

export function createCabinetIrBuffer(
	ctx: BaseAudioContext,
	type: Exclude<CabinetIrType, 'custom'>
): AudioBuffer {
	const [left, right] = generateCabinetIrSamples(type, ctx.sampleRate);
	const buffer = ctx.createBuffer(2, left.length, ctx.sampleRate);
	buffer.getChannelData(0).set(left);
	buffer.getChannelData(1).set(right);
	return buffer;
}

export function createReverbIrBuffer(ctx: BaseAudioContext, type: ReverbIrType): AudioBuffer {
	const [left, right] = generateReverbIrSamples(type, ctx.sampleRate);
	const buffer = ctx.createBuffer(2, left.length, ctx.sampleRate);
	buffer.getChannelData(0).set(left);
	buffer.getChannelData(1).set(right);
	return buffer;
}

export async function decodeCustomIrBuffer(
	ctx: BaseAudioContext,
	arrayBuffer: ArrayBuffer
): Promise<AudioBuffer> {
	return await ctx.decodeAudioData(arrayBuffer.slice(0));
}
