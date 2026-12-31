<script lang="ts">
	import { toast } from 'svelte-sonner';

	import { metaJson } from '#lib/stores/time.js';
	import { modelRun, time } from '#lib/stores/time.js';
	import { domain as domainStore } from '#lib/stores/variables.js';

	import * as Select from '#lib/components/ui/select/index.js';

	import { chartStepVariables, warmTimestep } from '#lib/layers.js';
	import {
		type PrefetchMode,
		getDateRangeForMode,
		getTimeStepsInRange,
		prefetchData
	} from '#lib/prefetch.js';

	import type { Residency } from '#lib/timeline.js';

	interface Props {
		/** Which steps of the loaded run are cached. */
		residency: Residency;
	}
	let { residency }: Props = $props();

	let isPrefetching = $state(false);
	let prefetchProgress = $state({ current: 0, total: 0 });
	let selectedPrefetchMode: PrefetchMode = $state('today');
	let abortController: AbortController | null = null;

	const prefetchModes = new Map<PrefetchMode, string>([
		['today', 'Today'],
		['next24h', 'Next 24h'],
		['prev24h', 'Prev 24h'],
		['completeModelRun', 'Full run']
	]);

	let prefetchModeLabel: string = $derived(prefetchModes.get(selectedPrefetchMode) ?? 'Today');

	// Every step of the selected stretch is cached for the whole view, for the
	// domain, the variable and the run on the map: nothing is left to fetch
	const complete = $derived.by(() => {
		if (!$metaJson || isPrefetching) return false;
		const { startDate, endDate } = getDateRangeForMode(selectedPrefetchMode, $time, $metaJson);
		const steps = getTimeStepsInRange($metaJson, startDate, endDate);
		return (
			steps.length > 0 &&
			steps.every((step) => (residency.get(step.getTime()) ?? 'partial') !== 'partial')
		);
	});

	const handlePrefetch = async () => {
		if (isPrefetching) {
			abortController?.abort();
			return;
		}

		if (!$metaJson || !$modelRun) {
			toast.warning('No metadata available for prefetching');
			return;
		}

		isPrefetching = true;
		prefetchProgress = { current: 0, total: 0 };
		abortController = new AbortController();

		toast.info(`Prefetching ${prefetchModeLabel}...`);

		const { startDate, endDate } = getDateRangeForMode(selectedPrefetchMode, $time, $metaJson);

		const result = await prefetchData(
			{
				startDate,
				endDate,
				metaJson: $metaJson,
				modelRun: $modelRun,
				domain: $domainStore,
				variables: chartStepVariables(),
				signal: abortController.signal,
				warm: warmTimestep,
				current: $time
			},
			(progress) => {
				prefetchProgress = progress;
			}
		);

		isPrefetching = false;
		abortController = null;

		if (result.success) {
			toast.success(`Prefetched ${result.successCount}/${result.totalCount} time steps`);
		} else if (result.aborted) {
			toast.info(`Prefetch cancelled (${result.successCount}/${result.totalCount} completed)`);
		} else {
			toast.error(result.error || 'Prefetch failed');
		}
	};
</script>

