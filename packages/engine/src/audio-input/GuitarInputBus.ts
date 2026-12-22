import { MpmWorkletDetector, type PitchFrame } from './PitchDetector';

export interface AudioInputDevice {
	deviceId: string;
	label: string;
}

export interface GuitarInputBusOptions {
	deviceId?: string | null;
	inputGain?: number;
	noiseGateThreshold?: number;
	referencePitchHz?: number;
	monitorEnabled?: boolean;
	monitorVolume?: number;
	audioContext?: AudioContext;
}

export interface MeterLevel {
	rms: number;
	peak: number;
	db: number;
}

/**
 * Shared low-latency guitar input bus.
 * Captures raw dry DI via getUserMedia, applies calibrated input gain,
 * splits clean dry signal to MpmWorkletDetector (so FX never degrade pitch tracking),
 * and optionally routes through an external FX processor (ToneChain) to live monitoring.
 */
export class GuitarInputBus {
	private audioContext: AudioContext | null = null;
	private ownsContext = false;
	private stream: MediaStream | null = null;
	private sourceNode: MediaStreamAudioSourceNode | null = null;
	private inputGainNode: GainNode | null = null;
	private analyserNode: AnalyserNode | null = null;
	private monitorGainNode: GainNode | null = null;
	private fxInputNode: AudioNode | null = null;
	private fxOutputNode: AudioNode | null = null;
	private detector: MpmWorkletDetector | null = null;
	private timeDomainBuf: Float32Array<ArrayBuffer> | null = null;

	private inputGain = 1.0;
	private monitorEnabled = false;
	private monitorVolume = 0.85;
	private referencePitchHz = 440;
	private running = false;

