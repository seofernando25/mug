<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import GameSession from '$lib/components/game/GameSession.svelte';
	import { GUITAR_TUNINGS, midiToNoteName } from '@mug/engine';

	const { data } = $props();

	const RIG_STORAGE_KEY = 'mug_last_confirmed_guitar_rig_v1';

	interface ConfirmedRig {
		tuningKey: string;
		capo: number;
	}

	const isGuitarChart = $derived((data.chartData?.mode ?? 'vsrg') === 'guitar');

	// Extract required tuning (fallback to E Standard) and Capo fret (from difficultyName "(Capo N)")
	const requiredTuning = $derived<number[]>(
		Array.isArray(data.chartData?.tuning) && data.chartData.tuning.length > 0
			? data.chartData.tuning
			: [40, 45, 50, 55, 59, 64]
	);
	const requiredTuningKey = $derived(requiredTuning.join(','));
	const requiredCapo = $derived.by(() => {
		const m = String(data.chartData?.difficultyName ?? '').match(/capo\s*(\d+)/i);
		return m ? Number.parseInt(m[1], 10) : 0;
	});

	function describeTuning(midis: number[]): string {
		if (midis.length === 4 && midis[0] === 28) return '4-String Bass (E Standard)';
		const match = GUITAR_TUNINGS.find(
			(t) => t.midis.length === midis.length && t.midis.every((m, i) => m === midis[i])
		);
		if (match) return match.name;
		return midis.map((m) => midiToNoteName(m).replace(/\d+$/, '')).join(' ');
	}

	const requiredTuningLabel = $derived(describeTuning(requiredTuning));
	const requiredStringLabels = $derived(
		requiredTuning.map((m, idx) =>
			idx === requiredTuning.length - 1 && m >= 64
				? 'e'
				: midiToNoteName(m).replace(/\d+$/, '')
		)
	);

	let lastRig = $state<ConfirmedRig | null>(null);
	let rigConfirmed = $state(false);
	let checkedStorage = $state(false);

	const tuningChanged = $derived(
		lastRig !== null && lastRig.tuningKey !== requiredTuningKey
	);
	const capoChanged = $derived(
		lastRig !== null ? lastRig.capo !== requiredCapo : requiredCapo > 0
	);

	// Smart Rocksmith Pre-Song Rig Gate:
	// - Skip immediately if the player already confirmed this exact tuning & capo on their previous song!
	// - Prompt only when tuning changed, capo is required/changed, or it's a 4-string bass vs 6-string switch.
	const needsRigCheck = $derived(
		checkedStorage &&
			isGuitarChart &&
			!rigConfirmed &&
			(tuningChanged || capoChanged || lastRig === null)
	);

	onMount(() => {
		if (!isGuitarChart) {
			rigConfirmed = true;
			checkedStorage = true;
			return;
		}
		try {
			const raw = localStorage.getItem(RIG_STORAGE_KEY);
			if (raw) {
				lastRig = JSON.parse(raw) as ConfirmedRig;
				if (lastRig.tuningKey === requiredTuningKey && lastRig.capo === requiredCapo) {
					rigConfirmed = true;
				}
			}
		} catch {
			// Ignore storage errors
		}
		checkedStorage = true;
	});

	function confirmRigAndPlay() {
		try {
			const next: ConfirmedRig = { tuningKey: requiredTuningKey, capo: requiredCapo };
			localStorage.setItem(RIG_STORAGE_KEY, JSON.stringify(next));
			lastRig = next;
		} catch {
			// Ignore
		}
		rigConfirmed = true;
	}
</script>

<svelte:head>
	<title>Playing: {data.songData.title}</title>
</svelte:head>

