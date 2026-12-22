<script lang="ts">
	import { page } from '$app/stores';
	import { goto } from '$app/navigation';
	import TunerWorkspace from '$lib/components/studio/TunerWorkspace.svelte';
	import ToneDesignerWorkspace from '$lib/components/studio/ToneDesignerWorkspace.svelte';
	import SessionWorkspace from '$lib/components/studio/SessionWorkspace.svelte';

	const TABS = [
		{ id: 'tuner', label: 'Tuner' },
		{ id: 'tone', label: 'Tone' },
		{ id: 'session', label: 'Session' }
	] as const;
	type TabId = (typeof TABS)[number]['id'];

	const requested = $derived($page.url.searchParams.get('tab'));
	const activeTab = $derived<TabId>(
		TABS.some((t) => t.id === requested) ? (requested as TabId) : 'tuner'
	);

	function selectTab(id: TabId) {
		if (id === activeTab) return;
		goto(`/studio?tab=${id}`, { replaceState: true, keepFocus: true, noScroll: true });
	}

</script>

<svelte:head>
	<title>Guitar Studio - MUG</title>
	<link rel="preconnect" href="https://fonts.googleapis.com" />
	<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin="anonymous" />
	<link
		rel="stylesheet"
		href="https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@600;700;800&family=Inter:wght@500;600;700;800&family=JetBrains+Mono:wght@500;600;700&display=swap"
	/>
</svelte:head>

<div
	class="fixed inset-0 overflow-hidden bg-[#0a0b0e] text-white select-none"
	style="font-family: 'Inter', system-ui, sans-serif;"
>
	{#if activeTab === 'tuner'}
		<TunerWorkspace />
	{:else if activeTab === 'session'}
		<SessionWorkspace />
	{:else}
		<div
			class="absolute inset-0 overflow-y-auto px-5 pb-12 pt-20 sm:px-8"
			style="background: radial-gradient(circle at 50% 0%, #171920 0%, #0b0c10 58%, #07080a 100%);"
		>
			<div class="mx-auto max-w-[1340px]">
				<ToneDesignerWorkspace />
			</div>
		</div>
	{/if}

	<!-- HUD: minimal, sits over the stage -->
	<header class="pointer-events-none absolute inset-x-0 top-0 z-50 flex items-center justify-between px-6 py-4">
		<a
			href="/home"
			class="pointer-events-auto rounded-full bg-black/40 px-4 py-2 text-xs font-black uppercase tracking-[0.2em] text-white/80 backdrop-blur hover:text-white"
		>
			‹ Back
		</a>

		<nav
			class="pointer-events-auto flex gap-1 rounded-full bg-black/40 p-1 backdrop-blur"
			aria-label="Guitar Studio"
		>
			{#each TABS as tab}
				<button
					type="button"
					onclick={() => selectTab(tab.id)}
					aria-current={activeTab === tab.id ? 'page' : undefined}
					class="rounded-full px-5 py-2 text-xs font-black uppercase tracking-[0.2em] transition {activeTab ===
					tab.id
						? 'bg-white text-zinc-900'
						: 'text-white/60 hover:text-white'}"
				>
					{tab.label}
				</button>
			{/each}
		</nav>

		<div class="w-24"></div>
	</header>
</div>
