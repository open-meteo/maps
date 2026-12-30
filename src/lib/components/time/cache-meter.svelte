<script lang="ts">
	import { onDestroy, onMount } from 'svelte';

	import { persisted } from 'svelte-persisted-store';

	import { cacheMaxBytesMb, getBlockCacheStats } from '#lib/stores/om-protocol-settings.js';
	import { apiQuota, liveQuota, quotaWindowLabel } from '#lib/stores/request-counter.js';

	import * as Popover from '#lib/components/ui/popover/index.js';

	import { getGpuMemoryUsage } from '#lib/layers.js';

	let vram = $state({ bytes: 0, budgetBytes: 1 });
	// The size of the data cache as it was last looked up, kept over a reload:
	// looking it up is too costly to do unasked (see `poll`)
	const cachedBytes = persisted('data-cache-bytes', 0);
	const cacheBudget = $derived($cacheMaxBytesMb * 1024 * 1024);
	let open = $state(false);
	// The quota the data API last reported, while its window lasts
	let now = $state(Date.now());
	const quota = $derived(liveQuota($apiQuota, now));
	const calls = $derived(quota ? Math.ceil(quota.limit - quota.remaining) : 0);

	const mb = (bytes: number) => (bytes / (1024 * 1024)).toFixed(0);
	const pct = (part: number, whole: number) => Math.min(100, (100 * part) / Math.max(1, whole));

	// One entry per bar, top to bottom
	const meters = $derived([
		{
			label: 'GPU memory',
			value: `${mb(vram.bytes)} / ${mb(vram.budgetBytes)} MB`,
			fill: pct(vram.bytes, vram.budgetBytes),
			color: 'bg-blue-500/80'
		},
		{
			label: 'Data cache',
			value: `${mb($cachedBytes)} / ${mb(cacheBudget)} MB`,
			fill: pct($cachedBytes, cacheBudget),
			color: 'bg-amber-500/80'
		},
		{
			label: `API calls ${quotaWindowLabel(quota?.windowSeconds)}`.trim(),
			value: quota
				? `${calls.toLocaleString()} / ${quota.limit.toLocaleString()}`
				: 'none recently',
			fill: quota ? pct(calls, quota.limit) : 0,
			color: quota && quota.remaining < 1 ? 'bg-red-500/80' : 'bg-emerald-500/80'
		}
	]);

	let timer: ReturnType<typeof setInterval> | undefined;
	// The block cache can only tell its size by listing every cached block. On
	// a full cache that takes seconds in Firefox, where every read of cached
	// data waits for the listing to end: an animation stalled whenever it ran.
	// So it is asked for while the figures are on show only, on opening and
	// every 15th poll after, never overlapping; the VRAM figure is cheap and
	// follows every poll.
	const SCAN_EVERY = 15;
	let polls = 0;
	let scanning = false;
	const poll = async () => {
		now = Date.now();
		vram = getGpuMemoryUsage();
		if (!open || scanning || polls++ % SCAN_EVERY !== 0) return;
		scanning = true;
		try {
			const stats = await getBlockCacheStats();
			if (stats) $cachedBytes = stats.persistentBytes;
		} finally {
			scanning = false;
		}
	};
	onMount(() => {
		poll();
		timer = setInterval(poll, 2000);
	});
	onDestroy(() => clearInterval(timer));
</script>

<!-- Fill of the GPU texture cache (top), the data block cache (middle) and the
     API quota window with the fewest calls left (bottom). The bars carry no
     text: a tap names them. -->
<Popover.Root
	bind:open
	onOpenChange={(opened) => {
		if (!opened) return;
		polls = 0;
		poll();
	}}
>
	<Popover.Trigger
		class="flex h-6 w-10 cursor-pointer flex-col justify-center gap-0.75 rounded-md px-0.5 hover:bg-foreground/10 md:h-5.5"
		aria-label="Memory and request usage"
		title="Memory and request usage"
	>
		{#each meters as meter (meter.label)}
			<div class="h-1 overflow-hidden rounded-full bg-foreground/15">
				<div class="h-full {meter.color}" style="width: {meter.fill}%"></div>
			</div>
		{/each}
	</Popover.Trigger>
	<Popover.Content
		class="w-auto rounded-xl border-foreground/10 bg-glass/85 p-3 text-xs backdrop-blur-md"
		side="top"
		align="end"
		sideOffset={10}
		collisionPadding={8}
	>
		<div class="grid grid-cols-[auto_1fr_auto] items-center gap-x-2 gap-y-1.5">
			{#each meters as meter (meter.label)}
				<div class="size-2 rounded-full {meter.color}"></div>
				<div>{meter.label}</div>
				<div class="text-right text-foreground/70 tabular-nums">{meter.value}</div>
			{/each}
		</div>
		<div class="mt-2 max-w-56 text-[11px] text-foreground/55">
			The timeline marks time steps in GPU memory blue and those in the data cache orange, half
			orange where the cache only has part of the view.
		</div>
	</Popover.Content>
</Popover.Root>
