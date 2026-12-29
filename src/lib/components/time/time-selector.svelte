<script lang="ts">
	import { onMount } from 'svelte';
	import { SvelteMap } from 'svelte/reactivity';

	import { timeSelectorActions } from '#lib/stores/keyboard.js';
	import { desktop, timeSelectorCollapsed } from '#lib/stores/preferences.js';
	import { modelRun } from '#lib/stores/time.js';

	import AnimateButton from '#lib/components/time/animate-button.svelte';
	import CacheMeter from '#lib/components/time/cache-meter.svelte';
	import DateTimeButton from '#lib/components/time/date-time-button.svelte';
	import ModelRunSelect from '#lib/components/time/model-run-select.svelte';
	import PrefetchButton from '#lib/components/time/prefetch-button.svelte';
	import Timeline from '#lib/components/time/timeline.svelte';

	import { throttle } from '#lib/helpers.js';
	import { getTimestepResidency } from '#lib/layers.js';
	import {
		jumpToNow,
		selectLatestModelRun,
		stepDay,
		stepModelRun,
		stepTime,
		timeSteps,
		toggleModelRunLock
	} from '#lib/time-navigation.js';

	// No time can be selected before the run of a domain is known
	const disabled = $derived($modelRun === undefined);

	// A narrow screen can fold the controls away, leaving the timeline
	const collapsed = $derived(!desktop.current && $timeSelectorCollapsed);
	// What sits above the selector follows its height (styles.css)
	$effect(() => {
		document.body.classList.toggle('time-selector-collapsed', collapsed);
		return () => document.body.classList.remove('time-selector-collapsed');
	});

	// Cache residency per valid time, for the view on the map: which steps
	// sit decoded in RAM or in the block cache, which additionally have their
	// texture in VRAM, and which are only cached for part of the view (tinted
	// tick marks).
	const residency = new SvelteMap<number, 'partial' | 'ram' | 'vram'>();
	const pollResidency = () => {
		if ($timeSteps.length === 0) return;
		const states = getTimestepResidency($timeSteps);
		// Only changed entries are written: every write redraws its tick mark,
		// and a wholesale rebuild would redraw the whole ruler once a second
		for (let i = 0; i < $timeSteps.length; i++) {
			const key = $timeSteps[i].getTime();
			const state = states[i];
			if (state === 'none') {
				if (residency.has(key)) residency.delete(key);
			} else if (residency.get(key) !== state) {
				residency.set(key, state);
			}
		}
	};
	onMount(() => {
		pollResidency();
		const timer = setInterval(pollResidency, 1000);
		return () => clearInterval(timer);
	});

	// The keyboard drives the same actions as the buttons, throttled: a held
	// key repeats faster than a time step loads
	const keyboardActions = {
		previousHour: throttle(() => stepTime(-1), 150),
		nextHour: throttle(() => stepTime(1), 150),
		previousDay: throttle(() => stepDay(-1), 150),
		nextDay: throttle(() => stepDay(1), 150),
		previousModel: throttle(() => stepModelRun(-1), 250),
		nextModel: throttle(() => stepModelRun(1), 250),
		jumpToCurrentTime: jumpToNow,
		toggleModelRunLock,
		setLatestModelRun: selectLatestModelRun
	};
	$effect(() => {
		timeSelectorActions.set({ ...keyboardActions, timeNavigationDisabled: disabled });
		return () => timeSelectorActions.set({});
	});
</script>

{#snippet stepButton(label: string, direction: -1 | 1)}
	<button
		class="flex w-10 shrink-0 items-center justify-center text-foreground/60 transition-colors hover:bg-foreground/5 hover:text-foreground md:w-8 {direction ===
		-1
			? 'rounded-tl-2xl'
			: 'rounded-tr-2xl'} {disabled ? 'cursor-not-allowed' : 'cursor-pointer'}"
		onclick={() => stepTime(direction)}
		aria-label={label}
	>
		<svg
			xmlns="http://www.w3.org/2000/svg"
			width="20"
			height="20"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			stroke-width="2"
			stroke-linecap="round"
			stroke-linejoin="round"
		>
			<path d={direction === -1 ? 'm15 18-6-6 6-6' : 'm9 18 6-6-6-6'} />
		</svg>
	</button>
{/snippet}

