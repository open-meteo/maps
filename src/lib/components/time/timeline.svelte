<script lang="ts">
	import { onDestroy, onMount, tick, untrack } from 'svelte';
	import { fade } from 'svelte/transition';

	import { desktop } from '#lib/stores/preferences.js';
	import { animating, metaJson, modelRun, now, time } from '#lib/stores/time.js';

	import { DAY_NAMES, MILLISECONDS_PER_DAY, MILLISECONDS_PER_HOUR } from '#lib/constants.js';
	import { formatLocalDate, formatLocalTime, startOfLocalDay } from '#lib/time-format.js';
	import { beginScrub, endScrub, scrubTo, selectTime, timeSteps } from '#lib/time-navigation.js';
	import { findTimeStep, timelineDays } from '#lib/time-utils.js';
	import { type Residency, tickAt, tickLevel, timeAt } from '#lib/timeline.js';

	interface Props {
		/** Which steps are cached, for the tint of their ticks and for scrubbing. */
		residency: Residency;
		disabled: boolean;
	}
	let { residency, disabled }: Props = $props();

	// ── The ticks ───────────────────────────────────────────────────────────
	// A run on a quarter-hourly grid gets a tick per quarter, on days twice as wide
	const quarterHourly = $derived(
		$timeSteps.length > 1 &&
			($timeSteps[1].getTime() - $timeSteps[0].getTime()) / MILLISECONDS_PER_HOUR === 0.25
	);
	const ticksPerDay = $derived(quarterHourly ? 96 : 24);
	const dayWidth = $derived(quarterHourly ? 340 : 170);
	const tickMs = $derived(MILLISECONDS_PER_DAY / ticksPerDay);

	// The local days of the run, each with the ticks drawn in it (see timelineDays)
	const days = $derived(timelineDays($timeSteps, tickMs));
	// Every tick of the timeline, in the order they are drawn
	const ticks = $derived(days.flatMap((day) => day.ticks));
	// The times the run has data for
	const validTimes = $derived(new Set($timeSteps.map((step) => step.getTime())));
	const today = $derived(startOfLocalDay($now).getTime());

	const TICK_HEIGHT = ['h-1.5', 'h-2.5', 'h-3.5', 'h-6'];
	// Cached for part of the view: the upper half in the colour of a cached
	// tick, the lower half that of a plain one
	const PARTIAL_TICK =
		'[border-image:linear-gradient(to_bottom,var(--color-amber-500)_50%,color-mix(in_oklab,var(--color-foreground)_60%,transparent)_50%)_1]';

	// ── Geometry ────────────────────────────────────────────────────────────
	let ruler: HTMLElement | undefined = $state();
	let rulerWidth = $state(0);
	let scroller: HTMLElement | undefined = $state();
	let scrollLeft = $state(0);
	// Width of the days as drawn, without the side padding of the narrow layout
	let timelineWidth = $state(0);
	// Where the days start within a wide ruler they do not fill: they are
	// centred in it then. 0 otherwise.
	let inset = $state(0);

	// Read the scroll position and the drawn width of the days. From the days'
	// own boxes: whether scrollWidth counts the end padding differs by browser.
	const measure = () => {
		if (!scroller) return;
		scrollLeft = scroller.scrollLeft;
		const first = scroller.firstElementChild;
		const last = scroller.lastElementChild;
		timelineWidth =
			first && last ? last.getBoundingClientRect().right - first.getBoundingClientRect().left : 0;
		inset =
			desktop.current && first
				? first.getBoundingClientRect().left - scroller.getBoundingClientRect().left + scrollLeft
				: 0;
	};

	/** Where a tick is drawn, in px from the start of the timeline. */
	const xOf = (date: Date): number | undefined => {
		const index = ticks.findIndex((candidate) => candidate.getTime() === date.getTime());
		return index === -1 ? undefined : (index / ticks.length) * timelineWidth;
	};

	// The tick under the centre line while a narrow screen's strip is dragged;
	// the selected time everywhere else
	let preview = $state(new Date($time));

	const selectedX = $derived(xOf($time));
	// The playhead within the ruler: it moves over the days on a wide screen,
	// and stays in the centre with the days moving under it on a narrow one
	const playheadX = $derived(
		desktop.current
			? selectedX === undefined
				? undefined
				: selectedX - scrollLeft + inset
			: rulerWidth / 2
	);

	// ── Scrolling ───────────────────────────────────────────────────────────
	// True while a scroll this component started is running: the positions it
	// passes through are not the visitor's choice
	let programmaticScroll = false;

	// Scroll the timeline to `left`. Only a scroll that moves is announced: one
	// that would not move fires no scroll (end) event to end the announcement.
	const scrollTimeline = (left: number, smooth: boolean) => {
		if (!scroller) return;
		const max = scroller.scrollWidth - scroller.clientWidth;
		const target = Math.min(Math.max(left, 0), max);
		if (Math.abs(target - scroller.scrollLeft) < 1) return;
		programmaticScroll = true;
		scroller.scrollTo({ left: target, behavior: smooth ? 'smooth' : 'instant' });
	};

	/**
	 * Bring `date` into view: within the middle third of a wide ruler, which
	 * only scrolls when the playhead leaves it, and under the centre line of a
	 * narrow one.
	 */
	const keepInView = (date: Date, smooth = true) => {
		const x = xOf(date);
		if (!scroller || !timelineWidth || x === undefined) return;
		if (!desktop.current) {
			// The side padding puts the start of the timeline under the centre line
			scrollTimeline(x, smooth);
		} else if (timelineWidth > rulerWidth) {
			const share = (x - scroller.scrollLeft) / rulerWidth;
			if (share > 0.66) scrollTimeline(x - 0.66 * rulerWidth, smooth);
			else if (share < 0.33) scrollTimeline(x - 0.33 * rulerWidth, smooth);
		}
	};

	// The time a drag on the ruler was released on. Selecting it must not move
	// the ruler under the pointer that has just let go of it.
	let scrubSelection: number | undefined;

	// Follow the selected time wherever it was set: the keyboard, the buttons
	// around the ruler, the URL, the animation. A strip being dragged is left
	// alone: the time trails the finger on purpose, and following it would pull
	// the strip back. So is a wide ruler under a running animation, whose loop
	// would drag it back and forth; the strip of a narrow screen has no other
	// playhead than its centre line, and follows each frame at once.
	$effect(() => {
		const selected = $time.getTime();
		untrack(() => {
			if (stripScrubbing) return;
			if (preview.getTime() !== selected) preview = new Date(selected);
			const own = selected === scrubSelection;
			scrubSelection = undefined;
			if (own || barScrubbing || (desktop.current && $animating)) return;
			keepInView($time, !$animating);
		});
	});

	/** Select `date`; a locked run that does not reach it leaves the selection where it was. */
	const select = async (date: Date) => {
		preview = new Date(date);
		if (await selectTime(date)) return;
		scrubSelection = undefined;
		preview = new Date($time);
		keepInView(preview);
	};

	// A hand on the timeline takes it over from a running animation, which
	// would keep moving the time away from under it. The animation stops on
	// this (see animate-button.svelte).
	const pauseAnimation = () => {
		if ($animating) $animating = false;
	};

	// ── Pointer on a wide screen: hover, click and drag ─────────────────────
	// Where the pointer is over the ruler, in px from its left edge; undefined
	// while it is elsewhere
	let hoverX: number | undefined = $state();
	const hoveredTick = $derived(
		hoverX === undefined ? undefined : tickAt(ticks, hoverX + scrollLeft - inset, timelineWidth)
	);
	let hoverInside = false;

	// Holding the mouse down on the ruler drags the playhead: the map follows
	// from the caches (see scrubTo), and the release settles on the exact step
	// under the pointer.
	let barScrubbing = false;
	let scrubMoved = false;
	// The click that ends a drag released on the ruler is not a selection
	let swallowClick = false;

	// The map follows a drag once per frame, however many pointer or scroll
	// events the frame brought
	let scrubFrame = 0;
	const requestScrub = () => {
		scrubFrame ||= requestAnimationFrame(() => {
			scrubFrame = 0;
			if (barScrubbing && hoveredTick && hoverX !== undefined) {
				scrubTo(timeAt(ticks, hoverX + scrollLeft - inset, timelineWidth), hoveredTick, residency);
			} else if (stripScrubbing && scroller) {
				scrubTo(timeAt(ticks, scroller.scrollLeft, timelineWidth), preview, residency);
			}
		});
	};
	const cancelScrub = () => {
		// Only with a frame pending: the server renders (and destroys) this too
		if (scrubFrame) cancelAnimationFrame(scrubFrame);
		scrubFrame = 0;
	};

	const endBarScrub = (event: MouseEvent) => {
		if (!barScrubbing) return;
		barScrubbing = false;
		cancelScrub();
		endScrub();
		if (scrubMoved) {
			scrubMoved = false;
			// Only a release on the ruler is followed by a click on it: expecting
			// one after a release elsewhere would swallow the next real click
			swallowClick = !!ruler?.contains(event.target as Node);
			// Settle on the nearest valid step the regular way (model run
			// included), loading it if it was not cached
			const step = hoveredTick ? (findTimeStep(hoveredTick, $timeSteps) ?? hoveredTick) : undefined;
			if (step) {
				scrubSelection = step.getTime();
				void select(new Date(step));
			}
		}
		if (!hoverInside) hoverX = undefined;
	};

	// ── The strip of a narrow screen ────────────────────────────────────────
	// The strip is dragged instead of the playhead: while it moves, the map
	// follows from the caches and the label shows the tick under the centre.
	let stripScrubbing = $state(false);
	// A mouse dragging the strip, where a narrow window has no touch
	let mouseDown = false;

	// The tick under the centre line follows the visitor's scroll
	const onStripScroll = () => {
		if (programmaticScroll || !scroller) return;
		const centre = tickAt(ticks, scroller.scrollLeft, timelineWidth);
		if (centre && centre.getTime() !== preview.getTime()) preview = new Date(centre);
		if (!stripScrubbing) {
			stripScrubbing = true;
			beginScrub();
		}
		requestScrub();
	};

	let resizeTimeout: ReturnType<typeof setTimeout> | undefined;
	let scrollEndTimeout: ReturnType<typeof setTimeout> | undefined;

	// A scroll has come to rest. One this component started just ends; the
	// visitor's own selects the step it stopped at and snaps to it.
	const onScrollSettled = () => {
		clearTimeout(scrollEndTimeout);
		if (stripScrubbing && !mouseDown) {
			stripScrubbing = false;
			cancelScrub();
			endScrub();
		}
		if (programmaticScroll) {
			programmaticScroll = false;
			return;
		}
		if (desktop.current || mouseDown) return;
		const step = findTimeStep(preview, $timeSteps) ?? preview;
		void select(new Date(step));
		keepInView(step);
	};

	// Collects the DOM listeners and the observer so they can be torn down
	const listeners = new AbortController();
	const signal = listeners.signal;
	let resizeObserver: ResizeObserver | undefined;

	onMount(() => {
		if (!ruler || !scroller) return;
		const bar = ruler;
		const strip = scroller;

		// From the pointer and the ruler's own box: the same in every browser,
		// under the transform that centres the selector, and whichever child
		// of the ruler the pointer happens to be over
		const pointerX = (event: MouseEvent): number =>
			event.clientX - bar.getBoundingClientRect().left;

		bar.addEventListener(
			'mousemove',
			(event) => {
				if (!desktop.current) return;
				hoverInside = true;
				hoverX = pointerX(event);
				if (barScrubbing) {
					scrubMoved = true;
					requestScrub();
				}
			},
			{ signal }
		);
		bar.addEventListener(
			'mousedown',
			(event) => {
				if (!desktop.current || disabled) return;
				pauseAnimation();
				barScrubbing = true;
				scrubMoved = false;
				beginScrub();
				event.preventDefault();
			},
			{ signal }
		);
		window.addEventListener('mouseup', endBarScrub, { signal });
		// mouseleave, not mouseout: that one also fires on the way onto a child
		bar.addEventListener(
			'mouseleave',
			() => {
				hoverInside = false;
				// A drag that leaves the ruler keeps its last position, so the
				// release settles where the pointer was, not at the ruler's edge
				if (!barScrubbing) hoverX = undefined;
			},
			{ signal }
		);
		bar.addEventListener(
			'click',
			(event) => {
				if (swallowClick) {
					swallowClick = false;
					return;
				}
				if (!desktop.current || disabled) return;
				// From the click itself: a tap comes without a mousemove before it
				let step = tickAt(ticks, pointerX(event) + scrollLeft - inset, timelineWidth);
				if (!step) return;
				// A tick between two steps of the run stands for the nearest of them
				const first = $timeSteps[0];
				const last = $timeSteps[$timeSteps.length - 1];
				if (
					!validTimes.has(step.getTime()) &&
					first &&
					step.getTime() > first.getTime() &&
					step.getTime() < last.getTime()
				) {
					step = findTimeStep(step, $timeSteps) ?? step;
				}
				void select(new Date(step));
			},
			{ signal }
		);

		window.addEventListener(
			'resize',
			() => {
				measure();
				clearTimeout(resizeTimeout);
				resizeTimeout = setTimeout(() => {
					if (!desktop.current) keepInView(preview, false);
				}, 100);
			},
			{ signal }
		);
		resizeObserver = new ResizeObserver(() => {
			measure();
			if (!desktop.current) keepInView(preview, false);
		});
		measure();
		resizeObserver.observe(strip);

		// The scrollend event tells when a scroll is over, but Safari before 26.2
		// has none, and elsewhere not every kind of scroll ends with one. So a
		// scroll also counts as over once no scroll event has come for a moment
		// and no finger is on the strip, which may be resting between swipes.
		let touching = false;
		const awaitScrollEnd = () => {
			clearTimeout(scrollEndTimeout);
			scrollEndTimeout = setTimeout(() => {
				if (!touching) onScrollSettled();
			}, 150);
		};

		// A touch or the wheel takes the timeline over from a scroll of this
		// component that is still running
		const takeOver = () => {
			programmaticScroll = false;
		};

		strip.addEventListener(
			'scroll',
			() => {
				scrollLeft = strip.scrollLeft;
				if (!desktop.current) onStripScroll();
				awaitScrollEnd();
			},
			{ signal }
		);
		strip.addEventListener('scrollend', onScrollSettled, { signal });
		strip.addEventListener('wheel', takeOver, { signal, passive: true });
		strip.addEventListener(
			'touchstart',
			() => {
				touching = true;
				pauseAnimation();
				takeOver();
			},
			{ signal, passive: true }
		);
		for (const type of ['touchend', 'touchcancel'] as const) {
			strip.addEventListener(
				type,
				() => {
					touching = false;
					awaitScrollEnd();
				},
				{ signal }
			);
		}

		// A mouse drags the strip the way a finger does
		let dragStartX = 0;
		let dragStartScroll = 0;
		strip.addEventListener(
			'mousedown',
			(event) => {
				if (desktop.current || disabled) return;
				pauseAnimation();
				mouseDown = true;
				takeOver();
				dragStartX = event.pageX;
				dragStartScroll = strip.scrollLeft;
				strip.style.cursor = 'grabbing';
			},
			{ signal }
		);
		// mouseleave too: a button let go outside the strip never reports here
		for (const type of ['mouseup', 'mouseleave'] as const) {
			strip.addEventListener(
				type,
				() => {
					if (desktop.current || !mouseDown) return;
					mouseDown = false;
					strip.style.cursor = '';
					onScrollSettled();
				},
				{ signal }
			);
		}
		strip.addEventListener(
			'mousemove',
			(event) => {
				if (desktop.current || !mouseDown) return;
				event.preventDefault();
				strip.scrollLeft = dragStartScroll - (event.pageX - dragStartX);
			},
			{ signal }
		);
	});

	// A new run redraws the days: measure them, and bring the time back into view
	const unsubscribeMetaJson = metaJson.subscribe(async () => {
		await tick();
		measure();
		keepInView($time, false);
	});

	onDestroy(() => {
		clearTimeout(resizeTimeout);
		clearTimeout(scrollEndTimeout);
		cancelScrub();
		listeners.abort();
		resizeObserver?.disconnect();
		unsubscribeMetaJson();
	});

	// The time label sits on the top edge of the card, right above the playhead
	const PILL =
		'pointer-events-none absolute bottom-full z-30 mb-0.75 -translate-x-1/2 rounded-full px-3 py-1 text-sm leading-none tabular-nums shadow-lg md:px-2.5 md:text-xs';
	const PILL_SELECTED = 'bg-foreground font-semibold text-background';
	// On the outer days: auto margins centre days that do not fill a wide
	// ruler, and are nothing where the days overflow it. A narrow screen has
	// its side padding instead.
	const CENTRED = 'md:first:ml-auto md:last:mr-auto';
	const PILL_PASSING = 'bg-glass/85 ring-1 ring-foreground/10 backdrop-blur-md';
