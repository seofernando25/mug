<script lang="ts">
	interface Props {
		musicVol: number;
		guitarVol: number;
		masterVol: number;
		musicMuted: boolean;
		guitarMuted: boolean;
		masterMuted: boolean;
		autoNormalize: boolean;
		normDb: number;
		onMusicVol: (v: number) => void;
		onGuitarVol: (v: number) => void;
		onMasterVol: (v: number) => void;
		onToggleMusicMute: () => void;
		onToggleGuitarMute: () => void;
		onToggleMasterMute: () => void;
		onToggleAutoNorm: () => void;
		onClose: () => void;
	}

	let {
		musicVol,
		guitarVol,
		masterVol,
		musicMuted,
		guitarMuted,
		masterMuted,
		autoNormalize,
		normDb,
		onMusicVol,
		onGuitarVol,
		onMasterVol,
		onToggleMusicMute,
		onToggleGuitarMute,
		onToggleMasterMute,
		onToggleAutoNorm,
		onClose
	}: Props = $props();

	const TICKS = ['+10', '5', '0', '5', '10', '20', '∞'];

	function handleFaderDrag(
		e: PointerEvent,
		maxVal: number,
		onChange: (val: number) => void
	) {
		const track = e.currentTarget as HTMLElement;
		track.setPointerCapture(e.pointerId);

		const updateFromY = (clientY: number) => {
			const rect = track.getBoundingClientRect();
			const frac = 1 - Math.max(0, Math.min(1, (clientY - rect.top) / Math.max(1, rect.height)));
			onChange(Number((frac * maxVal).toFixed(2)));
		};

		updateFromY(e.clientY);

		const onMove = (ev: PointerEvent) => updateFromY(ev.clientY);
		const onUp = () => {
			window.removeEventListener('pointermove', onMove);
			window.removeEventListener('pointerup', onUp);
			window.removeEventListener('pointercancel', onUp);
		};
		window.addEventListener('pointermove', onMove);
		window.addEventListener('pointerup', onUp);
		window.addEventListener('pointercancel', onUp);
	}

	const channels = $derived([
		{
			id: 'music',
			label: 'MUSIC',
			sub: 'BACKING',
			val: musicVol,
			max: 1.0,
			muted: musicMuted,
			capStyle: 'bone',
			stripe: '#171920',
			onChange: onMusicVol,
			onToggleMute: onToggleMusicMute
		},
		{
			id: 'guitar',
			label: 'GUITAR',
			sub: 'LIVE RIG',
			val: guitarVol,
			max: 1.5,
			muted: guitarMuted,
			capStyle: 'bone',
			stripe: '#171920',
			onChange: onGuitarVol,
			onToggleMute: onToggleGuitarMute
		},
		{
			id: 'master',
			label: 'MASTER',
			sub: 'ST OUT',
			val: masterVol,
			max: 1.0,
			muted: masterMuted,
			capStyle: 'orange',
			stripe: '#10243d',
			onChange: onMasterVol,
			onToggleMute: onToggleMasterMute
		}
	]);
</script>

<!-- Skeuomorphic Hardware Console Mixer (Yamaha / Teenage Engineering Vertical Faders) -->
<div
	class="mixer-console fixed right-5 top-20 z-40 w-[308px] select-none overflow-hidden rounded-2xl p-4 text-white"
