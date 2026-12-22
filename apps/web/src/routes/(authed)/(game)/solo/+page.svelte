<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { fade } from 'svelte/transition';
	import { orpcClient } from '$lib/rpc/client';
	import SongWheel, { type SongWheelItem } from '$lib/components/song-select/SongWheel.svelte';
	import SongDetailPanel from './SongDetailPanel.svelte';
	import BottomBar from '$lib/components/BottomBar.svelte';
	import type { SongListItem } from './types';
	import { masterVolume, musicVolume } from '$lib/stores/settingsStore';
	import { Preferences } from '@mug/common';
	import { getAllTonePresets } from '$lib/stores/tonePresets';
	import { updateGuitarPrefs } from '$lib/stores/guitarRig';

	let allSongs = $state<SongListItem[]>([]);
	let currentError = $state<string | null>(null);
	let isLoadingSongs = $state(true);
	let isImporting = $state(false);
	let importMessage = $state<string | null>(null);

	let searchTerm = $state('');
	let selectedSongId = $state<string | null>(null);
	let selectedDifficulty = $state<string>('');
	let audioElement = $state<HTMLAudioElement | undefined>();

	// Guitar Rig bar: tone preset and live monitoring, saved to Preferences.prefs.guitar.
	let rigPresetId = $state('');
	let rigMonitorEnabled = $state(false);
	const rigPresets = getAllTonePresets();

	function setRigPreset(id: string) {
		rigPresetId = id;
		updateGuitarPrefs({ activeTonePresetId: id });
	}

	function toggleRigMonitor() {
		rigMonitorEnabled = !rigMonitorEnabled;
		updateGuitarPrefs({ monitorEnabled: rigMonitorEnabled });
	}

	const selectedSong = $derived(allSongs.find((song) => song.id === selectedSongId));

	// Convert to SongWheelItem format
	const wheelSongs = $derived<SongWheelItem[]>(
		allSongs.map((song) => ({
			id: song.id,
			title: song.title,
			artist: song.artist,
			imageUrl: song.imageUrl,
			difficulties: song.difficulties,
			audioUrl: song.audioUrl,
			previewStartTime: song.previewStartTime
		}))
	);

	// Handle Song Preview
	$effect(() => {
		if (selectedSong && audioElement) {
			// Stop previous
			audioElement.pause();

			const url = selectedSong.audioUrl;

			if (url) {
				audioElement.src = url;
				// Convert ms to seconds
				const startMs = selectedSong.previewStartTime ?? 0;
				audioElement.currentTime = startMs > 0 ? startMs / 1000 : 0;
				audioElement.volume = 0; // Start silent for fade in

				const targetVolume = $masterVolume * $musicVolume * 0.3; // 0.3 is base preview volume factor

				const playPromise = audioElement.play();
				if (playPromise !== undefined) {
					playPromise
						.then(() => {
							// Fade in volume
							let vol = 0;
							const fadeInterval = setInterval(() => {
								if (!audioElement || audioElement.paused) {
									clearInterval(fadeInterval);
									return;
								}
								vol += targetVolume;
								if (vol >= targetVolume) {
									audioElement.volume = targetVolume;
									clearInterval(fadeInterval);
								} else {
									audioElement.volume = vol;
								}
							}, 50);
						})
						.catch((e) => console.warn('Preview auto-play blocked/failed:', e));
				}
			}
		} else if (audioElement) {
			audioElement.pause();
		}
	});

	onMount(async () => {
		Preferences.load();
		rigPresetId = Preferences.prefs.guitar.activeTonePresetId;
		rigMonitorEnabled = Preferences.prefs.guitar.monitorEnabled;

		isLoadingSongs = true;
		try {
			const response = await orpcClient.song.list({});
			allSongs = response.items;
			// Auto-select first song
			if (allSongs.length > 0 && !selectedSongId) {
				selectedSongId = allSongs[0].id;
				if (allSongs[0].difficulties?.length > 0) {
					selectedDifficulty = allSongs[0].difficulties[0];
				}
			}
		} catch (error) {
			console.error('Error fetching songs:', error);
			currentError = 'Failed to fetch songs';
		}
		isLoadingSongs = false;
	});

	function handleSongSelect(song: SongWheelItem) {
		selectedSongId = song.id;
		if (song.difficulties && song.difficulties.length > 0) {
			// If the previously selected difficulty exists in the new song, keep it.
			// Otherwise, default to the first available difficulty.
			if (!song.difficulties.includes(selectedDifficulty)) {
				selectedDifficulty = song.difficulties[0];
			}
		} else {
			selectedDifficulty = '';
		}
	}

	function handleSongConfirm(song: SongWheelItem) {
		const diff = selectedDifficulty || song.difficulties?.[0] || 'Normal';
		goto(`/solo/play/${song.id}?difficulty=${encodeURIComponent(diff)}`);
	}

	function handleSearchChange(term: string) {
		searchTerm = term;
	}

	async function handleImportZip(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		if (!file) return;
		isImporting = true;
		importMessage = `Importing "${file.name}"...`;
		currentError = null;
		try {
			const res = await orpcClient.song.install({ file });
			const listRes = await orpcClient.song.list({});
			allSongs = listRes.items;
			const newlyAdded = allSongs.find((s) => s.id === res.songId);
			if (newlyAdded) {
				selectedSongId = newlyAdded.id;
				selectedDifficulty = newlyAdded.difficulties?.[0] ?? '';
			}
			importMessage = `Imported "${res.title}"!`;
			setTimeout(() => (importMessage = null), 3500);
		} catch (err) {
			currentError = err instanceof Error ? err.message : 'Failed to import song archive';
			importMessage = null;
		} finally {
			isImporting = false;
			input.value = '';
		}
	}
