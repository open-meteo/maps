<script lang="ts">
	import * as Kbd from '#lib/components/ui/kbd/index.js';
	import { Label } from '#lib/components/ui/label/index.js';

	import type { Snippet } from 'svelte';

	interface Props {
		label: string;
		/** Id of the control, which the label then is a click target for. */
		for?: string;
		/** The key that does the same from the keyboard. */
		key?: string;
		/** Greyed out: the setting has no effect right now. */
		disabled?: boolean;
		/** The control. */
		children: Snippet;
	}

	let { label, for: target, key, disabled = false, children }: Props = $props();
</script>

<!-- A setting on one line: what it is on the left, its control on the right -->
<div class="flex min-h-9 items-center justify-between gap-3">
	<Label for={target} class="cursor-pointer {disabled ? 'opacity-50' : ''}">{label}</Label>
	<div class="flex shrink-0 items-center gap-2.5">
		<!-- A touch screen has no key to press -->
		{#if key}<Kbd.Root class="pointer-coarse:hidden">{key}</Kbd.Root>{/if}
		{@render children()}
	</div>
</div>
