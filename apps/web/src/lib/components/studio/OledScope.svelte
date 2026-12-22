<script lang="ts">
	import { onDestroy, onMount } from 'svelte';

	interface Props {
		/** Live time-domain samples (updated externally at 60fps when audio is active). */
		waveform: Float32Array;
		/** Normalized live output energy (0..1). */
		energy: number;
		/** Accent hex color for the phosphor waveform. */
		accent?: string;
		/** Current preset name for OLED header. */
		presetName: string;
		/** Current preset category for idle harmonic style. */
		category?: string;
		/** Live output dB readout. */
		outputDb?: number;
		/** Whether a noise gate is open or clamped. */
		gateOpen?: boolean;
		hasGate?: boolean;
		isLive?: boolean;
		/** Transient overlay when the user tweaks a knob. */
		activeParamOverlay?: { label: string; valueText: string; norm: number } | null;
	}

	let {
		waveform,
		energy,
		accent = '#ff5500',
		presetName,
		category = 'Clean',
		outputDb = -96,
		gateOpen = true,
		hasGate = false,
		isLive = false,
		activeParamOverlay = null
	}: Props = $props();

	let canvasEl = $state<HTMLCanvasElement | undefined>();
	let rafId = 0;

	onMount(() => {
		const draw = (now: number) => {
			const canvas = canvasEl;
			if (canvas) {
				const dpr = Math.min(window.devicePixelRatio || 1, 2);
				const w = canvas.clientWidth;
				const h = canvas.clientHeight;
				if (w > 0 && h > 0) {
					const targetW = Math.round(w * dpr);
					const targetH = Math.round(h * dpr);
					if (canvas.width !== targetW || canvas.height !== targetH) {
						canvas.width = targetW;
						canvas.height = targetH;
					}
					const ctx = canvas.getContext('2d');
					if (ctx) {
						ctx.save();
						ctx.scale(dpr, dpr);
						renderFrame(ctx, w, h, now / 1000);
						ctx.restore();
					}
				}
			}
			rafId = requestAnimationFrame(draw);
		};
		rafId = requestAnimationFrame(draw);
	});

	function renderFrame(ctx: CanvasRenderingContext2D, w: number, h: number, t: number) {
		ctx.clearRect(0, 0, w, h);

		// Subtle OLED dot-grid & center axis
		ctx.fillStyle = 'rgba(255,255,255,0.06)';
		const stepX = 24;
		const stepY = 18;
		for (let x = stepX; x < w; x += stepX) {
			for (let y = stepY; y < h; y += stepY) {
				ctx.fillRect(x, y, 1, 1);
			}
		}

		const midY = h * 0.54;
		ctx.strokeStyle = 'rgba(255,255,255,0.07)';
		ctx.lineWidth = 1;
		ctx.beginPath();
		ctx.moveTo(0, midY);
		ctx.lineTo(w, midY);
		ctx.stroke();

		// Determine if we have real audio energy to render
		let maxAmp = 0;
		for (let i = 0; i < waveform.length; i++) {
			const a = Math.abs(waveform[i]);
			if (a > maxAmp) maxAmp = a;
		}
		const hasSignal = maxAmp > 0.0025;

		// Rising zero-crossing trigger for rock-steady Tektronix-style waveform lock
		let triggerIdx = 0;
		if (hasSignal) {
			const searchEnd = Math.floor(waveform.length * 0.5);
			for (let i = 1; i < searchEnd; i++) {
				if (waveform[i - 1] <= 0 && waveform[i] > 0) {
					triggerIdx = i;
					break;
				}
			}
		}

		const drawSamples = Math.min(256, waveform.length - triggerIdx);
		const tracePoints: [number, number][] = [];

		if (hasSignal) {
			const gainScale = Math.min(3.2, 0.85 / Math.max(0.18, maxAmp));
			for (let i = 0; i < drawSamples; i++) {
				const x = (i / (drawSamples - 1)) * w;
				const sample = Math.max(-1, Math.min(1, waveform[triggerIdx + i] * gainScale));
				const y = midY - sample * (h * 0.36);
				tracePoints.push([x, y]);
			}
		} else {
			// Alive Teenage Engineering standby harmonic carrier tailored to genre
			const harm2 = category === 'Metal' || category === 'Rock' ? 0.38 : category === 'Ambient' ? 0.28 : 0.14;
			const harm3 = category === 'Metal' ? 0.24 : category === 'Lead' ? 0.2 : 0.06;
			const speed = category === 'Ambient' ? 1.1 : category === 'Metal' ? 2.8 : 1.8;
			const pts = 160;
			for (let i = 0; i < pts; i++) {
				const u = i / (pts - 1);
				const env = Math.sin(u * Math.PI); // Smooth tapered ends
				const phase = u * Math.PI * 5 - t * speed;
				const s =
					Math.sin(phase) +
					harm2 * Math.sin(phase * 2 + t * 0.7) +
					harm3 * Math.sin(phase * 3 - t * 1.1);
				const amp = (h * 0.11 + energy * h * 0.14) * env;
				tracePoints.push([u * w, midY - s * amp * 0.65]);
			}
		}

		// Soft area fill under waveform
		if (tracePoints.length > 1) {
			const grad = ctx.createLinearGradient(0, midY - h * 0.35, 0, midY + h * 0.35);
			grad.addColorStop(0, `${accent}33`);
			grad.addColorStop(0.5, `${accent}08`);
			grad.addColorStop(1, `${accent}22`);

			ctx.beginPath();
			ctx.moveTo(tracePoints[0][0], midY);
			for (const [x, y] of tracePoints) ctx.lineTo(x, y);
			ctx.lineTo(tracePoints[tracePoints.length - 1][0], midY);
			ctx.closePath();
			ctx.fillStyle = grad;
			ctx.fill();

			// Outer phosphor bloom pass
			ctx.save();
			ctx.beginPath();
			tracePoints.forEach(([x, y], idx) => (idx === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
			ctx.strokeStyle = accent;
			ctx.lineWidth = hasSignal ? 3.5 : 2.2;
			ctx.shadowColor = accent;
			ctx.shadowBlur = hasSignal ? 14 : 8;
			ctx.globalAlpha = hasSignal ? 0.9 : 0.65;
			ctx.stroke();
			ctx.restore();

			// Razor-sharp white-hot core trace
			ctx.beginPath();
			tracePoints.forEach(([x, y], idx) => (idx === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
			ctx.strokeStyle = hasSignal ? '#ffffff' : accent;
			ctx.lineWidth = hasSignal ? 1.5 : 1.1;
			ctx.globalAlpha = hasSignal ? 0.95 : 0.85;
			ctx.stroke();
			ctx.globalAlpha = 1;
		}
	}

	onDestroy(() => cancelAnimationFrame(rafId));
</script>

<div
	class="relative overflow-hidden rounded-xl border border-white/10 bg-[#050608] shadow-[inset_0_3px_14px_rgba(0,0,0,0.95),0_1px_0_rgba(255,255,255,0.08)]"
>
	<!-- Subtle glass bezel reflection -->
	<div
		class="pointer-events-none absolute inset-0 z-10 bg-[linear-gradient(135deg,rgba(255,255,255,0.055)_0%,transparent_38%,transparent_100%)]"
	></div>

	<!-- Top OLED telemetry strip -->
	<div
		class="pointer-events-none absolute inset-x-3 top-2 z-20 flex items-center justify-between font-mono text-[10px] tracking-[0.12em]"
	>
		<div class="flex items-center gap-2">
			<span
				class="h-1.5 w-1.5 rounded-full"
				style:background-color={isLive ? '#00f0a0' : accent}
				style:box-shadow="0 0 8px {isLive ? '#00f0a0' : accent}"
			></span>
			<span class="font-bold uppercase text-white/85">{presetName}</span>
		</div>
		<div class="flex items-center gap-3 text-white/45">
			{#if hasGate}
				<span class={gateOpen ? 'text-emerald-400/90' : 'text-red-400/90'}>
					{gateOpen ? 'GATE:OPEN' : 'GATE:SHUT'}
				</span>
			{/if}
			<span>{outputDb > -90 ? `${outputDb.toFixed(1)} dB` : '-∞ dB'}</span>
			<span>48kHz</span>
		</div>
	</div>

	<canvas bind:this={canvasEl} class="block h-[116px] w-full"></canvas>

	<!-- Dynamic Parameter Tweak HUD Overlay (appears smoothly while turning any encoder) -->
	{#if activeParamOverlay}
		<div
			class="pointer-events-none absolute inset-x-4 bottom-2.5 z-20 flex items-center gap-3 rounded-lg border border-white/12 bg-black/80 px-3 py-1.5 backdrop-blur-sm"
		>
			<span class="font-mono text-[10px] font-bold uppercase tracking-[0.16em] text-zinc-400">
				{activeParamOverlay.label}
			</span>
			<div class="h-1.5 flex-1 overflow-hidden rounded-full bg-white/10">
				<div
					class="h-full rounded-full transition-[width] duration-75"
					style:width="{Math.round(activeParamOverlay.norm * 100)}%"
					style:background-color={accent}
					style:box-shadow="0 0 10px {accent}"
				></div>
			</div>
			<span class="font-mono text-xs font-bold tabular-nums text-white">
				{activeParamOverlay.valueText}
			</span>
		</div>
	{/if}
</div>
