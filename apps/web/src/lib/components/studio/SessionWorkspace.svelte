<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import { Preferences } from '@mug/common';
	import {
		type BandInstrument,
		classifyHarmonicRole,
		getActiveChordInfo,
		getFretboardScaleMap,
		GUITAR_TUNINGS,
		GuitarInputBus,
		HandPositionEstimator,
		midiToNoteName,
		NOTE_NAMES_SHARP,
		SCALE_DEFINITIONS,
		type ScaleId,
		SessionBand,
		ToneChain,
		type TonePreset
	} from '@mug/engine';
	import { getAllTonePresets, resolveTonePreset } from '$lib/stores/tonePresets';
	import RotaryKnob from './RotaryKnob.svelte';

	const NUM_FRETS = 24;
	const SINGLE_INLAY_FRETS = new Set([3, 5, 7, 9, 15, 17, 19, 21]);
	const DOUBLE_INLAY_FRETS = new Set([12, 24]);
	const STRING_COLORS = ['#ef4444', '#facc15', '#3b82f6', '#f97316', '#22c55e', '#a855f7'] as const;

	let rootPitchClass = $state(9); // A
	let scaleId = $state<ScaleId>('minor_pentatonic');
	let bpm = $state(110);
	let selectedTuningId = $state('e_standard');
	let handedness = $state<'right' | 'left'>('right');
	let activeToneId = $state('crystal_twin_clean');
	let allPresets = $state<TonePreset[]>([]);

	// Progressive disclosure drawers & display options
	let openDrawer = $state<'setup' | 'mixer' | null>(null);
	let showTensionGuides = $state(true);
	/** Rocksmith default: false = Low E (Red) on top; true = Tab style High e (Purple) on top. */
	let invertStrings = $state(false);

	// Band mixer
	let volumes = $state<Record<BandInstrument, number>>({ drums: 0.85, bass: 0.8, keys: 0.62 });
	let muted = $state<Record<BandInstrument, boolean>>({ drums: false, bass: false, keys: false });

	// Live performance state
	let bandPlaying = $state(false);
	let guitarConnected = $state(false);
	let monitorEnabled = $state(true);
	let intensity = $state(0.25);
	let currentBar = $state(0);
	let currentBeat = $state(0);
	let playedMidi = $state<number | null>(null);
	let playedNoteLabel = $state('--');
	let errorMessage = $state<string | null>(null);

	// Hand-position estimation state (Rocksmith-style 4-fret sliding box)
	const handEstimator = new HandPositionEstimator(5);
	let handAnchorFret = $state(5);
	let estStringIdx = $state<number | null>(null);
	let estFret = $state<number | null>(null);

	let band: SessionBand | null = null;
	let bus: GuitarInputBus | null = null;
	let toneChain: ToneChain | null = null;
	let unsubPitch: (() => void) | null = null;

	let recentOnsets: number[] = [];
	let lastMidi = -1;

	const currentTuning = $derived(
		GUITAR_TUNINGS.find((t) => t.id === selectedTuningId) ?? GUITAR_TUNINGS[0]
	);

	// 4-bar chord progression & currently sounding chord
	const barChords = $derived(
		[0, 1, 2, 3].map((b) => getActiveChordInfo(rootPitchClass, scaleId, b))
	);
	const activeChord = $derived(barChords[currentBar % 4]);

	// Harmonic classification of the live played note against the current chord
	const playedHarmonic = $derived.by(() => {
		if (playedMidi === null) return null;
		const pc = ((playedMidi % 12) + 12) % 12;
		return classifyHarmonicRole(pc, rootPitchClass, scaleId, activeChord);
	});

	// 6 strings x 25 frets (0..24); Rocksmith default puts Low E (Red, index 0) on top
	const fretboardMap = $derived(
		getFretboardScaleMap(currentTuning.midis, NUM_FRETS, rootPitchClass, scaleId)
	);
	const displayStrings = $derived(
		invertStrings ? [...fretboardMap].reverse() : fretboardMap
	);
	const fretOrder = $derived(
		handedness === 'left'
			? Array.from({ length: NUM_FRETS + 1 }, (_, i) => NUM_FRETS - i)
			: Array.from({ length: NUM_FRETS + 1 }, (_, i) => i)
	);

	function isInHandBox(fret: number): boolean {
		return fret >= handAnchorFret && fret <= handAnchorFret + 3;
	}

	function setHandBox(fret: number) {
		const target = Math.max(1, Math.min(NUM_FRETS - 3, fret));
		handEstimator.setAnchor(target);
		handAnchorFret = target;
	}

	onMount(() => {
		Preferences.load();
		handedness = Preferences.prefs.guitar.handedness;
		activeToneId = Preferences.prefs.guitar.activeTonePresetId;
		monitorEnabled = Preferences.prefs.guitar.monitorEnabled;
		allPresets = getAllTonePresets();

		band = new SessionBand();
		band.setBpm(bpm);
		band.setKey(rootPitchClass);
		band.setScale(scaleId);
		band.setOnStep((step, bar, energy) => {
			currentBar = bar;
			currentBeat = Math.floor((step % 16) / 4);
			intensity = energy;
		});
	});

	async function toggleGuitarInput() {
		if (guitarConnected) {
			stopGuitar();
			return;
		}
		errorMessage = null;
		try {
			bus = new GuitarInputBus();
			await bus.start({
				deviceId: Preferences.prefs.guitar.inputDeviceId,
				inputGain: Preferences.prefs.guitar.inputGain,
				noiseGateThreshold: Preferences.prefs.guitar.noiseGateThreshold,
				referencePitchHz: Preferences.prefs.guitar.referencePitchHz,
				monitorEnabled
			});

			const ctx = bus.getAudioContext();
			if (ctx) {
				toneChain = new ToneChain(ctx, resolveTonePreset(activeToneId));
				bus.connectFxProcessor(toneChain.input, toneChain.output);
			}

			unsubPitch = bus.onPitchFrame((frame) => {
				const now = performance.now();
				if (frame.midiNotes.length > 0 && frame.clarity >= 0.72) {
					const m = Math.round(frame.midiNotes[0]);
					playedMidi = m;
					playedNoteLabel = midiToNoteName(m);
					const pos = handEstimator.update(m, currentTuning.midis, NUM_FRETS);
					handAnchorFret = pos.anchorFret;
					estStringIdx = pos.stringIndex;
					estFret = pos.fret;

					if (m !== lastMidi) {
						recentOnsets.push(now);
						lastMidi = m;
					}
				} else if (frame.rms < 0.01) {
					playedMidi = null;
					playedNoteLabel = '--';
					lastMidi = -1;
					handEstimator.clearActiveNote();
					estStringIdx = null;
					estFret = null;
				}
				recentOnsets = recentOnsets.filter((t) => now - t < 2000);
				const noteDensity = recentOnsets.length / 2.0;
				band?.updatePlayerActivity(frame.rms, noteDensity);
				if (band) intensity = band.getState().intensity;
			});

			guitarConnected = true;
		} catch (err) {
			errorMessage = err instanceof Error ? err.message : 'Failed to connect guitar input';
			stopGuitar();
		}
	}

	function stopGuitar() {
		unsubPitch?.();
		toneChain?.dispose();
		bus?.stop();
		unsubPitch = null;
		toneChain = null;
		bus = null;
		guitarConnected = false;
		playedMidi = null;
		playedNoteLabel = '--';
		estStringIdx = null;
		estFret = null;
	}

	async function toggleBand() {
		if (!band) return;
		if (bandPlaying) {
			band.stop();
			bandPlaying = false;
			return;
		}
		await band.start(bus?.getAudioContext() ?? undefined);
		bandPlaying = true;
	}

	function handleToneChange(id: string) {
		activeToneId = id;
		Preferences.prefs.guitar.activeTonePresetId = id;
		Preferences.save();
		toneChain?.loadPreset(resolveTonePreset(id));
	}

	function toggleHandedness() {
		handedness = handedness === 'right' ? 'left' : 'right';
		Preferences.prefs.guitar.handedness = handedness;
		Preferences.save();
	}

	function updateVolume(inst: BandInstrument, val: number) {
		volumes = { ...volumes, [inst]: val };
		band?.setVolume(inst, val);
	}

	function toggleMute(inst: BandInstrument) {
		const next = !muted[inst];
		muted = { ...muted, [inst]: next };
		band?.setMuted(inst, next);
	}

	onDestroy(() => {
		band?.stop();
		stopGuitar();
	});