>
	<!-- Header -->
	<div class="mb-3 flex items-center justify-between border-b border-white/10 pb-2.5">
		<div>
			<div class="font-mono text-[10px] font-extrabold tracking-[0.2em] text-white/90">
				MUG // MIX-03
			</div>
			<div class="font-mono text-[9px] tracking-[0.12em] text-zinc-400">
				ANALOG STAGE CONSOLE
			</div>
		</div>
		<button
			type="button"
			onclick={onClose}
			class="rounded bg-white/8 px-2 py-1 font-mono text-[10px] font-bold text-zinc-300 hover:bg-white/15 hover:text-white"
		>
			[M] ×
		</button>
	</div>

	<!-- Audiophile ReplayGain Static Loudness Normalization Toggle -->
	<div
		class="mb-3 flex items-center justify-between rounded-lg border border-white/8 bg-[#0b0d12] px-3 py-2"
	>
		<div>
			<div class="font-mono text-[10px] font-bold tracking-[0.12em] text-zinc-200">
				AUTO LOUDNESS
			</div>
			<div class="font-mono text-[9px] text-zinc-500">
				{autoNormalize
					? `REPLAYGAIN ${normDb >= 0 ? '+' : ''}${normDb.toFixed(1)} dB (0% COMP)`
					: 'RAW TRACK GAIN'}
			</div>
		</div>
		<button
			type="button"
			onclick={onToggleAutoNorm}
			class="flex items-center gap-1.5 rounded-md px-2.5 py-1 font-mono text-[9px] font-extrabold tracking-wider transition {autoNormalize
				? 'bg-[#00f0a0]/20 text-[#00f0a0] ring-1 ring-[#00f0a0]/60 shadow-[0_0_12px_rgba(0,240,160,0.25)]'
				: 'bg-zinc-800 text-zinc-400'}"
		>
			<span
				class="h-1.5 w-1.5 rounded-full"
				style:background-color={autoNormalize ? '#00f0a0' : '#52525b'}
			></span>
			{autoNormalize ? 'ON' : 'OFF'}
		</button>
	</div>

	<!-- 3 Vertical Hardware Fader Strips -->
	<div class="grid grid-cols-3 gap-2">
		{#each channels as ch}
			{@const pct = Math.max(0, Math.min(100, (ch.val / ch.max) * 100))}
			{@const isHot = !ch.muted && pct > 86}
			<div
				class="flex flex-col items-center rounded-xl border border-white/[0.08] px-2 py-3 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]"
				style:background-color={ch.stripe}
			>
				<!-- Illuminated Mechanical ON/MUTE Button (Yamaha amber glow) -->
				<button
					type="button"
					onclick={ch.onToggleMute}
					class="mb-2.5 flex h-7 w-11 items-center justify-center rounded-[5px] font-mono text-[10px] font-extrabold tracking-wider transition-all active:translate-y-[1px] {!ch.muted
						? 'bg-gradient-to-b from-amber-300 to-amber-500 text-zinc-950 shadow-[0_2px_0_#92400e,0_0_14px_rgba(251,191,36,0.65)]'
						: 'bg-gradient-to-b from-zinc-600 to-zinc-800 text-zinc-300 shadow-[0_2px_0_#09090b]'}"
				>
					ON
				</button>

				<!-- Peak LED -->
				<div class="mb-2 flex items-center gap-1">
					<span class="font-mono text-[7px] font-bold tracking-widest text-zinc-500">PEAK</span>
					<span
						class="h-2 w-2 rounded-full border border-black/60"
						style:background-color={isHot ? '#ef4444' : '#3a1414'}
						style:box-shadow={isHot ? '0 0 8px #ef4444' : 'inset 0 1px 2px rgba(0,0,0,0.9)'}
					></span>
				</div>

				<!-- Vertical Fader Track + Scale Ticks + Sculpted Ribbed Cap -->
				<div class="relative flex h-36 w-full items-center justify-center">
					<!-- Left dB scale ticks -->
					<div
						class="pointer-events-none absolute left-0.5 inset-y-2 flex flex-col justify-between font-mono text-[7px] text-zinc-500"
					>
						{#each TICKS as tick}
							<span>{tick}</span>
						{/each}
					</div>

					<!-- Recessed dark mechanical fader slot -->
					<!-- svelte-ignore a11y_no_static_element_interactions -->
					<div
						onpointerdown={(e) => handleFaderDrag(e, ch.max, ch.onChange)}
						class="relative ml-3 flex h-full w-10 cursor-ns-resize items-center justify-center touch-none"
					>
						<!-- Slot groove -->
						<div
							class="h-[88%] w-[5px] rounded-full bg-[#050608] shadow-[inset_0_2px_6px_rgba(0,0,0,1),1px_0_0_rgba(255,255,255,0.08)]"
						></div>

						<!-- Sculpted Hardware Fader Cap -->
						<div
							class="pointer-events-none absolute left-1/2 flex h-9 w-7 -translate-x-1/2 translate-y-1/2 flex-col items-center justify-center gap-[3px] rounded-[4px] border transition-transform {ch.capStyle ===
							'orange'
								? 'border-orange-300/40 bg-gradient-to-b from-[#ff6a1a] via-[#d94400] to-[#992e00] shadow-[0_6px_12px_rgba(0,0,0,0.85),inset_0_1px_0_rgba(255,255,255,0.45)]'
								: 'border-white/50 bg-gradient-to-b from-[#f3f1eb] via-[#d5d2c9] to-[#a7a49b] shadow-[0_6px_12px_rgba(0,0,0,0.85),inset_0_1px_0_rgba(255,255,255,0.9)]'}"
							style:bottom="{8 + pct * 0.84}%"
						>
							<span class="h-[1px] w-4 bg-black/25"></span>
							<span class="h-[2px] w-5 bg-zinc-900"></span>
							<span class="h-[1px] w-4 bg-black/25"></span>
						</div>
					</div>
				</div>

				<!-- Channel Label & Percentage -->
				<div class="mt-2 text-center">
					<div class="font-mono text-[10px] font-extrabold tracking-[0.14em] text-white">
						{ch.label}
					</div>
					<div class="font-mono text-[9px] tabular-nums text-zinc-400">
						{ch.muted ? 'MUTE' : `${Math.round((ch.val / ch.max) * 100)}%`}
					</div>
				</div>
			</div>
		{/each}
	</div>
</div>

<style>
	.mixer-console {
		background: linear-gradient(180deg, #222630 0%, #151820 100%);
		border: 1px solid rgba(255, 255, 255, 0.14);
		box-shadow:
			inset 0 1px 0 rgba(255, 255, 255, 0.14),
			0 24px 64px rgba(0, 0, 0, 0.88);
	}
</style>