</script>

<svelte:head>
	<title>Solo - Song Select - MUG</title>
</svelte:head>

<!-- Hidden Audio Element for Preview -->
<audio bind:this={audioElement} loop></audio>

<div class="fixed inset-0 flex overflow-hidden bg-gray-900 text-white font-sans select-none">
	<!-- Dynamic Background -->
	{#key selectedSong?.id}
		<div
			class="absolute inset-0 bg-cover bg-center transition-all duration-700 transform scale-105"
			style="background-image: url({selectedSong?.imageUrl}); filter: blur(24px) brightness(0.3);"
			transition:fade={{ duration: 500 }}
		></div>
		<div class="absolute inset-0 bg-linear-to-r from-gray-900 via-gray-900/80 to-transparent"></div>
	{/key}

	{#if isLoadingSongs}
		<div class="relative z-10 flex-1 flex items-center justify-center">
			<div class="animate-pulse text-2xl font-light tracking-widest text-cyan-400">
				LOADING SONGS...
			</div>
		</div>
	{:else if currentError && allSongs.length === 0}
		<div class="relative z-10 flex-1 flex items-center justify-center">
			<div class="bg-red-900/80 border border-red-500 p-6 rounded-xl text-center backdrop-blur-sm">
				<h2 class="text-xl font-bold mb-2">Error</h2>
				<p class="text-red-200">{currentError}</p>
				<button
					onclick={() => goto('/home')}
					class="mt-4 px-6 py-2 bg-white text-red-900 font-bold rounded hover:bg-gray-200"
				>
					RETURN HOME
				</button>
			</div>
		</div>
	{:else}
		<div class="flex-1 flex w-full h-full relative z-10 pb-24">
			<!-- Left Panel: Song Details -->
			<div class="w-[40%] h-full flex flex-col">
				{#if selectedSong}
					<SongDetailPanel
						song={selectedSong}
						{selectedDifficulty}
						onDifficultySelect={(diff) => (selectedDifficulty = diff)}
					/>
				{:else}
					<div class="flex-1 flex items-center justify-center">
						<p class="text-xl text-gray-500">Select a song to see details</p>
					</div>
				{/if}
			</div>

			<!-- Right Panel: Song Wheel -->
			<div class="w-[60%] h-full flex flex-col">
				<SongWheel
					songs={wheelSongs}
					{selectedSongId}
					onSelect={handleSongSelect}
					onConfirm={handleSongConfirm}
					{searchTerm}
					onSearchChange={handleSearchChange}
					showSearch={true}
				/>
			</div>
		</div>

		<BottomBar>
			<button
				onclick={() => goto('/home')}
				class="px-6 py-3 rounded-lg font-bold text-red-400 hover:bg-red-900/30 hover:text-red-200 transition"
			>
				BACK
			</button>

			<div class="flex items-center gap-3 rounded-lg border border-white/10 bg-white/5 px-3 py-2">
				<span class="text-[10px] font-black uppercase tracking-widest text-amber-400/90">Rig</span>
				<select
					aria-label="Tone preset"
					value={rigPresetId}
					onchange={(e) => setRigPreset((e.currentTarget as HTMLSelectElement).value)}
					class="max-w-44 rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-xs text-white"
				>
					{#each rigPresets as preset}
						<option value={preset.id}>{preset.name}</option>
					{/each}
				</select>
				<a
					href="/studio?tab=tuner"
					class="text-[11px] font-bold uppercase tracking-widest text-emerald-300 hover:text-emerald-200"
				>
					Tune
				</a>
				<button
					type="button"
					onclick={toggleRigMonitor}
					class="rounded border px-2 py-1 text-[11px] font-bold uppercase tracking-widest transition {rigMonitorEnabled
						? 'border-amber-500 bg-amber-500/20 text-amber-300'
						: 'border-zinc-700 text-zinc-400'}"
				>
					Monitor {rigMonitorEnabled ? 'ON' : 'OFF'}
				</button>
				<label
					class="cursor-pointer rounded border border-cyan-500/40 bg-cyan-500/15 px-2.5 py-1 text-[11px] font-bold uppercase tracking-widest text-cyan-200 transition hover:bg-cyan-500/25"
				>
					{isImporting ? 'Importing...' : '+ Import .zip'}
					<input
						type="file"
						accept=".zip,.musicxml,.xml,.mxl,.osz,.mug"
						disabled={isImporting}
						onchange={handleImportZip}
						class="hidden"
					/>
				</label>
			</div>

			{#if importMessage}
				<span class="text-xs font-bold text-emerald-300">{importMessage}</span>
			{/if}

			<button
				onclick={() => {
					if (selectedSong) {
						// Create a SongWheelItem compatible object
						const songItem: SongWheelItem = {
							id: selectedSong.id,
							title: selectedSong.title,
							artist: selectedSong.artist,
							imageUrl: selectedSong.imageUrl,
							difficulties: selectedSong.difficulties
						};
						handleSongConfirm(songItem);
					}
				}}
				class="px-12 py-4 bg-linear-to-r from-pink-600 to-purple-600 rounded-xl font-black text-xl tracking-widest text-white shadow-lg shadow-pink-500/20 hover:scale-105 hover:shadow-pink-500/40 transition active:scale-95 disabled:opacity-50 disabled:grayscale"
				disabled={!selectedSong}
			>
				PLAY
			</button>
		</BottomBar>
	{/if}
</div>
