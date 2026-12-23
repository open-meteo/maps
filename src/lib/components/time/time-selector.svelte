<script lang="ts">
	import { onMount } from 'svelte';
	import { SvelteMap } from 'svelte/reactivity';

	import ChevronLeftIcon from '@lucide/svelte/icons/chevron-left';
	import ChevronRightIcon from '@lucide/svelte/icons/chevron-right';

	import { timeSelectorActions } from '#lib/stores/keyboard.js';
	import { desktop } from '#lib/stores/preferences.js';
	import { latest, metaJson, modelRun, modelRunLocked, now, time } from '#lib/stores/time.js';
	import { selectedDomain } from '#lib/stores/variables.js';

	import AnimateButton from '#lib/components/time/animate-button.svelte';
	import ArchiveJump from '#lib/components/time/archive-jump.svelte';
	import CacheMeter from '#lib/components/time/cache-meter.svelte';
	import ModelRunPicker from '#lib/components/time/model-run-picker.svelte';
	import PrefetchButton from '#lib/components/time/prefetch-button.svelte';
	import Timeline from '#lib/components/time/timeline.svelte';

	import { archiveDomain } from '#lib/archive.js';
	import { SCRUB_FADE_MS } from '#lib/constants.js';
	import { throttle } from '#lib/helpers.js';
	import { getTimestepResidency, setRasterFadeMs } from '#lib/layers.js';
	import { axisSpan, runCatalogue } from '#lib/model-runs.js';
	import { formatUTCOffset } from '#lib/time-format.js';
	import {
		jumpToNow,
		selectLatestModelRun,
		selectTime,
		stepDay,
		stepModelRun,
		stepTime,
		toggleModelRunLock,
		validTimes
	} from '#lib/time-navigation.js';

	import { type TimelineAxis, buildAxis, firstStepFrom, sameGrid, stepOf } from './timeline';

	// No run yet: the first metadata is still loading, nothing can be selected
	const disabled = $derived($modelRun === undefined);
	// Years of runs cannot all be on the axis: an archive gets date controls
	const archive = $derived(archiveDomain($selectedDomain.value) !== undefined);

	const validDates = $derived(validTimes($metaJson));
	const steps = $derived(validDates.map((step) => step.getTime()));
	const runRange = $derived<[number, number] | undefined>(
		steps.length > 0 ? [steps[0], steps[steps.length - 1]] : undefined
	);

	// The timeline jumps instantly to a new axis object, so an axis that draws
	// the same grid (clock tick, run switch) keeps the previous object
	let lastAxis: TimelineAxis | undefined;
	const stableAxis = (axis: TimelineAxis): TimelineAxis => {
		if (!lastAxis || !sameGrid(lastAxis, axis)) lastAxis = axis;
		return lastAxis;
	};

	// The axis spans the times the selected run's neighbours serve too (see
	// axisSpan): steps outside the run switch to the run that has them. An
	// archive's window is handed back in so it stays put between runs; another
	// domain starts afresh.
	let lastSpan: [number, number] | undefined;
	let lastDomain: string | undefined;
	const bounds = $derived.by(() => {
		if (!$latest || !runRange) return undefined;
		const catalogue = runCatalogue($selectedDomain, new Date($latest.reference_time));
		const latestSteps = validTimes($latest);
		if (lastDomain !== $selectedDomain.value) {
			lastDomain = $selectedDomain.value;
			lastSpan = undefined;
		}
		const [start, end] = (lastSpan = axisSpan(
			catalogue,
			runRange,
			latestSteps[latestSteps.length - 1]?.getTime() ?? 0,
			$now.getTime(),
			lastSpan
		));
		const axis = stableAxis(
			buildAxis(new Date(start), new Date(end), stepOf(validDates), new Date(steps[0]))
		);
		return { axis, coverage: [firstStepFrom(axis, start), end] as [number, number] };
	});

	const utcOffset = $derived(`UTC${formatUTCOffset($now)}`);

	// Cache residency per valid time: which steps sit decoded in RAM and which
	// additionally have their texture in VRAM (tinted tick marks).
	const residency = new SvelteMap<number, 'ram' | 'vram'>();
	const pollResidency = () => {
		if (validDates.length === 0) return;
		const states = getTimestepResidency(validDates);
		// Only changed entries are written: every write redraws its tick mark,
		// and a wholesale rebuild would redraw them all once a second
		for (let i = 0; i < steps.length; i++) {
			const state = states[i];
			if (state === 'none') {
				if (residency.has(steps[i])) residency.delete(steps[i]);
			} else if (residency.get(steps[i]) !== state) {
				residency.set(steps[i], state);
			}
		}
	};
	onMount(() => {
		pollResidency();
		const timer = setInterval(pollResidency, 1000);
		return () => clearInterval(timer);
	});

	// Snappier blends while the timeline is dragged; the default returns with the release
	const onScrub = (active: boolean) => setRasterFadeMs(active ? SCRUB_FADE_MS : undefined);

	const throttled = {
		previousHour: throttle(() => stepTime(-1), 150),
		nextHour: throttle(() => stepTime(1), 150),
		previousDay: throttle(() => stepDay(-1), 150),
		nextDay: throttle(() => stepDay(1), 150),
		previousModel: throttle(() => stepModelRun(-1), 250),
		nextModel: throttle(() => stepModelRun(1), 250)
	};

	$effect(() => {
		timeSelectorActions.set({
			...throttled,
			jumpToCurrentTime: jumpToNow,
			toggleModelRunLock,
			setLatestModelRun: selectLatestModelRun,
			timeNavigationDisabled: disabled
		});
		return () => timeSelectorActions.set({});
	});

	// The archive row makes the selector taller on phones, so the colour scale
	// and the attribution read its top edge (`--time-selector-top`, measured
	// from the bottom of the viewport) instead of assuming one height.
	let container: HTMLDivElement | undefined = $state();
	$effect(() => {
		if (!container) return;
		const element = container;
		const reportTop = () => {
			const top = window.innerHeight - element.getBoundingClientRect().top;
			document.documentElement.style.setProperty('--time-selector-top', `${Math.round(top)}px`);
		};
		const observer = new ResizeObserver(reportTop);
		observer.observe(element);
		window.addEventListener('resize', reportTop);
		return () => {
			observer.disconnect();
			window.removeEventListener('resize', reportTop);
			document.documentElement.style.removeProperty('--time-selector-top');
		};
	});
