<script lang="ts">
	import { get } from 'svelte/store';

	import ChevronDownIcon from '@lucide/svelte/icons/chevron-down';
	import ChevronUpIcon from '@lucide/svelte/icons/chevron-up';
	import LayersIcon from '@lucide/svelte/icons/layers';
	import LockIcon from '@lucide/svelte/icons/lock';
	import LockOpenIcon from '@lucide/svelte/icons/lock-open';
	import PlusIcon from '@lucide/svelte/icons/plus';
	import SaveIcon from '@lucide/svelte/icons/save';
	import WavesIcon from '@lucide/svelte/icons/waves';
	import WindIcon from '@lucide/svelte/icons/wind';
	import XIcon from '@lucide/svelte/icons/x';
	import { variableHasDirections } from '@openmeteo/weather-map-layer';

	import {
		activeChart,
		isSingleVariableChart,
		moveSource,
		removeSource,
		saveCurrentChart,
		updateSource
	} from '#lib/stores/chart.js';
	import { vectorOptions } from '#lib/stores/vector.js';

	import { Input } from '#lib/components/ui/input/index.js';

	import { sourceKey } from '#lib/chart-encoding.js';
	import { getChartPreset } from '#lib/chart-presets.js';
	import { updateUrl } from '#lib/url.js';

	import { variableLabel } from './selection-utils';
	import SourceLevelSelect from './source-level-select.svelte';

	import type { ChartSource } from '#lib/chart-types.js';

	interface Props {
		onAddVariable: () => void;
	}

	let { onAddVariable }: Props = $props();

	let showSaveInput = $state(false);
	let saveName = $state('');

	// The order of the layers is locked until asked for: its buttons would
	// crowd rows that are rarely reordered
	let unlocked = $state(false);
	const reordering = $derived(unlocked && $activeChart.sources.length > 1);

	/** Top row first: the list reads like the stack on the map, the last source on top. */
	const rows = $derived($activeChart.sources.map((source, i) => ({ source, i })).reverse());

	const toggle = (index: number, source: ChartSource, key: 'raster' | 'contours' | 'arrows') => {
		updateSource(index, { [key]: !source[key] });
		if (key !== 'raster') syncVectorSetting(key);
	};

	/**
	 * Keep the settings sheet's switches saying what the chart shows: they are
	 * the same settings, and they are what every variable picked from the list
	 * inherits. Only arrows have a URL param of their own; contours travel in
	 * the chart's `sources`.
	 */
	const syncVectorSetting = (key: 'contours' | 'arrows') => {
		const on = get(activeChart).sources.some((source) => source[key]);
		if ($vectorOptions[key] === on) return;
		$vectorOptions[key] = on;
		if (key === 'arrows') updateUrl(key, String(on));
	};

	/**
	 * A plain variable and a preset already carry a name everyone recognises,
	 * so saving them asks for nothing; only a chart the visitor assembled needs
	 * one typed in.
	 */
	const impliedName = $derived.by(() => {
		if ($activeChart.presetId) return getChartPreset($activeChart.presetId)?.label ?? '';
		if (isSingleVariableChart($activeChart)) return variableLabel($activeChart.sources[0].variable);
		return '';
	});

	const save = () => {
		if (impliedName) {
			saveCurrentChart(impliedName);
			return;
		}
		showSaveInput = !showSaveInput;
	};

	const submitSave = () => {
		if (!saveName.trim()) return;
		saveCurrentChart(saveName);
		saveName = '';
		showSaveInput = false;
	};

	const toggleClass = (enabled: boolean | undefined): string =>
		enabled ? 'bg-primary/20 opacity-100' : 'opacity-35 hover:opacity-70';

	/** Label without the level suffix; the level chip shows it instead. */
	const baseLabel = (variable: string): string =>
		variableLabel(variable).replace(/\s*\(\d+\s*(?:m|cm|hPa)\)$/, '');

	/**
	 * Interval stepping: whole numbers above 3, halves down to 1, quarters
	 * below, stopping at 0.25 (finer values down to 0.1 can be typed).
	 */
	const stepInterval = (current: number, up: boolean): number => {
		const next = up
			? current >= 3
				? current + 1
				: current >= 1
					? current + 0.5
					: current + 0.25
			: current > 3
				? current - 1
				: current > 1
					? current - 0.5
					: current - 0.25;
		return Math.max(0.25, Math.round(next * 100) / 100);
	};
</script>

