<script lang="ts">
	import { slide } from 'svelte/transition';

	import ChevronDownIcon from '@lucide/svelte/icons/chevron-down';

	import { collapsedSettings } from '#lib/stores/preferences.js';

	import type { Snippet } from 'svelte';

	interface Props {
		title: string;
		children: Snippet;
		/** Closed until the visitor opens it: for what is seldom needed. */
		startCollapsed?: boolean;
	}

	let { title, children, startCollapsed = false }: Props = $props();

	// What the visitor did to a group is remembered, either way
	const key = $derived(`group:${title}`);
	const open = $derived(!($collapsedSettings[key] ?? startCollapsed));

	const toggle = () => {
		collapsedSettings.update((state) => ({ ...state, [key]: open }));
	};
</script>

<!-- One of the few headings of the pane: the settings under it belong to one
     part of the app, and fold away together -->
<section class="border-t border-foreground/10 pt-3 first:border-t-0">
	<button
		type="button"
		class="flex w-full cursor-pointer items-center justify-between gap-2 text-left duration-150 hover:text-primary"
		aria-expanded={open}
		onclick={toggle}
	>
		<h2 class="text-lg font-bold">{title}</h2>
		<ChevronDownIcon class="size-4 shrink-0 opacity-60 duration-200 {open ? '' : '-rotate-90'}" />
	</button>
	{#if open}
		<div class="flex flex-col gap-1 pt-1 pb-4" transition:slide={{ duration: 150 }}>
			{@render children()}
		</div>
	{/if}
</section>