</script>

<!-- Mounted once, in the run controls that show: the button owns the animation
	loop and the meter polls the caches -->
{#snippet playback()}
	<AnimateButton />
	<CacheMeter />
{/snippet}

<div
	bind:this={container}
	class="time-selector-container fixed inset-x-2 bottom-2 z-40 md:inset-x-auto md:bottom-5 md:left-1/2 md:w-[min(78vw,1100px)] md:-translate-x-1/2 {disabled
		? 'cursor-not-allowed'
		: ''}"
>
	<div
		class="relative rounded-2xl bg-glass/80 shadow-xl ring-1 ring-foreground/10 backdrop-blur-md transition-opacity duration-300 select-none {disabled
			? 'opacity-75'
			: ''}"
	>
		<div class="flex h-11 items-stretch md:h-14">
			<button
				class="flex w-8 shrink-0 cursor-pointer items-center justify-center rounded-l-2xl text-foreground/60 transition-colors hover:bg-foreground/5 hover:text-foreground disabled:cursor-not-allowed md:w-9"
				onclick={throttled.previousHour}
				{disabled}
				aria-label="Previous time step"
			>
				<ChevronLeftIcon size={18} />
			</button>

			<Timeline
				axis={bounds?.axis}
				value={$time}
				{steps}
				coverage={bounds?.coverage}
				now={$now}
				{disabled}
				locked={$modelRunLocked}
				{residency}
				onselect={selectTime}
				onscrub={onScrub}
			/>

			<button
				class="flex w-8 shrink-0 cursor-pointer items-center justify-center text-foreground/60 transition-colors hover:bg-foreground/5 hover:text-foreground disabled:cursor-not-allowed max-md:rounded-r-2xl md:w-9"
				onclick={throttled.nextHour}
				{disabled}
				aria-label="Next time step"
			>
				<ChevronRightIcon size={18} />
			</button>

			{#if archive}
				<div
					class="hidden shrink-0 flex-col justify-center gap-1 border-l border-foreground/10 px-2.5 md:flex"
				>
					<ArchiveJump />
				</div>
			{/if}

			<!-- Run controls: beside the track on wide screens -->
			<div
				class="hidden shrink-0 flex-col justify-center gap-1 border-l border-foreground/10 pr-3 pl-2.5 md:flex"
			>
				<ModelRunPicker />
				<div class="flex items-center gap-1.5 text-[10px] text-muted-foreground">
					{#if desktop.current}
						{@render playback()}
					{/if}
					<PrefetchButton />
					<span class="tabular-nums">{utcOffset}</span>
				</div>
			</div>
		</div>

		<!-- Run controls: below the track on narrow screens -->
		<div class="flex h-6 items-center justify-between border-t border-foreground/10 px-2 md:hidden">
			<ModelRunPicker />
			<div class="flex items-center gap-1.5 text-[10px] text-muted-foreground">
				{#if !desktop.current}
					{@render playback()}
				{/if}
				<PrefetchButton />
				<span class="tabular-nums">{utcOffset}</span>
			</div>
		</div>
		{#if archive}
			<div class="flex h-6 items-center border-t border-foreground/10 px-2 md:hidden">
				<ArchiveJump />
			</div>
		{/if}
	</div>
</div>
