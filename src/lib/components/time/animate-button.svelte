<script lang="ts">
	import { onDestroy } from 'svelte';

	import { toast } from 'svelte-sonner';

	import { animationToggle } from '#lib/stores/keyboard.js';
	import { loading } from '#lib/stores/preferences.js';
	import { animating, metaJson, modelRun, time } from '#lib/stores/time.js';
	import { domain as domainStore } from '#lib/stores/variables.js';

	import * as Select from '#lib/components/ui/select/index.js';

	import { animationPace, animationRanges } from '#lib/animation.js';
	import {
		type PreparedTimestep,
		changeOMfileURL,
		chartStepVariables,
		getTimestepExtrasCached,
		getTimestepResidency,
		prepareTimestep,
		setRasterFadeMs,
		warmTimestep
	} from '#lib/layers.js';
	import { prefetchData } from '#lib/prefetch.js';
	import { formatISOWithoutTimezone } from '#lib/time-format.js';
	import { updateUrl } from '#lib/url.js';

	const validTimes = $derived(
		($metaJson?.valid_times ?? []).map((validTime: string) => new Date(validTime))
	);
	const ranges = $derived(animationRanges(validTimes));

	// 1 day is the sweet spot: hourly steps on most domains, so the loop is
	// smooth, and after the first pass every frame is served from cache.
	let selectedRange = $state('1d');
	// A run with other ranges than the one picked starts on its shortest
	const range = $derived(ranges.find(({ value }) => value === selectedRange) ?? ranges[0]);
	let playing = $state(false);
	/** Streaming stall: the playhead caught up with the not-yet-loaded steps. */
	let buffering = $state(false);

	let disabled = $derived($modelRun === undefined);

	// Fixed at play(): the loop always returns to the time it started from.
	let windowStart = 0;
	const windowEnd = (): number =>
		range.ms !== undefined ? windowStart + range.ms : (validTimes.at(-1)?.getTime() ?? windowStart);

	let timer: ReturnType<typeof setTimeout> | undefined;

	// The frame after the one on screen, loading while that one blends in. Each
	// beat shows the frame loaded during the last interval and starts loading
	// the next: the frames then follow each other at the pace of the blend,
	// instead of each one arriving late by its own load time.
	let upcoming: { step: Date; frame: PreparedTimestep } | undefined;

	// A frame that is not loaded on its beat is looked at again this soon: it
	// shows when it is ready, not a whole beat later
	const RETRY_MS = 40;

	// Streaming buffer, like video playback: a background prefetch warms the
	// whole loop window front to back; playback starts right away but only
	// advances while the next few steps are cached (small margin), so it
	// either streams smoothly or visibly buffers — never stutters. The steps
	// also go onto the GPU while there is room: decoded and uploaded only when
	// they are due, they cost the first time around the loop a frame or two each.
	const BUFFER_AHEAD = 2;
	let prefetchDone = true;
	let prefetchAbort: AbortController | null = null;

	// The prefetch runs several steps in parallel and reports them as they
	// finish, out of order and failed ones too, so its progress count is no
	// watermark; the cache residency of the upcoming steps is.
	const bufferedAhead = (steps: Date[], current: number): boolean => {
		const start = Math.max(
			0,
			steps.findIndex((step) => step.getTime() > current)
		);
		const upcoming = Array.from(
			{ length: BUFFER_AHEAD },
			(_, i) => steps[(start + i) % steps.length]
		);
		return (
			getTimestepResidency(upcoming).every((state) => state !== 'none') &&
			getTimestepExtrasCached(upcoming).every(Boolean)
		);
	};

	const startBuffering = (windowEnd: number) => {
		const meta = $metaJson;
		const run = $modelRun;
		if (!meta || !run) return;
		prefetchDone = false;
		prefetchAbort = new AbortController();
		prefetchData({
			startDate: new Date(windowStart),
			endDate: new Date(windowEnd),
			metaJson: meta,
			modelRun: run,
			domain: $domainStore,
			variables: chartStepVariables(),
			signal: prefetchAbort.signal,
			warm: warmTimestep,
			current: $time
		})
			.catch(() => {})
			.finally(() => {
				prefetchDone = true;
			});
	};

	const tick = () => {
		if (!playing) return;
		const end = windowEnd();
		const steps = validTimes.filter(
			(step) => step.getTime() >= windowStart && step.getTime() <= end
		);
		if (steps.length < 2) {
			stop();
			toast.warning('Not enough time steps to animate');
			return;
		}
		// Wait for the frame's data instead of racing ahead of the network.
		if (upcoming ? !upcoming.frame.ready() : $loading) {
			buffering = true;
			timer = setTimeout(tick, RETRY_MS);
			return;
		}
		const current = (upcoming?.step ?? $time).getTime();
		// Hold while the stream buffer has not built up a margin yet.
		if (!prefetchDone && !bufferedAhead(steps, current)) {
			buffering = true;
			timer = setTimeout(tick, RETRY_MS);
			return;
		}
		buffering = false;
		// Nothing shown yet: the first step follows as soon as it is loaded
		let beatMs = RETRY_MS;
		// The pace follows how far the step lies from the one on screen (see
		// animationPace). Where the blend lasts the whole beat each step morphs
		// right into the next, one continuous movement.
		const stepTo = (step: Date): number => {
			const pace = animationPace(Math.abs(step.getTime() - $time.getTime()));
			beatMs = pace.beatMs;
			$time = step;
			updateUrl('time', formatISOWithoutTimezone(step));
			return pace.blendMs;
		};

		if (upcoming) {
			// Before the step is shown: a blend runs for the duration that is set
			// when it starts. Set afterwards, it would only reach the next step,
			// and the first one would be over in the short blend of a scrub.
			setRasterFadeMs(stepTo(upcoming.step));
			upcoming.frame.show();
			// The regular path as well: it follows up on what a frame loaded ahead
			// leaves for later, and loads the frame afresh where a moved map or
			// another change to the chart replaced it in the meantime
			changeOMfileURL();
			if (!upcoming.frame.shown()) {
				// ... and then the step gets its beat before anything is loaded
				// ahead again: that load would replace this one on the layers in
				// turn, and the step would never show.
				upcoming = undefined;
				timer = setTimeout(tick, beatMs);
				return;
			}
		}
		const next = steps.find((step) => step.getTime() > current) ?? steps[0];
		const frame = prepareTimestep(next);
		if (frame) {
			upcoming = { step: next, frame };
		} else {
			upcoming = undefined;
			setRasterFadeMs(stepTo(next));
			changeOMfileURL();
		}
		timer = setTimeout(tick, beatMs);
	};

	const play = () => {
		if (!$metaJson || !$modelRun) {
			toast.warning('No metadata available for animation');
			return;
		}
		windowStart = $time.getTime();
		playing = true;
		$animating = true;
		startBuffering(windowEnd());
		tick();
	};

	const stop = () => {
		playing = false;
		buffering = false;
		$animating = false;
		clearTimeout(timer);
		prefetchAbort?.abort();
		prefetchAbort = null;
		setRasterFadeMs(); // restore the default scrub blend
		if (upcoming) {
			// The frame loaded ahead is never shown: settle on the selected time
			upcoming = undefined;
			changeOMfileURL();
		}
	};

	// Whatever else takes the time over ends the animation by clearing the
	// store: a drag or a click on the timeline. A subscription, not an effect:
	// it has to stop before that drag sets its own blend duration.
	const unsubscribeAnimating = animating.subscribe((running) => {
		if (playing && !running) stop();
	});

	// The space bar does what the button does (keyboard-handler.svelte)
	animationToggle.set(() => (playing ? stop() : play()));

	onDestroy(() => {
		stop();
		unsubscribeAnimating();
		animationToggle.set(undefined);
	});

	const onKeydown = (e: KeyboardEvent) => {
		if (e.key === 'Escape' && playing) stop();
	};
