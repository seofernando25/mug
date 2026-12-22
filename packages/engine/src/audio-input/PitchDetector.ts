import { frequencyToMidi } from './mpm';

export interface PitchFrame {
	frequencies: number[];
	midiNotes: number[];
	clarity: number;
	rms: number;
	timestampMs: number;
}

export interface IPitchDetector {
	start(deviceId?: string): Promise<void>;
	stop(): void;
	onPitchFrame(cb: (frame: PitchFrame) => void): () => void;
}

// Self-contained AudioWorkletProcessor running 4096-sample MPM off the main thread
// with DC removal, 2x anti-aliased decimated coarse search, octave-error guard, and
// full-rate local parabolic refinement for sub-cent accuracy down to Drop/Bass tunings.
const MPM_WORKLET_SOURCE = `
class MpmPitchProcessor extends AudioWorkletProcessor {
	constructor() {
		super();
		this.windowSize = 4096;
		this.hopSize = 512;
		this.buffer = new Float32Array(this.windowSize);
		this.ordered = new Float32Array(this.windowSize);
		this.decimated = new Float32Array(this.windowSize >> 1);
		this.nsdf = new Float32Array(1025);
		this.localNsdf = new Float32Array(9);
		this.writePos = 0;
		this.samplesSinceHop = 0;
	}

	detect(samples, sr) {
		const n = samples.length;
		let mean = 0;
		for (let i = 0; i < n; i++) mean += samples[i];
		mean /= n;

		let sumSq = 0;
		for (let i = 0; i < n; i++) {
			const s = samples[i] - mean;
			samples[i] = s;
			sumSq += s * s;
		}
		const rms = Math.sqrt(sumSq / n);
		if (rms < 0.005) return { frequencyHz: 0, clarity: 0, rms };

		// 2x decimation with [0.25, 0.5, 0.25] anti-alias low-pass filter
		const decLen = n >> 1;
		const dec = this.decimated;
		dec[0] = samples[0];
		for (let i = 1; i < decLen - 1; i++) {
			const j = i << 1;
			dec[i] = 0.25 * samples[j - 1] + 0.5 * samples[j] + 0.25 * samples[j + 1];
		}
		dec[decLen - 1] = samples[(decLen - 1) << 1];

		const halfSr = sr * 0.5;
		const minLag = Math.max(2, Math.floor(halfSr / 1400));
		const maxLag = Math.min(decLen >> 1, Math.ceil(halfSr / 38), this.nsdf.length - 1);

		for (let tau = 0; tau <= maxLag; tau++) {
			let acf = 0;
			let m = 0;
			const limit = decLen - tau;
			for (let i = 0; i < limit; i++) {
				const a = dec[i];
				const b = dec[i + tau];
				acf += a * b;
				m += a * a + b * b;
			}
			this.nsdf[tau] = m > 0 ? (2 * acf) / m : 0;
		}

		let i = 1;
		while (i <= maxLag && this.nsdf[i] > 0) i++;
		const lags = [];
		const vals = [];
		let highest = 0;
		while (i < maxLag) {
			while (i < maxLag && this.nsdf[i] <= 0) i++;
			let bestLag = i;
			let bestVal = -1;
			while (i <= maxLag && this.nsdf[i] > 0) {
				if (this.nsdf[i] > bestVal) {
					bestVal = this.nsdf[i];
					bestLag = i;
				}
				i++;
			}
			if (bestVal > 0 && bestLag >= minLag && bestLag < maxLag) {
				lags.push(bestLag);
				vals.push(bestVal);
				if (bestVal > highest) highest = bestVal;
			}
		}
		if (lags.length === 0) return { frequencyHz: 0, clarity: 0, rms };

		const threshold = highest * 0.88;
		let chosen = -1;
		for (let k = 0; k < vals.length; k++) {
			if (vals[k] >= threshold) { chosen = k; break; }
		}
		if (chosen === -1) return { frequencyHz: 0, clarity: 0, rms };

		let coarseLag = lags[chosen];
		let clarity = vals[chosen];

		// Octave-error guard: snap to true fundamental if 2x period peak is meaningfully stronger
		const doubleLag = coarseLag << 1;
		if (doubleLag + 2 < maxLag) {
			let bestDVal = -1;
			let bestDLag = doubleLag;
			for (let d = doubleLag - 2; d <= doubleLag + 2; d++) {
				if (this.nsdf[d] > bestDVal) {
					bestDVal = this.nsdf[d];
					bestDLag = d;
				}
			}
			if (bestDVal > clarity + 0.08) {
				coarseLag = bestDLag;
				clarity = bestDVal;
			}
		}

		// Full-rate local NSDF refinement around coarseLag * 2
		const centerLag = coarseLag << 1;
		const fullMin = Math.max(2, centerLag - 4);
		const fullMax = Math.min(n - 4, centerLag + 4);
		const span = fullMax - fullMin + 1;
		let bestIdx = 0;
		let bestVal = -2;
		for (let idx = 0; idx < span; idx++) {
			const tau = fullMin + idx;
			let acf = 0;
			let m = 0;
			const limit = n - tau;
			for (let j = 0; j < limit; j++) {
				const a = samples[j];
				const b = samples[j + tau];
				acf += a * b;
				m += a * a + b * b;
			}
			const v = m > 0 ? (2 * acf) / m : 0;
			this.localNsdf[idx] = v;
			if (v > bestVal) {
				bestVal = v;
				bestIdx = idx;
			}
		}

		if (bestVal > clarity) clarity = bestVal;
		const bestFullLag = fullMin + bestIdx;
		let refinedLag = bestFullLag;
		if (bestIdx > 0 && bestIdx < span - 1) {
			const y0 = this.localNsdf[bestIdx - 1];
			const y1 = this.localNsdf[bestIdx];
			const y2 = this.localNsdf[bestIdx + 1];
			const denom = 2 * (y0 - 2 * y1 + y2);
			const shift = denom !== 0 ? (y0 - y2) / denom : 0;
			refinedLag = bestFullLag + Math.max(-0.5, Math.min(0.5, shift));
		}

		const freq = sr / refinedLag;
		if (freq < 38 || freq > 1400) return { frequencyHz: 0, clarity: 0, rms };
		return { frequencyHz: freq, clarity, rms };
	}

	process(inputs) {
		const input = inputs[0]?.[0];
		if (!input) return true;

		for (let i = 0; i < input.length; i++) {
			this.buffer[this.writePos] = input[i];
			this.writePos = (this.writePos + 1) % this.windowSize;
		}
		this.samplesSinceHop += input.length;

		if (this.samplesSinceHop >= this.hopSize) {
			this.samplesSinceHop = 0;
			const tailLen = this.windowSize - this.writePos;
			this.ordered.set(this.buffer.subarray(this.writePos), 0);
			this.ordered.set(this.buffer.subarray(0, this.writePos), tailLen);
			const res = this.detect(this.ordered, sampleRate);
			this.port.postMessage(res);
		}
		return true;
	}
}
registerProcessor('mpm-pitch-processor', MpmPitchProcessor);
`;