{#snippet action()}
	<svg
		xmlns="http://www.w3.org/2000/svg"
		width="13"
		height="13"
		viewBox="0 0 24 24"
		fill="none"
		stroke="currentColor"
		stroke-width="2.5"
		stroke-linecap="round"
		stroke-linejoin="round"
		class={isPrefetching
			? 'text-blue-500'
			: complete
				? 'text-green-700 dark:text-green-500'
				: 'text-foreground/70'}
	>
		{#if isPrefetching}
			<rect x="5" y="5" width="14" height="14" rx="2" />
		{:else if complete}
			<path d="M20 6 9 17l-5-5" />
		{:else}
			<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
			<polyline points="7 10 12 15 17 10" />
			<line x1="12" x2="12" y1="15" y2="3" />
		{/if}
	</svg>
	<!-- The word and the progress count in one cell, one of them invisible:
	     as wide as the wider one, so the card keeps its width -->
	<span class="grid text-left tabular-nums max-[350px]:hidden">
		<span class="col-start-1 row-start-1 {isPrefetching ? 'invisible' : ''}">Prefetch</span>
		{#if isPrefetching}
			<span class="col-start-1 row-start-1">
				{prefetchProgress.current}/{prefetchProgress.total}
			</span>
		{/if}
	</span>
{/snippet}

{#snippet stretch()}
	<!-- On a wide screen every choice takes part in the width, see above -->
	<span class="grid text-left">
		{#each prefetchModes as [value, label] (value)}
			<span
				class="col-start-1 row-start-1 {value === selectedPrefetchMode
					? ''
					: 'invisible max-md:hidden'}">{label}</span
			>
		{/each}
	</span>
{/snippet}

<!-- The action and the stretch of time it loads, in one capsule. It clips the
     progress fill, which must not let the row squeeze it: a clipping box may
     shrink below its content, and would cut its own text off. -->
<div
	class="relative flex h-6 shrink-0 items-center overflow-hidden rounded-full text-xs ring-1 md:h-5.5 {isPrefetching
		? 'bg-blue-500/10 ring-blue-500/40'
		: complete
			? 'bg-green-600/15 ring-green-600/50'
			: 'bg-foreground/5 ring-foreground/10'}"
>
	{#if isPrefetching}
		<!-- Progress, as a fill behind the capsule -->
		<div
			class="pointer-events-none absolute inset-y-0 left-0 bg-blue-500/20 transition-[width] duration-200"
			style="width: {(100 * prefetchProgress.current) / Math.max(1, prefetchProgress.total)}%"
		></div>
		<!-- While it loads the whole capsule cancels. The stretch is plain text
		     where its menu was, with the room the menu's arrow takes. -->
		<button
			class="relative flex h-full cursor-pointer items-center rounded-full hover:bg-foreground/10"
			onclick={(e) => {
				e.preventDefault();
				e.stopPropagation();
				handlePrefetch();
			}}
			aria-label="Cancel prefetch"
			title={`Prefetching ${prefetchProgress.current}/${prefetchProgress.total}. Click to cancel.`}
		>
			<span class="flex h-full items-center gap-1 pr-1.5 pl-2">{@render action()}</span>
			<span class="h-3 w-px bg-foreground/15"></span>
			<span class="flex h-full items-center gap-0.5 pr-1 pl-1.5">
				{@render stretch()}
				<span class="size-4"></span>
			</span>
		</button>
	{:else}
		<button
			class="relative flex h-full cursor-pointer items-center gap-1 rounded-l-full pr-1.5 pl-2 hover:bg-foreground/10"
			onclick={(e) => {
				e.preventDefault();
				e.stopPropagation();
				handlePrefetch();
			}}
			aria-label="Prefetch data"
			title={complete
				? `${prefetchModeLabel} is loaded for this view`
				: `Download ${prefetchModeLabel.toLowerCase()} for this view, so stepping through time does not wait for data`}
		>
			{@render action()}
		</button>
		<div class="relative h-3 w-px bg-foreground/15"></div>
		<Select.Root
			type="single"
			value={selectedPrefetchMode}
			onValueChange={(v) => {
				if (v) {
					selectedPrefetchMode = v as PrefetchMode;
				}
			}}
		>
			<Select.Trigger
				class="relative h-full! cursor-pointer gap-0.5 rounded-l-none rounded-r-full border-none bg-transparent py-0 pr-1 pl-1.5 text-xs shadow-none hover:bg-foreground/10 focus-visible:ring-0 focus-visible:ring-offset-0"
				aria-label="Select prefetch mode"
			>
				{@render stretch()}
			</Select.Trigger>
			<Select.Content
				class="max-h-60 rounded-xl border-foreground/10 bg-glass/80 backdrop-blur-md"
				sideOffset={6}
				align="start"
			>
				<Select.Label>Prefetch</Select.Label>
				{#each Array.from(prefetchModes.entries()) as [value, label] (value)}
					<Select.Item {value} {label} class="cursor-pointer text-xs">
						{label}
					</Select.Item>
				{/each}
			</Select.Content>
		</Select.Root>
	{/if}
</div>
