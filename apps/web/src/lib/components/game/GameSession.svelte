<script lang="ts">
	import ComboMeter from '$lib/components/ComboMeter.svelte';
	import CountdownOverlay from '$lib/components/CountdownOverlay.svelte';
	import FinishOverlay from '$lib/components/FinishOverlay.svelte';
	import LevitatingTextOverlay from '$lib/components/LevitatingTextOverlay.svelte';
	import PauseScreen from '$lib/components/PauseScreen.svelte';
	import ScreenPulse from '$lib/components/ScreenPulse.svelte';
	import SummaryScreen from '$lib/components/SummaryScreen.svelte';
	import ScoreDisplay from '$lib/components/ScoreDisplay.svelte';
	import HardwareMixer from '$lib/components/game/HardwareMixer.svelte';
	import SectionDifficultyBar from '$lib/components/game/SectionDifficultyBar.svelte';
	import { createGame, type GamePhase } from '$lib/game/game.client.js';
	import MultiplayerLeaderboard from '$lib/components/game/MultiplayerLeaderboard.svelte';
	import { masterVolume, musicVolume } from '$lib/stores/settingsStore';
	import { get } from 'svelte/store';
	import {
		socketStatus,
		gameSocket,
		currentRoomState,
		matchState,
		clearMatchState
	} from '$lib/network/socket';
	import { authClient } from '$lib/auth-client';
	import { Colors } from '$lib/types/game';
	import { onMount, tick } from 'svelte';

	let {
		songData,
		chartData,
		callbacks,
		showMultiplayerLeaderboard = false,
		canPause = true,
		isMultiplayer = false,
		suppressSummaryScreen = false,
		triggerExit = $bindable()
	} = $props();

	const session = authClient.useSession();
	const currentUser = $derived($session.data?.user);

	// Multiplayer state
	let isWaitingForPlayers = $state(false);

	let gamePhaseStore = $state<GamePhase>('loading');
	let countdownValueStore = $state<number>(3);
	let currentScoreStore = $state<number>(0);
	let currentComboStore = $state<number>(0);
	let maxComboSoFarStore = $state<number>(0);
	let isPausedStore = $state<boolean>(false);
	let currentSongTimeMsStore = $state<number>(0);
	let songDurationMsStore = $state<number>(0);
	let gameKey = $state(0); // Used to force-remount canvas on retry

	// Practice Mode (Riff Repeater) & Skeuomorphic Hardware Mixer state
	let practiceMode = $state(false);
	let loopStartMs = $state<number | null>(null);
	let loopEndMs = $state<number | null>(null);
	let playbackRate = $state(1.0);

	let showMixer = $state(false);
	let mixerMusicVol = $state(get(musicVolume));
	let mixerGuitarVol = $state(0.9);
	let mixerMasterVol = $state(get(masterVolume));
	let mixerMusicMuted = $state(false);
	let mixerGuitarMuted = $state(false);
	let mixerMasterMuted = $state(false);
	let autoNormalize = $state(true);
	let normDb = $state(0);

	const isGuitarMode = $derived((chartData?.mode ?? 'vsrg') === 'guitar');

	// Synced lyrics lines (Rocksmith top-left style)
	const lyricsList = $derived<Array<{ time: number; text: string }>>(
		Array.isArray(chartData?.lyrics) ? chartData.lyrics : []
	);
	const activeLyricIdx = $derived.by(() => {
		if (lyricsList.length === 0) return -1;
		let idx = -1;
		for (let i = 0; i < lyricsList.length; i++) {
			if (lyricsList[i].time <= currentSongTimeMsStore) idx = i;
			else break;
		}
		return idx;
	});

	function togglePracticeMode() {
		if (isMultiplayer || !gameInstance) return;
		if (gamePhaseStore !== 'playing' && gamePhaseStore !== 'countdown') return;
		practiceMode = !practiceMode;
		if (practiceMode) {
			gameInstance.pauseGame();
			isPausedStore = true;
		} else {
			loopStartMs = null;
			loopEndMs = null;
			playbackRate = 1.0;
			gameInstance.setPracticeLoop(null, null);
			gameInstance.setPlaybackRate(1.0);
			gameInstance.resumeGame();
			isPausedStore = false;
		}
	}

	function syncMixer() {
		gameInstance?.setMixerState({
			musicVol: mixerMusicVol,
			guitarVol: mixerGuitarVol,
			masterVol: mixerMasterVol,
			musicMuted: mixerMusicMuted,
			guitarMuted: mixerGuitarMuted,
			masterMuted: mixerMasterMuted,
			autoNormalize
		});
	}

	let canvasElementContainer: HTMLDivElement;
	let pixiContainer = $state<HTMLDivElement>();
	let screenPulseComponent: ScreenPulse;

	let gameInstance: Awaited<ReturnType<typeof createGame>> | null = null;
	const activePointers = new Map<number, number>();

	function getLaneFromPointer(clientX: number): number {
		if (!pixiContainer || !gameInstance) return -1;
		const rect = pixiContainer.getBoundingClientRect();
		const metrics = gameInstance.getHighwayMetrics();
		const relX = clientX - rect.left - metrics.x;
		if (relX < 0 || relX >= metrics.width) return -1;
		const lane = Math.floor(relX / metrics.laneWidth);
		return lane >= 0 && lane < metrics.numLanes ? lane : -1;
	}

	function handlePointerDown(event: PointerEvent) {
		if (gamePhaseStore !== 'playing' || isPausedStore || !gameInstance) return;
		const lane = getLaneFromPointer(event.clientX);
		if (lane === -1) return;
		activePointers.set(event.pointerId, lane);
		gameInstance.handleLanePress(lane);
	}

	function handlePointerRelease(event: PointerEvent) {
		const lane = activePointers.get(event.pointerId);
		if (lane === undefined) return;
		activePointers.delete(event.pointerId);
		gameInstance?.handleLaneRelease(lane);
	}

	$effect(() => {
		const el = pixiContainer;
		if (!el) return;
		const observer = new ResizeObserver(() => {
			gameInstance?.handleResize();
		});
		observer.observe(el);
		return () => {
			observer.disconnect();
		};
	});

	// --- UI derived states ---
	const showCountdownOverlay = $derived(gamePhaseStore === 'countdown');
	const showFinishOverlay = $derived(gamePhaseStore === 'finished');
	const showSummaryScreen = $derived(!suppressSummaryScreen && gamePhaseStore === 'summary');
	const showPauseScreen = $derived(
		isPausedStore && !practiceMode && gamePhaseStore !== 'summary' && gamePhaseStore !== 'finished'
	);
	const showLevitatingTextOverlay = $derived(
		gamePhaseStore === 'playing' || gamePhaseStore === 'countdown'
	);
	const showComboMeter = $derived(
		currentComboStore > 0 && (gamePhaseStore === 'playing' || gamePhaseStore === 'countdown')
	);

	// --- Svelte Lifecycle ---
	let initializeGame: () => Promise<void>;

	onMount(() => {
		let cleanupCalled = false;

		const handleKeyDown = (event: KeyboardEvent) => {
			// Don't process events when game has ended
			if (gamePhaseStore === 'summary' || gamePhaseStore === 'finished') return;

			if (event.key === 'Escape' && canPause) {
				if (practiceMode) {
					togglePracticeMode();
					event.preventDefault();
					return;
				}
				if (showMixer) {
					showMixer = false;
					event.preventDefault();
					return;
				}
				if (isPausedStore && gameInstance) {
					gameInstance.resumeGame();
					isPausedStore = false;
				} else if (
					(gamePhaseStore === 'playing' || gamePhaseStore === 'countdown') &&
					gameInstance
				) {
					gameInstance.pauseGame();
					isPausedStore = true;
				}
				event.preventDefault();
				return;
			}

			// SPACE toggles Rocksmith-style Practice Mode / Riff Repeater (Solo mode)
			if (event.code === 'Space' && !isMultiplayer && canPause) {
				if (gamePhaseStore === 'playing' || gamePhaseStore === 'countdown') {
					event.preventDefault();
					togglePracticeMode();
					return;
				}
			}

			// M toggles the skeuomorphic hardware mixer console
			if ((event.key === 'm' || event.key === 'M') && !event.ctrlKey && !event.metaKey) {
				if (gamePhaseStore === 'playing' || gamePhaseStore === 'countdown') {
					showMixer = !showMixer;
					event.preventDefault();
					return;
				}
			}

			if (!gameInstance || isPausedStore || gamePhaseStore !== 'playing') return;
			gameInstance.handleKeyPress(event.key.toLowerCase());
		};

		const handleKeyUp = (event: KeyboardEvent) => {
			// Don't process events when game has ended
			if (gamePhaseStore === 'summary' || gamePhaseStore === 'finished') return;
			if (!gameInstance) return;
			gameInstance.handleKeyRelease(event.key.toLowerCase());
		};

		const handleResize = () => {
			gameInstance?.handleResize();
		};

		const handlePageFocusChange = () => {
			console.log('Page focus changed');
			// Don't process events when game has ended
			if (gamePhaseStore === 'summary' || gamePhaseStore === 'finished') return;
			if (!gameInstance || !canPause) return;

			if (document.hidden) {
				if (
					(gamePhaseStore === 'playing' || gamePhaseStore === 'countdown') &&
					!isPausedStore &&
					gameInstance
				) {
					gameInstance.pauseGame();
					isPausedStore = true;
					console.log('Game paused due to page visibility change (hidden)');
				}
			}
		};

		const handleWindowBlur = () => {
			console.log('Window blurred');
			// Don't process events when game has ended
			if (gamePhaseStore === 'summary' || gamePhaseStore === 'finished') return;
			if (!gameInstance || !canPause) return;
			if (
				(gamePhaseStore === 'playing' || gamePhaseStore === 'countdown') &&
				!isPausedStore &&
				gameInstance
			) {
				gameInstance.pauseGame();
				isPausedStore = true;
				console.log('Game paused due to window losing focus (blur)');
			}
		};

		initializeGame = async () => {
			console.log('[GameSession] Initializing game...');

			// Reset local match state tracking
			clearMatchState();

			// Cleanup existing instance if any
			if (gameInstance) {
				console.log('[GameSession] Cleaning up previous instance');
				gameInstance.cleanup();
				gameInstance = null;
			}

			// Force canvas recreation to ensure clean WebGL context
			gameKey++;
			await tick();

			// Ensure container is present
			if (!pixiContainer) {
				console.error('[GameSession] Pixi container not found!');
				return;
			}

			// Clear any previous children (e.g. from previous Pixi instances if they weren't cleaned up)
			pixiContainer.innerHTML = '';

			try {
				console.log('[GameSession] Creating new game instance');
				const instance = await createGame(
					songData,
					chartData,
					pixiContainer, // Pass the container, not the canvas
					{
						onPhaseChange: (phase: GamePhase) => {
							gamePhaseStore = phase;
							if (!(phase === 'playing' || phase === 'countdown')) {
								isPausedStore = false;
							}
							// Notify parent when match finishes
							if (phase === 'summary') {
								callbacks.onMatchFinished?.(currentScoreStore, maxComboSoFarStore);
							}
						},
						onCountdownUpdate: (value: number) => (countdownValueStore = value),
						onSongEnd: () => {},
						onScoreUpdate: (score: number, combo: number, maxCombo: number) => {
							currentScoreStore = score;
							currentComboStore = combo;
							maxComboSoFarStore = maxCombo;
							callbacks.onScoreUpdate?.(score, combo, maxCombo);

							// Update own state in multiplayer leaderboard
							if (isMultiplayer && currentUser) {
								const displayName =
									currentUser.username ||
									currentUser.name ||
									`GUEST-${currentUser.id.slice(0, 5).toUpperCase()}`;
								matchState.update((s) => ({
									...s,
									[currentUser!.id]: {
										userId: currentUser!.id,
										username: displayName,
										score: score,
										combo: combo,
										maxCombo: maxCombo,
										finished: false
									}
								}));
							}
						},
						onNoteHit: (note, judgment) => {
							if (screenPulseComponent && pixiContainer) {
								const canvasRect = pixiContainer.getBoundingClientRect();
								const highwayMetrics = gameInstance?.getHighwayMetrics();
								if (!highwayMetrics) return;

								const color = Colors.LANE_COLORS[note.lane % Colors.LANE_COLORS.length];

								const laneX =
									canvasRect.left +
									highwayMetrics.x +
									highwayMetrics.laneWidth * note.lane +
									highwayMetrics.laneWidth / 2;
								const laneY = canvasRect.top + highwayMetrics.judgmentLineYPosition;

								screenPulseComponent.triggerPulse(laneX, laneY, color, 0.3, 50, 300);
							}
						},
						onNoteMiss: () => {},
						getGamePhase: () => gamePhaseStore,
						getIsPaused: () => isPausedStore,
						getCountdownValue: () => countdownValueStore,
						onTimeUpdate: (timeMs: number) => {
							currentSongTimeMsStore = timeMs;
						},
						onAudioLoaded: (durationMs: number) => {
							songDurationMsStore = durationMs;
							if (isMultiplayer) {
								isWaitingForPlayers = true;
								gameSocket.send('client_ready', {});
							}
						}
					},
					{ manualStart: isMultiplayer }
				);

				// Prevent zombie game instance if component unmounted during creation
				if (cleanupCalled) {
					console.log('[GameSession] Component unmounted during creation, cleaning up');
					instance.cleanup();
					return;
				}

				gameInstance = instance;
				normDb = instance.getNormalizationDb();
				syncMixer();
				console.log('[GameSession] Game instance created');

				if (!isMultiplayer) {
					gameInstance.beginGameplaySequence();
				}
			} catch (e) {
				console.error('[GameSession] Fatal error creating game:', e);
			}
		};

		initializeGame();

		window.addEventListener('keydown', handleKeyDown);
		window.addEventListener('keyup', handleKeyUp);
		window.addEventListener('resize', handleResize);

		console.log('Game can pause:', canPause);
		if (canPause) {
			document.addEventListener('visibilitychange', handlePageFocusChange);
			window.addEventListener('blur', handleWindowBlur);
		}

		// Subscribe to room state changes for multiplayer countdown sync
		let unsubRoomState: (() => void) | undefined;
		if (isMultiplayer) {
			unsubRoomState = currentRoomState.subscribe((state) => {
				if (!state) return;

				// When room transitions to 'starting', all players are ready - start countdown
				if (state.status === 'starting' && isWaitingForPlayers && gameInstance) {
					console.log('[GameSession] All players ready! Starting countdown');
					isWaitingForPlayers = false;
					gameInstance.startCountdown();
				}
			});
		}

		return () => {
			if (cleanupCalled) return;
			cleanupCalled = true;
			window.removeEventListener('keydown', handleKeyDown);
			window.removeEventListener('keyup', handleKeyUp);
			window.removeEventListener('resize', handleResize);

			if (canPause) {
				document.removeEventListener('visibilitychange', handlePageFocusChange);
				window.removeEventListener('blur', handleWindowBlur);
			}

			unsubRoomState?.();
			gameInstance?.cleanup();
			gameInstance = null;
		};
	});

	function handleRetry() {
		console.log('[GameSession] Retry requested');
		currentScoreStore = 0;
		currentComboStore = 0;
		maxComboSoFarStore = 0;
		isPausedStore = false;
		callbacks.onRetry?.();
		// Re-initialize the game instead of just calling beginGameplaySequence
		if (initializeGame) {
			initializeGame();
		}
	}

	function handleExit() {
		if (gameInstance) {
			gameInstance.cleanup();
			gameInstance = null;
		}
		callbacks.onExit();
	}

	// Assign the internal handleExit to the bindable prop so parent can call it
	$effect(() => {
		triggerExit = handleExit;
	});
