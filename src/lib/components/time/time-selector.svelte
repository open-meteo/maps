<script lang="ts">
	import { onMount } from 'svelte';
	import { SvelteMap } from 'svelte/reactivity';

	import { timeSelectorActions } from '#lib/stores/keyboard.js';
	import { modelRun, now } from '#lib/stores/time.js';

	import AnimateButton from '#lib/components/time/animate-button.svelte';
	import CacheMeter from '#lib/components/time/cache-meter.svelte';
	import ModelRunSelect from '#lib/components/time/model-run-select.svelte';
	import PrefetchButton from '#lib/components/time/prefetch-button.svelte';
	import Timeline from '#lib/components/time/timeline.svelte';

	import { throttle } from '#lib/helpers.js';
	import { getTimestepResidency } from '#lib/layers.js';
	import { formatUTCOffset } from '#lib/time-format.js';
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

	// Cache residency per valid time: which steps sit decoded in RAM and which
	// additionally have their texture in VRAM (tinted tick marks).
	const residency = new SvelteMap<number, 'ram' | 'vram'>();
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

	const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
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

<!-- One card: the ruler between its two step buttons, and the controls of the
     animation, the caches and the model run in a row below it. It floats above
     the bottom edge of a wide screen and sits on that of a narrow one. -->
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
		<div class="flex h-7 items-center justify-between gap-2 border-t border-foreground/10 px-2">
			<div class="flex items-center gap-0.5">
				<AnimateButton />
			</div>
			<div class="hidden truncate text-[11px] text-foreground/50 tabular-nums md:block">
				UTC{formatUTCOffset($now)} · {timeZone}
			</div>
			<div class="flex items-center gap-0.5">
				<CacheMeter />
				<PrefetchButton />
				<ModelRunSelect />
			</div>
		</div>
	</div>
</div>
