<script lang="ts">
	import { onDestroy, onMount, tick, untrack } from 'svelte';
	import { SvelteDate, SvelteMap } from 'svelte/reactivity';
	import { fade } from 'svelte/transition';

	import { closestModelRun, domainStep } from '@openmeteo/weather-map-layer';
	import { mode } from 'mode-watcher';
	import { toast } from 'svelte-sonner';

	import { timeSelectorActions } from '#lib/stores/keyboard.js';
	import { desktop, loading } from '#lib/stores/preferences.js';
	import { animating, metaJson, modelRunLocked } from '#lib/stores/time.js';
	import { inProgress, latest, modelRun, now, time } from '#lib/stores/time.js';
	import { selectedDomain } from '#lib/stores/variables.js';

	import AnimateButton from '#lib/components/time/animate-button.svelte';
	import CacheMeter from '#lib/components/time/cache-meter.svelte';
	import PrefetchButton from '#lib/components/time/prefetch-button.svelte';
	import * as Select from '#lib/components/ui/select/index.js';

	import {
		DAY_NAMES,
		MILLISECONDS_PER_DAY,
		MILLISECONDS_PER_HOUR,
		MILLISECONDS_PER_WEEK,
		SCRUB_FADE_MS
	} from '#lib/constants.js';
	import { throttle } from '#lib/helpers.js';
	import {
		changeOMfileURL,
		getTimestepResidency,
		holdRastersBetween,
		releaseRasterHold,
		setRasterFadeMs
	} from '#lib/layers.js';
	import { setRunMetadata, tryGetMetaData } from '#lib/metadata.js';
	import {
		formatISOWithoutTimezone,
		formatLocalDate,
		formatLocalTime,
		formatUTCDate,
		formatUTCDateTime,
		formatUTCOffset,
		formatUTCTime,
		startOfLocalDay
	} from '#lib/time-format.js';
	import { findTimeStep, timelineDays } from '#lib/time-utils.js';
	import { updateUrl } from '#lib/url.js';

	// Disables time selection when loading new OM files
	let disabled = $derived($modelRun === undefined);
	// Tracks the currently selected date for display and navigation
	let currentDate = $state(new Date($time));

	// Reconcile currentDate with external $time changes (e.g. parsed from the URL on
	// load, or jumps from other components). User interactions update currentDate
	// directly before committing to $time, so when they match this is a no-op.
	$effect(() => {
		const timeMs = $time.getTime();
		// Read currentDate untracked so this only reacts to external $time changes.
		// Otherwise mobile drag updates to currentDate would retrigger this effect and
		// snap currentDate back to $time, breaking drag-to-select.
		// While a mobile scrub is live-committing cached steps, $time intentionally
		// trails the finger — reconciling would snap the strip mid-drag.
		if (mobileScrubbing) return;
		if (untrack(() => currentDate.getTime()) !== timeMs) {
			currentDate = new SvelteDate($time);
		}
	});

	// Converts the selected domain's model interval to hours for calculations
	let modelInterval = $derived.by(() => {
		let mI = $selectedDomain.model_interval;

		switch (mI) {
			case 'hourly':
				return 1;
			case '3_hourly':
				return 3;
			case '6_hourly':
				return 6;
			case '12_hourly':
				return 12;
			case 'daily':
				return 24;
			case 'monthly':
				return 720;
			default:
				return 1;
		}
	});

	// Navigate to the previous available time step
	const previousHour = () => {
		let date = new SvelteDate($time);
		if (timeSteps && currentIndex - 1 >= 0) {
			date = timeSteps[currentIndex - 1];
			onDateChange(date);
			centerDateButton(date);
		} else {
			// jump to next model run if available
			if (currentIndex - 1 < 0) {
				date.setTime(date.getTime() - metaFirstResolution);
				onDateChange(date);
			}
		}
	};

	const previousModel = () => {
		const currentIndex = previousModelSteps.findIndex((pMS) =>
			$modelRun ? $modelRun.getTime() === pMS.getTime() : false
		);
		if (currentIndex !== -1) {
			if (currentIndex + 1 < previousModelSteps.length) {
				onModelRunChange(previousModelSteps[currentIndex + 1]);
			} else {
				toast.warning('Already on oldest model run');
			}
		}
		if (
			$modelRun &&
			inProgressReferenceTime &&
			$modelRun.getTime() === inProgressReferenceTime.getTime()
		) {
			onModelRunChange(latestReferenceTime);
		}
	};

	// Navigate to the next available time step
	const nextHour = () => {
		let date = new SvelteDate($time);
		if (timeSteps && currentIndex + 1 <= timeSteps.length - 1) {
			date = timeSteps[currentIndex + 1];
			onDateChange(date);
			centerDateButton(date);
		} else {
			if (timeSteps && currentIndex + 1 > timeSteps.length - 1) {
				if ($modelRun && $modelRun.getTime() < latestReferenceTime.getTime()) {
					date.setTime(date.getTime() + metaLastResolution);
					onDateChange(date);
				} else {
					toast.warning('Already on latest timestep');
				}
			}
		}
	};

	const nextModel = () => {
		const currentIndex = previousModelSteps.findIndex((pMS) =>
			$modelRun ? $modelRun.getTime() === pMS.getTime() : false
		);
		if (currentIndex !== -1) {
			if (currentIndex === 0) {
				if (
					$modelRun &&
					inProgressReferenceTime &&
					inProgressReferenceTime.getTime() !== $modelRun.getTime() &&
					inProgressReferenceTime.getTime() > latestReferenceTime.getTime()
				) {
					onModelRunChange(inProgressReferenceTime);
				} else {
					toast.warning('Already on latest model');
				}
			} else {
				onModelRunChange(previousModelSteps[currentIndex - 1]);
			}
		} else {
			if (
				$modelRun &&
				inProgressReferenceTime &&
				inProgressReferenceTime.getTime() === $modelRun.getTime()
			) {
				toast.warning('Already on in-progress model');
			}
		}
	};

	const previousDay = () => {
		let date = new SvelteDate($time);
		date.setUTCHours(date.getUTCHours() - 24);
		const timeStep = findTimeStep(date, timeSteps);
		if (timeStep) date = new SvelteDate(timeStep);
		onDateChange(date);
		centerDateButton(date);
	};

	const nextDay = () => {
		let date = new SvelteDate($time);
		date.setUTCHours(date.getUTCHours() + 24);
		const timeStep = findTimeStep(date, timeSteps);
		if (timeStep && timeStep.getTime() !== $time.getTime()) {
			date = new SvelteDate(timeStep);
			onDateChange(date);
			centerDateButton(date);
		} else {
			if ($modelRun && $modelRun.getTime() < latestReferenceTime.getTime()) {
				onDateChange(date);
			} else {
				toast.warning('Already on latest timestep');
			}
		}
	};

	const checkClosestModelRun = async () => {
		let timeStep = new Date($time);

		let nearestModelRun = closestModelRun(timeStep, $selectedDomain.model_interval);
		if (nearestModelRun.getTime() > latestReferenceTime.getTime()) {
			nearestModelRun = latestReferenceTime;
		}

		// other than seasonal models, data is not available longer than 7 days
		if ($selectedDomain.model_interval !== 'monthly') {
			// check that requested timeStep is not older than 7 days
			const date7DaysAgo = Date.now() - MILLISECONDS_PER_WEEK;
			if (timeStep.getTime() < date7DaysAgo) {
				toast.warning('Date selected too old, using 7 days ago time');
				const nowTimeStep = domainStep(
					new Date(date7DaysAgo),
					$selectedDomain.time_interval,
					'floor'
				);
				time.set(nowTimeStep);
				timeStep = nowTimeStep;
				updateUrl('time', formatISOWithoutTimezone(nowTimeStep));
			}
		}

		// check that requested time is not newer than the last valid_time in the DomainMetaData when MetaData not latest
		if ($metaJson) {
			if (timeStep.getTime() > metaLastTime.getTime()) {
				// latest is last model available
				if (metaReferenceTime.getTime() >= latestReferenceTime.getTime()) {
					toast.warning('Date selected too new, using latest available time');
					time.set(new Date(metaLastTime));
					timeStep = new Date(metaLastTime);
					updateUrl('time', formatISOWithoutTimezone(metaLastTime));
				}
			}
		}

		let setToModelRun = new SvelteDate($modelRun);

		if (
			nearestModelRun.getTime() > metaReferenceTime.getTime() &&
			nearestModelRun.getTime() <= latestReferenceTime.getTime()
		) {
			setToModelRun = new SvelteDate(nearestModelRun);
		} else if ($modelRun && timeStep.getTime() < $modelRun.getTime()) {
			setToModelRun = new SvelteDate(nearestModelRun);
		} else {
			if ($modelRun && latestReferenceTime.getTime() === $modelRun.getTime()) {
				updateUrl('model_run', undefined); // remove model_run from url when on latest
			} else if (
				$modelRun &&
				timeStep.getTime() > metaReferenceTime.getTime() &&
				metaReferenceTime.getTime() > $modelRun.getTime()
			) {
				setToModelRun = new SvelteDate(metaReferenceTime);
			} else if (timeStep.getTime() < metaReferenceTime.getTime()) {
				if ($modelRun && $modelRun.getTime() < nearestModelRun.getTime()) {
					setToModelRun = new SvelteDate(nearestModelRun);
				}
			}
		}

		if (!$modelRunLocked && $modelRun && setToModelRun.getTime() !== $modelRun.getTime()) {
			const requestedRun = new Date(setToModelRun);
			const requestedDomain = $selectedDomain.value;
			$modelRun = requestedRun;
			const meta = await tryGetMetaData();
			if (
				$selectedDomain.value !== requestedDomain ||
				$modelRun?.getTime() !== requestedRun.getTime()
			)
				return;
			if (meta) {
				setRunMetadata(meta);
			} else {
				// Failed load already toasted; fall back to the latest run
				$time = new Date(latestReferenceTime);
				$modelRun = new Date(latestReferenceTime);
				setRunMetadata($latest);
			}
			if ($modelRun.getTime() !== latestReferenceTime.getTime()) {
				updateUrl('model_run', formatISOWithoutTimezone($modelRun));
			} else {
				updateUrl('model_run', undefined);
			}
		} else {
			updateUrl();
		}
	};

	// updates the selected time and synchronizes with URL and OM file
	const onDateChange = async (date: Date) => {
		if ($modelRunLocked) {
			if (date.getTime() < metaFirstTime.getTime()) {
				toast.warning("Model run locked, can't go before first time");
				currentDate = new SvelteDate($time);
				centerDateButton(currentDate);
				return;
			}
			if (date.getTime() > metaLastTime.getTime()) {
				toast.warning("Model run locked, can't go after last time");
				currentDate = new SvelteDate($time);
				centerDateButton(currentDate);
				return;
			}
		}

		$time = new SvelteDate(date);
		// A copy: the date handed in can be one of the timeline's own ticks
		currentDate = new SvelteDate(date);
		updateUrl('time', formatISOWithoutTimezone($time));
		await checkClosestModelRun();
		changeOMfileURL();
	};

	// changes the selected model run and updates available time steps
	const onModelRunChange = async (step: Date) => {
		const previousModelRun = $modelRun;
		const previousLocked = $modelRunLocked;
		$loading = true;
		$modelRunLocked = true;
		const requestedDomain = $selectedDomain.value;
		$modelRun = step;
		const meta = await tryGetMetaData();
		if ($selectedDomain.value !== requestedDomain || $modelRun?.getTime() !== step.getTime())
			return;
		if (!meta) {
			// Failed load already toasted; put the selection back where it was
			$modelRun = previousModelRun;
			$modelRunLocked = previousLocked;
			$loading = false;
			return;
		}
		setRunMetadata(meta);

		let closestTime = new SvelteDate($modelRun);
		for (const vT of meta.valid_times) {
			const validTime = new Date(vT);
			if (validTime.getTime() <= $time.getTime()) {
				closestTime.setTime(validTime.getTime());
			}
		}

		onDateChange(closestTime);

		if ($modelRun.getTime() !== latestReferenceTime.getTime()) {
			updateUrl('model_run', formatISOWithoutTimezone($modelRun));
		} else {
			updateUrl('model_run', undefined);
		}

		await tick();
		measureTimeline();
	};

	const jumpToCurrentTime = () => {
		let date = new SvelteDate($now);
		// Snap to the next available step at or after now (valid_times is sorted
		// ascending). Falls back to the nearest step when now is past the last step.
		const nextStep = timeSteps?.find((tS) => tS.getTime() >= date.getTime());
		if (nextStep) {
			date = new SvelteDate(nextStep);
		} else {
			const timeStep = findTimeStep(date, timeSteps);
			if (timeStep) date = new SvelteDate(timeStep);
		}
		onDateChange(date);
		centerDateButton(date);
	};

	const toggleModelRunLock = () => {
		$modelRunLocked = !$modelRunLocked;
		toast.info($modelRunLocked ? 'Model run locked' : 'Model run unlocked');
	};

	const setLatestModelRun = () => {
		if ($modelRun && $modelRun.getTime() === latestReferenceTime.getTime()) {
			toast.warning('Already on latest model run');
		} else {
			onModelRunChange(latestReferenceTime);
		}
	};

	// throttled versions of the navigation functions
	const throttledPreviousHour = throttle(previousHour, 150);
	const throttledNextHour = throttle(nextHour, 150);
	const throttledPreviousDay = throttle(previousDay, 150);
	const throttledNextDay = throttle(nextDay, 150);
	const throttledPreviousModel = throttle(previousModel, 250);
	const throttledNextModel = throttle(nextModel, 250);

	$effect(() => {
		timeSelectorActions.set({
			previousHour: throttledPreviousHour,
			nextHour: throttledNextHour,
			previousDay: throttledPreviousDay,
			nextDay: throttledNextDay,
			previousModel: throttledPreviousModel,
			nextModel: throttledNextModel,
			jumpToCurrentTime,
			toggleModelRunLock,
			setLatestModelRun,
			timeNavigationDisabled: disabled
		});
		return () => timeSelectorActions.set({});
	});

	const latestReferenceTime = $derived(new Date($latest?.reference_time as string));

	const metaReferenceTime = $derived(new Date($metaJson?.reference_time as string));

	const metaFirstTime = $derived(new Date($metaJson?.valid_times[0] as string));
	const metaFirstResolution = $derived.by(() => {
		// Fall back to a 1-hour step for runs that expose a single valid time.
		if (!$metaJson || $metaJson.valid_times.length < 2) return MILLISECONDS_PER_HOUR;
		const metaSecondTime = new Date($metaJson.valid_times[1] as string);
		return metaSecondTime.getTime() - metaFirstTime.getTime();
	});
	const metaFirstResolutionHours = $derived(metaFirstResolution / MILLISECONDS_PER_HOUR);

	const metaLastTime = $derived(
		new Date($metaJson?.valid_times[$metaJson?.valid_times.length - 1] as string)
	);
	const metaLastResolution = $derived.by(() => {
		// Fall back to a 1-hour step for runs that expose a single valid time.
		if (!$metaJson || $metaJson.valid_times.length < 2) return MILLISECONDS_PER_HOUR;
		const metaSecondToLastTime = new Date(
			$metaJson.valid_times[$metaJson.valid_times.length - 2] as string
		);
		return metaLastTime.getTime() - metaSecondToLastTime.getTime();
	});

	// A run on a quarter-hourly grid gets a tick per quarter, on days twice as wide
	const quarterHourly = $derived(metaFirstResolutionHours === 0.25);
	const ticksPerDay = $derived(quarterHourly ? 96 : 24);
	// Calculates the pixel width of each day in the calendar based on time interval
	let dayWidth = $derived(quarterHourly ? 340 : 170);
	const tickMs = $derived(MILLISECONDS_PER_DAY / ticksPerDay);

	const timeSteps = $derived(
		$metaJson?.valid_times.map((validTime: string) => new SvelteDate(validTime))
	);

	const currentIndex = $derived(
		timeSteps ? timeSteps.findLastIndex((tS) => tS.getTime() <= $time.getTime()) : 0
	);

	const unsubscribeMetaJson = metaJson.subscribe(async () => {
		await tick();
		measureTimeline();
		centerDateButton($time, false);
	});

	// The local days of the run, each with the ticks drawn in it (see timelineDays)
	const days = $derived(timelineDays(timeSteps, tickMs));

	// Every tick of the timeline, in the order they are drawn
	const timeStepsComplete = $derived(days.flatMap((day) => day.ticks));

	// The times the run has data for
	const validTimes = $derived(new Set(timeSteps?.map((timeStep) => timeStep.getTime())));

	const today = $derived(startOfLocalDay($now).getTime());

	// Longer ticks on the hours a scale is read by. By the clock, not by counting
	// ticks: a day has 23 or 25 hours when the clocks change.
	const tickHeight = (tick: Date, first: boolean): string => {
		const hour = tick.getHours();
		if (quarterHourly) {
			if (tick.getMinutes() !== 0) return 'h-1.25';
			return hour % 4 === 0 && !first ? 'h-3.25' : 'h-2.5';
		}
		if (hour === 0 && !first) return 'h-4 md:h-6';
		if (hour % 12 === 0 && !first) return 'h-3 md:h-3.25';
		return hour % 3 === 0 ? 'h-2 md:h-2.5' : 'h-1.25';
	};

	// state variables for mouse interaction and scrolling behavior
	let isDown = $state(false);
	let startX = $state(0);
	let startY = $state(0);
	let scrollLeft = $state(0);
	let scrollTop = $state(0);
	// True while a scroll this component started is running: the positions it
	// passes through are not the visitor's choice
	let programmaticScroll = false;

	// Scroll the timeline to `left`. Only a scroll that moves is announced: one
	// that would not move fires no scroll (end) event to end the announcement.
	const scrollDays = (left: number, smooth: boolean) => {
		if (!dayContainer) return;
		const max = dayContainer.scrollWidth - dayContainer.clientWidth;
		const target = Math.min(Math.max(left, 0), max);
		if (Math.abs(target - dayContainer.scrollLeft) < 1) return;
		programmaticScroll = true;
		dayContainer.scrollTo({ left: target, behavior: smooth ? 'smooth' : 'instant' });
	};

	const centerDateButton = (date: Date, smooth = true) => {
		if (!dayContainer) return;
		const index = timeStepsComplete.findIndex((tSC) => tSC.getTime() === date.getTime());
		if (index === -1) return;
		if (desktop.current) {
			if (timelineWidth > hoursHoverContainerWidth) {
				if (currentPercentage > 0.66) {
					scrollDays(-(0.66 - currentTotalPercentage) * hoursHoverContainerWidth, smooth);
				}
				if (currentPercentage < 0.33) {
					scrollDays(-(0.33 - currentTotalPercentage) * hoursHoverContainerWidth, smooth);
				}
			}
		} else {
			// The side padding puts the start of the timeline under the centre line
			scrollDays((index / timeStepsComplete.length) * timelineWidth, smooth);
		}
	};

	// Where the pointer is over the bar, in px from its left edge; undefined
	// while it is elsewhere
	let hoverX: number | undefined = $state();

	let dayContainer: HTMLElement | undefined = $state();
	let dayContainerScrollLeft: number = $state(0);
	// Width of the days as drawn, without the side padding of the mobile layout
	let timelineWidth: number = $state(0);

	let hoursHoverContainer: HTMLElement | undefined = $state();
	let hoursHoverContainerWidth: number = $state(0);

	let percentageVisible = $derived(hoursHoverContainerWidth / timelineWidth);

	// Read the scroll position and the drawn width of the days. From the days'
	// own boxes: whether scrollWidth counts the end padding differs by browser.
	const measureTimeline = () => {
		if (!dayContainer) return;
		dayContainerScrollLeft = dayContainer.scrollLeft;
		const first = dayContainer.firstElementChild;
		const last = dayContainer.lastElementChild;
		timelineWidth =
			first && last ? last.getBoundingClientRect().right - first.getBoundingClientRect().left : 0;
	};

	// The tick drawn `x` px from the start of the timeline. Ticks sit on the left
	// edge of their slot, so the nearest one; past either end, the outermost.
	const timeStepAt = (x: number): SvelteDate | undefined => {
		const count = timeStepsComplete.length;
		if (!count || !timelineWidth) return undefined;
		const index = Math.round((count * x) / timelineWidth);
		return timeStepsComplete[Math.min(Math.max(index, 0), count - 1)];
	};

	let hoveredHour = $derived(
		hoverX === undefined ? undefined : timeStepAt(hoverX + dayContainerScrollLeft)
	);

	// The time `x` px from the start of the timeline, between the ticks as well
	const timeAt = (x: number): number | undefined => {
		const count = timeStepsComplete.length;
		if (!count || !timelineWidth) return undefined;
		const position = Math.min(Math.max((count * x) / timelineWidth, 0), count - 1);
		const index = Math.floor(position);
		const start = timeStepsComplete[index].getTime();
		const end = timeStepsComplete[Math.min(index + 1, count - 1)].getTime();
		return start + (end - start) * (position - index);
	};

	let currentTimeStep = $derived(
		timeStepsComplete
			? timeStepsComplete.find((tS: Date) => tS.getTime() === $time.getTime())
			: undefined
	);

	let currentTotalPercentage = $derived(
		!desktop.current
			? 0.5
			: currentTimeStep && timeStepsComplete
				? timeStepsComplete.indexOf(currentTimeStep) / timeStepsComplete.length / percentageVisible
				: 0
	);

	let currentPosition = $derived(
		currentTotalPercentage * hoursHoverContainerWidth - dayContainerScrollLeft
	);

	let currentPercentage = $derived(currentPosition / hoursHoverContainerWidth);

	const timeValid = (date: Date | undefined) => !!date && validTimes.has(date.getTime());

	let resizeTimeout: ReturnType<typeof setTimeout> | undefined;
	let scrollEndTimeout: ReturnType<typeof setTimeout> | undefined;
	const horizontalScrollSpeed = 1;

	// Collects DOM listeners + the observer so they can be torn down on destroy.
	const listenerController = new AbortController();
	const signal = listenerController.signal;
	let resizeObserver: ResizeObserver | undefined;

	onMount(() => {
		if (hoursHoverContainer) {
			const hoverContainer = hoursHoverContainer;
			// From the pointer and the bar's own box: the same in every browser,
			// under the transform that centres the bar, and whichever child of the
			// bar the pointer happens to be over
			const pointerX = (e: MouseEvent): number =>
				e.clientX - hoverContainer.getBoundingClientRect().left;

			hoverContainer.addEventListener(
				'mousemove',
				(e) => {
					hoverInside = true;
					hoverX = pointerX(e);
					if (isScrubbing) {
						scrubDidMove = true;
						moveHold(hoverX + dayContainerScrollLeft);
						throttledScrub();
					}
				},
				{ signal }
			);
			hoverContainer.addEventListener(
				'mousedown',
				(e) => {
					if (!desktop.current || disabled) return;
					isScrubbing = true;
					scrubDidMove = false;
					// Snappier blends while the pointer drags the playhead around
					setRasterFadeMs(SCRUB_FADE_MS);
					e.preventDefault();
				},
				{ signal }
			);
			window.addEventListener('mouseup', endScrub, { signal });
			// mouseleave, not mouseout: that one also fires on the way onto a child
			hoverContainer.addEventListener(
				'mouseleave',
				() => {
					hoverInside = false;
					// A drag that leaves the timeline keeps its last position, so the
					// release settles where the pointer was, not at the strip's edge
					if (!isScrubbing) hoverX = undefined;
				},
				{ signal }
			);
			hoverContainer.addEventListener(
				'click',
				(e) => {
					// A drag-scrub already settled on mouseup; this click is its tail end
					if (scrubDidMove) {
						scrubDidMove = false;
						return;
					}
					if (!desktop.current) return;
					// From the click itself: a tap comes without a mousemove before it
					let timeStep = timeStepAt(pointerX(e) + dayContainerScrollLeft);
					if (!timeStep) return;

					if (
						!timeValid(timeStep) &&
						timeStep.getTime() > metaFirstTime.getTime() &&
						timeStep.getTime() < metaLastTime.getTime()
					) {
						const foundTimeStep = findTimeStep(timeStep, timeSteps);
						if (foundTimeStep) timeStep = new SvelteDate(foundTimeStep);
					}
					currentDate = new SvelteDate(timeStep);
					onDateChange(timeStep);
					centerDateButton(timeStep);
				},
				{ signal }
			);
		}

		window.addEventListener(
			'resize',
			() => {
				measureTimeline();

				clearTimeout(resizeTimeout);
				resizeTimeout = setTimeout(() => {
					if (dayContainer && !desktop.current) centerDateButton(currentDate, false);
				}, 100);
			},
			{ signal }
		);

		resizeObserver = new ResizeObserver(() => {
			measureTimeline();
			if (!desktop.current) centerDateButton(currentDate, false);
		});

		// The tick under the centre line follows the visitor's scroll (mobile)
		const onScroll = () => {
			if (programmaticScroll || !dayContainer) return;
			const timeStep = timeStepAt(dayContainer.scrollLeft);
			if (timeStep && timeStep.getTime() !== currentDate.getTime()) {
				currentDate = new SvelteDate(timeStep);
			}

			// Live scrub: follow the drag on the nearest cached step
			if (!mobileScrubbing) {
				mobileScrubbing = true;
				setRasterFadeMs(SCRUB_FADE_MS);
			}
			moveHold(dayContainer.scrollLeft);
			throttledMobileScrub();
		};

		// A scroll has come to rest. One this component started just ends; the
		// visitor's own selects the step it stopped at and snaps to it.
		const onScrollSettled = () => {
			clearTimeout(scrollEndTimeout);
			if (mobileScrubbing && !isDown) {
				mobileScrubbing = false;
				setRasterFadeMs(); // restore the default blend duration
				releaseHold();
			}
			if (programmaticScroll) {
				programmaticScroll = false;
				return;
			}
			if (desktop.current || isDown) return;
			const timeStep = findTimeStep(currentDate, timeSteps);
			if (timeStep) currentDate = new SvelteDate(timeStep);
			onDateChange(currentDate);
			centerDateButton(currentDate);
		};

		// The scrollend event tells when a scroll is over, but Safari before 26.2
		// has none, and elsewhere not every kind of scroll ends with one. So a
		// scroll also counts as over once no scroll event has come for a moment
		// and no finger is on the timeline, which may be resting between swipes.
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

		if (dayContainer) {
			measureTimeline();
			resizeObserver.observe(dayContainer);

			dayContainer.addEventListener(
				'scroll',
				() => {
					if (dayContainer) dayContainerScrollLeft = dayContainer.scrollLeft;
					if (!desktop.current) onScroll();
					awaitScrollEnd();
				},
				{ signal }
			);
			dayContainer.addEventListener('scrollend', onScrollSettled, { signal });
			dayContainer.addEventListener('wheel', takeOver, { signal, passive: true });
			dayContainer.addEventListener(
				'touchstart',
				() => {
					touching = true;
					takeOver();
				},
				{ signal, passive: true }
			);
			for (const type of ['touchend', 'touchcancel'] as const) {
				dayContainer.addEventListener(
					type,
					() => {
						touching = false;
						awaitScrollEnd();
					},
					{ signal }
				);
			}
			dayContainer.addEventListener(
				'mousedown',
				(e) => {
					if (!desktop.current) {
						if (!dayContainer) return;
						isDown = true;
						takeOver();
						startX = e.pageX - dayContainer.offsetLeft;
						startY = e.pageY - dayContainer.offsetTop;
						scrollLeft = dayContainer.scrollLeft;
						scrollTop = dayContainer.scrollTop;
						if (dayContainer) dayContainer.style.cursor = 'grabbing';
					}
				},
				{ signal }
			);
			// mouseleave too: a button let go outside the timeline never reports here
			for (const type of ['mouseup', 'mouseleave'] as const) {
				dayContainer.addEventListener(
					type,
					() => {
						if (!desktop.current && isDown) {
							isDown = false;
							if (dayContainer) dayContainer.style.cursor = 'grab';
							onScrollSettled();
						}
					},
					{ signal }
				);
			}
			dayContainer.addEventListener(
				'mousemove',
				(e) => {
					if (!desktop.current) {
						if (!isDown || !dayContainer) return;
						e.preventDefault();
						const x = e.pageX - dayContainer.offsetLeft;
						const y = e.pageY - dayContainer.offsetTop;
						const walkX = (x - startX) * horizontalScrollSpeed;
						const walkY = (y - startY) * horizontalScrollSpeed;
						dayContainer.scrollLeft = scrollLeft - walkX;
						dayContainer.scrollTop = scrollTop - walkY;
					}
				},
				{ signal }
			);
		}
	});

	onMount(() => {
		pollResidency();
		residencyTimer = setInterval(pollResidency, 1000);
	});

	onDestroy(() => {
		clearTimeout(resizeTimeout);
		clearTimeout(scrollEndTimeout);
		if (residencyTimer) clearInterval(residencyTimer);
		listenerController.abort();
		resizeObserver?.disconnect();
		unsubscribeMetaJson();
	});

	// ── Click-hold scrubbing ────────────────────────────────────────────────
	// Holding the mouse down on the timeline drags the playhead: while dragging
	// it snaps to the nearest *cached* timestep (instant feedback from
	// VRAM/RAM), and on release settles on the exact step under the cursor.
	// Between two cached steps the map does not snap: it shows their blend,
	// which follows the pointer.
	let isScrubbing = false;
	let scrubDidMove = false;
	let hoverInside = false;

	/** Nearest cached (VRAM/RAM) step; falls back to the nearest valid step. */
	const nearestCachedStep = (target: Date): Date | undefined => {
		let chosen: Date | undefined;
		let bestDistance = Infinity;
		for (const step of timeSteps ?? []) {
			if (!residency.has(step.getTime())) continue;
			const distance = Math.abs(step.getTime() - target.getTime());
			if (distance < bestDistance) {
				bestDistance = distance;
				chosen = step;
			}
		}
		return chosen ?? findTimeStep(target, timeSteps) ?? undefined;
	};

	/** Lightweight mid-drag commit: map + URL only, no model-run juggling. */
	const commitScrubTime = (chosen: Date) => {
		if (chosen.getTime() === $time.getTime()) return;
		$time = new SvelteDate(chosen);
		updateUrl('time', formatISOWithoutTimezone($time));
		changeOMfileURL();
	};

	/** The steps around `timeMs` and how far it lies between them, when both are cached. */
	const cachedPairAt = (
		timeMs: number | undefined
	): { from: Date; to: Date; factor: number } | undefined => {
		if (timeMs === undefined || !timeSteps) return undefined;
		const next = timeSteps.findIndex((step) => step.getTime() > timeMs);
		if (next <= 0) return undefined;
		const from = timeSteps[next - 1];
		const to = timeSteps[next];
		if (!residency.has(from.getTime()) || !residency.has(to.getTime())) return undefined;
		return { from, to, factor: (timeMs - from.getTime()) / (to.getTime() - from.getTime()) };
	};

	/** First step of the pair the map is held between, while a scrub holds one. */
	let heldFrom: number | undefined;

	const releaseHold = () => {
		if (heldFrom === undefined) return;
		heldFrom = undefined;
		releaseRasterHold();
	};

	/** Every pointer move in between: the blend follows it within the held pair. */
	const moveHold = (x: number) => {
		const pair = cachedPairAt(timeAt(x));
		if (pair && pair.from.getTime() === heldFrom) {
			holdRastersBetween(pair.from, pair.to, pair.factor);
		}
	};

	/**
	 * Scrub to `x` px from the start of the timeline: hold the map between the
	 * two cached steps around it, or else snap to the cached step nearest to
	 * `target`. Returns the step the selected time went to.
	 */
	const scrubTo = (x: number, target: Date): Date | undefined => {
		const pair = cachedPairAt(timeAt(x));
		if (pair && holdRastersBetween(pair.from, pair.to, pair.factor)) {
			heldFrom = pair.from.getTime();
			const nearer = pair.factor < 0.5 ? pair.from : pair.to;
			commitScrubTime(nearer);
			return nearer;
		}
		releaseHold();
		const chosen = nearestCachedStep(target);
		if (chosen) commitScrubTime(chosen);
		return chosen;
	};

	const throttledScrub = throttle(() => {
		const target = hoveredHour;
		if (!target || hoverX === undefined) return;
		const chosen = scrubTo(hoverX + dayContainerScrollLeft, target);
		if (chosen) currentDate = new SvelteDate(chosen);
	}, 80);

	// Mobile drags the strip instead of the cursor: while it moves, the map
	// follows the nearest cached step live (the strip label keeps tracking the
	// finger; the reconcile effect is suppressed for the duration).
	let mobileScrubbing = false;
	const throttledMobileScrub = throttle(() => {
		if (!mobileScrubbing || !dayContainer) return;
		scrubTo(dayContainer.scrollLeft, currentDate);
	}, 120);

	const endScrub = () => {
		if (!isScrubbing) return;
		isScrubbing = false;
		setRasterFadeMs(); // restore the default blend duration
		releaseHold();
		if (scrubDidMove) {
			// Settle on the exact nearest valid step through the full path
			// (model-run checks included), loading it if it wasn't cached.
			const target = hoveredHour;
			const step = target ? (findTimeStep(target, timeSteps) ?? target) : undefined;
			if (step) onDateChange(new SvelteDate(step));
		}
		if (!hoverInside) hoverX = undefined;
	};

	// Cache residency per valid time: which timesteps sit decoded in RAM and
	// which additionally have their texture in VRAM (tinted tick marks).
	const residency = new SvelteMap<number, 'ram' | 'vram'>();
	let residencyTimer: ReturnType<typeof setInterval> | undefined;
	const pollResidency = () => {
		if (!timeSteps || timeSteps.length === 0) return;
		const states = getTimestepResidency(timeSteps);
		// Only changed entries are written: every write re-renders its tick mark,
		// and a wholesale rebuild would redraw the whole strip once a second
		for (let i = 0; i < timeSteps.length; i++) {
			const key = timeSteps[i].getTime();
			const state = states[i];
			if (state === 'none') {
				if (residency.has(key)) residency.delete(key);
			} else if (residency.get(key) !== state) {
				residency.set(key, state);
			}
		}
	};

	let previousModelSteps = $derived.by(() => {
		const previousModels = [];
		for (let day of Array.from({ length: Math.floor((6.9 * 24) / modelInterval) }, (_, i) => i)) {
			const date = new SvelteDate(latestReferenceTime);
			date.setUTCMinutes(0);
			date.setUTCSeconds(0);
			date.setUTCMilliseconds(0);
			date.setUTCHours(date.getUTCHours() - day * modelInterval);
			previousModels.push(date);
		}
		return previousModels;
	});

	let inProgressReferenceTime = $derived(
		$inProgress?.reference_time &&
			$latest?.reference_time &&
			$inProgress?.reference_time !== $latest?.reference_time
			? new Date($inProgress?.reference_time)
			: undefined
	);
