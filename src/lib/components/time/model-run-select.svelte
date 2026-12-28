<script lang="ts">
	import { metaJson, modelRun, modelRunLocked } from '#lib/stores/time.js';

	import * as Select from '#lib/components/ui/select/index.js';

	import { formatUTCDate, formatUTCDateTime, formatUTCTime } from '#lib/time-format.js';
	import {
		inProgressRun,
		latestRun,
		modelRuns,
		selectModelRun,
		toggleModelRunLock
	} from '#lib/time-navigation.js';

	const isSelected = (run: Date): boolean => $modelRun?.getTime() === run.getTime();
</script>

<Select.Root
	type="single"
	value={$modelRun ? $modelRun.getTime().toString() : ''}
	onValueChange={(value) => {
		if (value) selectModelRun(new Date(parseInt(value)));
	}}
>
	<Select.Trigger
		class="h-5.5! text-xs tabular-nums rounded-full pl-2 pr-1 py-0 gap-1 border-none bg-transparent shadow-none hover:bg-foreground/10 focus-visible:ring-0 focus-visible:ring-offset-0 cursor-pointer"
		aria-label="Select model run"
	>
		{#if !$metaJson}
			<!-- Loading skeleton -->
			<div class="flex gap-1 items-center">
				<div class="h-3 w-12 bg-foreground/10 rounded animate-pulse"></div>
				<div class="h-3 w-8 bg-foreground/10 rounded animate-pulse"></div>
			</div>
		{:else if $modelRun}
			{formatUTCDate($modelRun)}
			{formatUTCTime($modelRun)}Z
		{:else}
			Select model run
		{/if}
	</Select.Trigger>
	<Select.Content
		class="left-5 max-h-60 rounded-xl border-foreground/10 bg-glass/80 backdrop-blur-md"
		sideOffset={6}
		align="end"
	>
		{#if $inProgressRun && $modelRun}
			<Select.Item
				value={$inProgressRun.getTime().toString()}
				label={`IP ${formatUTCDate($inProgressRun)} ${formatUTCTime($inProgressRun)}`}
				class="cursor-pointer tabular-nums border-l-4 border-l-orange-600 dark:border-l-orange-400 [&_svg]:text-orange-600 dark:[&_svg]:text-orange-400 {isSelected(
					$inProgressRun
				)
					? 'text-orange-600 dark:text-orange-400 font-semibold'
					: ''}"
			>
				<small class="min-w-8">{formatUTCDate($inProgressRun)}</small>
				{formatUTCTime($inProgressRun)}Z
			</Select.Item>
		{/if}
		{#each $modelRuns as run (run.getTime())}
			{@const isLatest = run.getTime() === $latestRun?.getTime()}
			<Select.Item
				value={run.getTime().toString()}
				label={formatUTCDateTime(run)}
				class="cursor-pointer tabular-nums border-l-4 {isLatest
					? 'border-l-green-700 dark:border-l-green-500 [&_svg]:text-green-700 dark:[&_svg]:text-green-500'
					: 'border-l-transparent'} {isSelected(run)
					? isLatest
						? 'text-green-700 dark:text-green-500 font-semibold'
						: 'font-semibold'
					: ''}"
			>
				<small class="min-w-8">{formatUTCDate(run)}</small>
				{formatUTCTime(run)}Z
			</Select.Item>
		{/each}
	</Select.Content>
</Select.Root>
<button
	class="cursor-pointer size-5.5 rounded-full flex items-center justify-center hover:bg-foreground/10"
	onclick={(e) => {
		e.preventDefault();
		e.stopPropagation();
		toggleModelRunLock();
	}}
	aria-label="Model Run Lock"
	aria-pressed={$modelRunLocked}
	title={$modelRunLocked ? 'Model run locked' : 'Model run follows the time'}
>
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
		class={$modelRunLocked
			? 'text-red-700 dark:text-red-500'
			: 'text-green-800 dark:text-green-600'}
	>
		<rect width="18" height="11" x="3" y="11" rx="2" ry="2" />
		<path d={$modelRunLocked ? 'M7 11V7a5 5 0 0 1 10 0v4' : 'M7 11V7a5 5 0 0 1 9.9-1'} />
	</svg>
</button>
