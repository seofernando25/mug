import { gameSocket } from '$lib/network/socket';
import { Preferences } from '@mug/common';
import { masterVolume, musicVolume } from '$lib/stores/settingsStore';
import { resolveTonePreset } from '$lib/stores/tonePresets';
import type { ClientSong } from '$lib/types';
import type { GameChart } from '$lib/types/game';
import { get } from 'svelte/store';
import {
	AudioClock,
	Fretboard3DRenderer,
	GameRenderer,
	GuitarInputBus,
	RhythmEngine,
	ToneChain,
	WebAudioInstance,
	type IRenderer
} from '@mug/engine';

export type GamePhase = 'loading' | 'countdown' | 'playing' | 'finished' | 'summary';

export interface GameOptions {
	/**
	 * If true, the game will NOT automatically start the countdown after audio loads.
	 * Instead, it will call onAudioLoaded() and wait for startCountdown() to be called.
	 * Used for multiplayer to sync all players before starting.
	 */
	manualStart?: boolean;
}

// Global shared AudioContext
let globalAudioContext: AudioContext | null = null;

function getAudioContext(): AudioContext {
	if (!globalAudioContext) {
		globalAudioContext = new (window.AudioContext || (window as any).webkitAudioContext)();
	}
	return globalAudioContext;
}

