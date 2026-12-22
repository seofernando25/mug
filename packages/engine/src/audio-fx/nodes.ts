import { createReverbIrBuffer } from './impulseResponses';
import type {
	AmpVoicing,
	CabinetIrType,
	IToneNode,
	ReverbIrType,
	ToneNodeConfig
} from './types';

const CURVE_SAMPLES = 2048;

/** Asymmetric soft-clipping Tube Screamer overdrive transfer curve in [-1, 1] */
export function createOverdriveCurve(
	drive: number,
	samples = CURVE_SAMPLES
): Float32Array<ArrayBuffer> {
	const curve = new Float32Array(new ArrayBuffer(samples * 4));
	const k = 1 + Math.max(0, Math.min(1, drive)) * 28;
	for (let i = 0; i < samples; i++) {
		const x = (i * 2) / (samples - 1) - 1;
		// Slight asymmetry adds warm even harmonics
		const shaped = x >= 0 ? Math.tanh(k * x * 1.12) : Math.tanh(k * x * 0.92);
		curve[i] = Math.max(-1, Math.min(1, shaped));
	}
	return curve;
}

/** Hard-clipping Muff-style fuzz transfer curve in [-1, 1] */
export function createFuzzCurve(
	drive: number,
	samples = CURVE_SAMPLES
): Float32Array<ArrayBuffer> {
	const curve = new Float32Array(new ArrayBuffer(samples * 4));
	const k = 4 + Math.max(0, Math.min(1, drive)) * 70;
	for (let i = 0; i < samples; i++) {
		const x = (i * 2) / (samples - 1) - 1;
		const boosted = x * k;
		const clipped = Math.tanh(boosted) * 0.78 + Math.max(-1, Math.min(1, boosted)) * 0.22;
		curve[i] = Math.max(-1, Math.min(1, clipped));
	}
	return curve;
}

/** Tube preamp saturation curve tailored to amp voicing — strictly zero-DC at x=0. */
export function createTubeAmpCurve(
	gain: number,
	voicing: AmpVoicing,
	samples = CURVE_SAMPLES
): Float32Array<ArrayBuffer> {
	const curve = new Float32Array(new ArrayBuffer(samples * 4));
	const g = Math.max(0, Math.min(1, gain));
	const mult =
		voicing === 'high_gain'
			? 2.2 + g * 24
			: voicing === 'crunch'
				? 1.3 + g * 12
				: voicing === 'bass'
					? 1.0 + g * 5
					: 1.0 + g * 2.6;

	// Subtle triode asymmetry with exact DC cancellation so silence (x=0) maps to 0.0
	const bias = voicing === 'high_gain' ? 0.06 : voicing === 'crunch' ? 0.035 : 0.015;
	const dc = Math.tanh(bias * mult);
	const posMax = Math.tanh((1 + bias) * mult) - dc;
	const negMin = Math.tanh((-1 + bias) * mult) - dc;
	const norm = Math.max(Math.abs(posMax), Math.abs(negMin), 1e-6);

	for (let i = 0; i < samples; i++) {
		const x = (i * 2) / (samples - 1) - 1;
		const v = (Math.tanh((x + bias) * mult) - dc) / norm;
		curve[i] = Math.max(-1, Math.min(1, v));
	}
	return curve;
}

/**
 * Base class providing click-free bypass switching (dry vs wet path).
 */
abstract class BaseToneNode implements IToneNode {
	readonly config: ToneNodeConfig;
	readonly input: GainNode;
	readonly output: GainNode;
	protected readonly ctx: AudioContext;
	protected readonly dryBypassGain: GainNode;
	protected readonly wetActiveGain: GainNode;

	constructor(ctx: AudioContext, config: ToneNodeConfig) {
		this.ctx = ctx;
		this.config = config;
		this.input = ctx.createGain();
		this.output = ctx.createGain();
		this.dryBypassGain = ctx.createGain();
		this.wetActiveGain = ctx.createGain();

		this.input.connect(this.dryBypassGain);
		this.dryBypassGain.connect(this.output);
		this.wetActiveGain.connect(this.output);

		this.applyBypassState(config.bypassed);
	}

	private applyBypassState(bypassed: boolean): void {
		const now = this.ctx.currentTime;
		this.dryBypassGain.gain.setTargetAtTime(bypassed ? 1 : 0, now, 0.008);
		this.wetActiveGain.gain.setTargetAtTime(bypassed ? 0 : 1, now, 0.008);
	}

	setBypassed(bypassed: boolean): void {
		this.config.bypassed = bypassed;
		this.applyBypassState(bypassed);
	}

	abstract setParam(key: string, value: number | string): void;

	dispose(): void {
		this.input.disconnect();
		this.output.disconnect();
		this.dryBypassGain.disconnect();
		this.wetActiveGain.disconnect();
	}
}

/**
 * Studio-grade envelope noise gate with hysteresis (eliminates chatter on sustaining
 * guitar chords), attack/hold/release state machine, and soft floor attenuation (-66 dB).
 */
export class NoiseGateNode extends BaseToneNode {
	private gateGain: GainNode;
	private sidechainHpf: BiquadFilterNode;
	private analyser: AnalyserNode;
	private buf: Float32Array<ArrayBuffer>;
	private thresholdDb = -48;
	private hysteresisDb = 6;
	private attackSec = 0.003;
	private holdSec = 0.05;
	private releaseSec = 0.1;
	private isOpen = false;
	private holdUntilSec = 0;
	private currentGain = 0.0005;
	private timerId: ReturnType<typeof setInterval>;

	constructor(ctx: AudioContext, config: ToneNodeConfig) {
		super(ctx, config);
		this.gateGain = ctx.createGain();
		this.gateGain.gain.value = 1;

		// High-pass sidechain detector at 75 Hz so 50/60 Hz mains hum doesn't falsely open the gate
		this.sidechainHpf = ctx.createBiquadFilter();
		this.sidechainHpf.type = 'highpass';
		this.sidechainHpf.frequency.value = 75;

		this.analyser = ctx.createAnalyser();
		this.analyser.fftSize = 256;
		this.buf = new Float32Array(new ArrayBuffer(this.analyser.fftSize * 4));

		this.input.connect(this.sidechainHpf);
		this.sidechainHpf.connect(this.analyser);
		this.input.connect(this.gateGain);
		this.gateGain.connect(this.wetActiveGain);

		this.setParam('threshold', Number(config.params.threshold ?? -48));
		this.setParam('attack', Number(config.params.attack ?? 0.003));
		this.setParam('hold', Number(config.params.hold ?? 0.05));
		this.setParam('release', Number(config.params.release ?? 0.1));

		// Fast 5ms envelope update for tight palm-mute tracking
		this.timerId = setInterval(() => this.tick(), 5);
	}

