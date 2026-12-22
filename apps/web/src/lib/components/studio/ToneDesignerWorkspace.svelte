<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import { Preferences } from '@mug/common';
	import {
		type AudioInputDevice,
		cloneTonePreset,
		createDefaultNodeConfig,
		decodeCustomIrBuffer,
		GuitarInputBus,
		TONE_NODE_DEFINITIONS,
		TONE_STAGES,
		ToneChain,
		type ToneLayout,
		type ToneNodeConfig,
		type ToneNodeType,
		type TonePreset,
		type ToneStage
	} from '@mug/engine';
	import {
		deleteCustomTonePreset,
		exportTonePresetJson,
		getAllTonePresets,
		importTonePresetJson,
		upsertCustomTonePreset
	} from '$lib/stores/tonePresets';
	import OledScope from './OledScope.svelte';
	import RotaryKnob from './RotaryKnob.svelte';

	const CATEGORY_ACCENTS: Record<string, string> = {
		Clean: '#22d3ee',
		Blues: '#f59e0b',
		Funk: '#ec4899',
		Rock: '#ff5500',
		Metal: '#ef4444',
		Lead: '#a855f7',
		Ambient: '#818cf8',
		Cosmic: '#c084fc',
		Bass: '#00f0a0',
		Custom: '#eceae4'
	};

	const VU_SEGMENTS = 12;

	let allPresets = $state<TonePreset[]>([]);
	let activePreset = $state<TonePreset>(getAllTonePresets()[0]);
	let activeCategory = $state<string>('All');
	let selectedNodeId = $state<string | null>(null);
	let devices = $state<AudioInputDevice[]>([]);
	let selectedDeviceId = $state('');
	let monitorEnabled = $state(false);
	let fxBypassed = $state(false);
	let isRunning = $state(false);
	let isAuditioning = $state(false);
	let errorMessage = $state<string | null>(null);
	let statusMessage = $state<string | null>(null);
	let statusTimer: ReturnType<typeof setTimeout> | null = null;
	let auditionTimer: ReturnType<typeof setTimeout> | null = null;

	// Live telemetry & 60fps OLED waveform buffer
	let inputMeterPct = $state(0);
	let outputMeterPct = $state(0);
	let outputDb = $state(-96);
	let outputEnergy = $state(0);
	let gateOpen = $state(true);
	const waveformBuf = new Float32Array(new ArrayBuffer(512 * 4));

	// Transient OLED overlay when dragging any rotary encoder
	let activeParamOverlay = $state<{ label: string; valueText: string; norm: number } | null>(null);
	let overlayTimer: ReturnType<typeof setTimeout> | null = null;

	// Popovers / drawers
	let showSaveMenu = $state(false);
	let showAdvancedRouting = $state(false);
	let customName = $state('');
	let addingStage = $state<ToneStage | null>(null);

	let bus: GuitarInputBus | null = null;
	let chain: ToneChain | null = null;
	let previewCtx: AudioContext | null = null;
	let previewChain: ToneChain | null = null;
	let meterRaf = 0;

	const categories = $derived.by(() => {
		const cats = new Set<string>(['All']);
		for (const p of allPresets) {
			if (p.category) cats.add(p.category);
		}
		return Array.from(cats);
	});

	const filteredPresets = $derived(
		activeCategory === 'All'
			? allPresets
			: allPresets.filter((p) => (p.category ?? 'Custom') === activeCategory)
	);

	const selectedNode = $derived(
		activePreset.nodes.find((n) => n.id === selectedNodeId) ?? activePreset.nodes[0] ?? null
	);
	const selectedDef = $derived(selectedNode ? TONE_NODE_DEFINITIONS[selectedNode.type] : null);
	const activeAccent = $derived(
		CATEGORY_ACCENTS[activePreset.category ?? 'Custom'] ?? '#ff5500'
	);
	const hasNoiseGate = $derived(
		activePreset.nodes.some((n) => n.type === 'noise_gate' && !n.bypassed)
	);
	const signalFlowActive = $derived((isRunning && monitorEnabled) || isAuditioning);

	function flashStatus(msg: string) {
		statusMessage = msg;
		if (statusTimer) clearTimeout(statusTimer);
		statusTimer = setTimeout(() => {
			statusMessage = null;
		}, 3000);
	}

	function handleKnobInteract(info: { label: string; valueText: string; norm: number } | null) {
		if (overlayTimer) clearTimeout(overlayTimer);
		if (info) {
			activeParamOverlay = info;
			overlayTimer = setTimeout(() => {
				activeParamOverlay = null;
			}, 1400);
		} else {
			overlayTimer = setTimeout(() => {
				activeParamOverlay = null;
			}, 450);
		}
	}

	function nodesInStage(stage: ToneStage): ToneNodeConfig[] {
		return activePreset.nodes.filter((n) => n.stage === stage);
	}

	function availableTypesForStage(stage: ToneStage): ToneNodeType[] {
		return (Object.keys(TONE_NODE_DEFINITIONS) as ToneNodeType[]).filter(
			(t) => TONE_NODE_DEFINITIONS[t].stage === stage
		);
	}

	function snapshotPreset(): TonePreset {
		return cloneTonePreset($state.snapshot(activePreset));
	}

	function startMeterLoop() {
		cancelAnimationFrame(meterRaf);
		const tick = () => {
			const activeChain = chain ?? previewChain;
			if (!activeChain) return;
			const m = activeChain.getMeterLevels();
			activeChain.getWaveformData(waveformBuf);
			inputMeterPct = Math.min(100, Math.max(0, ((m.inputDb + 60) / 60) * 100));
			outputMeterPct = Math.min(100, Math.max(0, ((m.outputDb + 60) / 60) * 100));
			outputDb = m.outputDb;
			outputEnergy = Math.min(1, m.outputRms * 5.5);
			gateOpen = m.gateOpen;
			meterRaf = requestAnimationFrame(tick);
		};
		meterRaf = requestAnimationFrame(tick);
	}

	onMount(async () => {
		Preferences.load();
		allPresets = getAllTonePresets();
		const savedId = Preferences.prefs.guitar.activeTonePresetId;
		const found = allPresets.find((p) => p.id === savedId) ?? allPresets[0];
		activePreset = cloneTonePreset(found);
		selectedNodeId =
			activePreset.nodes.find((n) => n.type === 'amp_head')?.id ??
			activePreset.nodes[0]?.id ??
			null;
		selectedDeviceId = Preferences.prefs.guitar.inputDeviceId ?? '';
		monitorEnabled = Preferences.prefs.guitar.monitorEnabled;
		try {
			devices = await GuitarInputBus.listAudioInputs();
		} catch {
			devices = [];
		}
	});

	function persistActivePresetSelection(id: string) {
		Preferences.prefs.guitar.activeTonePresetId = id;
		Preferences.save();
	}

	function selectPreset(id: string) {
		const found = allPresets.find((p) => p.id === id);
		if (!found) return;
		errorMessage = null;
		const plain = cloneTonePreset(found);
		activePreset = plain;
		selectedNodeId =
			plain.nodes.find((n) => n.type === 'amp_head')?.id ?? plain.nodes[0]?.id ?? null;
		chain?.loadPreset(plain);
		previewChain?.loadPreset(plain);
		persistActivePresetSelection(plain.id);
		flashStatus(`PATCH LOADED // ${plain.name.toUpperCase()}`);
	}

	async function startAudio() {
		errorMessage = null;
		stopAudio();
		disposePreviewAudio();
		try {
			bus = new GuitarInputBus();
			await bus.start({
				deviceId: selectedDeviceId || null,
				inputGain: Preferences.prefs.guitar.inputGain,
				noiseGateThreshold: Preferences.prefs.guitar.noiseGateThreshold,
				referencePitchHz: Preferences.prefs.guitar.referencePitchHz,
				monitorEnabled: true
			});
			monitorEnabled = true;
			Preferences.prefs.guitar.monitorEnabled = true;
			Preferences.save();

			const ctx = bus.getAudioContext();
			if (ctx) {
				chain = new ToneChain(ctx, snapshotPreset());
				if (!fxBypassed) {
					bus.connectFxProcessor(chain.input, chain.output);
				}
			}
			isRunning = true;
			devices = await GuitarInputBus.listAudioInputs();
			startMeterLoop();
		} catch (err) {
			errorMessage = err instanceof Error ? err.message : 'Failed to start audio engine';
			stopAudio();
		}
	}

	function stopAudio() {
		cancelAnimationFrame(meterRaf);
		chain?.dispose();
		bus?.stop();
		chain = null;
		bus = null;
		isRunning = false;
		inputMeterPct = 0;
		outputMeterPct = 0;
		outputDb = -96;
		outputEnergy = 0;
		waveformBuf.fill(0);
		gateOpen = true;
	}

	function disposePreviewAudio() {
		previewChain?.dispose();
		previewCtx?.close().catch(() => {});
		previewChain = null;
		previewCtx = null;
	}

	/** Karplus-Strong plucked string DI generator: realistic electric guitar/bass transient & sustain into the active ToneChain. */
	function createPluckedStringBuffer(
		ctx: AudioContext,
		freqHz: number,
		durationSec: number,
		brightness = 0.996
	): AudioBuffer {
		const sr = ctx.sampleRate;
		const len = Math.floor(sr * durationSec);
		const buf = ctx.createBuffer(1, len, sr);
		const out = buf.getChannelData(0);
		const period = Math.max(4, Math.round(sr / freqHz));
		const ring = new Float32Array(period);

		// Warm pick-pluck burst (filtered noise + subtle fundamental)
		let lp = 0;
		for (let i = 0; i < period; i++) {
			const raw = Math.random() * 2 - 1;
			lp = lp * 0.55 + raw * 0.45;
			ring[i] = lp * 0.75 + Math.sin((2 * Math.PI * i) / period) * 0.25;
		}

		let ptr = 0;
		for (let i = 0; i < len; i++) {
			const nextPtr = (ptr + 1) % period;
			const sample = ring[ptr];
			out[i] = sample;
			ring[ptr] = brightness * 0.5 * (sample + ring[nextPtr]);
			ptr = nextPtr;
		}
		return buf;
	}

	/** Auditions the active ToneChain with a realistic Karplus-Strong guitar/bass DI strum. */
	async function auditionTone() {
		errorMessage = null;
		let ctx: AudioContext;
		let targetChain: ToneChain;

		if (isRunning && bus?.getAudioContext() && chain) {
			ctx = bus.getAudioContext()!;
			targetChain = chain;
		} else {
			if (!previewCtx || previewCtx.state === 'closed') {
				previewCtx = new AudioContext({ latencyHint: 'interactive' });
				previewChain = new ToneChain(previewCtx, snapshotPreset());
				previewChain.output.connect(previewCtx.destination);
			} else {
				previewChain?.loadPreset(snapshotPreset());
			}
			ctx = previewCtx;
			targetChain = previewChain!;
			startMeterLoop();
		}

		if (ctx.state === 'suspended') {
			await ctx.resume();
		}

		isAuditioning = true;
		if (auditionTimer) clearTimeout(auditionTimer);
		auditionTimer = setTimeout(() => {
			isAuditioning = false;
		}, 1900);

		const now = ctx.currentTime + 0.02;
		const isBass = activePreset.category === 'Bass';
		const isHeavy = activePreset.category === 'Metal' || activePreset.category === 'Rock';
		// Power chord for rock/metal, lush Aadd9 for clean/ambient, low E octave for bass
		const freqs = isBass
			? [82.41, 123.47]
			: isHeavy
				? [82.41, 123.47, 164.81]
				: [110.0, 164.81, 220.0, 277.18, 329.63];

		const dest = fxBypassed ? ctx.destination : targetChain.input;

		freqs.forEach((f, idx) => {
			const t0 = now + idx * 0.032;
			const src = ctx.createBufferSource();
			src.buffer = createPluckedStringBuffer(ctx, f, 1.85, isBass ? 0.9975 : 0.9962);
			const g = ctx.createGain();
			g.gain.setValueAtTime(isBass ? 0.42 : 0.24, t0);
			src.connect(g);
			g.connect(dest);
			src.start(t0);
		});
	}

	function toggleFxBypass() {
		fxBypassed = !fxBypassed;
		if (bus && chain) {
			if (fxBypassed) {
				bus.disconnectFxProcessor();
			} else {
				bus.connectFxProcessor(chain.input, chain.output);
			}
		}
		flashStatus(fxBypassed ? 'DRY DI BYPASS // RAW INPUT' : 'FX RIG ENGAGED');
	}

	function toggleMonitor() {
		if (!isRunning) {
			startAudio();
			return;
		}
		monitorEnabled = !monitorEnabled;
		bus?.setMonitorEnabled(monitorEnabled);
		Preferences.prefs.guitar.monitorEnabled = monitorEnabled;
		Preferences.save();
	}

	function setLayout(layout: ToneLayout) {
		activePreset = { ...activePreset, layout };
		chain?.setLayout(layout);
		previewChain?.setLayout(layout);
	}

	function setWetDryMix(val: number) {
		activePreset = { ...activePreset, wetDryMix: val };
		chain?.setWetDryMix(val);
		previewChain?.setWetDryMix(val);
	}

	function toggleBypass(nodeId: string) {
		const idx = activePreset.nodes.findIndex((n) => n.id === nodeId);
		if (idx === -1) return;
		const nextBypassed = !activePreset.nodes[idx].bypassed;
		activePreset.nodes[idx].bypassed = nextBypassed;
		activePreset = { ...activePreset };
		chain?.setNodeBypassed(nodeId, nextBypassed);
		previewChain?.setNodeBypassed(nodeId, nextBypassed);
	}

	function updateParam(nodeId: string, key: string, value: number | string) {
		const node = activePreset.nodes.find((n) => n.id === nodeId);
		if (!node) return;
		node.params[key] = value;
		activePreset = { ...activePreset };
		chain?.setNodeParam(nodeId, key, value);
		previewChain?.setNodeParam(nodeId, key, value);
	}

	function setNodeChannel(nodeId: string, channel: 'A' | 'B') {
		const node = activePreset.nodes.find((n) => n.id === nodeId);
		if (!node) return;
		node.channel = channel;
		activePreset = { ...activePreset };
		const plain = snapshotPreset();
		chain?.loadPreset(plain);
		previewChain?.loadPreset(plain);
	}

	function addModule(type: ToneNodeType, stage: ToneStage) {
		const channel =
			activePreset.layout === 'dual_amp' && (stage === 'amp' || stage === 'cab')
				? nodesInStage(stage).some((n) => n.channel !== 'B')
					? 'B'
					: 'A'
				: undefined;
		const cfg = createDefaultNodeConfig(type, stage, channel);
		activePreset = { ...activePreset, nodes: [...activePreset.nodes, cfg] };
		selectedNodeId = cfg.id;
		addingStage = null;
		chain?.addNode(cfg);
		previewChain?.addNode(cfg);
	}

	function ensureNoiseGate() {
		const existing = activePreset.nodes.find((n) => n.type === 'noise_gate');
		if (existing) {
			if (existing.bypassed) toggleBypass(existing.id);
			selectedNodeId = existing.id;
			return;
		}
		const cfg = createDefaultNodeConfig('noise_gate', 'pre');
		activePreset = { ...activePreset, nodes: [cfg, ...activePreset.nodes] };
		selectedNodeId = cfg.id;
		const plain = snapshotPreset();
		chain?.loadPreset(plain);
		previewChain?.loadPreset(plain);
		flashStatus('INSERTED // STUDIO NOISE GATE [PRE]');
	}

	function removeModule(nodeId: string) {
		activePreset = {
			...activePreset,
			nodes: activePreset.nodes.filter((n) => n.id !== nodeId)
		};
		if (selectedNodeId === nodeId) {
			selectedNodeId = activePreset.nodes[0]?.id ?? null;
		}
		chain?.removeNode(nodeId);
		previewChain?.removeNode(nodeId);
	}

	function reorderModule(nodeId: string, dir: -1 | 1) {
		const target = activePreset.nodes.find((n) => n.id === nodeId);
		if (!target) return;
		const stageIndices: number[] = [];
		activePreset.nodes.forEach((n, idx) => {
			if (n.stage === target.stage) stageIndices.push(idx);
		});
		const pos = stageIndices.findIndex((i) => activePreset.nodes[i].id === nodeId);
		const swapPos = pos + dir;
		if (swapPos < 0 || swapPos >= stageIndices.length) return;
		const copy = [...activePreset.nodes];
		const tmp = copy[stageIndices[pos]];
		copy[stageIndices[pos]] = copy[stageIndices[swapPos]];
		copy[stageIndices[swapPos]] = tmp;
		activePreset = { ...activePreset, nodes: copy };
		chain?.reorderNode(nodeId, dir);
		previewChain?.reorderNode(nodeId, dir);
	}

	function saveCustomPreset() {
		const name = customName.trim() || `${activePreset.name} (Custom)`;
		const id = activePreset.isFactory ? `custom_${Date.now().toString(36)}` : activePreset.id;
		const saved: TonePreset = {
			...snapshotPreset(),
			id,
			name,
			category: 'Custom',
			isFactory: false
		};
		upsertCustomTonePreset(saved);
		allPresets = getAllTonePresets();
		activePreset = saved;
		customName = '';
		showSaveMenu = false;
		persistActivePresetSelection(saved.id);
		flashStatus(`STORED PATCH // ${saved.name.toUpperCase()}`);
	}

	function removeCustomPreset() {
		if (activePreset.isFactory) return;
		deleteCustomTonePreset(activePreset.id);
		allPresets = getAllTonePresets();
		showSaveMenu = false;
		selectPreset(allPresets[0].id);
		flashStatus('DELETED CUSTOM PATCH');
	}

	function exportJson() {
		const json = exportTonePresetJson(snapshotPreset());
		const blob = new Blob([json], { type: 'application/json' });
		const url = URL.createObjectURL(blob);
		const a = document.createElement('a');
		a.href = url;
		a.download = `${activePreset.name.toLowerCase().replace(/\s+/g, '_')}.mugtone.json`;
		a.click();
		URL.revokeObjectURL(url);
		showSaveMenu = false;
	}

	async function handleImportJson(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		if (!file) return;
		const text = await file.text();
		const imported = importTonePresetJson(text);
		if (!imported) {
			errorMessage = 'Invalid tone preset JSON file.';
			return;
		}
		upsertCustomTonePreset(imported);
		allPresets = getAllTonePresets();
		selectPreset(imported.id);
		showSaveMenu = false;
		flashStatus(`IMPORTED PATCH // ${imported.name.toUpperCase()}`);
		input.value = '';
	}

	async function handleCustomIrUpload(nodeId: string, e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		if (!file) return;
		const ctx = bus?.getAudioContext() ?? previewCtx;
		const targetChain = chain ?? previewChain;
		if (!ctx || !targetChain) {
			errorMessage = 'Enable Live Monitor or press Test Strum before loading a custom .wav IR.';
			return;
		}
		try {
			const buf = await decodeCustomIrBuffer(ctx, await file.arrayBuffer());
			targetChain.setCustomCabinetIr(nodeId, buf);
			updateParam(nodeId, 'irType', 'custom');
			flashStatus(`LOADED CAB IR // ${file.name}`);
		} catch {
			errorMessage = 'Could not decode .wav impulse response file.';
		}
		input.value = '';
	}

	function vuSegmentColor(idx: number): string {
		if (idx >= 10) return '#ef4444';
		if (idx >= 7) return '#f59e0b';
		return '#00f0a0';
	}

	onDestroy(() => {
		if (statusTimer) clearTimeout(statusTimer);
		if (auditionTimer) clearTimeout(auditionTimer);
		if (overlayTimer) clearTimeout(overlayTimer);
		stopAudio();
		disposePreviewAudio();
	});
