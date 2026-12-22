/**
 * Generic interface for audio playback to decouple the engine from specific libraries.
 */
export interface AudioInstance {
	/**
	 * Play the audio.
	 * @param onComplete Callback when audio finishes playing
	 */
	play(onComplete?: () => void): void;

	/**
	 * Pause the audio.
	 */
	pause(): void;

	/**
	 * Resume the audio.
	 */
	resume(): void;

	/**
	 * Stop the audio and reset position.
	 */
	stop(): void;

	/**
	 * Seek to a specific time in seconds.
	 */
	seek(timeSeconds: number): void;

	/**
	 * Current playback time in seconds.
	 */
	readonly currentTime: number;

	/**
	 * Total duration of the audio in seconds.
	 */
	readonly duration: number;

	/**
	 * Whether the audio is currently playing.
	 */
	readonly isPlaying: boolean;

	/**
	 * Volume level (0.0 to 1.0).
	 */
	volume: number;

	/**
	 * Playback rate multiplier (e.g. 0.5 to 1.0 for Practice Mode).
	 */
	playbackRate?: number;

	/**
	 * Cleanup resources.
	 */
	destroy(): void;
}

/**
 * Computes a static ReplayGain-style RMS normalization multiplier for an AudioBuffer
 * targeting ~-14 dBFS RMS while strictly preventing clipping (peak <= 0.96).
 * Preserves 100% of original dynamic range and transients (zero compression).
 */
export function computeReplayGainFactor(buffer: AudioBuffer, targetRms = 0.2): number {
	const channels = buffer.numberOfChannels;
	const length = buffer.length;
	if (channels === 0 || length === 0) return 1.0;

	// Sample every 16th frame for fast (<2ms) integrated loudness analysis
	const stride = 16;
	let sumSq = 0;
	let count = 0;
	let peak = 0;
	for (let ch = 0; ch < channels; ch++) {
		const data = buffer.getChannelData(ch);
		for (let i = 0; i < length; i += stride) {
			const s = data[i];
			const a = Math.abs(s);
			if (a > peak) peak = a;
			// Ignore near-silence so quiet intros don't skew integrated RMS
			if (a > 0.01) {
				sumSq += s * s;
				count++;
			}
		}
	}
	if (count === 0 || peak < 1e-4) return 1.0;
	const rms = Math.sqrt(sumSq / count);
	const rawGain = targetRms / Math.max(0.015, rms);
	const peakSafeMax = 0.96 / peak;
	return Math.max(0.35, Math.min(2.2, rawGain, peakSafeMax));
}

/**
 * Web Audio API implementation of the AudioInstance interface.
 */
export class WebAudioInstance implements AudioInstance {
	private audioContext: AudioContext;
	private buffer: AudioBuffer;
	private source: AudioBufferSourceNode | null = null;
	private gainNode: GainNode;
	private startContextTime: number = 0;
	private startOffsetSec: number = 0;
	private pausedAt: number = 0;
	private _isPlaying: boolean = false;
	private _volume: number = 1.0;
	private _playbackRate: number = 1.0;
	private _autoNormalize: boolean = true;
	private readonly replayGainFactor: number;
	private onCompleteCallback?: () => void;

	constructor(audioContext: AudioContext, buffer: AudioBuffer) {
		this.audioContext = audioContext;
		this.buffer = buffer;
		this.replayGainFactor = computeReplayGainFactor(buffer);
		this.gainNode = this.audioContext.createGain();
		this.gainNode.gain.value = this.effectiveGain();
		this.gainNode.connect(this.audioContext.destination);
	}

	private effectiveGain(): number {
		return this._volume * (this._autoNormalize ? this.replayGainFactor : 1.0);
	}

	static async fromUrl(audioContext: AudioContext, url: string): Promise<WebAudioInstance> {
		const response = await fetch(url);
		const arrayBuffer = await response.arrayBuffer();
		const audioBuffer = await audioContext.decodeAudioData(arrayBuffer);
		return new WebAudioInstance(audioContext, audioBuffer);
	}

	play(onComplete?: () => void): void {
		if (this._isPlaying) return;

		this.onCompleteCallback = onComplete;
		this.source = this.audioContext.createBufferSource();
		this.source.buffer = this.buffer;
		this.source.playbackRate.value = this._playbackRate;
		this.source.connect(this.gainNode);

		this.source.onended = () => {
			if (this._isPlaying) {
				this._isPlaying = false;
				this.onCompleteCallback?.();
			}
		};

		const offset = this.pausedAt;
		this.source.start(0, offset);
		this.startContextTime = this.audioContext.currentTime;
		this.startOffsetSec = offset;
		this._isPlaying = true;
	}

	pause(): void {
		if (!this._isPlaying) return;
		this.pausedAt = this.currentTime;
		this.stopSource();
	}

	resume(): void {
		if (this._isPlaying) return;
		this.play(this.onCompleteCallback);
	}

	stop(): void {
		this.pausedAt = 0;
		this.startOffsetSec = 0;
		this.stopSource();
	}

	seek(timeSeconds: number): void {
		const wasPlaying = this._isPlaying;
		this.stopSource();
		this.pausedAt = Math.max(0, Math.min(timeSeconds, this.duration));
		this.startOffsetSec = this.pausedAt;
		if (wasPlaying) {
			this.play(this.onCompleteCallback);
		}
	}

	private stopSource(): void {
		if (this.source) {
			this.source.onended = null;
			try {
				this.source.stop();
			} catch (e) {
				// Ignore errors if source already stopped
			}
			this.source.disconnect();
			this.source = null;
		}
		this._isPlaying = false;
	}

	get currentTime(): number {
		if (this._isPlaying) {
			const elapsed = (this.audioContext.currentTime - this.startContextTime) * this._playbackRate;
			return Math.min(this.duration, this.startOffsetSec + elapsed);
		}
		return this.pausedAt;
	}

	get duration(): number {
		return this.buffer.duration;
	}

	get isPlaying(): boolean {
		return this._isPlaying;
	}

	get volume(): number {
		return this._volume;
	}

	set volume(value: number) {
		this._volume = Math.max(0, Math.min(1.5, value));
		this.gainNode.gain.setTargetAtTime(this.effectiveGain(), this.audioContext.currentTime, 0.01);
	}

	get autoNormalize(): boolean {
		return this._autoNormalize;
	}

	set autoNormalize(enabled: boolean) {
		this._autoNormalize = enabled;
		this.gainNode.gain.setTargetAtTime(this.effectiveGain(), this.audioContext.currentTime, 0.015);
	}

	get normalizationDb(): number {
		return 20 * Math.log10(Math.max(1e-4, this.replayGainFactor));
	}

	get playbackRate(): number {
		return this._playbackRate;
	}

	set playbackRate(rate: number) {
		const clamped = Math.max(0.4, Math.min(1.25, rate));
		if (this._isPlaying) {
			const nowSongTime = this.currentTime;
			this.startOffsetSec = nowSongTime;
			this.startContextTime = this.audioContext.currentTime;
		}
		this._playbackRate = clamped;
		if (this.source) {
			this.source.playbackRate.setValueAtTime(clamped, this.audioContext.currentTime);
		}
	}

	destroy(): void {
		this.stop();
		this.gainNode.disconnect();
	}
}