	private tick(): void {
		this.analyser.getFloatTimeDomainData(this.buf);
		let sumSq = 0;
		let peak = 0;
		for (let i = 0; i < this.buf.length; i++) {
			const v = this.buf[i];
			sumSq += v * v;
			const a = Math.abs(v);
			if (a > peak) peak = a;
		}
		// Blend RMS (smooth sustain) with peak (fast transient opening on pick attack)
		const rms = Math.sqrt(sumSq / this.buf.length);
		const level = Math.max(rms, peak * 0.6);
		const db = level > 1e-6 ? 20 * Math.log10(level) : -120;
		const now = this.ctx.currentTime;

		if (db >= this.thresholdDb) {
			this.isOpen = true;
			this.holdUntilSec = now + this.holdSec;
		} else if (this.isOpen && db < this.thresholdDb - this.hysteresisDb && now >= this.holdUntilSec) {
			this.isOpen = false;
		}

		const target = this.isOpen ? 1 : 0.0005;
		const tc = this.isOpen ? Math.max(0.001, this.attackSec) : Math.max(0.015, this.releaseSec * 0.45);
		this.currentGain = target;
		this.gateGain.gain.setTargetAtTime(target, now, tc);
	}

	getGateState(): { open: boolean; gain: number } {
		return { open: this.isOpen, gain: this.currentGain };
	}

	setParam(key: string, value: number | string): void {
		this.config.params[key] = value;
		const num = Number(value);
		if (key === 'threshold') this.thresholdDb = num;
		if (key === 'attack') this.attackSec = Math.max(0.001, Math.min(0.05, num));
		if (key === 'hold') this.holdSec = Math.max(0.005, Math.min(0.4, num));
		if (key === 'release') this.releaseSec = Math.max(0.015, Math.min(0.6, num));
	}

	override dispose(): void {
		clearInterval(this.timerId);
		this.gateGain.disconnect();
		this.sidechainHpf.disconnect();
		this.analyser.disconnect();
		super.dispose();
	}
}

export class CompressorNodeFx extends BaseToneNode {
	private comp: DynamicsCompressorNode;
	private makeup: GainNode;

	constructor(ctx: AudioContext, config: ToneNodeConfig) {
		super(ctx, config);
		this.comp = ctx.createDynamicsCompressor();
		this.makeup = ctx.createGain();
		this.comp.knee.value = 12;
		this.comp.release.value = 0.14;

		this.input.connect(this.comp);
		this.comp.connect(this.makeup);
		this.makeup.connect(this.wetActiveGain);

		this.setParam('threshold', Number(config.params.threshold ?? -22));
		this.setParam('ratio', Number(config.params.ratio ?? 4));
		this.setParam('attack', Number(config.params.attack ?? 0.01));
		this.setParam('makeup', Number(config.params.makeup ?? 1.25));
	}

	setParam(key: string, value: number | string): void {
		this.config.params[key] = value;
		const now = this.ctx.currentTime;
		const num = Number(value);
		if (key === 'threshold') this.comp.threshold.setTargetAtTime(num, now, 0.01);
		if (key === 'ratio') this.comp.ratio.setTargetAtTime(Math.max(1, num), now, 0.01);
		if (key === 'attack') this.comp.attack.setTargetAtTime(Math.max(0.001, num), now, 0.01);
		if (key === 'makeup') this.makeup.gain.setTargetAtTime(Math.max(0.1, num), now, 0.01);
	}

	override dispose(): void {
		this.comp.disconnect();
		this.makeup.disconnect();
		super.dispose();
	}
}

export class OverdriveNode extends BaseToneNode {
	private preHpf: BiquadFilterNode;
	private midHump: BiquadFilterNode;
	private shaper: WaveShaperNode;
	private toneLpf: BiquadFilterNode;
	private levelGain: GainNode;

	constructor(ctx: AudioContext, config: ToneNodeConfig) {
		super(ctx, config);
		this.preHpf = ctx.createBiquadFilter();
		this.preHpf.type = 'highpass';
		this.preHpf.frequency.value = 140;

		this.midHump = ctx.createBiquadFilter();
		this.midHump.type = 'peaking';
		this.midHump.frequency.value = 720;
		this.midHump.Q.value = 1.1;
		this.midHump.gain.value = 4.5;

		this.shaper = ctx.createWaveShaper();
		this.shaper.oversample = '4x';

		this.toneLpf = ctx.createBiquadFilter();
		this.toneLpf.type = 'lowpass';

		this.levelGain = ctx.createGain();

		this.input.connect(this.preHpf);
		this.preHpf.connect(this.midHump);
		this.midHump.connect(this.shaper);
		this.shaper.connect(this.toneLpf);
		this.toneLpf.connect(this.levelGain);
		this.levelGain.connect(this.wetActiveGain);

		this.setParam('drive', Number(config.params.drive ?? 0.45));
		this.setParam('tone', Number(config.params.tone ?? 3200));
		this.setParam('level', Number(config.params.level ?? 1.0));
	}

	setParam(key: string, value: number | string): void {
		this.config.params[key] = value;
		const num = Number(value);
		const now = this.ctx.currentTime;
		if (key === 'drive') this.shaper.curve = createOverdriveCurve(num);
		if (key === 'tone') this.toneLpf.frequency.setTargetAtTime(num, now, 0.01);
		if (key === 'level') this.levelGain.gain.setTargetAtTime(num, now, 0.01);
	}

	override dispose(): void {
		this.preHpf.disconnect();
		this.midHump.disconnect();
		this.shaper.disconnect();
		this.toneLpf.disconnect();
		this.levelGain.disconnect();
		super.dispose();
	}
}

export class FuzzNode extends BaseToneNode {
	private shaper: WaveShaperNode;
	private toneFilter: BiquadFilterNode;
	private levelGain: GainNode;

	constructor(ctx: AudioContext, config: ToneNodeConfig) {
		super(ctx, config);
		this.shaper = ctx.createWaveShaper();
		this.shaper.oversample = '4x';
		this.toneFilter = ctx.createBiquadFilter();
		this.toneFilter.type = 'lowpass';
		this.levelGain = ctx.createGain();

		this.input.connect(this.shaper);
		this.shaper.connect(this.toneFilter);
		this.toneFilter.connect(this.levelGain);
		this.levelGain.connect(this.wetActiveGain);

		this.setParam('drive', Number(config.params.drive ?? 0.7));
		this.setParam('tone', Number(config.params.tone ?? 2400));
		this.setParam('level', Number(config.params.level ?? 0.9));
	}

	setParam(key: string, value: number | string): void {
		this.config.params[key] = value;
		const num = Number(value);
		const now = this.ctx.currentTime;
		if (key === 'drive') this.shaper.curve = createFuzzCurve(num);
		if (key === 'tone') this.toneFilter.frequency.setTargetAtTime(num, now, 0.01);
		if (key === 'level') this.levelGain.gain.setTargetAtTime(num, now, 0.01);
	}