</script>

<!-- Unified Machined Anodized Hardware Chassis: MUG // TONE-01 -->
<div class="te-chassis relative mx-auto flex flex-col gap-5 rounded-[24px] p-5 text-white sm:p-6">
	<!-- 4 Precision Recessed Corner Hex Screws -->
	{#each ['left-3 top-3', 'right-3 top-3', 'left-3 bottom-3', 'right-3 bottom-3'] as pos}
		<div class="pointer-events-none absolute {pos} z-20 opacity-55">
			<svg width="12" height="12" viewBox="0 0 12 12">
				<circle cx="6" cy="6" r="5.2" fill="#0d0e11" stroke="rgba(255,255,255,0.16)" stroke-width="0.8" />
				<polygon points="6,3.1 8.5,4.55 8.5,7.45 6,8.9 3.5,7.45 3.5,4.55" fill="#1e2027" stroke="rgba(255,255,255,0.12)" stroke-width="0.6" />
			</svg>
		</div>
	{/each}

	<!-- TOP INDUSTRIAL SILKSCREEN & MASTER TRANSPORT BAR -->
	<div class="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.07] pb-4 pl-2 pr-2">
		<div class="flex items-center gap-4">
			<!-- Teenage Engineering Style Hardware Model Badge -->
			<div class="flex items-center gap-2.5">
				<div
					class="flex h-9 w-9 items-center justify-center rounded-lg border border-white/15 bg-[#ff5500] font-mono text-xs font-extrabold text-zinc-950 shadow-[0_3px_0_#992e00,0_0_18px_rgba(255,85,0,0.35)]"
				>
					T1
				</div>
				<div>
					<div class="flex items-center gap-2">
						<span class="font-mono text-[11px] font-bold tracking-[0.2em] text-white/90">
							MUG // TONE-01
						</span>
						<span class="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-[9px] tracking-[0.14em] text-zinc-400">
							DSP FIELD RIG
						</span>
					</div>
					<p class="mt-0.5 text-[11px] text-zinc-400">
						{activePreset.description ?? 'Modular Guitar & Bass Rig Processor'}
					</p>
				</div>
			</div>
		</div>

		<!-- Right: Segmented LED VU Ladders, Gate Key, Audition & Live Monitor Keycaps -->
		<div class="flex flex-wrap items-center gap-2.5">
			<!-- Input Device Selector (Recessed Well) -->
			<select
				value={selectedDeviceId}
				onchange={(e) => {
					selectedDeviceId = (e.currentTarget as HTMLSelectElement).value;
					Preferences.prefs.guitar.inputDeviceId = selectedDeviceId || null;
					Preferences.save();
					if (isRunning) startAudio();
				}}
				class="max-w-[165px] rounded-lg border border-white/10 bg-[#08090c] px-2.5 py-2 font-mono text-[10px] text-zinc-300 shadow-[inset_0_2px_6px_rgba(0,0,0,0.85)] focus:border-[#ff5500]/60 focus:outline-none"
			>
				<option value="">INPUT: DEFAULT</option>
				{#each devices as d}
					<option value={d.deviceId}>{d.label}</option>
				{/each}
			</select>

			<!-- Segmented 12-LED Hardware VU Ladder -->
			<div
				class="flex items-center gap-3 rounded-lg border border-white/10 bg-[#07080b] px-3 py-1.5 shadow-[inset_0_2px_8px_rgba(0,0,0,0.9)]"
			>
				<div class="flex flex-col gap-1">
					{#each [
						{ label: 'IN', pct: inputMeterPct },
						{ label: 'OUT', pct: outputMeterPct }
					] as meter}
						<div class="flex items-center gap-1.5">
							<span class="w-6 font-mono text-[9px] font-bold tracking-wider text-zinc-500">
								{meter.label}
							</span>
							<div class="flex gap-[2px]">
								{#each Array(VU_SEGMENTS) as _, idx}
									{@const lit = (meter.pct / 100) * VU_SEGMENTS > idx}
									{@const col = vuSegmentColor(idx)}
									<span
										class="h-2 w-[5px] rounded-[1px] transition-colors duration-75"
										style:background-color={lit ? col : 'rgba(255,255,255,0.08)'}
										style:box-shadow={lit ? `0 0 6px ${col}` : 'none'}
									></span>
								{/each}
							</div>
						</div>
					{/each}
				</div>

				<!-- Recessed Gate LED Key -->
				<button
					type="button"
					onclick={ensureNoiseGate}
					title={hasNoiseGate ? 'Inspect Studio Noise Gate' : 'Insert Studio Noise Gate'}
					class="te-key-dark flex items-center gap-1.5 rounded-md px-2 py-1 font-mono text-[9px] font-bold uppercase tracking-wider text-zinc-300"
				>
					<span
						class="h-2 w-2 rounded-full transition-colors"
						style:background-color={!hasNoiseGate
							? '#3f3f46'
							: !isRunning
								? '#00f0a0'
								: gateOpen
									? '#00f0a0'
									: '#ef4444'}
						style:box-shadow={hasNoiseGate && (!isRunning || gateOpen)
							? '0 0 7px #00f0a0'
							: hasNoiseGate
								? '0 0 7px #ef4444'
								: 'none'}
					></span>
					GATE
				</button>
			</div>

			<!-- Mechanical Keycap: FX / DRY DI A/B Bypass -->
			<button
				type="button"
				onclick={toggleFxBypass}
				title="A/B compare processed FX rig vs raw dry DI guitar input"
				class="te-key-dark flex items-center gap-1.5 rounded-lg px-3 py-2 font-mono text-[10px] font-extrabold uppercase tracking-[0.12em] {fxBypassed
					? 'text-amber-300'
					: 'text-zinc-300 hover:text-white'}"
			>
				<span
					class="h-1.5 w-1.5 rounded-full"
					style:background-color={fxBypassed ? '#fbbf24' : '#00f0a0'}
					style:box-shadow="0 0 6px {fxBypassed ? '#fbbf24' : '#00f0a0'}"
				></span>
				{fxBypassed ? 'DRY DI' : 'FX ON'}
			</button>

			<!-- Mechanical Keycap: TEST STRUM -->
			<button
				type="button"
				onclick={auditionTone}
				class="te-key-bone flex items-center gap-1.5 rounded-lg px-3.5 py-2 font-mono text-[11px] font-extrabold uppercase tracking-[0.12em] text-zinc-950"
			>
				<span
					class="h-2 w-2 rounded-full transition-colors {isAuditioning ? 'bg-[#ff5500]' : 'bg-zinc-900/35'}"
				></span>
				STRUM
			</button>

			<!-- Mechanical Keycap: LIVE MONITOR -->
			<button
				type="button"
				onclick={toggleMonitor}
				class="flex items-center gap-2 rounded-lg px-4 py-2 font-mono text-[11px] font-extrabold uppercase tracking-[0.12em] transition-all active:translate-y-[2px] {isRunning &&
				monitorEnabled
					? 'bg-[#00f0a0] text-zinc-950 shadow-[0_3px_0_#008a5c,0_0_20px_rgba(0,240,160,0.3)] active:shadow-[0_1px_0_#008a5c]'
					: isRunning
						? 'bg-amber-400 text-zinc-950 shadow-[0_3px_0_#925c00] active:shadow-[0_1px_0_#925c00]'
						: 'bg-[#ff5500] text-zinc-950 shadow-[0_3px_0_#992e00,0_0_18px_rgba(255,85,0,0.28)] active:shadow-[0_1px_0_#992e00]'}"
			>
				<span
					class="h-2 w-2 rounded-full {isRunning && monitorEnabled
						? 'animate-pulse bg-zinc-950'
						: 'bg-zinc-950/45'}"
				></span>
				{#if !isRunning}
					LIVE MONITOR
				{:else if monitorEnabled}
					MONITOR · ON
				{:else}
					MUTED
				{/if}
			</button>

			{#if isRunning}
				<button
					type="button"
					onclick={stopAudio}
					class="te-key-dark rounded-lg px-3 py-2 font-mono text-[10px] font-bold uppercase tracking-wider text-red-400 hover:text-red-300"
				>
					STOP
				</button>
			{/if}

			<!-- Save / Patch Utility Popover -->
			<div class="relative">
				<button
					type="button"
					onclick={() => (showSaveMenu = !showSaveMenu)}
					class="te-key-dark rounded-lg px-3 py-2 font-mono text-[10px] font-bold uppercase tracking-wider text-zinc-300 hover:text-white"
				>
					PATCH ▾
				</button>

				{#if showSaveMenu}
					<div
						class="absolute right-0 top-11 z-40 w-72 space-y-3 rounded-xl border border-white/15 bg-[#121418]/98 p-4 shadow-[0_18px_48px_rgba(0,0,0,0.85)] backdrop-blur-xl"
					>
						<div class="font-mono text-[10px] font-bold uppercase tracking-[0.16em] text-zinc-400">
							STORE USER PATCH
						</div>
						<div class="flex gap-2">
							<input
								type="text"
								bind:value={customName}
								placeholder="Patch name..."
								class="flex-1 rounded-lg border border-white/12 bg-[#08090c] px-3 py-1.5 font-mono text-xs text-white focus:border-[#ff5500] focus:outline-none"
							/>
							<button
								type="button"
								onclick={saveCustomPreset}
								class="rounded-lg bg-[#ff5500] px-3 py-1.5 font-mono text-[11px] font-extrabold text-zinc-950 hover:brightness-110"
							>
								SAVE
							</button>
						</div>

						<div class="flex flex-wrap items-center gap-2 border-t border-white/10 pt-3">
							<button
								type="button"
								onclick={exportJson}
								class="te-key-dark rounded-md px-2.5 py-1.5 font-mono text-[10px] font-bold text-zinc-200"
							>
								EXPORT .JSON
							</button>
							<label
								class="te-key-dark cursor-pointer rounded-md px-2.5 py-1.5 font-mono text-[10px] font-bold text-zinc-200"
							>
								IMPORT .JSON
								<input
									type="file"
									accept=".json,application/json"
									onchange={handleImportJson}
									class="hidden"
								/>
							</label>
							{#if !activePreset.isFactory}
								<button
									type="button"
									onclick={removeCustomPreset}
									class="ml-auto rounded-md border border-red-500/35 bg-red-950/60 px-2.5 py-1.5 font-mono text-[10px] font-bold text-red-300 hover:bg-red-900/70"
								>
									DEL
								</button>
							{/if}
						</div>
					</div>
				{/if}
			</div>
		</div>
	</div>

	{#if errorMessage}
		<div
			class="flex items-center justify-between rounded-xl border border-red-500/40 bg-red-950/60 px-4 py-2 font-mono text-xs text-red-200"
		>
			<span>ERR // {errorMessage}</span>
			<button type="button" onclick={() => (errorMessage = null)} class="text-red-300 hover:text-white">×</button>
		</div>
	{/if}
	{#if statusMessage}
		<div
			class="rounded-xl border border-[#00f0a0]/30 bg-[#00f0a0]/10 px-4 py-1.5 font-mono text-[11px] tracking-wider text-[#00f0a0]"
		>
			{statusMessage}
		</div>
	{/if}

	<!-- UPPER DECK: 60FPS RECESSED GLASS OLED SCOPE + MECHANICAL PRESET KEYPAD -->
	<div class="grid grid-cols-1 gap-4 lg:grid-cols-12">
		<!-- Left 5 cols: Recessed Glass OLED Oscilloscope -->
		<div class="flex flex-col justify-between gap-2.5 lg:col-span-5">
			<OledScope
				waveform={waveformBuf}
				energy={outputEnergy}
				accent={activeAccent}
				presetName={activePreset.name}
				category={activePreset.category}
				{outputDb}
				{gateOpen}
				hasGate={hasNoiseGate}
				isLive={signalFlowActive}
				{activeParamOverlay}
			/>
			<div class="flex items-center justify-between px-1 font-mono text-[10px] tracking-[0.14em] text-zinc-500">
				<span>OSC // REAL-TIME POST-FX TRACE</span>
				<button
					type="button"
					onclick={() => (showAdvancedRouting = !showAdvancedRouting)}
					class="text-zinc-400 transition hover:text-white"
				>
					BUS: {activePreset.layout === 'dual_amp' ? 'DUAL-AMP L/R' : activePreset.layout === 'parallel_wet_dry' ? 'PARALLEL WET/DRY' : 'SERIES'} {showAdvancedRouting ? '▲' : '▾'}
				</button>
			</div>
		</div>

		<!-- Right 7 cols: Teenage Engineering Mechanical Chiclet Preset Bank -->
		<div
			class="flex flex-col gap-3 rounded-2xl border border-white/[0.07] bg-[#101216] p-3.5 shadow-[inset_0_2px_10px_rgba(0,0,0,0.7)] lg:col-span-7"
		>
			<!-- Category Filter Strip -->
			<div class="flex flex-wrap items-center justify-between gap-2">
				<div class="flex flex-wrap items-center gap-1">
					{#each categories as cat}
						<button
							type="button"
							onclick={() => (activeCategory = cat)}
							class="rounded-md px-2.5 py-1 font-mono text-[10px] font-bold uppercase tracking-[0.12em] transition {activeCategory ===
							cat
								? 'bg-[#eceae4] text-zinc-950 shadow-[0_2px_0_#8a877f]'
								: 'bg-white/[0.04] text-zinc-400 hover:bg-white/[0.09] hover:text-white'}"
						>
							{cat}
						</button>
					{/each}
				</div>
				<span class="font-mono text-[9px] tracking-[0.16em] text-zinc-500">
					{filteredPresets.length} PATCHES
				</span>
			</div>

			{#if showAdvancedRouting}
				<div
					class="flex flex-wrap items-center gap-3 rounded-xl border border-white/10 bg-[#08090c] px-3 py-2 font-mono text-[10px]"
				>
					<span class="text-zinc-500">TOPOLOGY</span>
					<div class="flex gap-1">
						{#each [
							{ id: 'series', label: 'SERIES' },
							{ id: 'dual_amp', label: 'DUAL-AMP' },
							{ id: 'parallel_wet_dry', label: 'WET/DRY' }
						] as l}
							<button
								type="button"
								onclick={() => setLayout(l.id as ToneLayout)}
								class="rounded px-2 py-1 font-bold transition {activePreset.layout === l.id
									? 'bg-[#ff5500] text-zinc-950'
									: 'bg-white/5 text-zinc-400 hover:text-white'}"
							>
								{l.label}
							</button>
						{/each}
					</div>
					{#if activePreset.layout === 'parallel_wet_dry'}
						<div class="ml-auto flex items-center gap-2">
							<span class="text-indigo-300">WET</span>
							<input
								type="range"
								min="0"
								max="1"
								step="0.02"
								value={activePreset.wetDryMix ?? 0.55}
								oninput={(e) => setWetDryMix(Number((e.currentTarget as HTMLInputElement).value))}
								class="w-24 accent-indigo-400"
							/>
							<span class="tabular-nums text-white">{Math.round((activePreset.wetDryMix ?? 0.55) * 100)}%</span>
						</div>
					{/if}
				</div>
			{/if}

			<!-- Tactile Chiclet Mechanical Preset Keys -->
			<div class="grid max-h-[196px] grid-cols-2 gap-2 overflow-y-auto pr-1 sm:grid-cols-3 md:grid-cols-4">
				{#each filteredPresets as preset, idx}
					{@const isCurrent = preset.id === activePreset.id}
					{@const accent = CATEGORY_ACCENTS[preset.category ?? 'Custom'] ?? '#eceae4'}
					<button
						type="button"
						onclick={() => selectPreset(preset.id)}
						class="group relative flex flex-col justify-between rounded-xl px-3 py-2 text-left transition-all duration-150 active:translate-y-[2px] {isCurrent
							? 'bg-[#23262f] shadow-[inset_0_1px_0_rgba(255,255,255,0.18),0_1px_0_#07080a] translate-y-[1px]'
							: 'bg-[#181a20] shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_3px_0_#08090c] hover:bg-[#1e2129]'}"
						style:outline={isCurrent ? `1.5px solid ${accent}` : '1px solid rgba(255,255,255,0.06)'}
					>
						<div class="flex w-full items-center justify-between">
							<span class="font-mono text-[9px] font-bold tracking-[0.14em] text-zinc-500">
								{String(idx + 1).padStart(2, '0')} · {(preset.category ?? 'USR').toUpperCase().slice(0, 4)}
							</span>
							<span
								class="h-1.5 w-1.5 rounded-full transition-all"
								style:background-color={isCurrent ? accent : 'rgba(255,255,255,0.12)'}
								style:box-shadow={isCurrent ? `0 0 8px ${accent}` : 'none'}
							></span>
						</div>
						<div class="mt-1.5 truncate text-[11px] font-bold text-white/95">
							{preset.name}
						</div>
					</button>
				{/each}
			</div>
		</div>
	</div>

	<!-- MIDDLE DECK: RECESSED MODULAR SIGNAL RACK WITH ANIMATED PATCH CABLES -->
	<div
		class="relative overflow-x-auto rounded-2xl border border-white/[0.08] bg-[#0b0c10] p-4 shadow-[inset_0_4px_16px_rgba(0,0,0,0.88)]"
	>
		<div class="mb-3 flex items-center justify-between px-1 font-mono text-[10px] tracking-[0.16em] text-zinc-500">
			<span>SIGNAL CHAIN // MODULAR PATCH BAY</span>
			<span class={signalFlowActive ? 'text-[#00f0a0]' : 'text-zinc-500'}>
				{signalFlowActive ? '● SIGNAL FLOWING' : '○ STANDBY'}
			</span>
		</div>

		<div class="grid min-w-[840px] grid-cols-5 gap-4">
			{#each TONE_STAGES as stage, stageIdx}
				{@const stageNodes = nodesInStage(stage.id)}
				<div
					class="relative flex flex-col gap-2.5 rounded-xl border border-white/[0.06] bg-[#13151b]/90 p-3 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]"
				>
					<!-- Animated SVG Braided Patch Cable between stages -->
					{#if stageIdx < TONE_STAGES.length - 1}
						<div class="pointer-events-none absolute -right-4 top-1/2 z-10 h-6 w-4 -translate-y-1/2">
							<svg viewBox="0 0 16 24" class="h-full w-full overflow-visible">
								<path
									d="M 0 12 C 5 12, 11 12, 16 12"
									fill="none"
									stroke="#272a33"
									stroke-width="3.5"
									stroke-linecap="round"
								/>
								{#if signalFlowActive}
									<path
										d="M 0 12 C 5 12, 11 12, 16 12"
										fill="none"
										stroke={activeAccent}
										stroke-width="2"
										stroke-dasharray="4 6"
										class="signal-pulse"
										style:filter="drop-shadow(0 0 4px {activeAccent})"
									/>
								{/if}
							</svg>
						</div>
					{/if}

					<div class="flex items-center justify-between border-b border-white/[0.06] pb-2">
						<div>
							<div class="font-mono text-[11px] font-extrabold tracking-[0.18em] text-zinc-200">
								0{stageIdx + 1} · {stage.label}
							</div>
							<div class="text-[10px] text-zinc-500">{stage.subtitle}</div>
						</div>
						<button
							type="button"
							onclick={() => (addingStage = addingStage === stage.id ? null : stage.id)}
							class="te-key-dark rounded px-2 py-0.5 font-mono text-[10px] font-bold text-zinc-300 hover:text-white"
						>
							+
						</button>
					</div>

					{#if addingStage === stage.id}
						<div class="flex flex-col gap-1 rounded-lg border border-white/12 bg-[#08090c] p-1.5">
							{#each availableTypesForStage(stage.id) as type}
								<button
									type="button"
									onclick={() => addModule(type, stage.id)}
									class="flex items-center gap-2 rounded px-2 py-1 text-left font-mono text-[11px] text-zinc-200 hover:bg-white/10"
								>
									<span
										class="h-2 w-2 rounded-full"
										style:background-color={TONE_NODE_DEFINITIONS[type].accent}
									></span>
									{TONE_NODE_DEFINITIONS[type].name}
								</button>
							{/each}
						</div>
					{/if}

					{#if stageNodes.length === 0}
						<div
							class="flex flex-1 items-center justify-center rounded-lg border border-dashed border-white/[0.08] py-7 font-mono text-[10px] tracking-[0.18em] text-zinc-600"
						>
							THRU
						</div>
					{:else}
						<div class="flex flex-col gap-2">
							{#each stageNodes as node, nIdx}
								{@const def = TONE_NODE_DEFINITIONS[node.type]}
								{@const isSelected = selectedNode?.id === node.id}
								<div
									role="button"
									tabindex="0"
									onclick={() => (selectedNodeId = node.id)}
									onkeydown={(e) => {
										if (e.key === 'Enter' || e.key === ' ') selectedNodeId = node.id;
									}}
									class="group relative flex flex-col gap-2 overflow-hidden rounded-xl p-3 transition-all duration-200 {isSelected
										? 'bg-[#1d2028] -translate-y-[1px] shadow-[0_6px_16px_rgba(0,0,0,0.55),inset_0_1px_0_rgba(255,255,255,0.14)]'
										: 'bg-[#15171d] shadow-[0_3px_0_#08090c,inset_0_1px_0_rgba(255,255,255,0.06)] hover:bg-[#191c23]'} {node.bypassed
										? 'opacity-45'
										: ''}"
									style:outline={isSelected ? `1.5px solid ${def.accent}` : '1px solid rgba(255,255,255,0.07)'}
								>
									<!-- Machined top anodized stripe -->
									<div
										class="absolute inset-x-0 top-0 h-[3px]"
										style:background-color={node.bypassed ? '#27272a' : def.accent}
									></div>

									<div class="flex items-center justify-between gap-2 pt-0.5">
										<div class="flex items-center gap-2">
											<!-- Physical Recessed LED Footswitch -->
											<button
												type="button"
												title={node.bypassed ? 'Engage module' : 'Bypass module'}
												onclick={(e) => {
													e.stopPropagation();
													toggleBypass(node.id);
												}}
												class="flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-white/15 bg-[#090a0d] shadow-[inset_0_1px_3px_rgba(0,0,0,0.9)] transition active:scale-90"
											>
												<span
													class="h-2 w-2 rounded-full transition-all"
													style:background-color={node.bypassed ? '#27272a' : def.accent}
													style:box-shadow={node.bypassed ? 'none' : `0 0 8px ${def.accent}`}
												></span>
											</button>
											<span class="truncate text-xs font-extrabold tracking-tight text-white">
												{node.label || def.name}
											</span>
										</div>

										{#if activePreset.layout === 'dual_amp' && (stage.id === 'amp' || stage.id === 'cab')}
											<span class="rounded bg-black/50 px-1.5 py-0.5 font-mono text-[9px] font-bold text-amber-300">
												{node.channel ?? 'A'}
											</span>
										{/if}
									</div>

									<div class="flex items-center justify-between font-mono text-[9px] tracking-[0.14em] text-zinc-500">
										<span>{def.shortName}</span>
										<div class="flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100">
											{#if nIdx > 0}
												<button
													type="button"
													onclick={(e) => {
														e.stopPropagation();
														reorderModule(node.id, -1);
													}}
													class="rounded bg-black/50 px-1.5 py-0.5 text-zinc-300 hover:bg-white/15"
												>
													↑
												</button>
											{/if}
											{#if nIdx < stageNodes.length - 1}
												<button
													type="button"
													onclick={(e) => {
														e.stopPropagation();
														reorderModule(node.id, 1);
													}}
													class="rounded bg-black/50 px-1.5 py-0.5 text-zinc-300 hover:bg-white/15"
												>
													↓
												</button>
											{/if}
											<button
												type="button"
												onclick={(e) => {
													e.stopPropagation();
													removeModule(node.id);
												}}
												class="rounded bg-black/50 px-1.5 py-0.5 text-red-400 hover:bg-red-950"
											>
												×
											</button>
										</div>
									</div>
								</div>
							{/each}
						</div>
					{/if}
				</div>
			{/each}
		</div>
	</div>

	<!-- LOWER DECK: MACHINED HARDWARE FACEPLATE INSPECTOR -->
	<div
		class="relative overflow-hidden rounded-2xl border border-white/10 bg-gradient-to-b from-[#1b1e25] to-[#12141a] p-5 shadow-[inset_0_1px_0_rgba(255,255,255,0.1),0_12px_28px_rgba(0,0,0,0.5)] sm:p-6"
	>
		{#if selectedNode && selectedDef}
			<!-- Active anodized accent bar -->
			<div
				class="absolute inset-x-0 top-0 h-[3px]"
				style:background-color={selectedNode.bypassed ? '#3f3f46' : selectedDef.accent}
			></div>

			<div class="mb-5 flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.08] pb-4">
				<div class="flex items-center gap-3.5">
					<div
						class="flex h-10 w-10 items-center justify-center rounded-xl border border-white/12 bg-[#0a0b0f] font-mono text-[11px] font-extrabold shadow-[inset_0_2px_6px_rgba(0,0,0,0.85)]"
						style:color={selectedNode.bypassed ? '#52525b' : selectedDef.accent}
					>
						{selectedDef.shortName}
					</div>
					<div>
						<h2 class="font-condensed text-2xl font-extrabold uppercase tracking-[0.04em] text-white">
							{selectedNode.label || selectedDef.name}
						</h2>
						<div class="font-mono text-[10px] tracking-[0.14em] text-zinc-400">
							STAGE: {selectedNode.stage.toUpperCase()} · DRAG ENCODERS VERTICALLY · DOUBLE-CLICK RESET
						</div>
					</div>
				</div>

				<div class="flex items-center gap-2.5">
					{#if selectedNode.type === 'noise_gate' && isRunning && !selectedNode.bypassed}
						<span
							class="rounded-md border px-2.5 py-1 font-mono text-[10px] font-bold uppercase tracking-wider {gateOpen
								? 'border-[#00f0a0]/40 bg-[#00f0a0]/15 text-[#00f0a0]'
								: 'border-red-500/40 bg-red-500/15 text-red-300'}"
						>
							{gateOpen ? '● OPEN' : '● GATED'}
						</span>
					{/if}

					{#if activePreset.layout === 'dual_amp' && (selectedNode.stage === 'amp' || selectedNode.stage === 'cab')}
						<div class="flex rounded-lg border border-white/10 bg-[#08090c] p-0.5 font-mono text-[10px] font-bold">
							<button
								type="button"
								onclick={() => setNodeChannel(selectedNode.id, 'A')}
								class="rounded px-2.5 py-1 transition {selectedNode.channel !== 'B'
									? 'bg-[#ff5500] text-zinc-950'
									: 'text-zinc-400'}"
							>
								CH A (L)
							</button>
							<button
								type="button"
								onclick={() => setNodeChannel(selectedNode.id, 'B')}
								class="rounded px-2.5 py-1 transition {selectedNode.channel === 'B'
									? 'bg-[#ff5500] text-zinc-950'
									: 'text-zinc-400'}"
							>
								CH B (R)
							</button>
						</div>
					{/if}

					<!-- Physical Toggle Switch -->
					<button
						type="button"
						onclick={() => toggleBypass(selectedNode.id)}
						class="flex items-center gap-2 rounded-lg px-4 py-2 font-mono text-[11px] font-extrabold uppercase tracking-[0.14em] transition-all active:translate-y-[2px] {!selectedNode.bypassed
							? 'bg-[#00f0a0]/15 text-[#00f0a0] shadow-[0_3px_0_#07291e] ring-1 ring-[#00f0a0]/45'
							: 'bg-zinc-900 text-zinc-400 shadow-[0_3px_0_#07080a] ring-1 ring-white/10'}"
					>
						<span
							class="h-2 w-2 rounded-full"
							style:background-color={!selectedNode.bypassed ? '#00f0a0' : '#52525b'}
							style:box-shadow={!selectedNode.bypassed ? '0 0 8px #00f0a0' : 'none'}
						></span>
						{selectedNode.bypassed ? 'BYPASSED' : 'ENGAGED'}
					</button>
				</div>
			</div>

			{@const selectParams = selectedDef.params.filter((p) => p.kind === 'select' && p.options)}
			{@const rangeParams = selectedDef.params.filter((p) => p.kind === 'range')}

			{#if selectParams.length > 0}
				<div class="mb-6 flex flex-wrap items-center gap-6">
					{#each selectParams as param}
						<div class="flex flex-col gap-2">
							<span class="font-mono text-[10px] font-bold uppercase tracking-[0.16em] text-zinc-400">
								{param.label}
							</span>
							<div class="flex flex-wrap gap-2">
								{#each param.options ?? [] as opt}
									{@const activeOpt =
										String(selectedNode.params[param.key] ?? param.defaultValue) === opt.value}
									<button
										type="button"
										onclick={() => updateParam(selectedNode.id, param.key, opt.value)}
										class="rounded-lg px-3.5 py-2 font-mono text-[11px] font-bold transition-all active:translate-y-[2px] {activeOpt
											? 'te-key-bone text-zinc-950'
											: 'te-key-dark text-zinc-300 hover:text-white'}"
									>
										{opt.label}
									</button>
								{/each}
							</div>
						</div>
					{/each}

					{#if selectedNode.type === 'cabinet'}
						<div class="ml-auto flex flex-col gap-1.5">
							<span class="font-mono text-[10px] font-bold uppercase tracking-[0.16em] text-zinc-400">
								CUSTOM IMPULSE
							</span>
							<label
								class="te-key-dark cursor-pointer rounded-lg px-3.5 py-2 font-mono text-[11px] font-bold text-amber-300 hover:text-amber-200"
							>
								LOAD .WAV IR
								<input
									type="file"
									accept=".wav,audio/wav"
									onchange={(e) => handleCustomIrUpload(selectedNode.id, e)}
									class="hidden"
								/>
							</label>
						</div>
					{/if}
				</div>
			{/if}

			<!-- Machined Knurled Rotary Encoders Row -->
			<div class="flex flex-wrap items-center gap-7 pt-1">
				{#each rangeParams as param}
					<RotaryKnob
						label={param.label}
						value={Number(selectedNode.params[param.key] ?? param.defaultValue)}
						min={param.min ?? 0}
						max={param.max ?? 1}
						step={param.step ?? 0.01}
						defaultValue={Number(param.defaultValue)}
						unit={param.unit ?? ''}
						accent={selectedDef.accent}
						onchange={(v) => updateParam(selectedNode.id, param.key, v)}
						oninteract={handleKnobInteract}
					/>
				{/each}
			</div>
		{:else}
			<p class="font-mono text-xs text-zinc-500">SELECT A MODULE IN THE PATCH BAY TO INSPECT.</p>
		{/if}
	</div>
</div>

<style>
	.font-condensed {
		font-family: 'Barlow Condensed', 'Inter', system-ui, sans-serif;
	}

	/* Bead-blasted anodized aluminum hardware deck */
	.te-chassis {
		background:
			radial-gradient(ellipse at 20% 0%, rgba(255, 255, 255, 0.045) 0%, transparent 55%),
			linear-gradient(180deg, #1b1d24 0%, #14161b 52%, #111217 100%);
		border: 1px solid rgba(255, 255, 255, 0.11);
		box-shadow:
			inset 0 1px 0 rgba(255, 255, 255, 0.12),
			inset 0 -2px 0 rgba(0, 0, 0, 0.65),
			0 28px 80px rgba(0, 0, 0, 0.78);
	}

	/* Teenage Engineering sculpted bone/off-white mechanical keycap */
	.te-key-bone {
		background: linear-gradient(180deg, #f3f1eb 0%, #dcd9d0 100%);
		box-shadow:
			inset 0 1px 0 rgba(255, 255, 255, 0.9),
			0 3px 0 #7b7870;
		transition: transform 80ms ease, box-shadow 80ms ease, filter 120ms ease;
	}
	.te-key-bone:hover {
		filter: brightness(1.04);
	}
	.te-key-bone:active {
		transform: translateY(2px);
		box-shadow:
			inset 0 1px 0 rgba(255, 255, 255, 0.7),
			0 1px 0 #7b7870;
	}

	/* Sculpted dark anodized mechanical keycap */
	.te-key-dark {
		background: linear-gradient(180deg, #22252e 0%, #171920 100%);
		border: 1px solid rgba(255, 255, 255, 0.09);
		box-shadow:
			inset 0 1px 0 rgba(255, 255, 255, 0.09),
			0 3px 0 #07080b;
		transition: transform 80ms ease, box-shadow 80ms ease, background-color 120ms ease;
	}
	.te-key-dark:hover {
		background: linear-gradient(180deg, #292d38 0%, #1d2029 100%);
	}
	.te-key-dark:active {
		transform: translateY(2px);
		box-shadow:
			inset 0 1px 0 rgba(255, 255, 255, 0.05),
			0 1px 0 #07080b;
	}

	/* Animated signal-flow energy dash along patch cables */
	.signal-pulse {
		animation: cable-flow 0.65s linear infinite;
	}
	@keyframes cable-flow {
		from {
			stroke-dashoffset: 20;
		}
		to {
			stroke-dashoffset: 0;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.signal-pulse {
			animation: none;
		}
	}
</style>