</script>

<!-- Full-Bleed Immersive Session Stage -->
<div class="absolute inset-0 overflow-hidden bg-[#0b0c0f] text-white select-none">
	<!-- Atmospheric Studio Loft Background + Beat-Reactive Stage Wash -->
	<div class="pointer-events-none absolute inset-0 overflow-hidden">
		<img
			src="/studio-tuner-bg.jpg"
			alt=""
			class="h-full w-full scale-[1.04] object-cover object-center blur-[4px] brightness-[0.42] saturate-[0.9]"
		/>
		<!-- Dynamic intensity & beat-reactive stage spotlight -->
		<div
			class="absolute inset-0 transition-opacity duration-200"
			style:background="radial-gradient(ellipse at 50% 58%, rgba(255,85,0,{bandPlaying
				? (0.1 + intensity * 0.14 + (currentBeat === 0 ? 0.06 : 0)).toFixed(3)
				: '0.07'}) 0%, rgba(10,12,16,0.78) 65%, rgba(6,7,9,0.96) 100%)"
		></div>
	</div>

	<!-- TOP-LEFT PROGRESSIVE DISCLOSURE TRANSPORT CONTROLS -->
	<div class="absolute left-6 top-16 z-30 flex flex-wrap items-center gap-2">
		<button
			type="button"
			onclick={toggleBand}
			class="flex items-center gap-2 rounded-lg px-4 py-2 font-mono text-[11px] font-extrabold uppercase tracking-[0.14em] transition-all active:translate-y-[2px] {bandPlaying
				? 'bg-[#ff5500] text-zinc-950 shadow-[0_3px_0_#992e00,0_0_20px_rgba(255,85,0,0.4)]'
				: 'bg-[#00f0a0] text-zinc-950 shadow-[0_3px_0_#008a5c,0_0_20px_rgba(0,240,160,0.3)]'}"
		>
			<span class="h-2 w-2 rounded-full bg-zinc-950 {bandPlaying ? 'animate-pulse' : ''}"></span>
			{bandPlaying ? 'STOP JAM' : 'START JAM'}
		</button>

		<button
			type="button"
			onclick={toggleGuitarInput}
			class="te-key-dark flex items-center gap-2 rounded-lg px-3.5 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] {guitarConnected
				? 'text-[#00f0a0]'
				: 'text-zinc-200'}"
		>
			<span
				class="h-2 w-2 rounded-full"
				style:background-color={guitarConnected ? '#00f0a0' : '#52525b'}
				style:box-shadow={guitarConnected ? '0 0 8px #00f0a0' : 'none'}
			></span>
			{guitarConnected ? 'GUITAR · LIVE' : 'CONNECT GUITAR'}
		</button>

		<button
			type="button"
			onclick={() => (openDrawer = openDrawer === 'setup' ? null : 'setup')}
			class="rounded-lg px-3.5 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] transition {openDrawer ===
			'setup'
				? 'te-key-bone text-zinc-950'
				: 'te-key-dark text-zinc-300 hover:text-white'}"
		>
			KEY &amp; RIG ▾
		</button>

		<button
			type="button"
			onclick={() => (openDrawer = openDrawer === 'mixer' ? null : 'mixer')}
			class="rounded-lg px-3.5 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] transition {openDrawer ===
			'mixer'
				? 'te-key-bone text-zinc-950'
				: 'te-key-dark text-zinc-300 hover:text-white'}"
		>
			BAND MIXER ▾
		</button>

		<button
			type="button"
			onclick={() => (showTensionGuides = !showTensionGuides)}
			title="Show expressive dissonance & blue-note tension markers inside your hand box"
			class="te-key-dark flex items-center gap-1.5 rounded-lg px-3 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.12em] {showTensionGuides
				? 'text-fuchsia-300'
				: 'text-zinc-400'}"
		>
			<span
				class="h-2 w-2 rotate-45 rounded-[1px]"
				style:background-color={showTensionGuides ? '#e879f9' : '#3f3f46'}
				style:box-shadow={showTensionGuides ? '0 0 6px #e879f9' : 'none'}
			></span>
			TENSION
		</button>
	</div>

	<!-- PROGRESSIVE DISCLOSURE DRAWER: KEY / SCALE / BPM / TONE / TUNING -->
	{#if openDrawer === 'setup'}
		<div
			class="te-chassis absolute left-6 top-28 z-40 w-[min(92vw,660px)] space-y-4 rounded-2xl p-5 backdrop-blur-xl"
		>
			<div class="flex items-center justify-between border-b border-white/10 pb-2.5">
				<span class="font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-zinc-400">
					MUG // SESSION CONFIG
				</span>
				<button
					type="button"
					onclick={() => (openDrawer = null)}
					class="font-mono text-xs text-zinc-400 hover:text-white">CLOSE ×</button
				>
			</div>

			<!-- Key Mechanical Keypad -->
			<div>
				<div class="mb-2 font-mono text-[10px] font-bold uppercase tracking-[0.16em] text-zinc-400">
					KEY CENTER
				</div>
				<div class="grid grid-cols-6 gap-1.5 sm:grid-cols-12">
					{#each NOTE_NAMES_SHARP as note, idx}
						<button
							type="button"
							onclick={() => {
								rootPitchClass = idx;
								band?.setKey(idx);
							}}
							class="rounded-lg py-1.5 font-mono text-xs font-extrabold transition {rootPitchClass ===
							idx
								? 'bg-[#ff5500] text-zinc-950 shadow-[0_2px_0_#992e00]'
								: 'te-key-dark text-zinc-300 hover:text-white'}"
						>
							{note}
						</button>
					{/each}
				</div>
			</div>

			<!-- Scale Mechanical Pills -->
			<div>
				<div class="mb-2 font-mono text-[10px] font-bold uppercase tracking-[0.16em] text-zinc-400">
					SCALE MODE
				</div>
				<div class="flex flex-wrap gap-1.5">
					{#each Object.values(SCALE_DEFINITIONS) as s}
						<button
							type="button"
							onclick={() => {
								scaleId = s.id;
								band?.setScale(s.id);
							}}
							class="rounded-lg px-3 py-1.5 font-mono text-[11px] font-bold transition {scaleId === s.id
								? 'te-key-bone text-zinc-950'
								: 'te-key-dark text-zinc-300 hover:text-white'}"
						>
							{s.name}
						</button>
					{/each}
				</div>
			</div>

			<!-- Tempo Encoder + Tone / Tuning / Handedness -->
			<div class="flex flex-wrap items-center gap-6 border-t border-white/10 pt-4">
				<RotaryKnob
					label="Tempo"
					value={bpm}
					min={60}
					max={180}
					step={1}
					defaultValue={110}
					unit=" BPM"
					accent="#22d3ee"
					onchange={(v) => {
						bpm = v;
						band?.setBpm(v);
					}}
				/>

				<div class="grid flex-1 grid-cols-1 gap-3 sm:grid-cols-2">
					<label class="flex flex-col gap-1">
						<span class="font-mono text-[9px] font-bold uppercase tracking-[0.16em] text-zinc-400">
							GUITAR TONE PRESET
						</span>
						<select
							value={activeToneId}
							onchange={(e) => handleToneChange((e.currentTarget as HTMLSelectElement).value)}
							class="rounded-lg border border-white/12 bg-[#08090c] px-3 py-2 font-mono text-xs text-white focus:border-[#ff5500] focus:outline-none"
						>
							{#each allPresets as p}
								<option value={p.id}>{p.name}</option>
							{/each}
						</select>
					</label>

					<label class="flex flex-col gap-1">
						<span class="font-mono text-[9px] font-bold uppercase tracking-[0.16em] text-zinc-400">
							TUNING
						</span>
						<select
							value={selectedTuningId}
							onchange={(e) => (selectedTuningId = (e.currentTarget as HTMLSelectElement).value)}
							class="rounded-lg border border-white/12 bg-[#08090c] px-3 py-2 font-mono text-xs text-white focus:border-[#ff5500] focus:outline-none"
						>
							{#each GUITAR_TUNINGS as t}
								<option value={t.id}>{t.name}</option>
							{/each}
						</select>
					</label>

					<button
						type="button"
						onclick={toggleHandedness}
						class="te-key-dark rounded-lg px-3 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-zinc-200"
					>
						NECK: {handedness === 'right' ? 'RIGHT-HANDED' : 'LEFT-HANDED'}
					</button>

					<button
						type="button"
						onclick={() => (invertStrings = !invertStrings)}
						class="te-key-dark rounded-lg px-3 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-zinc-200"
					>
						STRINGS: {invertStrings ? 'TAB (PURPLE TOP)' : 'ROCKSMITH (RED TOP)'}
					</button>
				</div>
			</div>
		</div>
	{/if}

	<!-- PROGRESSIVE DISCLOSURE DRAWER: BAND MIXER (MACHINED ROTARY ENCODERS) -->
	{#if openDrawer === 'mixer'}
		<div class="te-chassis absolute left-6 top-28 z-40 w-[min(92vw,420px)] rounded-2xl p-5 backdrop-blur-xl">
			<div class="mb-4 flex items-center justify-between border-b border-white/10 pb-2.5">
				<span class="font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-zinc-400">
					MUG // BAND MIXER CONSOLE
				</span>
				<button
					type="button"
					onclick={() => (openDrawer = null)}
					class="font-mono text-xs text-zinc-400 hover:text-white">CLOSE ×</button
				>
			</div>

			<div class="grid grid-cols-3 gap-4">
				{#each [
					{ id: 'drums', label: 'Drums', accent: '#ff5500' },
					{ id: 'bass', label: 'Bass', accent: '#00f0a0' },
					{ id: 'keys', label: 'Keys', accent: '#c084fc' }
				] as inst}
					{@const key = inst.id as BandInstrument}
					<div class="flex flex-col items-center gap-3 rounded-xl border border-white/8 bg-[#0b0c10] p-3">
						<RotaryKnob
							label={inst.label}
							value={volumes[key]}
							min={0}
							max={1.2}
							step={0.02}
							defaultValue={0.8}
							accent={muted[key] ? '#52525b' : inst.accent}
							onchange={(v) => updateVolume(key, v)}
						/>
						<button
							type="button"
							onclick={() => toggleMute(key)}
							class="w-full rounded-md py-1 font-mono text-[10px] font-extrabold uppercase tracking-wider transition {muted[key]
								? 'bg-red-950/80 text-red-300 ring-1 ring-red-500/40'
								: 'te-key-dark text-zinc-200'}"
						>
							{muted[key] ? 'MUTED' : 'ACTIVE'}
						</button>
					</div>
				{/each}
			</div>
		</div>
	{/if}

	{#if errorMessage}
		<div
			class="absolute left-1/2 top-20 z-40 -translate-x-1/2 rounded-xl border border-red-500/40 bg-red-950/85 px-4 py-2 font-mono text-xs text-red-200 backdrop-blur"
		>
			ERR // {errorMessage}
		</div>
	{/if}

	<!-- TOP-RIGHT: LIVE CHORD PROGRESSION RADAR + BEAT CLOCK + BAND ENERGY -->
	<div class="absolute right-6 top-16 z-20 flex flex-col items-end gap-2.5">
		<div class="flex items-center gap-2 rounded-xl border border-white/10 bg-[#07080b]/85 p-1.5 shadow-[inset_0_2px_8px_rgba(0,0,0,0.9)] backdrop-blur-md">
			{#each barChords as chord, barIdx}
				{@const isCurrentBar = currentBar % 4 === barIdx}
				<div
					class="flex min-w-[66px] flex-col items-center rounded-lg px-2.5 py-1.5 transition-all duration-150 {isCurrentBar
						? 'bg-[#ff5500]/20 ring-1 ring-[#ff5500] shadow-[0_0_16px_rgba(255,85,0,0.28)]'
						: 'bg-white/[0.03] opacity-55'}"
				>
					<span class="font-mono text-[8px] font-bold tracking-[0.16em] text-zinc-400">
						BAR {barIdx + 1}
					</span>
					<span
						class="font-condensed text-xl font-extrabold leading-tight {isCurrentBar
							? 'text-white'
							: 'text-zinc-300'}"
					>
						{chord.label}
					</span>
				</div>
			{/each}
		</div>

		<!-- Beat LEDs + Segmented Band Energy Bar -->
		<div class="flex items-center gap-3 rounded-lg border border-white/8 bg-[#07080b]/80 px-3 py-1.5 font-mono text-[10px] backdrop-blur">
			<div class="flex items-center gap-1.5">
				{#each [0, 1, 2, 3] as b}
					<span
						class="h-2 w-2 rounded-full transition-all duration-75"
						style:background-color={bandPlaying && currentBeat === b
							? b === 0
								? '#ff5500'
								: '#00f0a0'
							: 'rgba(255,255,255,0.14)'}
						style:box-shadow={bandPlaying && currentBeat === b
							? `0 0 8px ${b === 0 ? '#ff5500' : '#00f0a0'}`
							: 'none'}
					></span>
				{/each}
			</div>
			<span class="text-white/25">|</span>
			<span class="text-zinc-400">ENERGY</span>
			<div class="flex gap-[2px]">
				{#each Array(10) as _, idx}
					{@const lit = intensity * 10 > idx}
					<span
						class="h-2 w-[5px] rounded-[1px]"
						style:background-color={lit
							? idx >= 8
								? '#ff5500'
								: idx >= 5
									? '#facc15'
									: '#00f0a0'
							: 'rgba(255,255,255,0.1)'}
					></span>
				{/each}
			</div>
			<span class="tabular-nums text-white/80">{Math.round(intensity * 100)}%</span>
		</div>
	</div>

	<!-- CENTERPIECE: FULL-WIDTH IMMERSIVE SKEUOMORPHIC ROSEWOOD FRETBOARD -->
	<div class="absolute inset-x-0 top-1/2 z-10 -translate-y-1/2 px-3 sm:px-5">
		<div class="w-full">
			<!-- Context title right above the neck -->
			<div class="mb-2.5 flex flex-wrap items-end justify-between gap-2 px-1">
				<div>
					<div class="font-mono text-[10px] font-bold uppercase tracking-[0.2em] text-[#ff5500]">
						ACTIVE CHORD: {activeChord.label} · HAND BOX FRETS {handAnchorFret}–{handAnchorFret + 3}
					</div>
					<h1
						class="font-condensed text-3xl font-extrabold uppercase tracking-[0.03em] text-white sm:text-4xl"
						style="text-shadow: 0 3px 16px rgba(0,0,0,0.8);"
					>
						{NOTE_NAMES_SHARP[rootPitchClass]} {SCALE_DEFINITIONS[scaleId].name}
					</h1>
				</div>

				<!-- Live Harmonic Consonance / Dissonance Feedback Pill -->
				<div
					class="flex items-center gap-2.5 rounded-xl border border-white/12 bg-[#07080b]/85 px-4 py-2 font-mono text-xs shadow-lg backdrop-blur-md"
				>
					{#if playedMidi !== null && playedHarmonic}
						<span
							class="h-2.5 w-2.5 rounded-full"
							style:background-color={playedHarmonic.role === 'chord_root'
								? '#ff5500'
								: playedHarmonic.role === 'chord_tone'
									? '#00f0a0'
									: playedHarmonic.role === 'scale_color'
										? '#22d3ee'
										: '#e879f9'}
							style:box-shadow="0 0 10px {playedHarmonic.role === 'chord_root'
								? '#ff5500'
								: playedHarmonic.role === 'chord_tone'
									? '#00f0a0'
									: playedHarmonic.role === 'scale_color'
										? '#22d3ee'
										: '#e879f9'}"
						></span>
						<span class="font-extrabold text-white">{playedNoteLabel}</span>
						<span class="text-white/30">·</span>
						<span
							class="font-bold tracking-wider"
							style:color={playedHarmonic.role === 'chord_root'
								? '#ff5500'
								: playedHarmonic.role === 'chord_tone'
									? '#00f0a0'
									: playedHarmonic.role === 'scale_color'
										? '#22d3ee'
										: '#e879f9'}
						>
							{playedHarmonic.intervalLabel}
						</span>
					{:else}
						<span class="h-2 w-2 rounded-full bg-zinc-600"></span>
						<span class="text-zinc-400">
							{guitarConnected
								? 'PLAY NOTES TO TRACK HAND & HARMONY'
								: 'CLICK ANY FRET NUMBER TO MOVE HAND BOX'}
						</span>
					{/if}
				</div>
			</div>

			<!-- Skeuomorphic Rosewood Neck Assembly -->
			<div
				class="overflow-x-auto rounded-2xl border border-amber-200/12 bg-[#140e0b] p-3 shadow-[0_24px_70px_rgba(0,0,0,0.88),inset_0_1px_0_rgba(255,220,180,0.12)]"
			>
				<div
					class="relative min-w-[1040px] rounded-xl px-1 py-2"
					style="background: linear-gradient(180deg, #271b14 0%, #1d140f 48%, #150e0a 100%); box-shadow: inset 0 6px 20px rgba(0,0,0,0.75);"
				>
					<!-- Pearloid Fret Inlays Layer -->
					<div
						class="pointer-events-none absolute inset-x-1 inset-y-2 grid"
						style="grid-template-columns: repeat(25, minmax(0, 1fr));"
					>
						{#each fretOrder as fret}
							<div class="relative flex flex-col items-center justify-center">
								<!-- Soft spotlight inside the estimated 4-fret hand box -->
								{#if isInHandBox(fret)}
									<div
										class="absolute inset-0 bg-gradient-to-b from-[#ff5500]/16 via-[#ff5500]/08 to-[#ff5500]/16 {fret ===
										handAnchorFret
											? 'border-l-2 border-[#ff5500]/75'
											: ''} {fret === handAnchorFret + 3
											? 'border-r-2 border-[#ff5500]/75'
											: ''}"
									></div>
								{/if}

								{#if SINGLE_INLAY_FRETS.has(fret)}
									<span
										class="h-3.5 w-3.5 rounded-full bg-gradient-to-br from-amber-100/35 via-stone-200/20 to-stone-400/15 shadow-inner"
									></span>
								{:else if DOUBLE_INLAY_FRETS.has(fret)}
									<div class="flex flex-col gap-16">
										<span
											class="h-3.5 w-3.5 rounded-full bg-gradient-to-br from-amber-100/40 via-stone-200/25 to-stone-400/15"
										></span>
										<span
											class="h-3.5 w-3.5 rounded-full bg-gradient-to-br from-amber-100/40 via-stone-200/25 to-stone-400/15"
										></span>
									</div>
								{/if}
							</div>
						{/each}
					</div>

					<!-- 6 Strings x 25 Frets -->
					<div class="relative z-10 flex flex-col">
						{#each displayStrings as row, visualRowIdx}
							{@const origStringIdx = invertStrings ? 5 - visualRowIdx : visualRowIdx}
							{@const isActiveString = estStringIdx === origStringIdx}
							<div
								class="relative grid items-center"
								style="grid-template-columns: repeat(25, minmax(0, 1fr));"
							>
								<!-- Metallic / Color-Coded Guitar String Wire -->
								<div
									class="pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 transition-all duration-100"
									style:height="{1.4 + (5 - origStringIdx) * 0.6}px"
									style:background="linear-gradient(180deg, rgba(255,255,255,0.45) 0%, {STRING_COLORS[origStringIdx]} 55%, rgba(0,0,0,0.4) 100%)"
									style:opacity={isActiveString ? 1 : 0.76}
									style:box-shadow={isActiveString
										? `0 0 12px ${STRING_COLORS[origStringIdx]}`
										: '0 2px 3px rgba(0,0,0,0.65)'}
								></div>

								{#each fretOrder as fret}
									{@const cell = row[fret]}
									{@const inBox = isInHandBox(fret)}
									{@const harmonic = classifyHarmonicRole(
										cell.pitchClass,
										rootPitchClass,
										scaleId,
										activeChord
									)}
									{@const isExactPlayed =
										estStringIdx === origStringIdx && estFret === fret}
									{@const isSamePitchPlayed =
										!isExactPlayed && playedMidi !== null && cell.midi === playedMidi}

									<div
										class="relative flex h-14 items-center justify-center {fret === 0
											? 'border-r-[5px] border-[#ebe3d2] shadow-[2px_0_6px_rgba(0,0,0,0.8)]'
											: 'border-r-[2px] border-zinc-400/35'}"
									>
										{#if isExactPlayed}
											<!-- Live Played Note at Estimated Hand Position -->
											<span
												class="z-30 flex h-8 w-8 scale-110 items-center justify-center rounded-full bg-white font-mono text-xs font-black text-zinc-950 shadow-[0_0_20px_rgba(255,255,255,0.95)] ring-2 ring-[#00f0a0]"
											>
												{cell.noteName}
											</span>
										{:else if isSamePitchPlayed}
											<span
												class="z-20 flex h-6 w-6 items-center justify-center rounded-full bg-[#00f0a0]/35 font-mono text-[10px] font-bold text-white ring-1 ring-[#00f0a0]"
											>
												{cell.noteName}
											</span>
										{:else if harmonic.role === 'chord_root'}
											<!-- Current Chord Root (Strongest Magnetic Resolution) -->
											<span
												class="z-10 flex h-7 w-7 items-center justify-center rounded-full bg-[#ff5500] font-mono text-[11px] font-extrabold text-zinc-950 shadow-[0_0_12px_rgba(255,85,0,0.65)] ring-1 ring-amber-200/80 transition-opacity {inBox ||
												fret === 0
													? 'opacity-100'
													: 'opacity-45'}"
											>
												{cell.noteName}
											</span>
										{:else if harmonic.role === 'chord_tone'}
											<!-- Sweet Consonance (3rd, 5th, 7th of Active Chord) -->
											<span
												class="z-10 flex h-6 w-6 items-center justify-center rounded-full bg-[#00f0a0] font-mono text-[10px] font-extrabold text-zinc-950 shadow-[0_0_10px_rgba(0,240,160,0.45)] transition-opacity {inBox ||
												fret === 0
													? 'opacity-100'
													: 'opacity-40'}"
											>
												{cell.noteName}
											</span>
										{:else if harmonic.role === 'scale_color'}
											<!-- Scale Passing / Color Tone -->
											<span
												class="z-10 flex h-5 w-5 items-center justify-center rounded-full bg-[#22d3ee]/85 font-mono text-[9px] font-bold text-zinc-950 transition-opacity {inBox ||
												fret === 0
													? 'opacity-90'
													: 'opacity-28'}"
											>
												{cell.noteName}
											</span>
										{:else if showTensionGuides && inBox && harmonic.role === 'tension'}
											<!-- Expressive Dissonance / Blue Note Diamond (Inside Active Hand Box Only) -->
											<span
												title="{cell.noteName} · {harmonic.intervalLabel}"
												class="z-10 flex h-4 w-4 rotate-45 items-center justify-center rounded-[2px] border border-fuchsia-400/90 bg-fuchsia-950/75 shadow-[0_0_8px_rgba(232,121,249,0.5)]"
											>
												<span class="-rotate-45 font-mono text-[8px] font-bold text-fuchsia-200">
													{cell.noteName}
												</span>
											</span>
										{/if}
									</div>
								{/each}
							</div>
						{/each}
					</div>

					<!-- Clickable Fret Numbers (Click any fret to slide the 4-fret Hand Box) -->
					<div
						class="mt-2.5 grid text-center font-mono text-[10px]"
						style="grid-template-columns: repeat(25, minmax(0, 1fr));"
					>
						{#each fretOrder as fret}
							{@const inBox = isInHandBox(fret)}
							<button
								type="button"
								onclick={() => fret > 0 && setHandBox(fret)}
								class="rounded py-0.5 transition {inBox
									? 'bg-[#ff5500]/25 font-extrabold text-[#ff8547]'
									: SINGLE_INLAY_FRETS.has(fret) || DOUBLE_INLAY_FRETS.has(fret)
										? 'font-bold text-amber-200/80 hover:text-white'
										: 'text-zinc-500 hover:text-zinc-300'}"
							>
								{fret === 0 ? 'OPEN' : fret}
							</button>
						{/each}
					</div>
				</div>
			</div>
		</div>
	</div>

	<!-- BOTTOM IMMERSIVE LEGEND & TELEMETRY STRIP -->
	<div
		class="pointer-events-none absolute inset-x-6 bottom-5 z-20 flex flex-wrap items-center justify-between gap-4 font-mono text-[10px] tracking-[0.14em] text-zinc-400"
	>
		<div class="flex flex-wrap items-center gap-4">
			<span class="flex items-center gap-1.5 text-white/90">
				<span class="h-2.5 w-2.5 rounded-full bg-[#ff5500] shadow-[0_0_6px_#ff5500]"></span>
				CHORD ROOT (HOME)
			</span>
			<span class="flex items-center gap-1.5 text-white/85">
				<span class="h-2.5 w-2.5 rounded-full bg-[#00f0a0] shadow-[0_0_6px_#00f0a0]"></span>
				CONSONANT (3·5·7)
			</span>
			<span class="flex items-center gap-1.5 text-white/75">
				<span class="h-2.5 w-2.5 rounded-full bg-[#22d3ee]"></span>
				SCALE PASSING
			</span>
			{#if showTensionGuides}
				<span class="flex items-center gap-1.5 text-fuchsia-300/90">
					<span class="h-2.5 w-2.5 rotate-45 rounded-[1px] border border-fuchsia-400 bg-fuchsia-950"></span>
					TENSION / BLUE NOTE
				</span>
			{/if}
		</div>

		<div class="flex items-center gap-3 text-white/70">
			<span>{bpm} BPM</span>
			<span class="text-white/25">|</span>
			<span>{currentTuning.name.toUpperCase()}</span>
			<span class="text-white/25">|</span>
			<span>{allPresets.find((p) => p.id === activeToneId)?.name.toUpperCase() ?? 'STUDIO RIG'}</span>
		</div>
	</div>
</div>

<style>
	.font-condensed {
		font-family: 'Barlow Condensed', 'Inter', system-ui, sans-serif;
	}

	.te-chassis {
		background:
			radial-gradient(ellipse at 20% 0%, rgba(255, 255, 255, 0.05) 0%, transparent 55%),
			linear-gradient(180deg, rgba(27, 29, 36, 0.96) 0%, rgba(17, 18, 23, 0.98) 100%);
		border: 1px solid rgba(255, 255, 255, 0.12);
		box-shadow:
			inset 0 1px 0 rgba(255, 255, 255, 0.12),
			0 24px 64px rgba(0, 0, 0, 0.85);
	}

	.te-key-bone {
		background: linear-gradient(180deg, #f3f1eb 0%, #dcd9d0 100%);
		box-shadow:
			inset 0 1px 0 rgba(255, 255, 255, 0.9),
			0 3px 0 #7b7870;
		transition: transform 80ms ease, box-shadow 80ms ease;
	}
	.te-key-bone:active {
		transform: translateY(2px);
		box-shadow: 0 1px 0 #7b7870;
	}

	.te-key-dark {
		background: linear-gradient(180deg, rgba(34, 37, 46, 0.92) 0%, rgba(21, 23, 30, 0.96) 100%);
		border: 1px solid rgba(255, 255, 255, 0.1);
		box-shadow:
			inset 0 1px 0 rgba(255, 255, 255, 0.09),
			0 3px 0 #07080b;
		transition: transform 80ms ease, box-shadow 80ms ease;
	}
	.te-key-dark:active {
		transform: translateY(2px);
		box-shadow: 0 1px 0 #07080b;
	}
</style>