	override dispose(): void {
		this.shaper.disconnect();
		this.toneFilter.disconnect();
		this.levelGain.disconnect();
		super.dispose();
	}
}

export class AutoWahNode extends BaseToneNode {
	private filter: BiquadFilterNode;
	private lfo: OscillatorNode;
	private lfoGain: GainNode;

	constructor(ctx: AudioContext, config: ToneNodeConfig) {
		super(ctx, config);
		this.filter = ctx.createBiquadFilter();
		this.filter.type = 'bandpass';
		this.filter.frequency.value = 1100;

		this.lfo = ctx.createOscillator();
		this.lfo.type = 'sine';
		this.lfoGain = ctx.createGain();

		this.lfo.connect(this.lfoGain);
		this.lfoGain.connect(this.filter.frequency);
		this.lfo.start();

		this.input.connect(this.filter);
		this.filter.connect(this.wetActiveGain);

		this.setParam('rate', Number(config.params.rate ?? 1.8));
		this.setParam('depth', Number(config.params.depth ?? 900));
		this.setParam('q', Number(config.params.q ?? 4.5));
	}

	setParam(key: string, value: number | string): void {
		this.config.params[key] = value;
		const num = Number(value);
		const now = this.ctx.currentTime;
		if (key === 'rate') this.lfo.frequency.setTargetAtTime(num, now, 0.01);
		if (key === 'depth') {
			// Keep sweep strictly positive above 150 Hz to avoid negative-frequency clamping artifacts
			const safeDepth = Math.min(num, 900);
			this.lfoGain.gain.setTargetAtTime(safeDepth, now, 0.01);
		}
		if (key === 'q') this.filter.Q.setTargetAtTime(num, now, 0.01);
	}

	override dispose(): void {
		try {
			this.lfo.stop();
		} catch {
			// Ignore
		}
		this.lfo.disconnect();
		this.lfoGain.disconnect();
		this.filter.disconnect();
		super.dispose();
	}
}

export class AmpHeadNode extends BaseToneNode {
	private preGain: GainNode;
	private stage1: WaveShaperNode;
	private interStageHpf: BiquadFilterNode;
	private stage2: WaveShaperNode;
	private bassEq: BiquadFilterNode;
	private midEq: BiquadFilterNode;
	private trebleEq: BiquadFilterNode;
	private presenceEq: BiquadFilterNode;
	private masterGain: GainNode;
	private voicing: AmpVoicing = 'clean';
	private gainAmount = 0.35;

	constructor(ctx: AudioContext, config: ToneNodeConfig) {
		super(ctx, config);
		this.preGain = ctx.createGain();
		this.stage1 = ctx.createWaveShaper();
		this.stage1.oversample = '4x';
		this.interStageHpf = ctx.createBiquadFilter();
		this.interStageHpf.type = 'highpass';
		this.interStageHpf.frequency.value = 90;

		this.stage2 = ctx.createWaveShaper();
		this.stage2.oversample = '4x';

		this.bassEq = ctx.createBiquadFilter();
		this.bassEq.type = 'lowshelf';
		this.bassEq.frequency.value = 120;

		this.midEq = ctx.createBiquadFilter();
		this.midEq.type = 'peaking';
		this.midEq.frequency.value = 750;
		this.midEq.Q.value = 0.9;

		this.trebleEq = ctx.createBiquadFilter();
		this.trebleEq.type = 'highshelf';
		this.trebleEq.frequency.value = 2600;

		this.presenceEq = ctx.createBiquadFilter();
		this.presenceEq.type = 'peaking';
		this.presenceEq.frequency.value = 4600;
		this.presenceEq.Q.value = 1.2;

		this.masterGain = ctx.createGain();

		this.input.connect(this.preGain);
		this.preGain.connect(this.stage1);
		this.stage1.connect(this.interStageHpf);
		this.interStageHpf.connect(this.stage2);
		this.stage2.connect(this.bassEq);
		this.bassEq.connect(this.midEq);
		this.midEq.connect(this.trebleEq);
		this.trebleEq.connect(this.presenceEq);
		this.presenceEq.connect(this.masterGain);
		this.masterGain.connect(this.wetActiveGain);

		this.setParam('voicing', String(config.params.voicing ?? 'clean'));
		this.setParam('gain', Number(config.params.gain ?? 0.35));
		this.setParam('bass', Number(config.params.bass ?? 1));
		this.setParam('mid', Number(config.params.mid ?? 0));
		this.setParam('treble', Number(config.params.treble ?? 2));
		this.setParam('presence', Number(config.params.presence ?? 1));
		this.setParam('master', Number(config.params.master ?? 0.9));
	}

	private refreshSaturation(): void {
		const now = this.ctx.currentTime;
		const inputBoost =
			this.voicing === 'high_gain'
				? 1.3 + this.gainAmount * 2.4
				: this.voicing === 'crunch'
					? 1.05 + this.gainAmount * 1.5
					: 0.85 + this.gainAmount * 0.75;
		this.preGain.gain.setTargetAtTime(inputBoost, now, 0.01);
		this.interStageHpf.frequency.setTargetAtTime(
			this.voicing === 'bass' ? 42 : this.voicing === 'high_gain' ? 115 : 75,
			now,
			0.01
		);
		this.stage1.curve = createTubeAmpCurve(this.gainAmount, this.voicing);
		this.stage2.curve = createTubeAmpCurve(this.gainAmount * 0.55, this.voicing);
	}

	setParam(key: string, value: number | string): void {
		this.config.params[key] = value;
		const now = this.ctx.currentTime;
		if (key === 'voicing') {
			this.voicing = value as AmpVoicing;
			this.refreshSaturation();
			return;
		}
		const num = Number(value);
		if (key === 'gain') {
			this.gainAmount = num;
			this.refreshSaturation();
		} else if (key === 'bass') {
			this.bassEq.gain.setTargetAtTime(num, now, 0.01);
		} else if (key === 'mid') {
			this.midEq.gain.setTargetAtTime(num, now, 0.01);
		} else if (key === 'treble') {
			this.trebleEq.gain.setTargetAtTime(num, now, 0.01);
		} else if (key === 'presence') {
			this.presenceEq.gain.setTargetAtTime(num, now, 0.01);
		} else if (key === 'master') {
			this.masterGain.gain.setTargetAtTime(num, now, 0.01);
		}
	}

	override dispose(): void {
		this.preGain.disconnect();
		this.stage1.disconnect();
		this.interStageHpf.disconnect();
		this.stage2.disconnect();
		this.bassEq.disconnect();
		this.midEq.disconnect();
		this.trebleEq.disconnect();
		this.presenceEq.disconnect();
		this.masterGain.disconnect();
		super.dispose();
	}
}