</script>

<svelte:window onkeydown={onKeydown} />

<!-- The action and the stretch of time it runs over, in one capsule -->
<div
	class="flex h-6 items-center rounded-full text-xs ring-1 md:h-5.5 {playing
		? 'bg-blue-500/10 ring-blue-500/40'
		: 'bg-foreground/5 ring-foreground/10'}"
>
	<button
		class="flex h-full items-center gap-1 rounded-l-full pr-1.5 pl-2 hover:bg-foreground/10 {disabled
			? 'cursor-not-allowed'
			: 'cursor-pointer'}"
		{disabled}
		onclick={(e) => {
			e.preventDefault();
			e.stopPropagation();
			if (playing) {
				stop();
			} else {
				play();
			}
		}}
		aria-label={playing ? 'Pause animation' : 'Play animation'}
		title={playing
			? buffering
				? 'Buffering…'
				: 'Pause the animation (Space)'
			: `Play the map forward from the selected time, ${range.ms === undefined ? 'to the end of the run' : `over ${range.label}`} (Space)`}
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
			class={playing ? `text-blue-500 ${buffering ? 'animate-pulse' : ''}` : 'text-foreground/70'}
		>
			{#if playing}
				<rect x="14" y="4" width="4" height="16" rx="1" />
				<rect x="6" y="4" width="4" height="16" rx="1" />
			{:else}
				<polygon points="6 3 20 12 6 21 6 3" />
			{/if}
		</svg>
		<!-- Both words in one cell, the one that does not apply invisible: as
		     wide as the longer one, so the card keeps its width -->
		<span class="grid text-left max-[350px]:hidden">
			<span class="col-start-1 row-start-1 {playing ? 'invisible' : ''}">Animate</span>
			<span class="col-start-1 row-start-1 {playing ? '' : 'invisible'}">Pause</span>
		</span>
	</button>
	<div class="h-3 w-px bg-foreground/15"></div>
	<Select.Root
		type="single"
		value={range.value}
		onValueChange={(v) => {
			if (v) {
				selectedRange = v;
			}
		}}
	>
		<Select.Trigger
			class="h-full! cursor-pointer gap-0.5 rounded-l-none rounded-r-full border-none bg-transparent py-0 pr-1 pl-1.5 text-xs shadow-none hover:bg-foreground/10 focus-visible:ring-0 focus-visible:ring-offset-0"
			aria-label="Select animation range"
			{disabled}
		>
			<!-- On a wide screen every choice takes part in the width, see above -->
			<span class="grid text-left">
				{#each ranges as { value, label } (value)}
					<span
						class="col-start-1 row-start-1 {value === range.value ? '' : 'invisible max-md:hidden'}"
						>{label}</span
					>
				{/each}
			</span>
		</Select.Trigger>
		<Select.Content
			class="max-h-60 rounded-xl border-foreground/10 bg-glass/80 backdrop-blur-md"
			sideOffset={6}
			align="start"
		>
			<Select.Label>Animate over</Select.Label>
			{#each ranges as { value, label } (value)}
				<Select.Item {value} {label} class="cursor-pointer text-xs">
					{label}
				</Select.Item>
			{/each}
		</Select.Content>
	</Select.Root>
</div>
