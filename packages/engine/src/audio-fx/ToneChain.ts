import { CabinetNode, createToneNode, NoiseGateNode } from './nodes';
import type { IToneNode, ToneLayout, ToneNodeConfig, TonePreset, ToneStage } from './types';

/** Proxy-safe plain-object deep clone (immune to Svelte 5 $state Proxy DataCloneError). */
export function cloneToneNodeConfig(node: ToneNodeConfig): ToneNodeConfig {
	return {
		id: node.id,
		type: node.type,
		stage: node.stage,
		...(node.label !== undefined ? { label: node.label } : {}),
		bypassed: Boolean(node.bypassed),
		...(node.channel ? { channel: node.channel } : {}),
		params: { ...node.params }
	};
}

/** Proxy-safe plain-object deep clone for TonePreset. */
export function cloneTonePreset(preset: TonePreset): TonePreset {
	return {
		id: preset.id,
		name: preset.name,
		...(preset.description !== undefined ? { description: preset.description } : {}),
		...(preset.category !== undefined ? { category: preset.category } : {}),
		layout: preset.layout,
		...(preset.wetDryMix !== undefined ? { wetDryMix: preset.wetDryMix } : {}),
		...(preset.isFactory !== undefined ? { isFactory: preset.isFactory } : {}),
		nodes: preset.nodes.map(cloneToneNodeConfig)
	};
}

export interface ToneChainMeters {
	inputRms: number;
	outputRms: number;
	inputDb: number;
	outputDb: number;
	gateOpen: boolean;
}

/**
 * Pure routing plan description (used both by ToneChain and unit tests to verify
 * Series, Dual-Amp Stereo Split, and Parallel Wet/Dry routing graphs).
 */
export interface CompiledRoutingPlan {
	layout: ToneLayout;
	preIds: string[];
	ampAIds: string[];
	ampBIds: string[];
	loopIds: string[];
	cabAIds: string[];
	cabBIds: string[];
	rackIds: string[];
}

export function buildRoutingPlan(preset: TonePreset): CompiledRoutingPlan {
	const byStage = (stage: ToneStage) => preset.nodes.filter((n) => n.stage === stage);
	const preIds = byStage('pre').map((n) => n.id);
	const loopIds = byStage('loop').map((n) => n.id);
	const rackIds = byStage('rack').map((n) => n.id);

	const amps = byStage('amp');
	const cabs = byStage('cab');

	if (preset.layout === 'dual_amp') {
		const ampAIds = amps.filter((n) => n.channel !== 'B').map((n) => n.id);
		const ampBIds = amps.filter((n) => n.channel === 'B').map((n) => n.id);
		const cabAIds = cabs.filter((n) => n.channel !== 'B').map((n) => n.id);
		const cabBIds = cabs.filter((n) => n.channel === 'B').map((n) => n.id);
		return { layout: preset.layout, preIds, ampAIds, ampBIds, loopIds, cabAIds, cabBIds, rackIds };
	}

	return {
		layout: preset.layout,
		preIds,
		ampAIds: amps.map((n) => n.id),
		ampBIds: [],
		loopIds,
		cabAIds: cabs.map((n) => n.id),
		cabBIds: [],
		rackIds
	};
}

/**
 * Modular Web Audio DSP graph compiler for MUG Guitar Studio.
 * Compiles a TonePreset into live Web Audio nodes with support for:
 * - Series: PRE -> AMP -> LOOP -> CAB -> RACK
 * - Dual-Amp Stereo Split: PRE -> (AMP A + CAB A L) || (AMP B + CAB B R) -> LOOP -> RACK
 * - Parallel Wet/Dry: PRE -> AMP -> CAB -> (Dry || LOOP + RACK Wet) -> Mix
 */
export class ToneChain {
	readonly input: GainNode;
	readonly output: GainNode;

	private ctx: AudioContext;
	private inputAnalyser: AnalyserNode;
	private outputAnalyser: AnalyserNode;
	private meterBufIn: Float32Array<ArrayBuffer>;
	private meterBufOut: Float32Array<ArrayBuffer>;

	private preset: TonePreset | null = null;
	private nodes = new Map<string, IToneNode>();
	private internalAuxNodes: AudioNode[] = [];
	private customIrBuffers = new Map<string, AudioBuffer>();

