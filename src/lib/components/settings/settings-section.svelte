<script lang="ts">
	import type { Snippet } from 'svelte';

	interface Props {
		/** Names a set of controls within its group. */
		title: string;
		children: Snippet;
		/** Shown in place of the controls while none of them has any effect. */
		instead?: string;
	}

	let { title, children, instead }: Props = $props();
</script>

<!-- A set of controls that belong together within a group (settings-group.svelte) -->
<section class="pt-3 pb-1">
	<h3 class="text-xs font-semibold tracking-wider text-foreground/55 uppercase">{title}</h3>
	{#if instead}
		<p class="mt-2 text-xs opacity-75">{instead}</p>
	{:else}
		{@render children()}
	{/if}
</section>