</script>

<div
	class="gameplay-container"
	bind:this={canvasElementContainer}
	style="--bg-url: url('{songData.imageUrl}');"
>
	<!-- PixiJS Container - Recreated on retry -->
	{#key gameKey}
		<div
			bind:this={pixiContainer}
			class="absolute inset-0 touch-none select-none"
			onpointerdown={handlePointerDown}
			onpointerup={handlePointerRelease}
			onpointercancel={handlePointerRelease}
			onpointerleave={handlePointerRelease}
		></div>
	{/key}

	<ScreenPulse bind:this={screenPulseComponent} />
	{#if isWaitingForPlayers}
		<div class="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm">
			<div class="text-center">
				<div class="text-3xl font-bold text-cyan-400 mb-4 animate-pulse">
					WAITING FOR PLAYERS...
				</div>
				<div class="text-lg text-gray-400">All players must load the song before starting</div>
			</div>
		</div>
	{/if}
	{#if showCountdownOverlay}
		<CountdownOverlay countdownValue={countdownValueStore} />
	{/if}
	{#if showFinishOverlay}
		<FinishOverlay />
	{/if}
	{#if showSummaryScreen}
		<SummaryScreen
			score={currentScoreStore}
			maxCombo={maxComboSoFarStore}
			songTitle={songData.title}
			artist={songData.artist}
			difficultyName={chartData.difficultyName}
			onRetry={handleRetry}
			onExit={handleExit}
			{isMultiplayer}
		/>
	{/if}
	{#if showPauseScreen && canPause}
		<PauseScreen
			onResume={() => {
				if (gameInstance) {
					gameInstance.resumeGame();
					isPausedStore = false;
				}
			}}
			onRetry={handleRetry}
			onExit={handleExit}
		/>
	{/if}

	{#if showLevitatingTextOverlay}
		<!-- In VSRG mode keep LevitatingTextOverlay; in Guitar Mode keep the stage Rocksmith-clean (zero redundant song cards or overlapping bottom timestamps!) -->
		{#if !isGuitarMode}
			<LevitatingTextOverlay
				title={songData.title}
				artist={songData.artist}
				difficultyName={chartData.difficultyName}
				bpm={songData.bpm}
				songTimeMs={currentSongTimeMsStore}
				durationMs={songDurationMsStore}
			/>
		{/if}

		<!-- Rocksmith+ Top Section Density / Difficulty Bar + Practice Mode (SPACE) -->
		<SectionDifficultyBar
			hitObjects={chartData.hitObjects ?? []}
			durationMs={songDurationMsStore}
			currentTimeMs={currentSongTimeMsStore}
			{practiceMode}
			{loopStartMs}
			{loopEndMs}
			{playbackRate}
			isPaused={isPausedStore}
			onSelectLoop={(s, e) => {
				loopStartMs = s;
				loopEndMs = e;
				gameInstance?.setPracticeLoop(s, e);
			}}
			onSeek={(ms) => {
				gameInstance?.seekTo(ms);
			}}
			onPlaybackRateChange={(r) => {
				playbackRate = r;
				gameInstance?.setPlaybackRate(r);
			}}
			onTogglePractice={togglePracticeMode}
			onTogglePause={() => {
				if (!gameInstance) return;
				if (isPausedStore) {
					gameInstance.resumeGame();
					isPausedStore = false;
				} else {
					gameInstance.pauseGame();
					isPausedStore = true;
				}
			}}
		/>

		<!-- Top-Left Synced Lyrics Overlay (Clean Rocksmith Style, unobstructed) -->
		{#if lyricsList.length > 0 && activeLyricIdx >= 0}
			<div
				class="pointer-events-none fixed left-8 top-20 z-20 max-w-xl select-none"
				style="text-shadow: 0 3px 16px rgba(0,0,0,0.95);"
			>
				<div class="text-2xl font-extrabold tracking-tight text-white">
					{lyricsList[activeLyricIdx].text}
				</div>
				{#if lyricsList[activeLyricIdx + 1]}
					<div class="mt-0.5 text-lg font-semibold text-white/45">
						{lyricsList[activeLyricIdx + 1].text}
					</div>
				{/if}
			</div>
		{/if}

		<!-- Compact Clean Right-Side HUD (Zero overlap with top bar or fret numbers) -->
		<div class="fixed right-5 top-16 z-30 flex items-center gap-3">
			{#if isGuitarMode}
				<div class="text-right font-mono leading-none" style="text-shadow: 0 2px 10px rgba(0,0,0,0.9);">
					<div class="text-[9px] font-bold tracking-[0.2em] text-zinc-400">SCORE</div>
					<div class="text-xl font-black tabular-nums text-white">
						{currentScoreStore.toLocaleString()}
					</div>
				</div>
			{/if}
			<button
				type="button"
				onclick={() => (showMixer = !showMixer)}
				class="flex items-center gap-1.5 rounded-lg border border-white/12 bg-[#12151d]/85 px-2.5 py-1.5 font-mono text-[10px] font-extrabold uppercase tracking-[0.14em] text-zinc-200 shadow-[0_3px_0_#07080c] backdrop-blur transition hover:text-white active:translate-y-[1px]"
			>
				<span class="h-1.5 w-1.5 rounded-full bg-amber-400 shadow-[0_0_6px_#fbbf24]"></span>
				MIX [M]
			</button>
		</div>
	{/if}

	{#if showMixer}
		<HardwareMixer
			musicVol={mixerMusicVol}
			guitarVol={mixerGuitarVol}
			masterVol={mixerMasterVol}
			musicMuted={mixerMusicMuted}
			guitarMuted={mixerGuitarMuted}
			masterMuted={mixerMasterMuted}
			{autoNormalize}
			{normDb}
			onMusicVol={(v) => {
				mixerMusicVol = v;
				musicVolume.set(v);
				syncMixer();
			}}
			onGuitarVol={(v) => {
				mixerGuitarVol = v;
				syncMixer();
			}}
			onMasterVol={(v) => {
				mixerMasterVol = v;
				masterVolume.set(v);
				syncMixer();
			}}
			onToggleMusicMute={() => {
				mixerMusicMuted = !mixerMusicMuted;
				syncMixer();
			}}
			onToggleGuitarMute={() => {
				mixerGuitarMuted = !mixerGuitarMuted;
				syncMixer();
			}}
			onToggleMasterMute={() => {
				mixerMasterMuted = !mixerMasterMuted;
				syncMixer();
			}}
			onToggleAutoNorm={() => {
				autoNormalize = !autoNormalize;
				syncMixer();
			}}
			onClose={() => (showMixer = false)}
		/>
	{/if}

	{#if showComboMeter}
		<ComboMeter combo={currentComboStore} />
	{/if}

	{#if !isGuitarMode}
		<ScoreDisplay score={currentScoreStore} />
	{/if}

	{#if showMultiplayerLeaderboard && $socketStatus === 'connected'}
		<MultiplayerLeaderboard />
	{/if}
</div>

<style>
	:global(html, body) {
		overflow: hidden !important;
		height: 100% !important;
		margin: 0 !important;
		padding: 0 !important;
		background-color: #000;
	}
	.gameplay-container {
		width: 100vw;
		height: 100vh;
		display: flex;
		justify-content: center;
		align-items: center;
		position: relative;
		z-index: 0;
		background:
			radial-gradient(ellipse at 50% 18%, rgba(34, 211, 238, 0.14) 0%, transparent 55%),
			radial-gradient(ellipse at 14% 72%, rgba(255, 85, 0, 0.14) 0%, transparent 45%),
			radial-gradient(ellipse at 86% 72%, rgba(255, 85, 0, 0.14) 0%, transparent 45%),
			linear-gradient(180deg, #0b0f18 0%, #070a10 60%, #040508 100%);
		background-size: cover;
		background-position: center center;
		background-repeat: no-repeat;
	}
	.gameplay-container::before {
		content: '';
		filter: blur(16px) brightness(0.5);
		position: absolute;
		inset: 0;
		z-index: -1;
		background-image: var(--bg-url);
		background-size: cover;
		background-position: center center;
		background-repeat: no-repeat;
		opacity: 1;
		pointer-events: none;
	}
</style>