	constructor(ctx: AudioContext, initialPreset?: TonePreset) {
		this.ctx = ctx;
		this.input = ctx.createGain();
		this.output = ctx.createGain();

		this.inputAnalyser = ctx.createAnalyser();
		this.inputAnalyser.fftSize = 512;
		this.outputAnalyser = ctx.createAnalyser();
		this.outputAnalyser.fftSize = 512;

		this.meterBufIn = new Float32Array(new ArrayBuffer(this.inputAnalyser.fftSize * 4));
		this.meterBufOut = new Float32Array(new ArrayBuffer(this.outputAnalyser.fftSize * 4));

		this.input.connect(this.inputAnalyser);
		this.output.connect(this.outputAnalyser);

		if (initialPreset) {
			this.loadPreset(initialPreset);
		} else {
			this.input.connect(this.output);
		}
	}

	getPreset(): TonePreset | null {
		return this.preset ? cloneTonePreset(this.preset) : null;
	}

	loadPreset(preset: TonePreset): void {
		this.preset = cloneTonePreset(preset);
		this.rebuildGraph();
	}

	setLayout(layout: ToneLayout): void {
		if (!this.preset) return;
		this.preset.layout = layout;
		this.rebuildGraph();
	}

	setWetDryMix(mix: number): void {
		if (!this.preset) return;
		this.preset.wetDryMix = Math.max(0, Math.min(1, mix));
		if (this.preset.layout === 'parallel_wet_dry') {
			this.rebuildGraph();
		}
	}

	setNodeParam(nodeId: string, key: string, value: number | string): void {
		const live = this.nodes.get(nodeId);
		if (live) {
			live.setParam(key, value);
		}
		const cfg = this.preset?.nodes.find((n) => n.id === nodeId);
		if (cfg) {
			cfg.params[key] = value;
		}
	}

	setNodeBypassed(nodeId: string, bypassed: boolean): void {
		const live = this.nodes.get(nodeId);
		if (live) {
			live.setBypassed(bypassed);
		}
		const cfg = this.preset?.nodes.find((n) => n.id === nodeId);
		if (cfg) {
			cfg.bypassed = bypassed;
		}
	}

	setCustomCabinetIr(nodeId: string, buffer: AudioBuffer): void {
		this.customIrBuffers.set(nodeId, buffer);
		const live = this.nodes.get(nodeId);
		if (live instanceof CabinetNode) {
			live.setCustomBuffer(buffer);
		}
		const cfg = this.preset?.nodes.find((n) => n.id === nodeId);
		if (cfg) {
			cfg.params.irType = 'custom';
		}
	}

	addNode(config: ToneNodeConfig): void {
		if (!this.preset) return;
		this.preset.nodes.push(cloneToneNodeConfig(config));
		this.rebuildGraph();
	}

	removeNode(nodeId: string): void {
		if (!this.preset) return;
		this.preset.nodes = this.preset.nodes.filter((n) => n.id !== nodeId);
		this.rebuildGraph();
	}

	reorderNode(nodeId: string, direction: -1 | 1): void {
		if (!this.preset) return;
		const target = this.preset.nodes.find((n) => n.id === nodeId);
		if (!target) return;
		const stageIndices: number[] = [];
		this.preset.nodes.forEach((n, idx) => {
			if (n.stage === target.stage) stageIndices.push(idx);
		});
		const posInStage = stageIndices.findIndex((i) => this.preset?.nodes[i].id === nodeId);
		const swapStagePos = posInStage + direction;
		if (swapStagePos < 0 || swapStagePos >= stageIndices.length) return;

		const idxA = stageIndices[posInStage];
		const idxB = stageIndices[swapStagePos];
		const tmp = this.preset.nodes[idxA];
		this.preset.nodes[idxA] = this.preset.nodes[idxB];
		this.preset.nodes[idxB] = tmp;
		this.rebuildGraph();
	}

	private clearGraph(): void {
		try {
			this.input.disconnect();
		} catch {
			// Ignore
		}
		// Keep inputAnalyser tapped
		this.input.connect(this.inputAnalyser);

		for (const node of this.nodes.values()) {
			node.dispose();
		}
		this.nodes.clear();

		for (const aux of this.internalAuxNodes) {
			try {
				aux.disconnect();
			} catch {
				// Ignore
			}
		}
		this.internalAuxNodes = [];
	}

	private connectSeries(start: AudioNode, nodeIds: string[]): AudioNode {
		let current = start;
		for (const id of nodeIds) {
			const node = this.nodes.get(id);
			if (!node) continue;
			current.connect(node.input);
			current = node.output;
		}
		return current;
	}