	static async listAudioInputs(): Promise<AudioInputDevice[]> {
		if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) {
			return [];
		}
		const devices = await navigator.mediaDevices.enumerateDevices();
		return devices
			.filter((d) => d.kind === 'audioinput')
			.map((d, idx) => ({
				deviceId: d.deviceId,
				label: d.label || `Audio Input ${idx + 1}`
			}));
	}

	async start(opts: GuitarInputBusOptions = {}): Promise<void> {
		this.stop();

		this.inputGain = opts.inputGain ?? this.inputGain;
		this.monitorEnabled = opts.monitorEnabled ?? this.monitorEnabled;
		this.monitorVolume = opts.monitorVolume ?? this.monitorVolume;
		this.referencePitchHz = opts.referencePitchHz ?? this.referencePitchHz;

		this.stream = await navigator.mediaDevices.getUserMedia({
			audio: {
				...(opts.deviceId ? { deviceId: { exact: opts.deviceId } } : {}),
				echoCancellation: false,
				noiseSuppression: false,
				autoGainControl: false
			}
		});

		if (opts.audioContext) {
			this.audioContext = opts.audioContext;
			this.ownsContext = false;
		} else {
			this.audioContext = new AudioContext({ latencyHint: 'interactive' });
			this.ownsContext = true;
		}

		if (this.audioContext.state === 'suspended') {
			await this.audioContext.resume();
		}

		this.sourceNode = this.audioContext.createMediaStreamSource(this.stream);
		this.inputGainNode = this.audioContext.createGain();
		this.inputGainNode.gain.value = this.inputGain;

		this.analyserNode = this.audioContext.createAnalyser();
		this.analyserNode.fftSize = 1024;
		this.analyserNode.smoothingTimeConstant = 0.3;
		this.timeDomainBuf = new Float32Array(new ArrayBuffer(this.analyserNode.fftSize * 4));

		this.monitorGainNode = this.audioContext.createGain();
		this.monitorGainNode.gain.value = this.monitorEnabled ? this.monitorVolume : 0;

		this.sourceNode.connect(this.inputGainNode);
		this.inputGainNode.connect(this.analyserNode);

		// Default direct monitor routing until an FX chain is attached
		this.inputGainNode.connect(this.monitorGainNode);
		this.monitorGainNode.connect(this.audioContext.destination);

		// Dry DI split to MPM pitch detector
		this.detector = new MpmWorkletDetector();
		this.detector.setReferencePitch(this.referencePitchHz);
		await this.detector.attachToNode(this.audioContext, this.inputGainNode, false);

		this.running = true;
	}

	/**
	 * Route the monitor path through an FX processor (e.g. ToneChain) while keeping
	 * the pitch detector tapped directly on the clean dry DI input.
	 */
	connectFxProcessor(fxInput: AudioNode, fxOutput: AudioNode): void {
		if (!this.inputGainNode || !this.monitorGainNode) return;
		this.disconnectFxProcessor();

		try {
			this.inputGainNode.disconnect(this.monitorGainNode);
		} catch {
			// Ignore if not connected
		}

		this.fxInputNode = fxInput;
		this.fxOutputNode = fxOutput;
		this.inputGainNode.connect(fxInput);
		fxOutput.connect(this.monitorGainNode);
	}

	disconnectFxProcessor(): void {
		if (this.inputGainNode && this.fxInputNode) {
			try {
				this.inputGainNode.disconnect(this.fxInputNode);
			} catch {
				// Ignore
			}
		}
		if (this.fxOutputNode && this.monitorGainNode) {
			try {
				this.fxOutputNode.disconnect(this.monitorGainNode);
			} catch {
				// Ignore
			}
		}
		this.fxInputNode = null;
		this.fxOutputNode = null;

		if (this.inputGainNode && this.monitorGainNode) {
			try {
				this.inputGainNode.connect(this.monitorGainNode);
			} catch {
				// Ignore
			}
		}
	}

	getAudioContext(): AudioContext | null {
		return this.audioContext;
	}

	getDryInputNode(): AudioNode | null {
		return this.inputGainNode;
	}

	isRunning(): boolean {
		return this.running;
	}

	setInputGain(gain: number): void {
		this.inputGain = Math.max(0.1, Math.min(8.0, gain));
		if (this.inputGainNode && this.audioContext) {
			this.inputGainNode.gain.setTargetAtTime(
				this.inputGain,
				this.audioContext.currentTime,
				0.01
			);
		}
	}

	setMonitorEnabled(enabled: boolean): void {
		this.monitorEnabled = enabled;
		if (this.monitorGainNode && this.audioContext) {
			this.monitorGainNode.gain.setTargetAtTime(
				enabled ? this.monitorVolume : 0,
				this.audioContext.currentTime,
				0.015
			);
		}
	}

	setMonitorVolume(volume: number): void {
		this.monitorVolume = Math.max(0, Math.min(1.5, volume));
		if (this.monitorGainNode && this.audioContext && this.monitorEnabled) {
			this.monitorGainNode.gain.setTargetAtTime(
				this.monitorVolume,
				this.audioContext.currentTime,
				0.015
			);
		}
	}

	setReferencePitch(hz: number): void {
		this.referencePitchHz = hz;
		this.detector?.setReferencePitch(hz);
	}

	onPitchFrame(cb: (frame: PitchFrame) => void): () => void {
		if (!this.detector) return () => {};
		return this.detector.onPitchFrame(cb);
	}

	getMeterLevel(): MeterLevel {
		if (!this.analyserNode || !this.timeDomainBuf) {
			return { rms: 0, peak: 0, db: -96 };
		}
		this.analyserNode.getFloatTimeDomainData(this.timeDomainBuf);
		let sumSq = 0;
		let peak = 0;
		for (let i = 0; i < this.timeDomainBuf.length; i++) {
			const v = Math.abs(this.timeDomainBuf[i]);
			sumSq += v * v;
			if (v > peak) peak = v;
		}
		const rms = Math.sqrt(sumSq / this.timeDomainBuf.length);
		const db = rms > 1e-5 ? 20 * Math.log10(rms) : -96;
		return { rms, peak, db };
	}

	/**
	 * Measure ambient noise floor while the guitar is muted/silent.
	 * Returns recommended noiseGateThreshold (RMS).
	 */
	async calibrateNoiseFloor(durationMs = 1500): Promise<number> {
		const samples: number[] = [];
		const start = performance.now();
		await new Promise<void>((resolve) => {
			const tick = () => {
				const { rms } = this.getMeterLevel();
				samples.push(rms);
				if (performance.now() - start >= durationMs) {
					resolve();
				} else {
					setTimeout(tick, 40);
				}
			};
			tick();
		});
		if (samples.length === 0) return 0.012;
		samples.sort((a, b) => a - b);
		// Use 90th percentile * 1.35 headroom, clamped to sensible bounds
		const p90 = samples[Math.min(samples.length - 1, Math.floor(samples.length * 0.9))];
		return Math.max(0.004, Math.min(0.12, p90 * 1.35));
	}

	/**
	 * Measure peak strum level over durationMs and compute an ideal input gain
	 * targeting ~0.65 peak headroom.
	 */
	async calibratePeak(
		durationMs = 1500
	): Promise<{ peak: number; recommendedGain: number }> {
		let maxPeak = 0;
		const start = performance.now();
		await new Promise<void>((resolve) => {
			const tick = () => {
				const { peak } = this.getMeterLevel();
				if (peak > maxPeak) maxPeak = peak;
				if (performance.now() - start >= durationMs) {
					resolve();
				} else {
					setTimeout(tick, 30);
				}
			};
			tick();
		});
		if (maxPeak < 0.01) {
			return { peak: maxPeak, recommendedGain: this.inputGain };
		}
		const targetPeak = 0.65;
		const rawPeak = maxPeak / Math.max(0.1, this.inputGain);
		const recommendedGain = Math.max(0.25, Math.min(4.0, targetPeak / rawPeak));
		return { peak: maxPeak, recommendedGain };
	}

	stop(): void {
		this.running = false;
		this.detector?.stop();
		this.detector = null;
		this.disconnectFxProcessor();
		this.monitorGainNode?.disconnect();
		this.analyserNode?.disconnect();
		this.inputGainNode?.disconnect();
		this.sourceNode?.disconnect();

		if (this.stream) {
			for (const track of this.stream.getTracks()) track.stop();
		}
		if (this.ownsContext && this.audioContext) {
			this.audioContext.close().catch(() => {});
		}

		this.monitorGainNode = null;
		this.analyserNode = null;
		this.inputGainNode = null;
		this.sourceNode = null;
		this.stream = null;
		this.audioContext = null;
		this.ownsContext = false;
		this.timeDomainBuf = null;
	}
}