export class ChorusNode extends BaseToneNode {
	private delay: DelayNode;
	private lfo: OscillatorNode;
	private lfoGain: GainNode;
	private dryGain: GainNode;
	private wetGain: GainNode;

	constructor(ctx: AudioContext, config: ToneNodeConfig) {
		super(ctx, config);
		this.delay = ctx.createDelay(0.05);
		this.delay.delayTime.value = 0.016;

		this.lfo = ctx.createOscillator();
		this.lfo.type = 'sine';
		this.lfoGain = ctx.createGain();
		this.dryGain = ctx.createGain();
		this.wetGain = ctx.createGain();

		this.lfo.connect(this.lfoGain);
		this.lfoGain.connect(this.delay.delayTime);
		this.lfo.start();

		this.input.connect(this.dryGain);
		this.input.connect(this.delay);
		this.delay.connect(this.wetGain);
		this.dryGain.connect(this.wetActiveGain);
		this.wetGain.connect(this.wetActiveGain);

		this.setParam('rate', Number(config.params.rate ?? 0.85));
		this.setParam('depth', Number(config.params.depth ?? 0.003));
		this.setParam('mix', Number(config.params.mix ?? 0.38));
	}

	setParam(key: string, value: number | string): void {
		this.config.params[key] = value;
		const num = Number(value);
		const now = this.ctx.currentTime;
		if (key === 'rate') this.lfo.frequency.setTargetAtTime(num, now, 0.01);
		if (key === 'depth') this.lfoGain.gain.setTargetAtTime(num, now, 0.01);
		if (key === 'mix') {
			const m = Math.max(0, Math.min(1, num));
			this.dryGain.gain.setTargetAtTime(1 - m * 0.4, now, 0.01);
			this.wetGain.gain.setTargetAtTime(m, now, 0.01);
		}
	}

	override dispose(): void {
		try {
			this.lfo.stop();
		} catch {
			// Ignore
		}
		this.lfo.disconnect();
		this.lfoGain.disconnect();
		this.delay.disconnect();
		this.dryGain.disconnect();
		this.wetGain.disconnect();
		super.dispose();
	}
}

export class DelayNodeFx extends BaseToneNode {
	private delay: DelayNode;
	private feedback: GainNode;
	private damping: BiquadFilterNode;
	private dryGain: GainNode;
	private wetGain: GainNode;

	constructor(ctx: AudioContext, config: ToneNodeConfig) {
		super(ctx, config);
		this.delay = ctx.createDelay(2.0);
		this.feedback = ctx.createGain();
		this.damping = ctx.createBiquadFilter();
		this.damping.type = 'lowpass';
		this.dryGain = ctx.createGain();
		this.wetGain = ctx.createGain();

		this.input.connect(this.dryGain);
		this.dryGain.connect(this.wetActiveGain);

		this.input.connect(this.delay);
		this.delay.connect(this.damping);
		this.damping.connect(this.feedback);
		this.feedback.connect(this.delay);
		this.damping.connect(this.wetGain);
		this.wetGain.connect(this.wetActiveGain);

		this.setParam('time', Number(config.params.time ?? 0.34));
		this.setParam('feedback', Number(config.params.feedback ?? 0.35));
		this.setParam('damping', Number(config.params.damping ?? 3000));
		this.setParam('mix', Number(config.params.mix ?? 0.28));
	}

	setParam(key: string, value: number | string): void {
		this.config.params[key] = value;
		const num = Number(value);
		const now = this.ctx.currentTime;
		if (key === 'time') this.delay.delayTime.setTargetAtTime(Math.max(0.02, num), now, 0.02);
		if (key === 'feedback')
			this.feedback.gain.setTargetAtTime(Math.max(0, Math.min(0.9, num)), now, 0.01);
		if (key === 'damping') this.damping.frequency.setTargetAtTime(num, now, 0.01);
		if (key === 'mix') {
			const m = Math.max(0, Math.min(1, num));
			this.dryGain.gain.setTargetAtTime(1 - m * 0.35, now, 0.01);
			this.wetGain.gain.setTargetAtTime(m, now, 0.01);
		}
	}

	override dispose(): void {
		this.delay.disconnect();
		this.feedback.disconnect();
		this.damping.disconnect();
		this.dryGain.disconnect();
		this.wetGain.disconnect();
		super.dispose();
	}
}

export class TremoloNode extends BaseToneNode {
	private ampGain: GainNode;
	private lfo: OscillatorNode;
	private lfoDepth: GainNode;

	constructor(ctx: AudioContext, config: ToneNodeConfig) {
		super(ctx, config);
		this.ampGain = ctx.createGain();
		this.ampGain.gain.value = 1;
		this.lfo = ctx.createOscillator();
		this.lfo.type = 'sine';
		this.lfoDepth = ctx.createGain();

		this.lfo.connect(this.lfoDepth);
		this.lfoDepth.connect(this.ampGain.gain);
		this.lfo.start();

		this.input.connect(this.ampGain);
		this.ampGain.connect(this.wetActiveGain);

		this.setParam('rate', Number(config.params.rate ?? 4.5));
		this.setParam('depth', Number(config.params.depth ?? 0.5));
	}

	setParam(key: string, value: number | string): void {
		this.config.params[key] = value;
		const num = Number(value);
		const now = this.ctx.currentTime;
		if (key === 'rate') this.lfo.frequency.setTargetAtTime(num, now, 0.01);
		if (key === 'depth') {
			const d = Math.max(0, Math.min(1, num));
			this.ampGain.gain.setTargetAtTime(1 - d * 0.45, now, 0.01);
			this.lfoDepth.gain.setTargetAtTime(d * 0.45, now, 0.01);
		}
	}

	override dispose(): void {
		try {
			this.lfo.stop();
		} catch {
			// Ignore
		}
		this.lfo.disconnect();
		this.lfoDepth.disconnect();
		this.ampGain.disconnect();
		super.dispose();
	}
}

interface CabinetFilterSpec {
	hpHz: number;
	thumpHz: number;
	thumpDb: number;
	midHz: number;
	midDb: number;
	midQ: number;
	presenceHz: number;
	presenceDb: number;
	lpHz: number;
}