export class MpmWorkletDetector implements IPitchDetector {
	private audioContext: AudioContext | null = null;
	private ownsContext = false;
	private stream: MediaStream | null = null;
	private sourceNode: AudioNode | null = null;
	private workletNode: AudioWorkletNode | null = null;
	private workletUrl: string | null = null;
	private listeners = new Set<(frame: PitchFrame) => void>();
	private referencePitchHz = 440;

	private static loadedContexts = new WeakSet<AudioContext>();

	setReferencePitch(hz: number): void {
		if (Number.isFinite(hz) && hz >= 400 && hz <= 480) {
			this.referencePitchHz = hz;
		}
	}

	async start(deviceId?: string): Promise<void> {
		this.stop();

		this.stream = await navigator.mediaDevices.getUserMedia({
			audio: {
				...(deviceId ? { deviceId: { exact: deviceId } } : {}),
				echoCancellation: false,
				noiseSuppression: false,
				autoGainControl: false
			}
		});

		const ctx = new AudioContext({ latencyHint: 'interactive' });
		this.ownsContext = true;
		const src = ctx.createMediaStreamSource(this.stream);
		await this.attachToNode(ctx, src, true);
	}

	/**
	 * Attach MPM AudioWorklet pitch detection to an existing AudioContext and AudioNode
	 * (e.g., GuitarInputBus dry DI tap) without opening a second microphone stream.
	 */
	async attachToNode(
		audioContext: AudioContext,
		sourceNode: AudioNode,
		ownsContext = false
	): Promise<void> {
		if (!ownsContext) {
			this.stop();
		}
		this.audioContext = audioContext;
		this.ownsContext = ownsContext;
		this.sourceNode = sourceNode;

		if (!MpmWorkletDetector.loadedContexts.has(audioContext)) {
			const blob = new Blob([MPM_WORKLET_SOURCE], { type: 'application/javascript' });
			this.workletUrl = URL.createObjectURL(blob);
			await audioContext.audioWorklet.addModule(this.workletUrl);
			MpmWorkletDetector.loadedContexts.add(audioContext);
		}

		this.workletNode = new AudioWorkletNode(audioContext, 'mpm-pitch-processor');
		this.workletNode.port.onmessage = (event: MessageEvent) => {
			const { frequencyHz, clarity, rms } = event.data as {
				frequencyHz: number;
				clarity: number;
				rms: number;
			};
			const frame: PitchFrame = {
				frequencies: frequencyHz > 0 ? [frequencyHz] : [],
				midiNotes:
					frequencyHz > 0 ? [frequencyToMidi(frequencyHz, this.referencePitchHz)] : [],
				clarity,
				rms,
				timestampMs: performance.now()
			};
			for (const cb of this.listeners) cb(frame);
		};

		this.sourceNode.connect(this.workletNode);
	}

	stop(): void {
		try {
			if (this.sourceNode && this.workletNode) {
				this.sourceNode.disconnect(this.workletNode);
			}
		} catch {
			// Already disconnected
		}
		this.workletNode?.disconnect();
		if (this.ownsContext) {
			this.sourceNode?.disconnect();
			if (this.stream) {
				for (const track of this.stream.getTracks()) track.stop();
			}
			this.audioContext?.close().catch(() => {});
		}
		if (this.workletUrl) {
			URL.revokeObjectURL(this.workletUrl);
		}
		this.workletNode = null;
		this.sourceNode = null;
		this.stream = null;
		this.audioContext = null;
		this.ownsContext = false;
		this.workletUrl = null;
	}

	onPitchFrame(cb: (frame: PitchFrame) => void): () => void {
		this.listeners.add(cb);
		return () => this.listeners.delete(cb);
	}
}