</script>

<div
	bind:this={ruler}
	bind:clientWidth={rulerWidth}
	class="relative h-13 min-w-0 flex-1 {desktop.current && !disabled ? 'cursor-pointer' : ''}"
>
	<!-- The time, in a label on the card. Solid for the selected time; a time
	     the pointer or a drag is passing over shows in glass, for the whole
	     drag: the selected time catches up with it now and then on the way. -->
	{#if !$metaJson}
		<div class="{PILL} left-1/2 {PILL_PASSING}">
			<div class="h-3.5 w-8 animate-pulse rounded bg-foreground/10 md:h-3"></div>
		</div>
	{:else if !desktop.current}
		<div
			class="{PILL} left-1/2 {stripScrubbing || preview.getTime() !== $time.getTime()
				? PILL_PASSING
				: PILL_SELECTED}"
		>
			{formatLocalTime(preview)}
		</div>
	{:else if hoverX !== undefined}
		<div
			transition:fade={{ duration: 150 }}
			style="left: clamp(1.75rem, {hoverX}px, calc(100% - 1.75rem));"
			class="{PILL} {PILL_PASSING} {hoveredTick && hoveredTick.getTime() === $time.getTime()
				? 'font-semibold'
				: ''} {hoveredTick && !validTimes.has(hoveredTick.getTime()) ? 'text-foreground/50' : ''}"
		>
			{hoveredTick ? formatLocalTime(hoveredTick) : ''}
		</div>
	{:else if playheadX !== undefined}
		<div
			transition:fade={{ duration: 150 }}
			style="left: clamp(1.75rem, {playheadX}px, calc(100% - 1.75rem));"
			class="{PILL} {PILL_SELECTED}"
		>
			{formatLocalTime($time)}
		</div>
	{/if}

	<!-- The days. A narrow screen scrolls them under the centre line, and
	     fades them out towards the sides. -->
	<div
		bind:this={scroller}
		class="scrollbar-hide flex h-full touch-pan-x overflow-x-scroll overscroll-x-contain {desktop.current
			? ''
			: 'cursor-grab px-[50%] [mask-image:linear-gradient(to_right,transparent,black_14%,black_86%,transparent)]'}"
	>
		{#if !$metaJson || !$modelRun}
			<!-- Loading skeleton -->
			{#each Array(7) as _, day (day)}
				<div class="relative h-full shrink-0 animate-pulse {CENTRED}" style="width: {dayWidth}px;">
					<div class="flex items-start pt-1.5">
						{#each Array(24) as _, hour (hour)}
							<div
								style="width: {dayWidth / 24}px;"
								class="{TICK_HEIGHT[
									hour === 0 ? 3 : hour % 12 === 0 ? 2 : hour % 3 === 0 ? 1 : 0
								]} border-l-[1.5px] border-foreground/10"
							></div>
						{/each}
					</div>
					<div class="absolute top-5.5 left-1/2 flex -translate-x-1/2 flex-col items-center gap-1">
						<div class="h-3 w-14 rounded bg-foreground/10"></div>
						<div class="h-2.5 w-9 rounded bg-foreground/10"></div>
					</div>
				</div>
			{/each}
		{:else}
			{#each days as day, i (day.start.getTime())}
				<!-- As wide as its ticks: 24 hours, or 23 and 25 when the clocks change -->
				<div
					class="relative h-full shrink-0 {CENTRED}"
					style="width: calc({dayWidth}px * {day.ticks.length} / {ticksPerDay});"
				>
					<div class="flex items-start pt-1.5">
						{#each day.ticks as step, j (step.getTime())}
							{@const cached = residency.get(step.getTime())}
							<div
								style="width: calc({dayWidth}px / {ticksPerDay});"
								class="{TICK_HEIGHT[
									tickLevel(step, quarterHourly, i === 0 && j === 0)
								]} border-l-[1.5px] {!validTimes.has(step.getTime())
									? 'border-foreground/15'
									: cached === 'vram'
										? 'border-blue-500'
										: cached === 'ram'
											? 'border-amber-500'
											: cached === 'partial'
												? PARTIAL_TICK
												: 'border-foreground/60'}"
							></div>
						{/each}
					</div>
					<div
						class="pointer-events-none absolute top-5.5 left-1/2 -translate-x-1/2 text-center leading-none whitespace-nowrap"
					>
						<div
							class="text-[13px] font-medium {day.start.getTime() === today
								? ''
								: 'text-foreground/75'}"
						>
							{DAY_NAMES[day.start.getDay()]}
						</div>
						<div class="mt-1 text-[11px] text-foreground/55 tabular-nums">
							{formatLocalDate(day.start)}
						</div>
					</div>
					{#if day.start.getTime() === today && day.ticks.length}
						<!-- Now, on the scale of the ticks -->
						<div
							style="left: calc({dayWidth}px / {ticksPerDay} * {($now.getTime() -
								day.ticks[0].getTime()) /
								tickMs});"
							class="absolute top-0 z-10 h-4.5 w-0.5 -translate-x-1/2 rounded-b-full bg-orange-500"
							title="Now"
						></div>
					{/if}
				</div>
			{/each}
		{/if}
	</div>

	<!-- The pointer's position -->
	{#if hoverX !== undefined && desktop.current}
		<div
			style="left: {hoverX}px;"
			class="pointer-events-none absolute top-0 z-10 h-4 w-px bg-foreground/40"
		></div>
	{/if}
	<!-- The selected time -->
	{#if playheadX !== undefined}
		<div
			style="left: clamp(1px, {playheadX}px, calc(100% - 1px));"
			class="pointer-events-none absolute top-0 z-20 h-5.5 w-0.75 -translate-x-1/2 rounded-b-full bg-red-600 shadow-[0_0_6px_rgb(220_38_38/0.5)] dark:bg-red-500"
		></div>
	{/if}
</div>
