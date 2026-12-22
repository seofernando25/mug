<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import { Preferences } from '@mug/common';
	import {
		type AudioInputDevice,
		AutoStringSelector,
		centsToTarget,
		getTunerReadout,
		GUITAR_TUNINGS,
		GuitarInputBus,
		isInTune,
		midiToFrequency,
		midiToNoteName,
		PitchSmoother,
		ToneChain,
		TUNER_MIN_CLARITY,
		TunerHeadstockScene,
		TuningLockTracker
	} from '@mug/engine';
	import { resolveTonePreset } from '$lib/stores/tonePresets';
	import { updateGuitarPrefs } from '$lib/stores/guitarRig';

	// Index 0 = Low E ... 5 = High e. Rocksmith / gameplay fretboard string colors.
	const STRING_COLORS_HEX = [0xef4444, 0xfacc15, 0x3b82f6, 0xf97316, 0x22c55e, 0xa855f7];
	const STRING_COLORS_CSS = ['#ef4444', '#facc15', '#3b82f6', '#f97316', '#22c55e', '#a855f7'];

	// Vertical curved Rocksmith-style arc geometry (SVG viewBox 0 0 240 340, center left at x=16, y=170)
	const ARC_CX = 16;
	const ARC_CY = 170;
	const ARC_OUTER_R = 166;
	const ARC_INNER_R = 88;
	const ARC_HALF_DEG = 46;

	let stageEl = $state<HTMLDivElement | undefined>();
	let canvasEl = $state<HTMLCanvasElement | undefined>();
	let scene = $state<TunerHeadstockScene | null>(null);
	let rafId = 0;
	let resizeObserver: ResizeObserver | null = null;

	let isListening = $state(false);
	let errorMessage = $state<string | null>(null);
	let devices = $state<AudioInputDevice[]>([]);
	let selectedDeviceId = $state('');
	let handedness = $state<'right' | 'left'>('right');
	let referencePitchHz = $state(440);
	let selectedTuningId = $state('e_standard');
	let precisionMode = $state(false);
	let monitorEnabled = $state(false);
	let inputGain = $state(1.0);
	let noiseGateThreshold = $state(0.012);
	let showSettings = $state(false);

	// Live pitch state
	let frequencyHz = $state(0);
	let clarity = $state(0);
	let rms = $state(0);
	let detectedNoteName = $state('--');
	let lockProgress = $state(0);
	let justLockedIdx = $state<number | null>(null);
	let justLockedTimer: ReturnType<typeof setTimeout> | null = null;
	let stringScreenY = $state<number[]>([]);

	// String selection and locking
	let activeStringIdx = $state(0);
	let manualStringOverride = $state(false);
	let lockedStrings = $state<boolean[]>([false, false, false, false, false, false]);

	const lockTracker = new TuningLockTracker(550, 80);
	const pitchSmoother = new PitchSmoother(5);
	const autoSelector = new AutoStringSelector(4);

	// Calibration modal
	let showCalibrateModal = $state(false);
	let calibrateStep = $state<'idle' | 'noise' | 'peak' | 'done'>('idle');
	let calibrateStatus = $state('');

	let bus: GuitarInputBus | null = null;
	let toneChain: ToneChain | null = null;
	let unsubPitch: (() => void) | null = null;

	const currentTuning = $derived(
		GUITAR_TUNINGS.find((t) => t.id === selectedTuningId) ?? GUITAR_TUNINGS[0]
	);
	const stringLabels = $derived(
		currentTuning.midis.map((m, i) =>
			i === 5 && m >= 64 ? 'e' : midiToNoteName(m).replace(/-?\d+$/, '')
		)
	);
	const targetMidi = $derived(currentTuning.midis[activeStringIdx]);
	const targetNote = $derived(stringLabels[activeStringIdx]);
	const targetOctaveName = $derived(midiToNoteName(targetMidi));
	const targetFreqHz = $derived(midiToFrequency(targetMidi, referencePitchHz));
	const activeColor = $derived(STRING_COLORS_CSS[activeStringIdx] ?? '#facc15');
	const lockedCount = $derived(lockedStrings.filter(Boolean).length);
	const allLocked = $derived(lockedCount === 6);

	const dialRange = $derived(precisionMode ? 20 : 50);
	const displayCents = $derived(
		frequencyHz > 0 ? centsToTarget(frequencyHz, targetMidi, referencePitchHz) : 0
	);
	const clampedCents = $derived(Math.max(-dialRange, Math.min(dialRange, displayCents)));
	const inTune = $derived(frequencyHz > 0 && isInTune(displayCents, precisionMode));
	const signalLevel = $derived(Math.min(1, rms / 0.16));

	// Vertical positioning derived from 3D projected string Y coordinates
	const hasStrings = $derived(stringScreenY.length === 6 && stringScreenY[5] > stringScreenY[0]);
	const stringsTopY = $derived(hasStrings ? stringScreenY[0] : 240);
	const stringsBottomY = $derived(hasStrings ? stringScreenY[5] : 420);
	const stringsMidY = $derived((stringsTopY + stringsBottomY) / 2);
	const activeStringY = $derived(stringScreenY[activeStringIdx] ?? stringsMidY);

	const hint = $derived.by(() => {
		if (!isListening) return 'Press Start Input to tune';
		if (allLocked) return 'All 6 Strings Tuned';
		if (frequencyHz === 0) return `Pluck ${targetNote} String`;
		if (inTune) return 'Hold Steady';
		return displayCents < 0 ? 'Tighten String' : 'Loosen String';
	});

	/** Polar point on the right-facing vertical arc. deg=0 points straight right; negative is up (sharp), positive is down (flat). */
	function arcPoint(deg: number, radius: number) {
		const rad = (deg * Math.PI) / 180;
		return {
			x: ARC_CX + radius * Math.cos(rad),
			y: ARC_CY + radius * Math.sin(rad)
		};
	}

	function arcSectorPath(rInner: number, rOuter: number, startDeg: number, endDeg: number): string {
		const p1 = arcPoint(startDeg, rOuter);
		const p2 = arcPoint(endDeg, rOuter);
		const p3 = arcPoint(endDeg, rInner);
		const p4 = arcPoint(startDeg, rInner);
		const largeArc = Math.abs(endDeg - startDeg) > 180 ? 1 : 0;
		return `M ${p1.x} ${p1.y} A ${rOuter} ${rOuter} 0 ${largeArc} 1 ${p2.x} ${p2.y} L ${p3.x} ${p3.y} A ${rInner} ${rInner} 0 ${largeArc} 0 ${p4.x} ${p4.y} Z`;
	}

	const arcBgPath = arcSectorPath(ARC_INNER_R, ARC_OUTER_R, -ARC_HALF_DEG, ARC_HALF_DEG);
	const arcTicks = Array.from({ length: 21 }, (_, k) => {
		const cents = (k - 10) * 5;
		// Sharp (+cents) goes upward (negative deg), flat (-cents) goes downward (positive deg)
		const deg = -(cents / 50) * ARC_HALF_DEG;
		const major = cents % 10 === 0;
		const isCenter = cents === 0;
		const outer = arcPoint(deg, ARC_OUTER_R - 3);
		const inner = arcPoint(deg, ARC_OUTER_R - (isCenter ? 28 : major ? 20 : 12));
		return { x1: outer.x, y1: outer.y, x2: inner.x, y2: inner.y, major, isCenter };
	});

	// Pointer angle on the vertical arc: sharp = up (-deg), flat = down (+deg)
	const pointerDeg = $derived(
		frequencyHz > 0 ? -(clampedCents / dialRange) * (ARC_HALF_DEG - 4) : 0
	);
	// Two converging Rocksmith wings that narrow toward center as pitch approaches 0
	const wingSpreadDeg = $derived(
		frequencyHz > 0 ? 9 + (Math.abs(clampedCents) / dialRange) * 26 : 22
	);
	const topWingPath = $derived(
		arcSectorPath(
			ARC_INNER_R - 18,
			ARC_INNER_R + 30,
			Math.max(-ARC_HALF_DEG, pointerDeg - wingSpreadDeg - 14),
			Math.max(-ARC_HALF_DEG + 4, pointerDeg - 9)
		)
	);
	const bottomWingPath = $derived(
		arcSectorPath(
			ARC_INNER_R - 18,
			ARC_INNER_R + 30,
			Math.min(ARC_HALF_DEG - 4, pointerDeg + 9),
			Math.min(ARC_HALF_DEG, pointerDeg + wingSpreadDeg + 14)
		)
	);
	const pointerOuter = $derived(arcPoint(pointerDeg, ARC_OUTER_R - 2));
	const pointerInner = $derived(arcPoint(pointerDeg, ARC_INNER_R + 34));

	// Lock ring SVG circumference (r = 33)
	const RING_CIRC = 2 * Math.PI * 33;

	/** Subtle synthesized Rocksmith-style harmonic lock chime using the live AudioContext. */
	function playLockChime(allDone = false) {
		const ctx = bus?.getAudioContext();
		if (!ctx || ctx.state !== 'running') return;
		const now = ctx.currentTime;
		const freqs = allDone ? [523.25, 659.25, 783.99, 1046.5] : [659.25, 987.77];

		freqs.forEach((f, idx) => {
			const osc = ctx.createOscillator();
			const gain = ctx.createGain();
			osc.type = 'triangle';
			osc.frequency.setValueAtTime(f, now + idx * 0.045);

			gain.gain.setValueAtTime(0.0001, now + idx * 0.045);
			gain.gain.exponentialRampToValueAtTime(0.08, now + idx * 0.045 + 0.015);
			gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.045 + (allDone ? 0.55 : 0.28));

			osc.connect(gain);
			gain.connect(ctx.destination);
			osc.start(now + idx * 0.045);
			osc.stop(now + idx * 0.045 + (allDone ? 0.6 : 0.32));
		});
	}

	function saveGuitarPrefs() {
		updateGuitarPrefs({
			handedness,
			inputDeviceId: selectedDeviceId || null,
			inputGain,
			noiseGateThreshold,
			referencePitchHz,
			monitorEnabled
		});
	}

	async function refreshDevices() {
		try {
			devices = await GuitarInputBus.listAudioInputs();
		} catch {
			devices = [];
		}
	}

	function resetLocks() {
		lockedStrings = [false, false, false, false, false, false];
		activeStringIdx = 0;
		manualStringOverride = false;
		lockProgress = 0;
		lockTracker.reset();
		pitchSmoother.reset();
		autoSelector.reset();
	}

	async function startTuner() {
		errorMessage = null;
		stopTuner();
		try {
			bus = new GuitarInputBus();
			await bus.start({
				deviceId: selectedDeviceId || null,
				inputGain,
				noiseGateThreshold,
				referencePitchHz,
				monitorEnabled
			});
			await refreshDevices();

			const ctx = bus.getAudioContext();
			if (ctx) {
				const preset = resolveTonePreset(Preferences.prefs.guitar.activeTonePresetId);
				toneChain = new ToneChain(ctx, preset);
				bus.connectFxProcessor(toneChain.input, toneChain.output);
			}

			unsubPitch = bus.onPitchFrame((frame) => {
				clarity = frame.clarity;
				rms = frame.rms;
				const now = performance.now();

				if (
					frame.frequencies.length === 0 ||
					frame.clarity < TUNER_MIN_CLARITY ||
					frame.rms < noiseGateThreshold
				) {
					frequencyHz = 0;
					detectedNoteName = '--';
					pitchSmoother.reset();
					lockTracker.update(false, now);
					lockProgress = lockTracker.getProgress(now);
					return;
				}

				const smoothed = pitchSmoother.push(frame.frequencies[0]);
				frequencyHz = smoothed;
				detectedNoteName = getTunerReadout(smoothed, referencePitchHz).noteName;

				// Rocksmith-style auto-string detection (streak-debounced, respects post-lock cooldown)
				if (!manualStringOverride) {
					const nextIdx = autoSelector.evaluate(
						smoothed,
						currentTuning.midis,
						lockedStrings,
						activeStringIdx,
						now,
						referencePitchHz
					);
					if (nextIdx !== activeStringIdx) {
						activeStringIdx = nextIdx;
						lockTracker.reset();
					}
				}

				const cents = centsToTarget(smoothed, currentTuning.midis[activeStringIdx], referencePitchHz);
				const tunedNow = isInTune(cents, precisionMode);

				if (!lockedStrings[activeStringIdx]) {
					const didLock = lockTracker.update(tunedNow, now);
					lockProgress = lockTracker.getProgress(now);

					if (didLock) {
						const lockedIdx = activeStringIdx;
						const next = [...lockedStrings];
						next[lockedIdx] = true;
						lockedStrings = next;
						lockProgress = 0;

						justLockedIdx = lockedIdx;
						if (justLockedTimer) clearTimeout(justLockedTimer);
						justLockedTimer = setTimeout(() => {
							justLockedIdx = null;
						}, 700);

						const nextUnlocked = next.findIndex((locked) => !locked);
						playLockChime(nextUnlocked === -1);

						if (nextUnlocked !== -1) {
							activeStringIdx = nextUnlocked;
							manualStringOverride = false;
							pitchSmoother.reset();
							autoSelector.triggerCooldown(now, 480);
						}
					}
				} else {
					lockProgress = 0;
				}
			});

			isListening = true;
		} catch (err) {
			errorMessage = err instanceof Error ? err.message : 'Failed to access audio input';
			stopTuner();
		}
	}

	function stopTuner() {
		unsubPitch?.();
		toneChain?.dispose();
		bus?.stop();
		unsubPitch = null;
		toneChain = null;
		bus = null;
		isListening = false;
		frequencyHz = 0;
		detectedNoteName = '--';
		lockProgress = 0;
		lockTracker.reset();
		pitchSmoother.reset();
		autoSelector.reset();
	}

	function toggleListening() {
		if (isListening) stopTuner();
		else startTuner();
	}

	function selectString(index: number) {
		activeStringIdx = index;
		manualStringOverride = true;
		lockProgress = 0;
		lockTracker.reset();
		pitchSmoother.reset();
	}

	function handleStageClick(event: MouseEvent) {
		if (!scene || !canvasEl) return;
		const rect = canvasEl.getBoundingClientRect();
		const hit = scene.hitTest(event.clientX, event.clientY, rect);
		if (hit !== null) selectString(hit);
	}

	function toggleHandedness() {
		handedness = handedness === 'right' ? 'left' : 'right';
		saveGuitarPrefs();
	}

	function toggleMonitor() {
		monitorEnabled = !monitorEnabled;
		bus?.setMonitorEnabled(monitorEnabled);
		saveGuitarPrefs();
	}

	function handleReferenceChange(val: number) {
		referencePitchHz = Math.max(415, Math.min(466, val));
		bus?.setReferencePitch(referencePitchHz);
		saveGuitarPrefs();
	}

	function handleTuningChange(id: string) {
		selectedTuningId = id;
		resetLocks();
	}

	function openCalibrate() {
		showCalibrateModal = true;
		calibrateStep = 'idle';
		calibrateStatus = '';
	}

	async function runCalibration() {
		if (!isListening) {
			await startTuner();
			if (!bus) return;
		}
		if (!bus) return;

		calibrateStep = 'noise';
		calibrateStatus = 'Mute your strings completely. Measuring the noise floor (1.5s)...';
		const floor = await bus.calibrateNoiseFloor(1500);
		noiseGateThreshold = Number(floor.toFixed(4));

		calibrateStep = 'peak';
		calibrateStatus = 'Now strum all open strings loudly once (1.5s)...';
		const { recommendedGain } = await bus.calibratePeak(1500);
		inputGain = Number(recommendedGain.toFixed(2));
		bus.setInputGain(inputGain);
		saveGuitarPrefs();

		calibrateStep = 'done';
		calibrateStatus = `Calibrated. Input gain ${inputGain.toFixed(2)}x, gate ${(noiseGateThreshold * 100).toFixed(2)}%.`;
	}

	function handleKeydown(event: KeyboardEvent) {
		const target = event.target as HTMLElement | null;
		if (target && ['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName)) return;
		if (showCalibrateModal) {
			if (event.key === 'Escape') showCalibrateModal = false;
			if (event.key === 'Enter' && calibrateStep !== 'noise' && calibrateStep !== 'peak') {
				event.preventDefault();
				runCalibration();
			}
			return;
		}
		switch (event.key) {
			case 'Escape':
				if (showSettings) showSettings = false;
				else if (isListening) stopTuner();
				break;
			case 'Enter':
				event.preventDefault();
				openCalibrate();
				break;
			case 'ArrowLeft':
				selectString(Math.max(0, activeStringIdx - 1));
				break;
			case 'ArrowRight':
				selectString(Math.min(5, activeStringIdx + 1));
				break;
			case 'r':
			case 'R':
				resetLocks();
				break;
			case 'm':
			case 'M':
				toggleMonitor();
				break;
			case 's':
			case 'S':
				showSettings = !showSettings;
				break;
			default:
				// Keys 1 to 6 match standard string numbering: 1 = high e, 6 = low E.
				if (/^[1-6]$/.test(event.key)) selectString(6 - Number(event.key));
		}
	}

	onMount(() => {
		Preferences.load();
		const g = Preferences.prefs.guitar;
		handedness = g.handedness;
		selectedDeviceId = g.inputDeviceId ?? '';
		inputGain = g.inputGain;
		noiseGateThreshold = g.noiseGateThreshold;
		referencePitchHz = g.referencePitchHz;
		monitorEnabled = g.monitorEnabled;
		refreshDevices();

		if (canvasEl) {
			scene = new TunerHeadstockScene(canvasEl, {
				labels: stringLabels,
				stringColors: STRING_COLORS_HEX,
				handedness
			});
		}

		if (stageEl) {
			resizeObserver = new ResizeObserver(() => {
				if (stageEl) scene?.resize(stageEl.clientWidth, stageEl.clientHeight);
			});
			resizeObserver.observe(stageEl);
			scene?.resize(stageEl.clientWidth, stageEl.clientHeight);
		}

		const frame = (now: number) => {
			if (scene) {
				scene.render(
					{
						activeIndex: activeStringIdx,
						cents: displayCents,
						locked: lockedStrings,
						inTune,
						listening: isListening,
						signalLevel
					},
					now
				);
				stringScreenY = scene.getStringScreenY();
			}
			rafId = requestAnimationFrame(frame);
		};
		rafId = requestAnimationFrame(frame);

		window.addEventListener('keydown', handleKeydown);
	});

	$effect(() => {
		scene?.setLayout({ labels: stringLabels, stringColors: STRING_COLORS_HEX, handedness });
	});

	// Letter planes are drawn to canvas, so refresh once Barlow Condensed is loaded.
	$effect(() => {
		if (!scene || typeof document === 'undefined' || !document.fonts) return;
		document.fonts.load('800 176px "Barlow Condensed"').then(() => {
			scene?.setLayout({ labels: stringLabels, stringColors: STRING_COLORS_HEX, handedness });
		});
	});

	onDestroy(() => {
		if (typeof window !== 'undefined') window.removeEventListener('keydown', handleKeydown);
		if (justLockedTimer) clearTimeout(justLockedTimer);
		cancelAnimationFrame(rafId);
		resizeObserver?.disconnect();
		stopTuner();
		scene?.dispose();
		scene = null;
	});
</script>

<div class="absolute inset-0 text-white">
	<div bind:this={stageEl} class="absolute inset-0 overflow-hidden bg-[#141513]">
		<!-- Studio loft bokeh background -->
		<div class="pointer-events-none absolute inset-0 overflow-hidden">
			<img
				src="/studio-tuner-bg.jpg"
				alt=""
				class="h-full w-full scale-[1.03] object-cover object-center blur-[2px] brightness-[0.88] contrast-[1.04]"
			/>
			<!-- Subtle cinematic vignette so strings and tuner HUD stay crisp -->
			<div
				class="absolute inset-0 bg-[radial-gradient(ellipse_at_45%_48%,rgba(12,14,12,0.08)_20%,rgba(5,6,6,0.72)_100%)]"
			></div>
			<div
				class="absolute inset-x-0 bottom-0 h-44 bg-gradient-to-t from-black/75 via-black/30 to-transparent"
			></div>
		</div>

		<!-- 3D Headstock & Horizontal Strings Canvas (clickable to focus pegs/strings) -->
		<!-- svelte-ignore a11y_click_events_have_key_events -->
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<canvas
			bind:this={canvasEl}
			onclick={handleStageClick}
			class="absolute inset-0 h-full w-full cursor-pointer"
		></canvas>

		<!-- Top-Left Controls -->
		<div class="absolute left-6 top-16 z-20 flex items-center gap-2">
			<button
				type="button"
				onclick={toggleListening}
				class="rounded-full px-5 py-2 text-[11px] font-extrabold uppercase tracking-[0.18em] shadow-lg transition {isListening
					? 'bg-red-600/90 text-white hover:bg-red-500'
					: 'bg-emerald-500 text-zinc-950 hover:bg-emerald-400'}"
			>
				{isListening ? 'Stop Input' : 'Start Input'}
			</button>
			<button
				type="button"
				onclick={() => (showSettings = !showSettings)}
				class="rounded-full border border-white/10 bg-black/50 px-4 py-2 text-[11px] font-bold uppercase tracking-[0.18em] text-white/85 backdrop-blur-md transition hover:bg-black/70 hover:text-white"
			>
				Settings
			</button>
			{#if lockedCount > 0}
				<button
					type="button"
					onclick={resetLocks}
					class="rounded-full border border-white/10 bg-black/45 px-3.5 py-2 text-[11px] font-bold uppercase tracking-[0.16em] text-white/75 backdrop-blur-md transition hover:bg-black/70 hover:text-white"
				>
					Reset
				</button>
			{/if}
		</div>

		<!-- Settings Popover -->
		{#if showSettings}
			<div
				class="absolute left-6 top-28 z-30 w-72 space-y-4 rounded-2xl border border-white/10 bg-zinc-950/88 p-5 text-sm shadow-2xl backdrop-blur-xl"
			>
				<label class="flex flex-col gap-1.5">
					<span class="text-[10px] font-bold uppercase tracking-[0.2em] text-white/55">Tuning</span>
					<select
						value={selectedTuningId}
						onchange={(e) => handleTuningChange((e.currentTarget as HTMLSelectElement).value)}
						class="rounded-lg border border-white/15 bg-zinc-900 px-3 py-2 text-sm text-white"
					>
						{#each GUITAR_TUNINGS as t}
							<option value={t.id}>{t.name}</option>
						{/each}
					</select>
				</label>

				<label class="flex flex-col gap-1.5">
					<span class="text-[10px] font-bold uppercase tracking-[0.2em] text-white/55">Audio Input</span>
					<select
						value={selectedDeviceId}
						onchange={(e) => {
							selectedDeviceId = (e.currentTarget as HTMLSelectElement).value;
							saveGuitarPrefs();
							if (isListening) startTuner();
						}}
						class="rounded-lg border border-white/15 bg-zinc-900 px-3 py-2 text-sm text-white"
					>
						<option value="">Default microphone / interface</option>
						{#each devices as d}
							<option value={d.deviceId}>{d.label}</option>
						{/each}
					</select>
				</label>

				<label class="flex flex-col gap-1.5">
					<span class="text-[10px] font-bold uppercase tracking-[0.2em] text-white/55">
						Reference A = {referencePitchHz} Hz
					</span>
					<div class="flex items-center gap-2">
						<input
							type="range"
							min="430"
							max="450"
							step="1"
							value={referencePitchHz}
							oninput={(e) => handleReferenceChange(Number((e.currentTarget as HTMLInputElement).value))}
							class="w-full accent-emerald-400"
						/>
						<button
							type="button"
							onclick={() => handleReferenceChange(440)}
							class="rounded bg-white/10 px-2 py-1 text-[10px] font-bold text-white/80 hover:bg-white/20"
						>
							440
						</button>
					</div>
				</label>

				<div class="grid grid-cols-2 gap-2 pt-1">
					<button
						type="button"
						onclick={() => (precisionMode = !precisionMode)}
						class="rounded-lg border px-3 py-2 text-[11px] font-bold uppercase tracking-wider transition {precisionMode
							? 'border-emerald-400/70 bg-emerald-500/20 text-emerald-100'
							: 'border-white/12 bg-white/5 text-white/75 hover:bg-white/10'}"
					>
						{precisionMode ? 'Precision ±20¢' : 'Standard ±50¢'}
					</button>
					<button
						type="button"
						onclick={toggleHandedness}
						class="rounded-lg border border-white/12 bg-white/5 px-3 py-2 text-[11px] font-bold uppercase tracking-wider text-white/75 transition hover:bg-white/10"
					>
						{handedness === 'right' ? 'Right-handed' : 'Left-handed'}
					</button>
					<button
						type="button"
						onclick={toggleMonitor}
						class="rounded-lg border px-3 py-2 text-[11px] font-bold uppercase tracking-wider transition {monitorEnabled
							? 'border-amber-400/70 bg-amber-500/20 text-amber-100'
							: 'border-white/12 bg-white/5 text-white/75 hover:bg-white/10'}"
					>
						Monitor {monitorEnabled ? 'On' : 'Off'}
					</button>
					<button
						type="button"
						onclick={openCalibrate}
						class="rounded-lg border border-white/15 bg-white/10 px-3 py-2 text-[11px] font-bold uppercase tracking-wider text-white transition hover:bg-white/20"
					>
						Calibrate
					</button>
				</div>
			</div>
		{/if}

		{#if errorMessage}
			<div
				class="absolute left-1/2 top-20 z-30 -translate-x-1/2 rounded-xl border border-red-500/30 bg-red-950/85 px-4 py-2 text-xs font-semibold text-red-100 backdrop-blur"
			>
				{errorMessage}
			</div>
		{/if}

		<!-- Clean Top-Right Status Prompt -->
		<div class="pointer-events-none absolute right-[4.5%] top-[10%] z-20 text-right">
			<p
				class="font-condensed font-extrabold uppercase tracking-[0.04em] transition-colors duration-150 {inTune || allLocked
					? 'text-emerald-300'
					: 'text-white/95'}"
				style="font-size: clamp(1.5rem, 2.5vw, 2.5rem); text-shadow: 0 3px 14px rgba(0,0,0,0.75);"
			>
				{hint}
			</p>
		</div>

		<!-- Rocksmith Right-Side Fret Bars, Vertical Curved Arc Gauge, Note Ring & Pick Column -->
		{#if hasStrings}
			<!-- Left Vertical Fret Bar + Active String Pointer -->
			<div
				class="pointer-events-none absolute right-[35%] z-10 w-[5px] rounded-full bg-zinc-950/90 shadow-[0_0_12px_rgba(0,0,0,0.75),inset_1px_0_0_rgba(255,255,255,0.18)]"
				style:top="{stringsTopY - 22}px"
				style:height="{stringsBottomY - stringsTopY + 44}px"
			>
				<!-- Active string pointer triangle on the fret bar -->
				<div
					class="absolute left-[6px] -translate-y-1/2 transition-[top] duration-150"
					style:top="{activeStringY - (stringsTopY - 22)}px"
				>
					<svg width="16" height="22" viewBox="0 0 16 22">
						<polygon
							points="0,11 14,2 14,20"
							fill={inTune ? '#34d399' : '#d4d4d8'}
							stroke="#18181b"
							stroke-width="1.5"
						/>
					</svg>
				</div>
			</div>

			<!-- Vertical Curved Rocksmith Tuner Arc (aligned to string bank center) -->
			<div
				class="pointer-events-none absolute right-[18.5%] z-10 w-[min(17vw,245px)] -translate-y-1/2"
				style:top="{stringsMidY}px"
			>
				<svg viewBox="0 0 240 340" class="w-full overflow-visible drop-shadow-[0_6px_18px_rgba(0,0,0,0.6)]">
					<defs>
						<linearGradient id="rs-arc-bg" x1="0%" y1="0%" x2="100%" y2="0%">
							<stop offset="0%" stop-color="#1e293b" stop-opacity="0.38" />
							<stop offset="65%" stop-color="#334155" stop-opacity="0.62" />
							<stop offset="100%" stop-color="#0f172a" stop-opacity="0.78" />
						</linearGradient>
						<linearGradient id="rs-wing" x1="0%" y1="0%" x2="100%" y2="0%">
							<stop offset="0%" stop-color="#f8fafc" stop-opacity="0.92" />
							<stop offset="100%" stop-color="#94a3b8" stop-opacity="0.72" />
						</linearGradient>
						<linearGradient id="rs-wing-tuned" x1="0%" y1="0%" x2="100%" y2="0%">
							<stop offset="0%" stop-color="#6ee7b7" stop-opacity="0.96" />
							<stop offset="100%" stop-color="#10b981" stop-opacity="0.82" />
						</linearGradient>
					</defs>

					<!-- Translucent curved dial sector -->
					<path
						d={arcBgPath}
						fill="url(#rs-arc-bg)"
						stroke="rgba(148, 163, 184, 0.35)"
						stroke-width="1.5"
					/>

					<!-- Fine graduation ticks -->
					{#each arcTicks as tick}
						<line
							x1={tick.x1}
							y1={tick.y1}
							x2={tick.x2}
							y2={tick.y2}
							stroke={tick.isCenter ? '#34d399' : tick.major ? 'rgba(226,232,240,0.72)' : 'rgba(148,163,184,0.42)'}
							stroke-width={tick.isCenter ? 3 : tick.major ? 1.8 : 1}
						/>
					{/each}

					<!-- Converging Rocksmith wedge wings -->
					<path
						d={topWingPath}
						fill={inTune ? 'url(#rs-wing-tuned)' : 'url(#rs-wing)'}
						stroke="rgba(15,23,42,0.65)"
						stroke-width="1.5"
					/>
					<path
						d={bottomWingPath}
						fill={inTune ? 'url(#rs-wing-tuned)' : 'url(#rs-wing)'}
						stroke="rgba(15,23,42,0.65)"
						stroke-width="1.5"
					/>

					<!-- Active pitch needle tick on outer arc -->
					{#if frequencyHz > 0}
						<line
							x1={pointerInner.x}
							y1={pointerInner.y}
							x2={pointerOuter.x}
							y2={pointerOuter.y}
							stroke={inTune ? '#34d399' : activeColor}
							stroke-width="4"
							stroke-linecap="round"
						/>
					{/if}

					<!-- Central numeric cents readout pill -->
					<rect
						x="54"
						y={ARC_CY - 22}
						width="74"
						height="44"
						rx="6"
						fill={inTune ? 'rgba(6, 78, 59, 0.92)' : 'rgba(20, 30, 46, 0.92)'}
						stroke={inTune ? '#34d399' : 'rgba(203, 213, 225, 0.45)'}
						stroke-width="1.8"
					/>
					<text
						x="91"
						y={ARC_CY + 11}
						text-anchor="middle"
						class="font-condensed"
						font-size="31"
						font-weight="800"
						fill={frequencyHz > 0 ? (inTune ? '#6ee7b7' : '#f8fafc') : '#64748b'}
					>
						{frequencyHz > 0 ? `${displayCents > 0 ? '+' : ''}${Math.round(displayCents)}` : '--'}
					</text>
				</svg>
			</div>

			<!-- Middle Fret Bar -->
			<div
				class="pointer-events-none absolute right-[15.5%] z-10 w-[4px] rounded-full bg-zinc-950/85 shadow-[0_0_10px_rgba(0,0,0,0.7)]"
				style:top="{stringsTopY - 18}px"
				style:height="{stringsBottomY - stringsTopY + 36}px"
			></div>

			<!-- Circular Target Note Badge + Lock Progress Ring (aligned cleanly on active string) -->
			<div
				class="pointer-events-none absolute right-[9.2%] z-10 -translate-y-1/2 transition-[top] duration-150"
				style:top="{activeStringY}px"
			>
				<!-- Tighten / Loosen directional chevron -->
				{#if frequencyHz > 0 && !inTune}
					<div
						class="absolute left-1/2 -translate-x-1/2 {displayCents < 0 ? '-top-5' : '-bottom-5'}"
					>
						<svg width="18" height="12" viewBox="0 0 18 12">
							{#if displayCents < 0}
								<polygon points="9,0 18,12 0,12" fill="#f8fafc" />
							{:else}
								<polygon points="9,12 18,0 0,0" fill="#f8fafc" />
							{/if}
						</svg>
					</div>
				{/if}

				<div class="relative flex h-[76px] w-[76px] items-center justify-center">
					<svg viewBox="0 0 80 80" class="absolute inset-0 h-full w-full -rotate-90">
						<circle
							cx="40"
							cy="40"
							r="33"
							fill="rgba(15, 23, 36, 0.72)"
							stroke="rgba(148, 163, 184, 0.35)"
							stroke-width="4"
						/>
						{#if lockProgress > 0 || lockedStrings[activeStringIdx]}
							<circle
								cx="40"
								cy="40"
								r="33"
								fill="none"
								stroke={inTune || lockedStrings[activeStringIdx] ? '#34d399' : activeColor}
								stroke-width="4.5"
								stroke-linecap="round"
								stroke-dasharray={RING_CIRC}
								stroke-dashoffset={RING_CIRC * (1 - (lockedStrings[activeStringIdx] ? 1 : lockProgress))}
							/>
						{/if}
					</svg>
					<span
						class="font-condensed relative text-4xl font-extrabold leading-none drop-shadow-[0_2px_8px_rgba(0,0,0,0.8)]"
						style:color={inTune ? '#6ee7b7' : activeColor}
					>
						{targetNote}
					</span>
				</div>
			</div>

			<!-- Right Vertical Fret Bar + 6 Clickable Guitar Pick Indicators -->
			<div
				class="pointer-events-none absolute right-[5.2%] z-10 w-[4px] rounded-full bg-zinc-950/90 shadow-[0_0_10px_rgba(0,0,0,0.75)]"
				style:top="{stringsTopY - 22}px"
				style:height="{stringsBottomY - stringsTopY + 44}px"
			></div>

			{#each STRING_COLORS_CSS as color, i}
				{@const y = stringScreenY[i]}
				{@const isActive = i === activeStringIdx}
				{@const isLocked = lockedStrings[i]}
				{@const isFlashing = justLockedIdx === i}
				<button
					type="button"
					onclick={() => selectString(i)}
					title="Select {stringLabels[i]} string (key {6 - i})"
					class="group absolute right-[4.1%] z-20 -translate-y-1/2 rounded-full p-0.5 transition-transform hover:scale-110 focus:outline-none"
					style:top="{y}px"
				>
					<svg
						viewBox="-16 -16 32 34"
						class="h-7 w-7 transition-all {isFlashing ? 'scale-125' : ''}"
						style:filter={isActive || isLocked
							? `drop-shadow(0 0 8px ${isLocked ? color : color})`
							: 'drop-shadow(0 2px 4px rgba(0,0,0,0.65))'}
					>
						<path
							d="M0,-13 C8,-13 12,-6 12,0 C12,7 4,14 0,16 C-4,14 -12,7 -12,0 C-12,-6 -8,-13 0,-13 Z"
							fill={isLocked ? color : isActive ? color : '#b4b8bf'}
							fill-opacity={isLocked ? 1 : isActive ? 0.92 : 0.72}
							stroke={isActive ? '#ffffff' : '#18181b'}
							stroke-width={isActive ? 1.8 : 1.2}
						/>
						{#if isLocked}
							<path
								d="M-4.5,0.5 L-1.2,4 L5,-3.5"
								fill="none"
								stroke="#09090b"
								stroke-width="2.6"
								stroke-linecap="round"
								stroke-linejoin="round"
							/>
						{/if}
					</svg>
				</button>
			{/each}
		{/if}

		<!-- Bottom-Right Rocksmith-Style Typography (Clean, Zero Overlap) -->
		<div class="pointer-events-none absolute bottom-12 right-[4.5%] z-20 text-right">
			<div
				class="font-condensed font-bold tracking-[0.06em] text-white/90"
				style="font-size: clamp(1.2rem, 1.7vw, 1.75rem); text-shadow: 0 2px 8px rgba(0,0,0,0.75);"
			>
				A{referencePitchHz}
			</div>
			<div
				class="font-condensed font-extrabold uppercase tracking-[0.02em] text-white"
				style="font-size: clamp(2.6rem, 4.4vw, 4.5rem); line-height: 0.96; text-shadow: 0 4px 18px rgba(0,0,0,0.8);"
			>
				{currentTuning.name}
			</div>
		</div>

		<!-- Bottom-Right Keycap Hints -->
		<div class="absolute bottom-4 right-[4.5%] z-20 flex items-center gap-5 text-xs font-semibold text-white/85">
			<span class="flex items-center gap-2">
				<kbd
					class="rounded bg-zinc-200/90 px-2.5 py-0.5 text-[10px] font-extrabold tracking-wider text-zinc-900 shadow"
				>
					ESC
				</kbd>
				Cancel
			</span>
			<button
				type="button"
				onclick={openCalibrate}
				class="flex items-center gap-2 transition hover:text-white"
			>
				<kbd
					class="rounded bg-zinc-200/90 px-2.5 py-0.5 text-[10px] font-extrabold tracking-wider text-zinc-900 shadow"
				>
					ENTER
				</kbd>
				Calibrate
			</button>
		</div>

		<!-- Bottom-Left Minimal Studio Telemetry -->
		<div
			class="pointer-events-none absolute bottom-4 left-6 z-20 flex items-center gap-3 text-xs text-white/75"
			style="text-shadow: 0 1px 6px rgba(0,0,0,0.85);"
		>
			<span class="font-bold" style:color={activeColor}>{targetOctaveName}</span>
			<span class="text-white/50">{targetFreqHz.toFixed(1)} Hz</span>
			<span class="text-white/25">|</span>
			<span>
				{frequencyHz > 0 ? `${frequencyHz.toFixed(1)} Hz (${detectedNoteName})` : 'No signal'}
			</span>
			<span class="text-white/25">|</span>
			<span class="text-white/60">{lockedCount}/6 tuned</span>
			<!-- Compact integrated signal bar -->
			<div class="ml-1 h-1.5 w-16 overflow-hidden rounded-full bg-white/15">
				<div
					class="h-full rounded-full transition-[width] duration-75"
					style:width="{Math.round(signalLevel * 100)}%"
					style:background-color={inTune ? '#34d399' : activeColor}
				></div>
			</div>
		</div>
	</div>
</div>

<!-- Calibration Modal -->
{#if showCalibrateModal}
	<div class="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
		<div class="w-full max-w-md rounded-2xl border border-zinc-700 bg-zinc-900 p-6 text-white shadow-2xl">
			<h2 class="text-xl font-extrabold">Calibrate Guitar Input</h2>
			<p class="mt-1 text-sm text-zinc-400">
				Measures the ambient noise floor and peak strum loudness to set input gain and the gate threshold.
			</p>

			<div class="mt-4 rounded-xl border border-zinc-800 bg-zinc-950 p-4 text-sm text-zinc-200">
				{#if calibrateStatus}
					{calibrateStatus}
				{:else}
					Press <strong>Start Calibration</strong>. Step 1 measures silence (1.5s), step 2 measures a loud open strum (1.5s).
				{/if}
			</div>

			<div class="mt-4 grid grid-cols-2 gap-3 text-xs text-zinc-400">
				<div class="rounded-lg bg-zinc-800/60 p-3">
					<div class="uppercase text-zinc-500">Input Gain</div>
					<div class="mt-0.5 text-base font-bold text-white">{inputGain.toFixed(2)}x</div>
				</div>
				<div class="rounded-lg bg-zinc-800/60 p-3">
					<div class="uppercase text-zinc-500">Noise Gate Floor</div>
					<div class="mt-0.5 text-base font-bold text-white">{(noiseGateThreshold * 100).toFixed(2)}%</div>
				</div>
			</div>

			<div class="mt-6 flex justify-end gap-2">
				<button
					type="button"
					onclick={() => (showCalibrateModal = false)}
					class="rounded-lg border border-zinc-700 px-4 py-2 text-xs font-bold uppercase text-zinc-300 hover:bg-zinc-800"
				>
					Close
				</button>
				<button
					type="button"
					disabled={calibrateStep === 'noise' || calibrateStep === 'peak'}
					onclick={runCalibration}
					class="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-extrabold uppercase text-white hover:bg-emerald-500 disabled:opacity-50"
				>
					{calibrateStep === 'noise' || calibrateStep === 'peak' ? 'Measuring...' : 'Start Calibration'}
				</button>
			</div>
		</div>
	</div>
{/if}

<style>
	.font-condensed {
		font-family: 'Barlow Condensed', 'Inter', system-ui, sans-serif;
	}
</style>
