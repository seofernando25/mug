<script lang="ts">
	interface HitObjectLike {
		time: number;
	}

	interface Props {
		hitObjects: readonly HitObjectLike[];
		durationMs: number;
		currentTimeMs: number;
		practiceMode: boolean;
		loopStartMs: number | null;
		loopEndMs: number | null;
		playbackRate: number;
		isPaused: boolean;
		onSelectLoop: (startMs: number | null, endMs: number | null) => void;
		onSeek: (timeMs: number) => void;
		onPlaybackRateChange: (rate: number) => void;
		onTogglePractice: () => void;
		onTogglePause: () => void;
	}

	let {
		hitObjects,
		durationMs,
		currentTimeMs,
		practiceMode,
		loopStartMs,
		loopEndMs,
		playbackRate,
		isPaused,
		onSelectLoop,
		onSeek,
		onPlaybackRateChange,
		onTogglePractice,
		onTogglePause
	}: Props = $props();

	const NUM_SECTIONS = 24;

	let barEl = $state<HTMLDivElement | undefined>();
	let dragging = $state(false);
	let dragAnchorSection = $state<number | null>(null);
	let dragHoverSection = $state<number | null>(null);

	const effectiveDurationMs = $derived.by(() => {
		if (durationMs > 1000) return durationMs;
		let maxT = 10_000;
		for (const ho of hitObjects) {
			if (ho.time > maxT) maxT = ho.time;
		}
		return maxT + 2000;
	});

	/** Computes per-section note density (0..1) as a Rocksmith-style difficulty/attention proxy. */
	const sections = $derived.by(() => {
		const counts = new Array<number>(NUM_SECTIONS).fill(0);
		const segDur = effectiveDurationMs / NUM_SECTIONS;
		for (const ho of hitObjects) {
			const idx = Math.max(0, Math.min(NUM_SECTIONS - 1, Math.floor(ho.time / segDur)));
			counts[idx]++;
		}
		const maxCount = Math.max(1, ...counts);
		return counts.map((count, idx) => ({
			idx,
			count,
			density: count / maxCount,
			startMs: idx * segDur,
			endMs: (idx + 1) * segDur
		}));
	});

	const activeSectionIdx = $derived(
		Math.max(
			0,
			Math.min(NUM_SECTIONS - 1, Math.floor((currentTimeMs / effectiveDurationMs) * NUM_SECTIONS))
		)
	);

	const progressPct = $derived(
		Math.max(0, Math.min(100, (currentTimeMs / effectiveDurationMs) * 100))
	);

	const previewRange = $derived.by(() => {
		if (dragging && dragAnchorSection !== null && dragHoverSection !== null) {
			const a = Math.min(dragAnchorSection, dragHoverSection);
			const b = Math.max(dragAnchorSection, dragHoverSection);
			return { startIdx: a, endIdx: b };
		}
		if (loopStartMs !== null && loopEndMs !== null && loopEndMs > loopStartMs) {
			const segDur = effectiveDurationMs / NUM_SECTIONS;
			const a = Math.max(0, Math.floor(loopStartMs / segDur));
			const b = Math.min(NUM_SECTIONS - 1, Math.ceil(loopEndMs / segDur) - 1);
			return { startIdx: a, endIdx: Math.max(a, b) };
		}
		return null;
	});

	function sectionFromClientX(clientX: number): number {
		if (!barEl) return 0;
		const rect = barEl.getBoundingClientRect();
		const frac = Math.max(0, Math.min(0.9999, (clientX - rect.left) / Math.max(1, rect.width)));
		return Math.floor(frac * NUM_SECTIONS);
	}

	function handlePointerDown(e: PointerEvent) {
		if (!practiceMode) return;
		e.preventDefault();
		e.stopPropagation();
		const idx = sectionFromClientX(e.clientX);
		dragging = true;
		dragAnchorSection = idx;
		dragHoverSection = idx;
		(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
	}

	function handlePointerMove(e: PointerEvent) {
		if (!dragging) return;
		dragHoverSection = sectionFromClientX(e.clientX);
	}

	function handlePointerUp(e: PointerEvent) {
		if (!dragging || dragAnchorSection === null || dragHoverSection === null) return;
		dragging = false;
		const a = Math.min(dragAnchorSection, dragHoverSection);
		const b = Math.max(dragAnchorSection, dragHoverSection);
		const segDur = effectiveDurationMs / NUM_SECTIONS;
		const startMs = a * segDur;
		const endMs = (b + 1) * segDur;
		onSelectLoop(startMs, endMs);
		onSeek(startMs);
		dragAnchorSection = null;
		dragHoverSection = null;
		try {
			(e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
		} catch {
			// Ignore
		}
	}

	function fmtTime(ms: number): string {
		const s = Math.max(0, Math.floor(ms / 1000));
		return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
	}
</script>

<div class="pointer-events-none fixed inset-x-0 top-3 z-30 flex flex-col items-center px-4">
	<!-- Rocksmith-Style Top Section Density / Difficulty Bar -->
	<div
		bind:this={barEl}
		role="slider"
		tabindex={practiceMode ? 0 : -1}
		aria-label="Song section difficulty and practice loop bar"
		aria-valuemin={0}
		aria-valuemax={Math.round(effectiveDurationMs)}
		aria-valuenow={Math.round(currentTimeMs)}
		onpointerdown={handlePointerDown}
		onpointermove={handlePointerMove}
		onpointerup={handlePointerUp}
		class="pointer-events-auto relative flex h-10 w-[min(92vw,1120px)] items-end gap-[2px] overflow-hidden rounded-md border bg-[#06090f]/75 p-1 shadow-[0_8px_24px_rgba(0,0,0,0.65)] backdrop-blur-md transition {practiceMode
			? 'cursor-crosshair border-[#ff5500]/75 ring-1 ring-[#ff5500]/40'
			: 'border-white/10'}"
	>
		{#each sections as sec}
			{@const isCurrent = sec.idx === activeSectionIdx}
			{@const isPast = sec.idx < activeSectionIdx}
			{@const inLoop =
				previewRange !== null &&
				sec.idx >= previewRange.startIdx &&
				sec.idx <= previewRange.endIdx}
			{@const heightPct = sec.count === 0 ? 8 : Math.max(18, Math.round(sec.density * 100))}

			<div
				class="relative flex h-full flex-1 items-end overflow-hidden rounded-[2px] bg-white/[0.04]"
				title="Section {sec.idx + 1} ({fmtTime(sec.startMs)}–{fmtTime(sec.endMs)}) · {sec.count} notes"
			>
				<!-- Difficulty / Note Density Fill -->
				<div
					class="w-full rounded-t-[2px] transition-all duration-150"
					style:height="{heightPct}%"
					style:background={inLoop
						? 'linear-gradient(180deg, #ff7a33 0%, #ff5500 100%)'
						: isCurrent
							? 'linear-gradient(180deg, #f472b6 0%, #d946ef 100%)'
							: isPast
								? 'linear-gradient(180deg, rgba(168,85,247,0.38) 0%, rgba(88,28,135,0.45) 100%)'
								: 'linear-gradient(180deg, #e879f9 0%, #9333ea 100%)'}
					style:box-shadow={isCurrent
						? '0 0 12px rgba(232,121,249,0.85)'
						: inLoop
							? '0 0 10px rgba(255,85,0,0.65)'
							: 'none'}
				></div>

				<!-- Loop highlight top indicator -->
				{#if inLoop}
					<div class="absolute inset-x-0 top-0 h-[2px] bg-[#00f0a0]"></div>
				{/if}
			</div>
		{/each}

		<!-- Thin playhead needle -->
		<div
			class="pointer-events-none absolute inset-y-0 w-[2px] bg-white shadow-[0_0_8px_#ffffff]"
			style:left="{progressPct}%"
		></div>

		<!-- Bottom glowing baseline -->
		<div class="pointer-events-none absolute inset-x-1 bottom-0.5 h-[2px] bg-white/10">
			<div class="h-full bg-[#ff5500]" style:width="{progressPct}%"></div>
		</div>
	</div>

	<!-- Practice Mode (Riff Repeater) Bar — Revealed when SPACE is pressed -->
	{#if practiceMode}
		<div
			class="pointer-events-auto mt-2 flex flex-wrap items-center justify-center gap-3 rounded-xl border border-[#ff5500]/45 bg-[#12141a]/95 px-4 py-2 font-mono text-[10px] text-white shadow-[0_14px_36px_rgba(0,0,0,0.85),inset_0_1px_0_rgba(255,255,255,0.1)] backdrop-blur-xl"
		>
			<span class="flex items-center gap-1.5 font-extrabold tracking-[0.16em] text-[#ff5500]">
				<span class="h-2 w-2 animate-pulse rounded-full bg-[#ff5500]"></span>
				PRACTICE MODE
			</span>

			<span class="text-zinc-400">
				{#if loopStartMs !== null && loopEndMs !== null}
					LOOP {fmtTime(loopStartMs)} → {fmtTime(loopEndMs)}
				{:else}
					DRAG ACROSS BAR ABOVE TO LOOP A RIFF
				{/if}
			</span>

			<!-- Playback Speed Keycaps -->
			<div class="flex items-center gap-1 rounded-lg bg-[#08090c] p-0.5">
				{#each [0.5, 0.75, 0.85, 1.0] as rate}
					<button
						type="button"
						onclick={() => onPlaybackRateChange(rate)}
						class="rounded px-2 py-1 font-bold transition {Math.abs(playbackRate - rate) < 0.01
							? 'bg-[#eceae4] text-zinc-950'
							: 'text-zinc-400 hover:text-white'}"
					>
						{Math.round(rate * 100)}%
					</button>
				{/each}
			</div>

			<button
				type="button"
				onclick={onTogglePause}
				class="rounded-md bg-[#00f0a0] px-3 py-1 font-extrabold text-zinc-950 shadow-[0_2px_0_#008a5c] active:translate-y-[1px]"
			>
				{isPaused ? '▶ PLAY LOOP' : '❚❚ PAUSE'}
			</button>

			{#if loopStartMs !== null}
				<button
					type="button"
					onclick={() => onSelectLoop(null, null)}
					class="rounded-md border border-white/15 bg-white/5 px-2.5 py-1 font-bold text-zinc-300 hover:bg-white/10 hover:text-white"
				>
					CLEAR
				</button>
			{/if}

			<button
				type="button"
				onclick={onTogglePractice}
				class="rounded-md border border-white/15 bg-white/5 px-2.5 py-1 font-bold text-zinc-300 hover:bg-white/10 hover:text-white"
			>
				EXIT [SPACE]
			</button>
		</div>
	{:else}
		<div class="mt-1 font-mono text-[9px] tracking-[0.16em] text-white/35">
			[SPACE] PRACTICE LOOP · [M] MIXER
		</div>
	{/if}
</div>