	private rebuildGraph(): void {
		// Brief gain dip to prevent clicks during graph recompile
		const now = this.ctx.currentTime;
		this.output.gain.cancelScheduledValues(now);
		this.output.gain.setValueAtTime(0, now);

		this.clearGraph();

		if (!this.preset || this.preset.nodes.length === 0) {
			this.input.connect(this.output);
			this.output.gain.setTargetAtTime(1, now + 0.005, 0.01);
			return;
		}

		for (const cfg of this.preset.nodes) {
			this.nodes.set(cfg.id, createToneNode(this.ctx, cfg, this.customIrBuffers));
		}

		const plan = buildRoutingPlan(this.preset);

		// Stage 1: PRE
		const afterPre = this.connectSeries(this.input, plan.preIds);

		if (plan.layout === 'dual_amp') {
			const sumBus = this.ctx.createGain();
			sumBus.gain.value = 0.72;
			this.internalAuxNodes.push(sumBus);

			// Channel A (Left)
			const panA = this.ctx.createStereoPanner();
			panA.pan.value = -0.65;
			this.internalAuxNodes.push(panA);
			const endA = this.connectSeries(afterPre, [...plan.ampAIds, ...plan.cabAIds]);
			endA.connect(panA);
			panA.connect(sumBus);

			// Channel B (Right) — if no explicit B nodes exist, mirror clean path on right
			const panB = this.ctx.createStereoPanner();
			panB.pan.value = 0.65;
			this.internalAuxNodes.push(panB);
			const endB = this.connectSeries(afterPre, [...plan.ampBIds, ...plan.cabBIds]);
			endB.connect(panB);
			panB.connect(sumBus);

			const afterLoop = this.connectSeries(sumBus, plan.loopIds);
			const afterRack = this.connectSeries(afterLoop, plan.rackIds);
			afterRack.connect(this.output);
		} else if (plan.layout === 'parallel_wet_dry') {
			const afterAmpCab = this.connectSeries(afterPre, [...plan.ampAIds, ...plan.cabAIds]);
			const mix = this.preset.wetDryMix ?? 0.55;

			const dryGain = this.ctx.createGain();
			dryGain.gain.value = 1 - mix * 0.5;
			const wetGain = this.ctx.createGain();
			wetGain.gain.value = mix;
			this.internalAuxNodes.push(dryGain, wetGain);

			afterAmpCab.connect(dryGain);
			dryGain.connect(this.output);

			const afterWet = this.connectSeries(afterAmpCab, [...plan.loopIds, ...plan.rackIds]);
			afterWet.connect(wetGain);
			wetGain.connect(this.output);
		} else {
			// Standard Series: PRE -> AMP -> LOOP -> CAB -> RACK
			const afterAmp = this.connectSeries(afterPre, plan.ampAIds);
			const afterLoop = this.connectSeries(afterAmp, plan.loopIds);
			const afterCab = this.connectSeries(afterLoop, plan.cabAIds);
			const afterRack = this.connectSeries(afterCab, plan.rackIds);
			afterRack.connect(this.output);
		}

		this.output.gain.setTargetAtTime(1, now + 0.008, 0.012);
	}

	getMeterLevels(): ToneChainMeters {
		this.inputAnalyser.getFloatTimeDomainData(this.meterBufIn);
		this.outputAnalyser.getFloatTimeDomainData(this.meterBufOut);

		let inSq = 0;
		for (let i = 0; i < this.meterBufIn.length; i++) inSq += this.meterBufIn[i] ** 2;
		const inputRms = Math.sqrt(inSq / this.meterBufIn.length);

		let outSq = 0;
		for (let i = 0; i < this.meterBufOut.length; i++) outSq += this.meterBufOut[i] ** 2;
		const outputRms = Math.sqrt(outSq / this.meterBufOut.length);

		let gateOpen = true;
		for (const node of this.nodes.values()) {
			if (node instanceof NoiseGateNode && !node.config.bypassed) {
				gateOpen = node.getGateState().open;
				break;
			}
		}

		return {
			inputRms,
			outputRms,
			inputDb: inputRms > 1e-5 ? 20 * Math.log10(inputRms) : -96,
			outputDb: outputRms > 1e-5 ? 20 * Math.log10(outputRms) : -96,
			gateOpen
		};
	}

	/** Copies the latest post-FX time-domain waveform samples into `target` for 60fps OLED oscilloscopes. */
	getWaveformData(target: Float32Array<ArrayBuffer>): void {
		this.outputAnalyser.getFloatTimeDomainData(target);
	}

	dispose(): void {
		this.clearGraph();
		this.input.disconnect();
		this.output.disconnect();
		this.inputAnalyser.disconnect();
		this.outputAnalyser.disconnect();
	}
}