{#snippet foldButton(classes: string)}
	<button
		class="flex shrink-0 cursor-pointer items-center justify-center text-foreground/60 hover:text-foreground md:hidden {classes}"
		onclick={() => ($timeSelectorCollapsed = !$timeSelectorCollapsed)}
		aria-label={collapsed ? 'Show the time controls' : 'Hide the time controls'}
		aria-expanded={!collapsed}
	>
		<svg
			xmlns="http://www.w3.org/2000/svg"
			width="16"
			height="16"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			stroke-width="2"
			stroke-linecap="round"
			stroke-linejoin="round"
		>
			<path d={collapsed ? 'm18 15-6-6-6 6' : 'm6 9 6 6 6-6'} />
		</svg>
	</button>
{/snippet}

<!-- One card: the ruler between its two step buttons, and below it the
     controls of the animation, the caches, the date and the model run. It
     floats above the bottom edge of a wide screen and sits on that of a
     narrow one. -->
<div
	class="time-selector-container fixed bottom-0 left-1/2 z-40 w-full -translate-x-1/2 select-none md:bottom-3 md:w-[unset] md:max-w-[75vw] {disabled
		? 'cursor-not-allowed text-foreground/50'
		: ''}"
>
	<div
		class="time-selector flex flex-col rounded-t-2xl border border-b-0 border-foreground/10 bg-glass/75 shadow-[0_8px_30px_rgb(0_0_0/0.16)] backdrop-blur-md duration-500 md:rounded-2xl md:border-b {disabled
			? 'pointer-events-none'
			: ''}"
	>
		<div class="flex items-stretch">
			{@render stepButton('Previous Hour', -1)}
			<Timeline {residency} {disabled} />
			{@render stepButton('Next Hour', 1)}
		</div>
		<!-- All that is left of the controls once they are folded away: a handle
		     to bring them back. It grows while they shrink, at the same pace, so
		     the card changes height in one movement, which the scale and the
		     attribution above it follow (scale.svelte, styles.css). -->
		<div
			class="grid transition-[grid-template-rows] duration-200 md:hidden {collapsed
				? 'grid-rows-[1fr]'
				: 'grid-rows-[0fr]'}"
			inert={!collapsed}
		>
			<div class="min-h-0 overflow-hidden">
				{@render foldButton('h-5 w-full border-t border-foreground/10 hover:bg-foreground/5')}
			</div>
		</div>
		<!-- Folds away without leaving the page: an animation or a prefetch
		     keeps running. The row animates between none and its own height. -->
		<div
			class="grid transition-[grid-template-rows] duration-200 {collapsed
				? 'grid-rows-[0fr]'
				: 'grid-rows-[1fr]'}"
			inert={collapsed}
		>
			<div class="min-h-0 overflow-hidden">
				<!-- What moves the map through time on the left, the moment and the run
				     it shows on the right. One row; two on a narrow screen. -->
				<div
					class="grid grid-cols-[1fr_auto] items-center gap-x-2 border-t border-foreground/10 px-2 py-0.5 md:grid-cols-[auto_auto_1fr_auto_auto] md:py-0"
				>
					<!-- A narrow screen: a single line that wraps, with the lines below it
					     cut off, so what does not fit is left out whole, the meter at its
					     right end first; the button that folds the controls away closes
					     the row. A wide one: the items join the row, the meter among
					     those on the right. -->
					<div class="col-span-2 flex items-center gap-2 md:contents">
						<div
							class="flex h-8 min-w-0 flex-1 flex-wrap content-start items-center gap-x-1.5 gap-y-2 overflow-hidden py-1 md:contents"
						>
							<AnimateButton />
							<PrefetchButton {residency} />
							<div class="ml-auto md:order-1 md:ml-0"><CacheMeter /></div>
						</div>
						{@render foldButton('size-6 rounded-full hover:bg-foreground/10')}
					</div>
					<div class="flex h-8 items-center md:h-7 md:justify-center">
						<DateTimeButton {disabled} />
					</div>
					<div class="flex h-8 items-center justify-end gap-0.5 md:order-2 md:h-7">
						<ModelRunSelect />
					</div>
				</div>
			</div>
		</div>
	</div>
</div>