const CABINET_SPECS: Record<Exclude<CabinetIrType, 'custom'>, CabinetFilterSpec> = {
	'1x12_open': {
		hpHz: 85,
		thumpHz: 125,
		thumpDb: 2.5,
		midHz: 680,
		midDb: -1.5,
		midQ: 0.85,
		presenceHz: 2800,
		presenceDb: 3.0,
		lpHz: 5600
	},
	'2x12_british': {
		hpHz: 80,
		thumpHz: 115,
		thumpDb: 3.2,
		midHz: 850,
		midDb: 2.2,
		midQ: 1.0,
		presenceHz: 2400,
		presenceDb: 2.5,
		lpHz: 5100
	},
	'4x12_v30': {
		hpHz: 75,
		thumpHz: 105,
		thumpDb: 4.0,
		midHz: 420,
		midDb: -2.8,
		midQ: 1.1,
		presenceHz: 2650,
		presenceDb: 3.8,
		lpHz: 4900
	},
	'4x10_bass': {
		hpHz: 38,
		thumpHz: 72,
		thumpDb: 4.2,
		midHz: 320,
		midDb: -1.2,
		midQ: 0.9,
		presenceHz: 1600,
		presenceDb: 2.0,
		lpHz: 3800
	}
};

/**
 * Analog-modeled multi-stage guitar speaker cabinet simulator (zero metallic ringing,
 * crisp 24 dB/oct speaker-cone roll-off) with seamless switchover to ConvolverNode
 * whenever the user loads a custom .wav cabinet impulse response.
 */
export class CabinetNode extends BaseToneNode {
	private modeAnalogGain: GainNode;
	private modeCustomGain: GainNode;
	private hpf: BiquadFilterNode;
	private thump: BiquadFilterNode;
	private midContour: BiquadFilterNode;
	private presence: BiquadFilterNode;
	private coneLpf1: BiquadFilterNode;
	private coneLpf2: BiquadFilterNode;
	private convolver: ConvolverNode;
	private warmthLpf: BiquadFilterNode;
	private levelGain: GainNode;

	constructor(ctx: AudioContext, config: ToneNodeConfig, customBuffer?: AudioBuffer) {
		super(ctx, config);
		this.modeAnalogGain = ctx.createGain();
		this.modeCustomGain = ctx.createGain();

		this.hpf = ctx.createBiquadFilter();
		this.hpf.type = 'highpass';
		this.hpf.Q.value = 0.707;

		this.thump = ctx.createBiquadFilter();
		this.thump.type = 'peaking';
		this.thump.Q.value = 1.4;

		this.midContour = ctx.createBiquadFilter();
		this.midContour.type = 'peaking';

		this.presence = ctx.createBiquadFilter();
		this.presence.type = 'peaking';
		this.presence.Q.value = 1.2;

		// Cascaded 2nd-order LPFs = authentic 24 dB/oct guitar speaker cone roll-off
		this.coneLpf1 = ctx.createBiquadFilter();
		this.coneLpf1.type = 'lowpass';
		this.coneLpf1.Q.value = 0.707;

		this.coneLpf2 = ctx.createBiquadFilter();
		this.coneLpf2.type = 'lowpass';
		this.coneLpf2.Q.value = 0.707;

		this.convolver = ctx.createConvolver();
		this.warmthLpf = ctx.createBiquadFilter();
		this.warmthLpf.type = 'lowpass';
		this.warmthLpf.Q.value = 0.707;
		this.levelGain = ctx.createGain();

		// Analog modeled path
		this.input.connect(this.hpf);
		this.hpf.connect(this.thump);
		this.thump.connect(this.midContour);
		this.midContour.connect(this.presence);
		this.presence.connect(this.coneLpf1);
		this.coneLpf1.connect(this.coneLpf2);
		this.coneLpf2.connect(this.modeAnalogGain);
		this.modeAnalogGain.connect(this.warmthLpf);

		// Custom .wav IR path
		this.input.connect(this.convolver);
		this.convolver.connect(this.modeCustomGain);
		this.modeCustomGain.connect(this.warmthLpf);

		this.warmthLpf.connect(this.levelGain);
		this.levelGain.connect(this.wetActiveGain);

		if (customBuffer) {
			this.setCustomBuffer(customBuffer);
		} else {
			this.modeAnalogGain.gain.value = 1;
			this.modeCustomGain.gain.value = 0;
			this.setParam('irType', String(config.params.irType ?? '2x12_british'));
		}
		this.setParam('warmth', Number(config.params.warmth ?? 5800));
		this.setParam('level', Number(config.params.level ?? 1.0));
	}

	setCustomBuffer(buffer: AudioBuffer): void {
		this.config.params.irType = 'custom';
		this.convolver.buffer = buffer;
		const now = this.ctx.currentTime;
		this.modeAnalogGain.gain.setTargetAtTime(0, now, 0.01);
		this.modeCustomGain.gain.setTargetAtTime(1, now, 0.01);
	}

	setParam(key: string, value: number | string): void {
		this.config.params[key] = value;
		const now = this.ctx.currentTime;
		if (key === 'irType' && value !== 'custom') {
			const spec =
				CABINET_SPECS[value as Exclude<CabinetIrType, 'custom'>] ?? CABINET_SPECS['2x12_british'];
			this.hpf.frequency.setTargetAtTime(spec.hpHz, now, 0.01);
			this.thump.frequency.setTargetAtTime(spec.thumpHz, now, 0.01);
			this.thump.gain.setTargetAtTime(spec.thumpDb, now, 0.01);
			this.midContour.frequency.setTargetAtTime(spec.midHz, now, 0.01);
			this.midContour.gain.setTargetAtTime(spec.midDb, now, 0.01);
			this.midContour.Q.setTargetAtTime(spec.midQ, now, 0.01);
			this.presence.frequency.setTargetAtTime(spec.presenceHz, now, 0.01);
			this.presence.gain.setTargetAtTime(spec.presenceDb, now, 0.01);
			this.coneLpf1.frequency.setTargetAtTime(spec.lpHz, now, 0.01);
			this.coneLpf2.frequency.setTargetAtTime(spec.lpHz, now, 0.01);
			this.modeAnalogGain.gain.setTargetAtTime(1, now, 0.01);
			this.modeCustomGain.gain.setTargetAtTime(0, now, 0.01);
		} else if (key === 'warmth') {
			this.warmthLpf.frequency.setTargetAtTime(Number(value), now, 0.01);
		} else if (key === 'level') {
			this.levelGain.gain.setTargetAtTime(Number(value), now, 0.01);
		}
	}

	override dispose(): void {
		this.hpf.disconnect();
		this.thump.disconnect();
		this.midContour.disconnect();
		this.presence.disconnect();
		this.coneLpf1.disconnect();
		this.coneLpf2.disconnect();
		this.modeAnalogGain.disconnect();
		this.modeCustomGain.disconnect();
		this.convolver.disconnect();
		this.warmthLpf.disconnect();
		this.levelGain.disconnect();
		super.dispose();
	}
}

export class ReverbNode extends BaseToneNode {
	private convolver: ConvolverNode;
	private dryGain: GainNode;
	private wetGain: GainNode;

