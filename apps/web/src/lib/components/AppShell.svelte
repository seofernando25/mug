<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/stores';
	import { authClient } from '$lib/auth-client';
	import BottomBar from '$lib/components/BottomBar.svelte';

	const { children } = $props();

	const sessionData = authClient.useSession();
	const currentUser = $derived($sessionData.data?.user);

	const navItems = [
		{ label: 'Home', href: '/home', activeClass: 'text-white' },
		{ label: 'Solo', href: '/solo', activeClass: 'text-purple-300' },
		{ label: 'Multiplayer', href: '/multiplayer', activeClass: 'text-cyan-300' },
		{ label: 'Guitar Studio', href: '/studio', activeClass: 'text-amber-300' },
		{ label: 'Editor', href: '/level-creator', activeClass: 'text-yellow-300' },
		{ label: 'Config', href: '/config', activeClass: 'text-gray-200' },
		{ label: 'About', href: '/about', activeClass: 'text-cyan-200' }
	];

	function isActive(href: string): boolean {
		const path = $page.url.pathname;
		return path === href || path.startsWith(`${href}/`);
	}
</script>

<div class="flex flex-col h-full min-h-screen relative bg-gray-900 text-gray-100">
	<!-- Main Content -->
	<main class="flex-1 container mx-auto p-8 pb-32">
		{@render children()}
	</main>

	<!-- Unified Bottom Bar -->
	<BottomBar>
		<!-- Left: Navigation -->
		<nav class="flex min-w-0 items-center gap-5" aria-label="Main">
			<a
				href="/home"
				class="shrink-0 text-2xl font-black italic tracking-tighter text-transparent bg-clip-text bg-gradient-to-br from-purple-400 to-cyan-400 hover:scale-105 transition-transform"
			>
				MUG
			</a>
			<div class="flex min-w-0 items-center gap-4 overflow-x-auto">
				{#each navItems as item}
					<a
						href={item.href}
						aria-current={isActive(item.href) ? 'page' : undefined}
						class="shrink-0 font-bold uppercase tracking-widest text-xs transition {isActive(
							item.href
						)
							? item.activeClass
							: 'text-gray-400 hover:text-white'}"
					>
						{item.label}
					</a>
				{/each}
			</div>
		</nav>

		<!-- Right: Controls -->
		<div class="flex items-center gap-6">
			{#if currentUser}
				<div class="flex items-center gap-3">
					<div class="text-right hidden md:block">
						<div class="text-xs text-gray-400 uppercase tracking-wider">Logged in as</div>
						<div class="text-sm font-bold text-white">
							{currentUser.name || currentUser.username}
						</div>
					</div>
					<button
						onclick={async () => {
							await authClient.signOut();
							goto('/');
						}}
						class="px-4 py-2 rounded bg-red-900/30 text-red-400 border border-red-900/50 hover:bg-red-900/50 hover:text-red-200 text-xs font-bold uppercase tracking-widest transition"
					>
						Logout
					</button>
				</div>
			{:else}
				<div class="flex items-center gap-4 text-sm font-bold tracking-widest uppercase">
					<a href="/login" class="text-purple-400 hover:text-purple-300">Login</a>
					<a href="/register" class="text-cyan-400 hover:text-cyan-300">Register</a>
				</div>
			{/if}
		</div>
	</BottomBar>
</div>