export async function createGame(
	songData: ClientSong,
	chartData: GameChart,
	container: HTMLDivElement,
	callbacks: {
		onPhaseChange: (phase: GamePhase) => void;
		onCountdownUpdate: (value: number) => void;
		onSongEnd: () => void;
		onScoreUpdate: (score: number, combo: number, maxCombo: number) => void;
		onNoteHit: (note: { id: string | number; lane: number }, judgment: string) => void;
		onNoteMiss: (note: { id: string | number; lane: number }) => void;
		getGamePhase: () => GamePhase;
		getIsPaused: () => boolean;
		getCountdownValue: () => number;
		onTimeUpdate?: (time: number) => void;
		onAudioLoaded?: (durationMs: number) => void;
	},
	options: GameOptions = {}
) {
	const audioContext = getAudioContext();

	// Attempt to resume AudioContext if suspended (common in multiplayer/autoplay scenarios)
	if (audioContext.state === 'suspended') {
		audioContext
			.resume()
			.catch((e: unknown) => console.warn('[MUG] Failed to resume AudioContext:', e));
	}

	if (chartData.hitObjects.length === 0) console.warn('[MUG] ⚠️ WARNING: Chart has 0 notes!');

	// 1) Initialize modules
	const gameMode = chartData.mode ?? 'vsrg';
	const engine = new RhythmEngine(chartData.hitObjects, {
		mode: gameMode,
		timingWindows: {
			perfect: Preferences.prefs.gameplay.perfectWindowMs ?? 30,
			excellent: Preferences.prefs.gameplay.excellentWindowMs ?? 60,
			good: Preferences.prefs.gameplay.goodWindowMs ?? 90,
			meh: Preferences.prefs.gameplay.mehWindowMs ?? 150
		},
		scrollSpeed: chartData.noteScrollSpeed ?? 1.0
	});

	let soundInstance: WebAudioInstance | null = null;

	try {
		soundInstance = await WebAudioInstance.fromUrl(audioContext, songData.audioUrl);
	} catch (err) {
		console.error('[MUG] ❌ Audio Failed to Load:', err);
		throw new Error('Failed to load audio');
	}

	let guitarBus: GuitarInputBus | null = null;
	let toneChain: ToneChain | null = null;
	let unsubPitch: (() => void) | null = null;

	let currentMasterVol = get(masterVolume);
	let currentMusicVol = get(musicVolume);
	let currentGuitarVol = 0.9;
	let musicMuted = false;
	let guitarMuted = false;
	let masterMuted = false;

	function applyVolumes() {
		const m = masterMuted ? 0 : currentMasterVol;
		if (soundInstance) {
			soundInstance.volume = musicMuted ? 0 : m * currentMusicVol;
		}
		if (guitarBus) {
			const g = guitarMuted ? 0 : m * currentGuitarVol;
			guitarBus.setMonitorVolume(g);
			guitarBus.setMonitorEnabled(g > 0.001);
		}
	}

	applyVolumes();

	// Subscribe to volume changes and update audio in real-time
	const masterVolumeUnsubscribe = masterVolume.subscribe((masterVol) => {
		currentMasterVol = masterVol;
		applyVolumes();
	});
	const musicVolumeUnsubscribe = musicVolume.subscribe((musicVol) => {
		currentMusicVol = musicVol;
		applyVolumes();
	});

	const clock = new AudioClock(soundInstance);
	const guitarPrefs = Preferences.prefs.guitar;
	const renderer: IRenderer & { handleResize: (songTimeMs?: number) => void } =
		gameMode === 'guitar'
			? new Fretboard3DRenderer({
					container,
					lanes: chartData.lanes ?? 6,
					scrollSpeed: chartData.noteScrollSpeed ?? 1,
					handedness: guitarPrefs?.handedness ?? 'right'
				})
			: new GameRenderer({
					container,
					lanes: chartData.lanes ?? 4,
					scrollSpeed: chartData.noteScrollSpeed ?? 1
				});
	await renderer.init();

	if (gameMode === 'guitar' && typeof navigator !== 'undefined' && navigator.mediaDevices) {
		guitarBus = new GuitarInputBus();
		guitarBus
			.start({
				deviceId: guitarPrefs?.inputDeviceId ?? null,
				inputGain: guitarPrefs?.inputGain ?? 1.0,
				noiseGateThreshold: guitarPrefs?.noiseGateThreshold ?? 0.012,
				referencePitchHz: guitarPrefs?.referencePitchHz ?? 440,
				monitorEnabled: guitarPrefs?.monitorEnabled ?? false,
				audioContext
			})
			.then(() => {
				if (!guitarBus) return;
				applyVolumes();
				const activePreset = resolveTonePreset(
					guitarPrefs?.activeTonePresetId ?? 'crystal_twin_clean'
				);
				toneChain = new ToneChain(audioContext, activePreset);
				guitarBus.connectFxProcessor(toneChain.input, toneChain.output);

				unsubPitch = guitarBus.onPitchFrame((frame) => {
					if (isPaused || phase !== 'playing') return;
					const events = engine.processInput({
						kind: 'pitch_frame',
						midiNotes: frame.midiNotes,
						clarity: frame.clarity,
						rms: frame.rms,
						timeMs: clock.currentTimeMs
					});
					for (const e of events) {
						if (e.type === 'hit' && e.judgment) {
							callbacks.onNoteHit({ id: e.noteId, lane: e.lane }, e.judgment);
							renderer.showJudgment(e.lane, e.judgment);
							renderer.flashLane(e.lane);
							callbacks.onScoreUpdate(
								engine.state.score,
								engine.state.combo,
								engine.state.maxCombo
							);
							if (gameSocket) {
								gameSocket.send('score_update', {
									score: engine.state.score,
									combo: engine.state.combo,
									maxCombo: engine.state.maxCombo,
									noteId: e.noteId,
									judgment: e.judgment
								});
							}
						}
					}
				});
			})
			.catch((err) => {
				console.warn('[MUG] Mic pitch detection unavailable, using keyboard fallback:', err);
			});
	}

	// Calculate last note time once
	let lastNoteTime = 0;
	if (chartData.hitObjects?.length) {
		const validStartTimes = chartData.hitObjects
			.map((ho) => ho.time)
			.filter((startTime) => typeof startTime === 'number' && !Number.isNaN(startTime));

		if (validStartTimes.length > 0) {
			lastNoteTime = Math.max(...validStartTimes);
		}
	}
	// 2) State
	let phase: GamePhase = 'loading';
	let isPaused = false;
	let countdownTimer: ReturnType<typeof setInterval> | null = null;
	let countdownCount = 3;
	let rafId = 0;
	let started = false;
	let audioFinished = false;
	let leadInEndTime = 0;
	let practiceLoopStartMs: number | null = null;
	let practiceLoopEndMs: number | null = null;

	function setPhase(p: GamePhase) {
		phase = p;
		callbacks.onPhaseChange(p);
	}

	// 3) Loop
	function loop() {
		if (isPaused) {
			rafId = requestAnimationFrame(loop);
			return;
		}

		if (phase === 'countdown') {
			const now = performance.now();
			const timeRemaining = leadInEndTime - now;
			const time = -timeRemaining; // Negative time relative to start (0)

			// Update Countdown UI
			const currentCount = Math.ceil(timeRemaining / 1000);
			if (currentCount !== countdownCount) {
				countdownCount = currentCount;
				callbacks.onCountdownUpdate(Math.max(0, countdownCount));
			}

			// Render notes approaching
			renderer.render(engine.state, time);

			// Check if lead-in is finished
			if (timeRemaining <= 0) {
				setPhase('playing');
				// Start Audio
				clock.play(() => {
					audioFinished = true;
				});
			}
		} else if (phase === 'playing') {
			let time = clock.currentTimeMs;

			// Practice Mode auto-looping: seamlessly jump back to loop start & reset looped notes
			if (
				practiceLoopStartMs !== null &&
				practiceLoopEndMs !== null &&
				practiceLoopEndMs > practiceLoopStartMs + 500 &&
				time >= practiceLoopEndMs
			) {
				clock.seek(practiceLoopStartMs);
				engine.resetForSeek(practiceLoopStartMs);
				time = practiceLoopStartMs;
			}

			const events = engine.update(time);

			for (const e of events) {
				if (e.type === 'hit' && e.judgment) {
					const note = { id: e.noteId, lane: e.lane };
					callbacks.onNoteHit(note, e.judgment);
					renderer.showJudgment(e.lane, e.judgment);
					renderer.flashLane(e.lane);
				} else if (e.type === 'miss' || e.type === 'hold_broken') {
					const note = { id: e.noteId, lane: e.lane };
					callbacks.onNoteMiss(note);
					renderer.showJudgment(e.lane, 'Miss');
				}

				// score sync + WS
				callbacks.onScoreUpdate(engine.state.score, engine.state.combo, engine.state.maxCombo);
				if (gameSocket) {
					gameSocket.send('score_update', {
						score: engine.state.score,
						combo: engine.state.combo,
						maxCombo: engine.state.maxCombo,
						noteId: e.noteId,
						judgment: e.judgment || 'Miss'
					});
				}
			}

			callbacks.onTimeUpdate?.(time);
			renderer.render(engine.state, time);

			if (audioFinished) {
				if (practiceLoopStartMs !== null && practiceLoopEndMs !== null) {
					audioFinished = false;
					clock.seek(practiceLoopStartMs);
					engine.resetForSeek(practiceLoopStartMs);
					clock.play(() => {
						audioFinished = true;
					});
				} else {
					endGame();
					return;
				}
			}

			const audioDurationMs = (soundInstance?.duration ?? 0) * 1000;
			const maxChartTime = lastNoteTime + 3000;
			const safetyFallbackTime = Math.max(audioDurationMs + 1000, maxChartTime + 5000);

			if (time > safetyFallbackTime) {
				endGame();
				return;
			}
		}
		rafId = requestAnimationFrame(loop);
	}

	// 4) Input
	function handleLanePress(lane: number) {
		if (isPaused || phase !== 'playing') return;
		if (lane < 0 || lane >= (chartData.lanes ?? 4)) return;

		renderer.setLanePressed(lane, true);
		renderer.flashLane(lane);
		const result = engine.submitInput(lane, clock.currentTimeMs);
		if (result && result.type === 'hit' && result.judgment) {
			callbacks.onNoteHit({ id: result.noteId, lane }, result.judgment);
			renderer.showJudgment(lane, result.judgment);
			callbacks.onScoreUpdate(engine.state.score, engine.state.combo, engine.state.maxCombo);
			if (gameSocket) {
				gameSocket.send('score_update', {
					score: engine.state.score,
					combo: engine.state.combo,
					maxCombo: engine.state.maxCombo,
					noteId: result.noteId,
					judgment: result.judgment || 'Miss'
				});
			}
		}
	}

	function handleLaneRelease(lane: number) {
		if (lane < 0 || lane >= (chartData.lanes ?? 4)) return;
		renderer.setLanePressed(lane, false);
		if (phase !== 'playing') return;
		engine.releaseInput(lane, clock.currentTimeMs);
	}

	const GUITAR_FALLBACK_KEYS = ['1', '2', '3', '4', '5', '6'];

	function resolveKeyToLane(key: string): number {
		const lower = key.toLowerCase();
		if (gameMode === 'guitar') {
			return GUITAR_FALLBACK_KEYS.indexOf(lower);
		}
		return Preferences.prefs.gameplay.keybindings.indexOf(lower);
	}

	function handleKeyPress(key: string) {
		if (isPaused || phase !== 'playing') return;
		const lane = resolveKeyToLane(key);
		if (lane === -1) return;
		handleLanePress(lane);
	}

	function handleKeyRelease(key: string) {
		const lane = resolveKeyToLane(key);
		if (lane !== -1) {
			handleLaneRelease(lane);
		}
	}

	// 5) Lifecycle
	function startSequence() {
		if (started) return;
		started = true;
		setPhase('countdown');
		// 3 seconds lead-in
		leadInEndTime = performance.now() + 3000;
		countdownCount = 3;
		callbacks.onCountdownUpdate(countdownCount);

		// Start the loop immediately to render approaching notes
		rafId = requestAnimationFrame(loop);
	}

	function endGame() {
		cancelAnimationFrame(rafId);
		setPhase('finished');
		callbacks.onSongEnd();
		if (gameSocket) {
			gameSocket.send('match_finished', {
				score: engine.state.score,
				maxCombo: engine.state.maxCombo
			});
		}
		setTimeout(() => setPhase('summary'), 2000);
	}

	const isTestEnv = typeof process !== 'undefined' && !!process.env?.BUN_TEST;

	// Notify that audio is loaded (for multiplayer ready-up)
	if (soundInstance) {
		callbacks.onAudioLoaded?.(soundInstance.duration * 1000);
	}

	if (isTestEnv) {
		setPhase('playing');
		loop(); // Trigger the loop immediately in test mode
	} else if (!options.manualStart) {
		// Solo mode: start immediately
		startSequence();
	}
	// If manualStart is true, wait for startCountdown() to be called

	return {
		pauseGame: () => {
			isPaused = true;
			clock.pause();
			console.log('Paused game');
		},
		resumeGame: () => {
			isPaused = false;
			clock.resume();
			if (phase === 'countdown') {
				leadInEndTime = performance.now() + countdownCount * 1000;
			}
		},
		handleLanePress,
		handleLaneRelease,
		handleKeyPress,
		handleKeyRelease,
		beginGameplaySequence: () => {
			if (started) return;
			if (isTestEnv) {
				setPhase('playing');
				loop();
			} else {
				startSequence();
			}
		},
		/**
		 * Start the countdown sequence. Used for multiplayer when all players are ready.
		 * @param durationMs Optional countdown duration in ms (default 3000)
		 */
		startCountdown: (_durationMs: number = 3000) => {
			if (started) {
				return;
			}
			startSequence();
		},
		cleanup: () => {
			cancelAnimationFrame(rafId);
			if (countdownTimer) clearInterval(countdownTimer);
			unsubPitch?.();
			toneChain?.dispose();
			guitarBus?.stop();
			// Unsubscribe from volume changes
			masterVolumeUnsubscribe();
			musicVolumeUnsubscribe();
			clock.stop();
			renderer.destroy();
			if (soundInstance) {
				soundInstance.destroy();
			}
		},
		handleResize: () => renderer.handleResize(clock.currentTimeMs),
		getHighwayMetrics: () => renderer.getMetrics(),
		seekTo: (timeMs: number) => {
			if (phase === 'countdown') {
				setPhase('playing');
				clock.seek(timeMs);
				engine.resetForSeek(timeMs);
				if (!isPaused) {
					clock.play(() => {
						audioFinished = true;
					});
				}
			} else {
				clock.seek(timeMs);
				engine.resetForSeek(timeMs);
			}
			callbacks.onTimeUpdate?.(timeMs);
			renderer.render(engine.state, timeMs);
		},
		setPracticeLoop: (startMs: number | null, endMs: number | null) => {
			practiceLoopStartMs = startMs;
			practiceLoopEndMs = endMs;
		},
		setPlaybackRate: (rate: number) => {
			if (soundInstance) soundInstance.playbackRate = rate;
		},
		setMixerState: (opts: {
			musicVol?: number;
			guitarVol?: number;
			masterVol?: number;
			musicMuted?: boolean;
			guitarMuted?: boolean;
			masterMuted?: boolean;
			autoNormalize?: boolean;
		}) => {
			if (opts.musicVol !== undefined) currentMusicVol = opts.musicVol;
			if (opts.guitarVol !== undefined) currentGuitarVol = opts.guitarVol;
			if (opts.masterVol !== undefined) currentMasterVol = opts.masterVol;
			if (opts.musicMuted !== undefined) musicMuted = opts.musicMuted;
			if (opts.guitarMuted !== undefined) guitarMuted = opts.guitarMuted;
			if (opts.masterMuted !== undefined) masterMuted = opts.masterMuted;
			if (opts.autoNormalize !== undefined && soundInstance) {
				soundInstance.autoNormalize = opts.autoNormalize;
			}
			applyVolumes();
		},
		getNormalizationDb: () => soundInstance?.normalizationDb ?? 0,
		...(isTestEnv && {
			__setPhaseForTest: (p: GamePhase) => {
				phase = p;
			},
			__getEngineForTest: () => engine
		})
	};
}