	constructor(ctx: AudioContext, config: ToneNodeConfig) {
		super(ctx, config);
		this.convolver = ctx.createConvolver();
		this.dryGain = ctx.createGain();
		this.wetGain = ctx.createGain();

		this.input.connect(this.dryGain);
		this.dryGain.connect(this.wetActiveGain);

		this.input.connect(this.convolver);
		this.convolver.connect(this.wetGain);
		this.wetGain.connect(this.wetActiveGain);

		this.setParam('irType', String(config.params.irType ?? 'hall'));
		this.setParam('mix', Number(config.params.mix ?? 0.25));
	}

	setParam(key: string, value: number | string): void {
		this.config.params[key] = value;
		const now = this.ctx.currentTime;
		if (key === 'irType') {
			this.convolver.buffer = createReverbIrBuffer(this.ctx, value as ReverbIrType);
		} else if (key === 'mix') {
			const m = Math.max(0, Math.min(1, Number(value)));
			this.dryGain.gain.setTargetAtTime(1 - m * 0.45, now, 0.015);
			this.wetGain.gain.setTargetAtTime(m, now, 0.015);
		}
	}

	override dispose(): void {
		this.convolver.disconnect();
		this.dryGain.disconnect();
		this.wetGain.disconnect();
		super.dispose();
	}
}

export class GraphicEqNode extends BaseToneNode {
	private bands: Record<string, BiquadFilterNode> = {};

	constructor(ctx: AudioContext, config: ToneNodeConfig) {
		super(ctx, config);
		const freqs: [string, number][] = [
			['b100', 100],
			['b320', 320],
			['b800', 800],
			['b2400', 2400],
			['b6000', 6000]
		];

		let prev: AudioNode = this.input;
		for (const [key, freq] of freqs) {
			const filter = ctx.createBiquadFilter();
			filter.type = 'peaking';
			filter.frequency.value = freq;
			filter.Q.value = 1.3;
			filter.gain.value = Number(config.params[key] ?? 0);
			prev.connect(filter);
			prev = filter;
			this.bands[key] = filter;
		}
		prev.connect(this.wetActiveGain);
	}

	setParam(key: string, value: number | string): void {
		this.config.params[key] = value;
		const band = this.bands[key];
		if (band) {
			band.gain.setTargetAtTime(Number(value), this.ctx.currentTime, 0.01);
		}
	}

	override dispose(): void {
		for (const b of Object.values(this.bands)) b.disconnect();
		super.dispose();
	}
}

export class OutputLimiterNode extends BaseToneNode {
	private limiter: DynamicsCompressorNode;

	constructor(ctx: AudioContext, config: ToneNodeConfig) {
		super(ctx, config);
		this.limiter = ctx.createDynamicsCompressor();
		this.limiter.ratio.value = 20;
		this.limiter.knee.value = 1;
		this.limiter.attack.value = 0.002;
		this.limiter.release.value = 0.08;

		this.input.connect(this.limiter);
		this.limiter.connect(this.wetActiveGain);

		this.setParam('ceiling', Number(config.params.ceiling ?? -1.5));
	}

	setParam(key: string, value: number | string): void {
		this.config.params[key] = value;
		if (key === 'ceiling') {
			this.limiter.threshold.setTargetAtTime(Number(value), this.ctx.currentTime, 0.01);
		}
	}

	override dispose(): void {
		this.limiter.disconnect();
		super.dispose();
	}
}

/** Stepped lo-fi bitcrusher quantization curve in [-1, 1] with exact zero-DC at x=0. */
export function createBitcrusherCurve(
	bits: number,
	samples = CURVE_SAMPLES
): Float32Array<ArrayBuffer> {
	const curve = new Float32Array(new ArrayBuffer(samples * 4));
	const clamped = Math.max(2, Math.min(12, bits));
	const steps = Math.pow(2, clamped - 1);
	for (let i = 0; i < samples; i++) {
		const x = (i * 2) / (samples - 1) - 1;
		const q = Math.round(x * steps) / steps;
		curve[i] = Math.max(-1, Math.min(1, q));
	}
	return curve;
}

export class BitcrusherNode extends BaseToneNode {
	private shaper: WaveShaperNode;
	private toneFilter: BiquadFilterNode;
	private dryGain: GainNode;
	private wetGain: GainNode;

	constructor(ctx: AudioContext, config: ToneNodeConfig) {
		super(ctx, config);
		this.shaper = ctx.createWaveShaper();
		this.shaper.oversample = 'none';
		this.toneFilter = ctx.createBiquadFilter();
		this.toneFilter.type = 'lowpass';
		this.dryGain = ctx.createGain();
		this.wetGain = ctx.createGain();

		this.input.connect(this.dryGain);
		this.dryGain.connect(this.wetActiveGain);

		this.input.connect(this.shaper);
		this.shaper.connect(this.toneFilter);
		this.toneFilter.connect(this.wetGain);
		this.wetGain.connect(this.wetActiveGain);

		this.setParam('bits', Number(config.params.bits ?? 5.5));
		this.setParam('tone', Number(config.params.tone ?? 3800));
		this.setParam('mix', Number(config.params.mix ?? 0.65));
	}

	setParam(key: string, value: number | string): void {
		this.config.params[key] = value;
		const num = Number(value);
		const now = this.ctx.currentTime;
		if (key === 'bits') this.shaper.curve = createBitcrusherCurve(num);
		if (key === 'tone') this.toneFilter.frequency.setTargetAtTime(num, now, 0.01);
		if (key === 'mix') {
			const m = Math.max(0, Math.min(1, num));
			this.dryGain.gain.setTargetAtTime(1 - m * 0.5, now, 0.01);
			this.wetGain.gain.setTargetAtTime(m, now, 0.01);
		}
	}

	override dispose(): void {
		this.shaper.disconnect();
		this.toneFilter.disconnect();
		this.dryGain.disconnect();
		this.wetGain.disconnect();
		super.dispose();
	}
}

/** 4-Stage Analog Phaser (cascaded allpass filters modulated by sine LFO with feedback). */
export class PhaserNode extends BaseToneNode {
	private stages: BiquadFilterNode[] = [];
	private lfo: OscillatorNode;
	private lfoGain: GainNode;
	private feedbackGain: GainNode;
	private dryGain: GainNode;
	private wetGain: GainNode;