<div class="flex flex-col gap-1 py-1 pb-1.5">
	{#each rows as { source, i } (sourceKey(source))}
		{@const arrowsSupported = variableHasDirections(source.variable)}
		<div class="flex h-6 items-center gap-1 pr-1 pl-3 text-sm">
			<div class="truncate" title={source.variable}>
				{baseLabel(source.variable)}
			</div>
			<SourceLevelSelect
				sourceVariable={source.variable}
				onSelect={(newVariable) => updateSource(i, { variable: newVariable })}
			/>
			<div class="ml-auto flex shrink-0 items-center gap-0.5">
				{#if reordering}
					<button
						class="cursor-pointer rounded-sm p-0.5 opacity-60 duration-150 hover:opacity-100 disabled:cursor-not-allowed disabled:opacity-15"
						title="Move up"
						aria-label="Move {source.variable} up"
						disabled={i === $activeChart.sources.length - 1}
						onclick={() => moveSource(i, i + 1)}
					>
						<ChevronUpIcon class="size-3.5" />
					</button>
					<button
						class="cursor-pointer rounded-sm p-0.5 opacity-60 duration-150 hover:opacity-100 disabled:cursor-not-allowed disabled:opacity-15"
						title="Move down"
						aria-label="Move {source.variable} down"
						disabled={i === 0}
						onclick={() => moveSource(i, i - 1)}
					>
						<ChevronDownIcon class="size-3.5" />
					</button>
				{/if}
				{#if source.contours}
					<Input
						type="number"
						step="any"
						min="0.1"
						class="h-5! bg-background/50 w-9 rounded-sm border-none px-0.5 text-center text-xs! [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
						placeholder="auto"
						title="Contour interval (empty = colorscale breakpoints)"
						value={source.contourInterval ?? ''}
						onkeydown={(e) => {
							if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
							e.preventDefault();
							updateSource(i, {
								contourInterval: stepInterval(source.contourInterval ?? 2, e.key === 'ArrowUp')
							});
						}}
						onchange={(e) => {
							const raw = (e.currentTarget as HTMLInputElement).value;
							const parsed = Number(raw);
							updateSource(i, {
								contourInterval:
									raw === '' || !isFinite(parsed) || parsed <= 0 ? undefined : Math.max(0.1, parsed)
							});
						}}
					/>
				{/if}
				<button
					class="cursor-pointer rounded-sm p-0.5 duration-150 {toggleClass(source.raster)}"
					title="Raster fill"
					aria-pressed={!!source.raster}
					onclick={() => toggle(i, source, 'raster')}
				>
					<LayersIcon class="size-3.5" />
				</button>
				<button
					class="cursor-pointer rounded-sm p-0.5 duration-150 {toggleClass(source.contours)}"
					title="Contour lines"
					aria-pressed={!!source.contours}
					onclick={() => toggle(i, source, 'contours')}
				>
					<WavesIcon class="size-3.5" />
				</button>
				<button
					class="rounded-sm p-0.5 duration-150 {arrowsSupported
						? 'cursor-pointer ' + toggleClass(source.arrows)
						: 'cursor-not-allowed opacity-15'}"
					title={arrowsSupported ? 'Wind arrows' : 'This variable has no direction data for arrows'}
					aria-pressed={!!source.arrows}
					disabled={!arrowsSupported}
					onclick={() => toggle(i, source, 'arrows')}
				>
					<WindIcon class="size-3.5" />
				</button>
				<button
					class="cursor-pointer p-0.5 opacity-40 duration-150 hover:opacity-100 disabled:cursor-not-allowed disabled:opacity-10"
					title="Remove from chart"
					aria-label="Remove {source.variable} from chart"
					disabled={$activeChart.sources.length <= 1}
					onclick={() => removeSource(i)}
				>
					<XIcon class="size-3" />
				</button>
			</div>
		</div>
	{/each}

	<div class="flex items-center gap-1.5 px-3 pt-0.5">
		<button
			class="hover:bg-primary/10 bg-primary/5 flex h-6.5 flex-1 cursor-pointer items-center justify-center gap-1 rounded text-xs opacity-90"
			data-add-variable
			onclick={onAddVariable}
		>
			<PlusIcon class="size-3.5" /> Add variable
		</button>
		<button
			class="hover:bg-primary/10 bg-primary/5 flex h-6.5 flex-1 cursor-pointer items-center justify-center gap-1 rounded text-xs opacity-90"
			onclick={save}
		>
			<SaveIcon class="size-3.5" /> Save chart
		</button>
		<button
			class="hover:bg-primary/10 flex size-6.5 shrink-0 cursor-pointer items-center justify-center rounded opacity-90 disabled:cursor-not-allowed disabled:opacity-30 {reordering
				? 'bg-primary/20'
				: 'bg-primary/5'}"
			title={reordering ? 'Lock the layer order' : 'Unlock to reorder the layers'}
			aria-label="Reorder the layers"
			aria-pressed={reordering}
			disabled={$activeChart.sources.length < 2}
			onclick={() => (unlocked = !unlocked)}
		>
			{#if reordering}
				<LockOpenIcon class="size-3.5" />
			{:else}
				<LockIcon class="size-3.5" />
			{/if}
		</button>
	</div>
	{#if showSaveInput && !impliedName}
		<div class="flex items-center gap-1.5 px-3 pt-0.5">
			<Input
				class="h-6.5! bg-background/50 flex-1 rounded-sm border-none px-1.5 text-xs!"
				placeholder="Chart name..."
				bind:value={saveName}
				onkeydown={(e) => {
					if (e.key === 'Enter') submitSave();
					e.stopPropagation();
				}}
			/>
			<button
				class="hover:bg-primary/10 bg-primary/5 h-6.5 cursor-pointer rounded px-2.5 text-xs"
				onclick={submitSave}
			>
				Save
			</button>
		</div>
	{/if}
</div>
