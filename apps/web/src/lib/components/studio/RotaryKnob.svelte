<script lang="ts">
	interface Props {
		label: string;
		value: number;
		min: number;
		max: number;
		step?: number;
		defaultValue?: number;
		unit?: string;
		accent?: string;
		onchange: (val: number) => void;
		oninteract?: (info: { label: string; valueText: string; norm: number } | null) => void;
	}

	let {
		label,
		value,
		min,
		max,
		step = 0.01,
		defaultValue,
		unit = '',
		accent = '#ff5500',
		onchange,
		oninteract
	}: Props = $props();

	let dragging = $state(false);
	let startY = 0;
	let startVal = 0;

	const START_DEG = -135;
	const END_DEG = 135;
	const SPAN_DEG = END_DEG - START_DEG;
	const LED_COUNT = 21;

	const norm = $derived(
		max > min ? Math.max(0, Math.min(1, (value - min) / (max - min))) : 0
	);
	const angleDeg = $derived(START_DEG + norm * SPAN_DEG);
	const litCount = $derived(Math.round(norm * (LED_COUNT - 1)));

	const leds = Array.from({ length: LED_COUNT }, (_, idx) => {
		const frac = idx / (LED_COUNT - 1);
		const deg = START_DEG + frac * SPAN_DEG;
		const rad = ((deg - 90) * Math.PI) / 180;
		return {
			idx,
			x: 44 + 38 * Math.cos(rad),
			y: 44 + 38 * Math.sin(rad)
		};
	});

	// Subtle knurled metal grip notches around the aluminum encoder collar
	const knurls = Array.from({ length: 32 }, (_, idx) => {
		const rad = ((idx * (360 / 32) - 90) * Math.PI) / 180;
		return {
			x1: 44 + 27 * Math.cos(rad),
			y1: 44 + 27 * Math.sin(rad),
			x2: 44 + 30.5 * Math.cos(rad),
			y2: 44 + 30.5 * Math.sin(rad)
		};
	});

	function quantize(raw: number): number {
		const clamped = Math.max(min, Math.min(max, raw));
		const snapped = Math.round((clamped - min) / step) * step + min;
		const decimals = step < 1 ? Math.min(4, String(step).split('.')[1]?.length ?? 2) : 0;
		return Number(Math.max(min, Math.min(max, snapped)).toFixed(decimals));
	}

	function formatValue(v: number): string {
		if (unit === 's' && v < 1) return `${Math.round(v * 1000)}ms`;
		if (unit === 'Hz' && v >= 1000) return `${(v / 1000).toFixed(1)}kHz`;
		if (step >= 1) return `${Math.round(v)}${unit}`;
		if (unit === 'dB') return `${v > 0 ? '+' : ''}${v.toFixed(1)}dB`;
		if (unit === '') return `${Math.round(v * 100)}%`;
		return `${v.toFixed(2)}${unit}`;
	}

	function emitInteract(v: number) {
		const n = max > min ? Math.max(0, Math.min(1, (v - min) / (max - min))) : 0;
		oninteract?.({ label, valueText: formatValue(v), norm: n });
	}

	function handlePointerDown(e: PointerEvent) {
		e.preventDefault();
		dragging = true;
		startY = e.clientY;
		startVal = value;
		emitInteract(value);
		(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
	}

	function handlePointerMove(e: PointerEvent) {
		if (!dragging) return;
		const dy = startY - e.clientY;
		const sensitivity = e.shiftKey ? 440 : 155;
		const delta = (dy / sensitivity) * (max - min);
		const next = quantize(startVal + delta);
		if (next !== value) {
			onchange(next);
			emitInteract(next);
		}
	}

	function handlePointerUp() {
		dragging = false;
		oninteract?.(null);
	}

	function handleWheel(e: WheelEvent) {
		e.preventDefault();
		const dir = e.deltaY < 0 ? 1 : -1;
		const mult = e.shiftKey ? 1 : Math.max(1, Math.round((max - min) / (step * 38)));
		const next = quantize(value + dir * step * mult);
		if (next !== value) {
			onchange(next);
			emitInteract(next);
		}
	}

	function handleDoubleClick() {
		if (defaultValue !== undefined) {
			const reset = quantize(defaultValue);
			onchange(reset);
			emitInteract(reset);
		}
	}
</script>

<div class="flex flex-col items-center gap-2 select-none">
	<button
		type="button"
		aria-label={label}
		title="{label}: {formatValue(value)} — Drag vertically, scroll, or double-click to reset"
		onpointerdown={handlePointerDown}
		onpointermove={handlePointerMove}
		onpointerup={handlePointerUp}
		onpointercancel={handlePointerUp}
		onwheel={handleWheel}
		ondblclick={handleDoubleClick}
		class="group relative h-[90px] w-[90px] cursor-ns-resize rounded-full transition-transform duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-white/30 {dragging
			? 'scale-[0.96]'
			: 'hover:scale-[1.02]'}"
	>
		<svg viewBox="0 0 88 88" class="h-full w-full overflow-visible">
			<defs>
				<radialGradient id="te-encoder-cap" cx="32%" cy="28%" r="74%">
					<stop offset="0%" stop-color="#3c4049" />
					<stop offset="48%" stop-color="#202329" />
					<stop offset="100%" stop-color="#111317" />
				</radialGradient>
				<radialGradient id="te-encoder-well" cx="50%" cy="50%" r="55%">
					<stop offset="72%" stop-color="#060709" />
					<stop offset="100%" stop-color="#15171c" />
				</radialGradient>
				<filter id="te-knob-shadow" x="-30%" y="-30%" width="160%" height="180%">
					<feDropShadow dx="0" dy="6" stdDeviation="4.5" flood-color="#000000" flood-opacity="0.78" />
				</filter>
			</defs>

			<!-- 21 Discrete Precision Perimeter LEDs -->
			{#each leds as led}
				{@const isLit = led.idx <= litCount}
				<circle
					cx={led.x}
					cy={led.y}
					r={isLit ? 2.1 : 1.5}
					fill={isLit ? accent : 'rgba(255,255,255,0.12)'}
					style:filter={isLit ? `drop-shadow(0 0 4px ${accent})` : 'none'}
				/>
			{/each}

			<!-- Recessed encoder well -->
			<circle cx="44" cy="44" r="32.5" fill="url(#te-encoder-well)" stroke="rgba(255,255,255,0.07)" stroke-width="1" />

			<!-- Machined knurled aluminum cap with physical cast shadow -->
			<g filter="url(#te-knob-shadow)">
				<circle cx="44" cy="44" r="30" fill="#17191f" stroke="rgba(255,255,255,0.12)" stroke-width="1" />

				<!-- Rotating knurl ticks + cap + colored indicator notch -->
				<g transform="rotate({angleDeg} 44 44)">
					{#each knurls as k}
						<line
							x1={k.x1}
							y1={k.y1}
							x2={k.x2}
							y2={k.y2}
							stroke="rgba(255,255,255,0.16)"
							stroke-width="1"
						/>
					{/each}

					<circle
						cx="44"
						cy="44"
						r="25.5"
						fill="url(#te-encoder-cap)"
						stroke={dragging ? accent : 'rgba(255,255,255,0.16)'}
						stroke-width="1.2"
					/>
					<!-- Subtle concentric lathe ring -->
					<circle
						cx="44"
						cy="44"
						r="20.5"
						fill="none"
						stroke="rgba(255,255,255,0.06)"
						stroke-width="0.8"
					/>
					<!-- Tactile recessed indicator slot -->
					<rect
						x="42.2"
						y="22"
						width="3.6"
						height="10.5"
						rx="1.8"
						fill={accent}
						style:filter="drop-shadow(0 0 5px {accent})"
					/>
				</g>
			</g>
		</svg>
	</button>

	<div class="text-center leading-tight">
		<div class="font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-zinc-400">
			{label}
		</div>
		<div
			class="mt-0.5 font-mono text-[11px] font-bold tabular-nums"
			style:color={dragging ? '#ffffff' : accent}
		>
			{formatValue(value)}
		</div>
	</div>
</div>