	constructor(ctx: AudioContext, config: ToneNodeConfig) {
		super(ctx, config);
		this.lfo = ctx.createOscillator();
		this.lfo.type = 'sine';
		this.lfoGain = ctx.createGain();
		this.feedbackGain = ctx.createGain();
		this.dryGain = ctx.createGain();
		this.wetGain = ctx.createGain();

		const baseFreqs = [360, 740, 1480, 2600];
		let prev: AudioNode = this.input;
		for (const f of baseFreqs) {
			const ap = ctx.createBiquadFilter();
			ap.type = 'allpass';
			ap.frequency.value = f;
			ap.Q.value = 0.85;
			this.lfoGain.connect(ap.frequency);
			prev.connect(ap);
			prev = ap;
			this.stages.push(ap);
		}

		// Feedback loop from last allpass back into first allpass
		prev.connect(this.feedbackGain);
		this.feedbackGain.connect(this.stages[0]);

		this.input.connect(this.dryGain);
		this.dryGain.connect(this.wetActiveGain);
		prev.connect(this.wetGain);
		this.wetGain.connect(this.wetActiveGain);

		this.lfo.connect(this.lfoGain);
		this.lfo.start();

		this.setParam('rate', Number(config.params.rate ?? 0.65));
		this.setParam('depth', Number(config.params.depth ?? 850));
		this.setParam('feedback', Number(config.params.feedback ?? 0.45));
		this.setParam('mix', Number(config.params.mix ?? 0.5));
	}

	setParam(key: string, value: number | string): void {
		this.config.params[key] = value;
		const num = Number(value);
		const now = this.ctx.currentTime;
		if (key === 'rate') this.lfo.frequency.setTargetAtTime(num, now, 0.01);
		if (key === 'depth') this.lfoGain.gain.setTargetAtTime(Math.min(num, 320), now, 0.01);
		if (key === 'feedback')
			this.feedbackGain.gain.setTargetAtTime(Math.max(0, Math.min(0.8, num)), now, 0.01);
		if (key === 'mix') {
			const m = Math.max(0, Math.min(1, num));
			this.dryGain.gain.setTargetAtTime(1 - m * 0.4, now, 0.01);
			this.wetGain.gain.setTargetAtTime(m, now, 0.01);
		}
	}

	override dispose(): void {
		try {
			this.lfo.stop();
		} catch {
			// Ignore
		}
		this.lfo.disconnect();
		this.lfoGain.disconnect();
		this.feedbackGain.disconnect();
		for (const s of this.stages) s.disconnect();
		this.dryGain.disconnect();
		this.wetGain.disconnect();
		super.dispose();
	}
}

/** Jet Flanger (short modulated delay with positive/negative resonant feedback). */
export class FlangerNode extends BaseToneNode {
	private delay: DelayNode;
	private lfo: OscillatorNode;
	private lfoGain: GainNode;
	private feedbackGain: GainNode;
	private dryGain: GainNode;
	private wetGain: GainNode;

	constructor(ctx: AudioContext, config: ToneNodeConfig) {
		super(ctx, config);
		this.delay = ctx.createDelay(0.03);
		this.delay.delayTime.value = 0.0055;
		this.lfo = ctx.createOscillator();
		this.lfo.type = 'sine';
		this.lfoGain = ctx.createGain();
		this.feedbackGain = ctx.createGain();
		this.dryGain = ctx.createGain();
		this.wetGain = ctx.createGain();

		this.lfo.connect(this.lfoGain);
		this.lfoGain.connect(this.delay.delayTime);
		this.lfo.start();

		this.input.connect(this.dryGain);
		this.dryGain.connect(this.wetActiveGain);

		this.input.connect(this.delay);
		this.delay.connect(this.feedbackGain);
		this.feedbackGain.connect(this.delay);
		this.delay.connect(this.wetGain);
		this.wetGain.connect(this.wetActiveGain);

		this.setParam('rate', Number(config.params.rate ?? 0.4));
		this.setParam('depth', Number(config.params.depth ?? 0.0028));
		this.setParam('feedback', Number(config.params.feedback ?? 0.52));
		this.setParam('mix', Number(config.params.mix ?? 0.48));
	}

	setParam(key: string, value: number | string): void {
		this.config.params[key] = value;
		const num = Number(value);
		const now = this.ctx.currentTime;
		if (key === 'rate') this.lfo.frequency.setTargetAtTime(num, now, 0.01);
		if (key === 'depth') this.lfoGain.gain.setTargetAtTime(Math.min(num, 0.0045), now, 0.01);
		if (key === 'feedback')
			this.feedbackGain.gain.setTargetAtTime(Math.max(-0.82, Math.min(0.82, num)), now, 0.01);
		if (key === 'mix') {
			const m = Math.max(0, Math.min(1, num));
			this.dryGain.gain.setTargetAtTime(1 - m * 0.4, now, 0.01);
			this.wetGain.gain.setTargetAtTime(m, now, 0.01);
		}
	}

	override dispose(): void {
		try {
			this.lfo.stop();
		} catch {
			// Ignore
		}
		this.lfo.disconnect();
		this.lfoGain.disconnect();
		this.delay.disconnect();
		this.feedbackGain.disconnect();
		this.dryGain.disconnect();
		this.wetGain.disconnect();
		super.dispose();
	}
}

/** Cosmic Ring Modulator (balanced sine carrier amplitude multiplication). */
export class RingModNode extends BaseToneNode {
	private carrier: OscillatorNode;
	private modGain: GainNode;
	private dryGain: GainNode;
	private wetGain: GainNode;

	constructor(ctx: AudioContext, config: ToneNodeConfig) {
		super(ctx, config);
		this.carrier = ctx.createOscillator();
		this.carrier.type = 'sine';
		this.modGain = ctx.createGain();
		this.modGain.gain.value = 0; // Modulated purely by carrier (-1..+1)
		this.dryGain = ctx.createGain();
		this.wetGain = ctx.createGain();

		this.carrier.connect(this.modGain.gain);
		this.carrier.start();

		this.input.connect(this.dryGain);
		this.dryGain.connect(this.wetActiveGain);

		this.input.connect(this.modGain);
		this.modGain.connect(this.wetGain);
		this.wetGain.connect(this.wetActiveGain);

		this.setParam('freq', Number(config.params.freq ?? 220));
		this.setParam('mix', Number(config.params.mix ?? 0.45));
	}

	setParam(key: string, value: number | string): void {
		this.config.params[key] = value;
		const num = Number(value);
		const now = this.ctx.currentTime;
		if (key === 'freq') this.carrier.frequency.setTargetAtTime(Math.max(20, num), now, 0.01);
		if (key === 'mix') {
			const m = Math.max(0, Math.min(1, num));
			this.dryGain.gain.setTargetAtTime(1 - m * 0.5, now, 0.01);
			this.wetGain.gain.setTargetAtTime(m, now, 0.01);
		}
	}

	override dispose(): void {
		try {
			this.carrier.stop();
		} catch {
			// Ignore
		}
		this.carrier.disconnect();
		this.modGain.disconnect();
		this.dryGain.disconnect();
		this.wetGain.disconnect();
		super.dispose();
	}
}

/** Stereo Ping-Pong Delay (cross-fed L/R delays with warm analog damping). */
export class PingPongDelayNode extends BaseToneNode {
	private delayL: DelayNode;
	private delayR: DelayNode;
	private dampL: BiquadFilterNode;
	private dampR: BiquadFilterNode;
	private feedbackL: GainNode;
	private feedbackR: GainNode;
	private panL: StereoPannerNode;
	private panR: StereoPannerNode;
	private dryGain: GainNode;
	private wetGain: GainNode;