</script>

<div
	class="time-selector-container fixed bottom-0 w-full md:w-[unset] md:max-w-[75vw] -translate-x-1/2 left-1/2 z-40 {disabled
		? 'text-foreground/50 cursor-not-allowed'
		: ''}"
>
	<div
		class="duration-500 select-none opacity-100 translate-y-0 {disabled
			? 'pointer-events-none'
			: ''}"
	>
		<!-- Hover container -->
		<div
			bind:this={hoursHoverContainer}
			bind:clientWidth={hoursHoverContainerWidth}
			class="absolute {!desktop.current
				? 'pointer-events-none'
				: ''} bottom-5 w-full h-8.5 z-20 cursor-pointer duration-500"
		>
			<!-- Hover Tooltip -->
			{#if $metaJson}
				{#if hoverX !== undefined && desktop.current}
					<!-- pointer-events-none on both labels: they hang into the bar,
					     and must not take the pointer off it -->
					<div
						transition:fade={{ duration: 200 }}
						style="left: calc({hoverX}px - 33px);"
						class="absolute pointer-events-none shadow-md -top-8 p-0.5 w-16.5 text-center rounded bg-glass/75 backdrop-blur-sm {hoveredHour &&
						currentTimeStep &&
						currentTimeStep.getTime() === hoveredHour.getTime()
							? 'font-bold'
							: ''}"
					>
						<div class="relative {!timeValid(hoveredHour) ? 'text-foreground/50' : ''}">
							{#if hoveredHour}
								{formatLocalTime(hoveredHour)}
							{/if}
							<div
								class="-z-10 absolute -bottom-2 w-3 h-3 bg-glass/75 backdrop-blur-sm rotate-45 -translate-x-1/2 left-1/2"
								style="clip-path: polygon(0% 100%, 100% 100%, 100% 0%);"
							></div>
						</div>
					</div>
				{:else if currentTimeStep}
					<!-- Current Tooltip -->
					<div
						transition:fade={{ duration: 200 }}
						style="left: clamp(-28px, calc({desktop.current
							? currentPosition - 33
							: 0.5 * hoursHoverContainerWidth - 33}px), calc(100% - 38px));"
						class="absolute pointer-events-none md:bg-glass/75 md:shadow-md md:backdrop-blur-sm rounded {!desktop.current
							? '-top-2 rounded-none!'
							: '-top-6'} p-0.5 w-16.5 text-center"
					>
						<div class="relative duration-500 {!disabled ? 'text-foreground' : ''}">
							{#if currentTimeStep}
								{#if desktop.current}
									<div class="font-bold">
										{formatLocalTime(currentTimeStep!)}
									</div>
								{:else}
									<div class={$time.getTime() === currentDate.getTime() ? 'font-bold' : ''}>
										{formatLocalTime(currentDate)}
									</div>
								{/if}
							{/if}
							{#if disabled && desktop.current}
								<div
									transition:fade={{ duration: 200 }}
									class="-z-10 absolute -bottom-2 w-3 h-3 bg-glass/75 rotate-45 backdrop-blur-sm -translate-x-1/2 left-1/2"
									style="clip-path: polygon(0% 100%, 100% 100%, 100% 0%);"
								></div>
							{/if}
						</div>
					</div>
				{/if}
			{:else if desktop.current}
				<!-- Loading skeleton tooltip -->
				<div
					transition:fade={{ duration: 200 }}
					class="absolute flex items-center justify-center bg-glass/75 h-4.5 backdrop-blur-sm -top-6 rounded-none! p-0.5 w-16.5 text-center"
					style="left: clamp(-4px, calc(50% - 33px), calc(100% - 70px));"
				>
					<div class="h-3 w-8 bg-foreground/10 rounded animate-pulse"></div>
				</div>
			{:else}{/if}
		</div>
		<!-- Animation Controls -->
		<div
			class="-top-4.5 h-4.5 z-10 left-0 absolute flex rounded-t-lg items-center px-2 gap-0.5 bg-glass/65 backdrop-blur-sm"
		>
			<AnimateButton />
		</div>
		<!-- Model Run Selection Dropdown -->
		<div
			class="-top-4.5 h-4.5 z-10 right-0 absolute flex rounded-t-lg items-center px-2 gap-0.5 bg-glass/65 backdrop-blur-sm"
		>
			<CacheMeter />
			<PrefetchButton />

			<Select.Root
				type="single"
				value={$modelRun ? $modelRun.getTime().toString() : ''}
				onValueChange={(v) => {
					if (v) {
						const timestamp = parseInt(v);
						const selectedDate = new Date(timestamp);
						onModelRunChange(selectedDate);
					}
				}}
			>
				<Select.Trigger
					class="h-4.5! text-xs pl-1.5 pr-0.75 py-0 gap-1 border-none bg-transparent shadow-none hover:bg-accent/50 focus-visible:ring-0 focus-visible:ring-offset-0 cursor-pointer"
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
					class="left-5 border-none max-h-60 bg-glass/65 backdrop-blur-sm"
					sideOffset={4}
					align="end"
				>
					{#if inProgressReferenceTime && $modelRun}
						<Select.Item
							value={inProgressReferenceTime.getTime().toString()}
							label={`IP ${formatUTCDate(inProgressReferenceTime)} ${formatUTCTime(inProgressReferenceTime)}`}
							class="cursor-pointer border-l-4 border-l-orange-600 dark:border-l-orange-400 [&_svg]:text-orange-600 dark:[&_svg]:text-orange-400 {inProgressReferenceTime.getTime() ===
							metaFirstTime.getTime()
								? 'text-orange-600 dark:text-orange-400 font-semibold'
								: ''}"
						>
							<small class="min-w-8">{formatUTCDate(inProgressReferenceTime)}</small>
							{formatUTCTime(inProgressReferenceTime)}Z
						</Select.Item>
					{/if}
					{#each previousModelSteps as previousModelStep, i (i)}
						<Select.Item
							value={previousModelStep.getTime().toString()}
							label={formatUTCDateTime(previousModelStep)}
							class="cursor-pointer border-l-4 {previousModelStep.getTime() ===
							latestReferenceTime.getTime()
								? 'border-l-green-700 dark:border-l-green-500 [&_svg]:text-green-700 dark:[&_svg]:text-green-500'
								: 'border-l-transparent'} {previousModelStep.getTime() ===
								latestReferenceTime.getTime() &&
							previousModelStep.getTime() === metaFirstTime.getTime()
								? 'text-green-700 dark:text-green-500 font-semibold'
								: ''}"
						>
							<small class="min-w-8">{formatUTCDate(previousModelStep)}</small>
							{formatUTCTime(previousModelStep)}Z
						</Select.Item>
					{/each}
				</Select.Content>
			</Select.Root>
			<button
				class="cursor-pointer w-3.5 -ml-0.5 h-4.5 pr-0.5 flex items-center justify-center"
				onclick={(e) => {
					e.preventDefault();
					e.stopPropagation();
					toggleModelRunLock();
				}}
				aria-label="Model Run Lock"
			>
				{#if $modelRunLocked}
					<svg
						xmlns="http://www.w3.org/2000/svg"
						width="14"
						height="14"
						viewBox="0 0 24 24"
						fill="none"
						stroke="currentColor"
						stroke-width="2.5"
						stroke-linecap="round"
						stroke-linejoin="round"
						class="text-red-800 dark:text-red-500 lucide lucide-lock-icon lucide-lock"
						><rect width="18" height="11" x="3" y="11" rx="2" ry="2" /><path
							d="M7 11V7a5 5 0 0 1 10 0v4"
						/></svg
					>
				{:else}
					<svg
						xmlns="http://www.w3.org/2000/svg"
						width="14"
						height="14"
						viewBox="0 0 24 24"
						fill="none"
						stroke="currentColor"
						stroke-width="2.5"
						stroke-linecap="round"
						stroke-linejoin="round"
						class="text-green-800 dark:text-green-600 lucide lucide-lock-open-icon lucide-lock-open"
						><rect width="18" height="11" x="3" y="11" rx="2" ry="2" /><path
							d="M7 11V7a5 5 0 0 1 9.9-1"
						/></svg
					>
				{/if}
			</button>
		</div>
		<div
			style={desktop.current
				? ''
				: mode.current === 'dark'
					? 'background: linear-gradient(to right, rgba(15,15,15,1), rgba(15,15,15,0.95), rgba(15,15,15,0.9), rgba(15,15,15,0.5), rgba(15,15,15,0));'
					: 'background: linear-gradient(to right, rgba(240,240,240,1), rgba(240,240,240,0.95), rgba(240,240,240,0.9), rgba(240,240,240,0.5), rgba(240,240,240,0));'}
			class="absolute z-50 h-full flex items-center {desktop.current
				? '-left-7 w-7 rounded-s-xl bg-glass/75 backdrop-blur-sm'
				: 'left-0 w-12 backdrop-blur-xxs'}"
		>
			<button
				class="flex items-center {desktop.current ? 'h-12.5  ' : 'top-3.5 w-12 h-full'} {disabled
					? 'cursor-not-allowed'
					: 'cursor-pointer'} "
				onclick={previousHour}
				aria-label="Previous Hour"
			>
				<svg
					xmlns="http://www.w3.org/2000/svg"
					width="24"
					height="24"
					viewBox="0 0 24 24"
					fill="none"
					stroke="currentColor"
					stroke-width="2"
					stroke-linecap="round"
					stroke-linejoin="round"
					class="lucide lucide-chevron-left-icon lucide-chevron-left"
					><path d="m15 18-6-6 6-6" /></svg
				>
			</button>
		</div>
		<div
			style={desktop.current
				? ''
				: mode.current === 'dark'
					? 'background: linear-gradient(to left, rgba(15,15,15,1), rgba(15,15,15,0.95), rgba(15,15,15,0.9), rgba(15,15,15,0.5), rgba(15,15,15,0));'
					: 'background: linear-gradient(to left, rgba(240,240,240,1), rgba(240,240,240,0.95), rgba(240,240,240,0.9), rgba(240,240,240,0.5), rgba(240,240,240,0));'}
			class="absolute z-50 h-full flex items-center justify-end {desktop.current
				? '-right-7 w-7 rounded-e-xl bg-glass/75 backdrop-blur-sm'
				: 'right-0 w-12 h-full backdrop-blur-xxs'}"
		>
			<button
				class="flex items-center justify-end w-7 {desktop.current
					? '-right-7 h-12.5'
					: 'right-0 w-12 h-full'} {disabled ? 'cursor-not-allowed' : 'cursor-pointer'} "
				onclick={nextHour}
				aria-label="Next Hour"
			>
				<svg
					xmlns="http://www.w3.org/2000/svg"
					width="24"
					height="24"
					viewBox="0 0 24 24"
					fill="none"
					stroke="currentColor"
					stroke-width="2"
					stroke-linecap="round"
					stroke-linejoin="round"
					class="lucide lucide-chevron-right-icon lucide-chevron-right"
					><path d="m9 18 6-6-6-6" /></svg
				>
			</button>
		</div>
		<div
			class="time-selector md:px-0 h-20 md:h-12.5 relative bg-glass/75 backdrop-blur-sm duration-500"
		>
			{#if !$animating && (hoverX !== undefined || currentDate.getTime() !== $time.getTime())}
				<div
					transition:fade={{ duration: 300 }}
					class="absolute {desktop.current ? '-left-6' : 'left-1.75'} -top-5 text-xs p-1"
				>
					UTC{formatUTCOffset($now)}
					{#if desktop.current}
						{Intl.DateTimeFormat().resolvedOptions().timeZone}
					{/if}
				</div>
			{/if}
			<div
				class="absolute {!desktop.current
					? 'pointer-events-none'
					: ''} z-10 top-0 left-0 w-full h-5 cursor-pointer"
			>
				<!-- Hover Cursor -->
				{#if hoverX !== undefined}
					<div style="left: {hoverX}px;" class="absolute border border-r top-0 h-3"></div>
				{/if}
				<!-- Current Cursor -->
				<div
					style="left: clamp(-2px, {desktop.current
						? currentPosition - 1
						: 0.5 * hoursHoverContainerWidth - 1}px,calc(100% - 6px));"
					class="absolute bg-red-700 dark:bg-red-500 z-20 w-1 top-0 h-3.5"
				></div>
			</div>

			<div
				bind:this={dayContainer}
				class="flex overflow-x-scroll {desktop.current ? '' : 'px-[50vw]'}"
			>
				{#if !$metaJson || !$modelRun}
					<!-- Loading Skeleton -->
					{#each Array(7) as _, dayIndex (dayIndex)}
						<div
							class="relative flex h-12.5 {metaFirstResolutionHours === 0.25
								? 'min-w-85'
								: 'min-w-42.5'} animate-pulse"
						>
							<!-- Skeleton Day Label -->
							<div
								class="absolute flex mt-3.25 -translate-x-1/2 left-1/2 items-center justify-center text-center flex-col"
							>
								<div class="h-4 w-16 bg-foreground/10 rounded mb-1"></div>
								<div class="h-3 w-12 bg-foreground/10 rounded"></div>
							</div>

							<!-- Skeleton Hour Lines -->
							<div class="flex mt-1 ml-0 pointer-events-none">
								{#each Array(24) as _, hourIndex (hourIndex)}
									<div
										style="width: calc({dayWidth}px/24);"
										class="h-{hourIndex % 12 === 0 && hourIndex !== 0
											? '3.25'
											: hourIndex % 3 === 0
												? '2.5'
												: '1.25'} border-l-2 border-foreground/10"
									></div>
								{/each}
							</div>
						</div>
					{/each}
				{:else}
					{#each days as day, i (i)}
						<!-- As wide as its ticks: 24 hours, or 23 and 25 when the clocks change -->
						<div
							class="relative flex h-20 md:h-12.5"
							style="min-width: calc({dayWidth}px * {day.ticks.length} / {ticksPerDay});"
						>
							<!-- Day Names -->
							<div
								class="absolute flex mt-10 md:mt-3.25 -translate-x-1/2 left-1/2 items-center justify-center text-center flex-col"
							>
								<div class="">{DAY_NAMES[day.start.getDay()]}</div>
								<small class="-mt-2">{formatLocalDate(day.start)}</small>
							</div>
							{#if day.start.getTime() === today && day.ticks.length}
								<!-- Now, on the scale of the ticks -->
								<div
									style="left: calc({dayWidth}px / {ticksPerDay} * {($now.getTime() -
										day.ticks[0].getTime()) /
										tickMs});"
									class="absolute h-4.5 border-orange-500 z-20 border-l-2"
								></div>
							{/if}

							<!-- Hour / 15 Minutes Lines -->
							<div class="flex mt-1 ml-0 pointer-events-none">
								{#each day.ticks as timeStep, j (j)}
									<div
										style="width: calc({dayWidth}px/{ticksPerDay});"
										class="{tickHeight(timeStep, i === 0 && j === 0)} border-l-2
												{!timeValid(timeStep)
											? 'border-foreground/20'
											: residency.get(timeStep.getTime()) === 'vram'
												? 'border-blue-500'
												: residency.get(timeStep.getTime()) === 'ram'
													? 'border-amber-500'
													: ''}"
									></div>
								{/each}
							</div>
						</div>
					{/each}
				{/if}
			</div>
		</div>
	</div>
</div>