{#if needsRigCheck}
	<!-- Rocksmith-Style Smart Pre-Song Tuning & Capo Rig Check Gate -->
	<div
		class="fixed inset-0 z-50 flex items-center justify-center bg-[#07090e] p-6 text-white select-none"
		style="background: radial-gradient(ellipse at 50% 25%, rgba(255,85,0,0.14) 0%, #090b10 62%, #050608 100%);"
	>
		<div
			class="w-full max-w-xl rounded-2xl border border-white/12 bg-gradient-to-b from-[#1a1d24] to-[#111318] p-7 shadow-[0_28px_80px_rgba(0,0,0,0.88),inset_0_1px_0_rgba(255,255,255,0.12)]"
		>
			<div class="flex items-center justify-between border-b border-white/10 pb-4">
				<div>
					<div class="font-mono text-[10px] font-bold uppercase tracking-[0.2em] text-[#ff5500]">
						PRE-SONG RIG CHECK
					</div>
					<h1 class="mt-1 text-3xl font-black tracking-tight text-white">
						{data.songData.title}
					</h1>
					<p class="text-sm text-zinc-400">
						{data.songData.artist} · {data.chartData.difficultyName}
					</p>
				</div>
				<span
					class="rounded-lg border border-white/10 bg-[#08090c] px-3 py-1.5 font-mono text-xs font-bold text-zinc-300"
				>
					{requiredTuning.length}-STRING
				</span>
			</div>

			<!-- Tuning Requirement -->
			<div class="mt-5 rounded-xl border border-white/10 bg-[#0b0d12] p-4">
				<div class="flex items-center justify-between">
					<span class="font-mono text-[10px] font-bold uppercase tracking-[0.16em] text-zinc-400">
						REQUIRED TUNING
					</span>
					{#if tuningChanged}
						<span
							class="rounded bg-amber-500/20 px-2 py-0.5 font-mono text-[10px] font-extrabold text-amber-300"
						>
							TUNING CHANGED
						</span>
					{:else}
						<span
							class="rounded bg-[#00f0a0]/15 px-2 py-0.5 font-mono text-[10px] font-extrabold text-[#00f0a0]"
						>
							MATCHES RIG
						</span>
					{/if}
				</div>

				<div class="mt-1.5 text-xl font-black text-white">{requiredTuningLabel}</div>

				<div class="mt-3 flex flex-wrap gap-2">
					{#each requiredStringLabels as note, i}
						<div
							class="flex h-10 w-10 items-center justify-center rounded-lg border border-white/12 bg-[#161922] font-mono text-sm font-extrabold text-white shadow-[0_2px_0_#050608]"
						>
							{note}
						</div>
					{/each}
				</div>
			</div>

			<!-- Capo Callout (Highlighted when Capo > 0 or when removing previous Capo) -->
			{#if requiredCapo > 0}
				<div
					class="mt-4 flex items-center justify-between rounded-xl border border-[#ff5500]/55 bg-[#ff5500]/12 px-4 py-3.5 shadow-[0_0_24px_rgba(255,85,0,0.18)]"
				>
					<div>
						<div class="font-mono text-[10px] font-extrabold uppercase tracking-[0.18em] text-[#ff8547]">
							CAPO REQUIRED
						</div>
						<div class="mt-0.5 text-lg font-black text-white">
							Clamp Capo on Fret {requiredCapo}
						</div>
					</div>
					<div
						class="flex h-12 w-12 items-center justify-center rounded-xl bg-[#ff5500] font-mono text-xl font-black text-zinc-950 shadow-[0_3px_0_#992e00]"
					>
						{requiredCapo}
					</div>
				</div>
			{:else if lastRig && lastRig.capo > 0}
				<div
					class="mt-4 flex items-center justify-between rounded-xl border border-amber-400/45 bg-amber-500/10 px-4 py-3"
				>
					<div>
						<div class="font-mono text-[10px] font-extrabold uppercase tracking-[0.18em] text-amber-300">
							REMOVE CAPO
						</div>
						<div class="mt-0.5 text-sm font-bold text-white">
							Take off your Fret {lastRig.capo} capo from the previous song.
						</div>
					</div>
				</div>
			{/if}

			<!-- Mechanical Action Buttons -->
			<div class="mt-6 flex flex-wrap items-center justify-between gap-3">
				<button
					type="button"
					onclick={() => goto('/solo')}
					class="rounded-lg border border-white/12 bg-zinc-900 px-4 py-2.5 font-mono text-xs font-bold uppercase tracking-wider text-zinc-300 hover:bg-zinc-800 hover:text-white"
				>
					← Back
				</button>

				<div class="flex items-center gap-3">
					<button
						type="button"
						onclick={() => goto('/studio?tab=tuner')}
						class="rounded-lg border border-white/15 bg-[#1c202a] px-4 py-2.5 font-mono text-xs font-extrabold uppercase tracking-wider text-zinc-200 shadow-[0_3px_0_#07080b] hover:text-white active:translate-y-[1px]"
					>
						Open Tuner
					</button>
					<button
						type="button"
						onclick={confirmRigAndPlay}
						class="rounded-lg bg-[#00f0a0] px-6 py-2.5 font-mono text-xs font-extrabold uppercase tracking-[0.14em] text-zinc-950 shadow-[0_3px_0_#008a5c,0_0_20px_rgba(0,240,160,0.3)] hover:brightness-105 active:translate-y-[2px]"
					>
						I'm Ready — Play
					</button>
				</div>
			</div>
		</div>
	</div>
{:else if checkedStorage}
	<GameSession
		songData={data.songData}
		chartData={data.chartData}
		callbacks={{
			onScoreUpdate: (score: number, combo: number, maxCombo: number) => {},
			onMatchFinished: (finalScore: number, maxCombo: number) => {},
			onRetry: () => {},
			onExit: () => {
				goto('/solo');
			}
		}}
	/>
{/if}