	constructor(ctx: AudioContext, config: ToneNodeConfig) {
		super(ctx, config);
		this.delayL = ctx.createDelay(2.0);
		this.delayR = ctx.createDelay(2.0);
		this.dampL = ctx.createBiquadFilter();
		this.dampL.type = 'lowpass';
		this.dampR = ctx.createBiquadFilter();
		this.dampR.type = 'lowpass';
		this.feedbackL = ctx.createGain();
		this.feedbackR = ctx.createGain();
		this.panL = ctx.createStereoPanner();
		this.panL.pan.value = -0.82;
		this.panR = ctx.createStereoPanner();
		this.panR.pan.value = 0.82;
		this.dryGain = ctx.createGain();
		this.wetGain = ctx.createGain();

		this.input.connect(this.dryGain);
		this.dryGain.connect(this.wetActiveGain);

		// Ping-pong cross-feedback: Input -> L -> R -> L
		this.input.connect(this.delayL);
		this.delayL.connect(this.dampL);
		this.dampL.connect(this.panL);
		this.panL.connect(this.wetGain);

		this.dampL.connect(this.feedbackL);
		this.feedbackL.connect(this.delayR);

		this.delayR.connect(this.dampR);
		this.dampR.connect(this.panR);
		this.panR.connect(this.wetGain);

		this.dampR.connect(this.feedbackR);
		this.feedbackR.connect(this.delayL);

		this.wetGain.connect(this.wetActiveGain);

		this.setParam('time', Number(config.params.time ?? 0.36));
		this.setParam('feedback', Number(config.params.feedback ?? 0.45));
		this.setParam('damping', Number(config.params.damping ?? 3400));
		this.setParam('mix', Number(config.params.mix ?? 0.34));
	}

	setParam(key: string, value: number | string): void {
		this.config.params[key] = value;
		const num = Number(value);
		const now = this.ctx.currentTime;
		if (key === 'time') {
			const t = Math.max(0.03, num);
			this.delayL.delayTime.setTargetAtTime(t, now, 0.02);
			this.delayR.delayTime.setTargetAtTime(t, now, 0.02);
		}
		if (key === 'feedback') {
			const fb = Math.max(0, Math.min(0.86, num));
			this.feedbackL.gain.setTargetAtTime(fb, now, 0.01);
			this.feedbackR.gain.setTargetAtTime(fb, now, 0.01);
		}
		if (key === 'damping') {
			this.dampL.frequency.setTargetAtTime(num, now, 0.01);
			this.dampR.frequency.setTargetAtTime(num, now, 0.01);
		}
		if (key === 'mix') {
			const m = Math.max(0, Math.min(1, num));
			this.dryGain.gain.setTargetAtTime(1 - m * 0.35, now, 0.01);
			this.wetGain.gain.setTargetAtTime(m, now, 0.01);
		}
	}

	override dispose(): void {
		this.delayL.disconnect();
		this.delayR.disconnect();
		this.dampL.disconnect();
		this.dampR.disconnect();
		this.feedbackL.disconnect();
		this.feedbackR.disconnect();
		this.panL.disconnect();
		this.panR.disconnect();
		this.dryGain.disconnect();
		this.wetGain.disconnect();
		super.dispose();
	}
}

/** Haas Stereo Widener + Air Exciter for expansive studio stereo image. */
export class StereoWidenerNode extends BaseToneNode {
	private delayR: DelayNode;
	private panL: StereoPannerNode;
	private panR: StereoPannerNode;
	private airShelf: BiquadFilterNode;

	constructor(ctx: AudioContext, config: ToneNodeConfig) {
		super(ctx, config);
		this.delayR = ctx.createDelay(0.04);
		this.panL = ctx.createStereoPanner();
		this.panL.pan.value = -0.85;
		this.panR = ctx.createStereoPanner();
		this.panR.pan.value = 0.85;
		this.airShelf = ctx.createBiquadFilter();
		this.airShelf.type = 'highshelf';
		this.airShelf.frequency.value = 5200;

		this.input.connect(this.airShelf);
		this.airShelf.connect(this.panL);
		this.airShelf.connect(this.delayR);
		this.delayR.connect(this.panR);

		this.panL.connect(this.wetActiveGain);
		this.panR.connect(this.wetActiveGain);

		this.setParam('width', Number(config.params.width ?? 0.012));
		this.setParam('air', Number(config.params.air ?? 1.5));
	}

	setParam(key: string, value: number | string): void {
		this.config.params[key] = value;
		const num = Number(value);
		const now = this.ctx.currentTime;
		if (key === 'width') this.delayR.delayTime.setTargetAtTime(Math.max(0, Math.min(0.028, num)), now, 0.01);
		if (key === 'air') this.airShelf.gain.setTargetAtTime(num, now, 0.01);
	}

	override dispose(): void {
		this.delayR.disconnect();
		this.panL.disconnect();
		this.panR.disconnect();
		this.airShelf.disconnect();
		super.dispose();
	}
}

export function createToneNode(
	ctx: AudioContext,
	config: ToneNodeConfig,
	customIrBuffers?: Map<string, AudioBuffer>
): IToneNode {
	switch (config.type) {
		case 'noise_gate':
			return new NoiseGateNode(ctx, config);
		case 'compressor':
			return new CompressorNodeFx(ctx, config);
		case 'overdrive':
			return new OverdriveNode(ctx, config);
		case 'fuzz':
			return new FuzzNode(ctx, config);
		case 'auto_wah':
			return new AutoWahNode(ctx, config);
		case 'bitcrusher':
			return new BitcrusherNode(ctx, config);
		case 'amp_head':
			return new AmpHeadNode(ctx, config);
		case 'chorus':
			return new ChorusNode(ctx, config);
		case 'phaser':
			return new PhaserNode(ctx, config);
		case 'flanger':
			return new FlangerNode(ctx, config);
		case 'ring_mod':
			return new RingModNode(ctx, config);
		case 'delay':
			return new DelayNodeFx(ctx, config);
		case 'ping_pong_delay':
			return new PingPongDelayNode(ctx, config);
		case 'tremolo':
			return new TremoloNode(ctx, config);
		case 'cabinet':
			return new CabinetNode(ctx, config, customIrBuffers?.get(config.id));
		case 'reverb':
			return new ReverbNode(ctx, config);
		case 'graphic_eq':
			return new GraphicEqNode(ctx, config);
		case 'stereo_widener':
			return new StereoWidenerNode(ctx, config);
		case 'limiter':
			return new OutputLimiterNode(ctx, config);
	}
}
