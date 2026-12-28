/**
 * Moving through time: selecting a time step or a model run, stepping by hour,
 * day and run, and scrubbing. Everything here works on the stores, so the time
 * selector, its buttons and the keyboard share one implementation.
 */
import { type Readable, derived, get } from 'svelte/store';

import { closestModelRun, domainStep } from '@openmeteo/weather-map-layer';
import { toast } from 'svelte-sonner';

import { loading } from '#lib/stores/preferences.js';
import {
	inProgress,
	latest,
	metaJson,
	modelRun,
	modelRunLocked,
	now,
	time
} from '#lib/stores/time.js';
import { selectedDomain } from '#lib/stores/variables.js';

import { MILLISECONDS_PER_HOUR, MILLISECONDS_PER_WEEK, SCRUB_FADE_MS } from '#lib/constants.js';
import {
	changeOMfileURL,
	holdRastersBetween,
	releaseRasterHold,
	setRasterFadeMs
} from '#lib/layers.js';
import { tryGetMetaData } from '#lib/metadata.js';
import { formatISOWithoutTimezone } from '#lib/time-format.js';
import { findTimeStep } from '#lib/time-utils.js';
import {
	type Residency,
	cachedPairAt,
	modelIntervalHours,
	modelRunSteps,
	nearestCachedStep
} from '#lib/timeline.js';
import { updateUrl } from '#lib/url.js';

/** The times the loaded run has data for. */
export const timeSteps: Readable<Date[]> = derived(metaJson, ($metaJson) =>
	($metaJson?.valid_times ?? []).map((validTime) => new Date(validTime))
);

/** The latest finished run of the domain. */
export const latestRun: Readable<Date | undefined> = derived(latest, ($latest) =>
	$latest ? new Date($latest.reference_time) : undefined
);

/** The run still being written, when there is one newer than the latest. */
export const inProgressRun: Readable<Date | undefined> = derived(
	[inProgress, latest],
	([$inProgress, $latest]) =>
		$inProgress?.reference_time &&
		$latest?.reference_time &&
		$inProgress.reference_time !== $latest.reference_time
			? new Date($inProgress.reference_time)
			: undefined
);

/** The finished runs to choose from, newest first. */
export const modelRuns: Readable<Date[]> = derived(
	[latestRun, selectedDomain],
	([$latestRun, $selectedDomain]) =>
		modelRunSteps($latestRun, modelIntervalHours($selectedDomain.model_interval))
);

/** Gap between two neighbouring steps, an hour for a run with a single one. */
const resolution = (steps: Date[], index: number): number =>
	steps.length < 2 ? MILLISECONDS_PER_HOUR : steps[index + 1].getTime() - steps[index].getTime();

const sameTime = (a: Date | undefined, b: Date | undefined): boolean =>
	!!a && !!b && a.getTime() === b.getTime();

const setModelRunUrl = (run: Date): void => {
	const isLatest = sameTime(run, get(latestRun));
	updateUrl('model_run', isLatest ? undefined : formatISOWithoutTimezone(run));
};

// Counts the metadata loads of this module. A load that finishes after a newer
// one has started belongs to a selection the visitor has moved on from: its
// run is no longer the selected one, and applying it would leave the valid
// times of one run next to the reference time of another.
let loadCount = 0;

/** The selected time moved onto a step of the run just loaded, where it is not one. */
const snapTimeToRun = (validTimes: string[]): void => {
	const selected = get(time);
	const step = findTimeStep(
		selected,
		validTimes.map((validTime) => new Date(validTime))
	);
	if (!step || step.getTime() === selected.getTime()) return;
	time.set(new Date(step));
	updateUrl('time', formatISOWithoutTimezone(step));
};

/**
 * Lets the model run follow the selected time, unless the run is locked: the
 * run nearest before the time, never one newer than the latest. Also keeps
 * the time within what the data server holds. False when a newer selection
 * took over while the run's metadata loaded.
 */
const followTimeWithModelRun = async (): Promise<boolean> => {
	const domain = get(selectedDomain);
	const latestReference = get(latestRun);
	if (!latestReference) {
		updateUrl();
		return true;
	}
	const latestMs = latestReference.getTime();
	let timeStep = new Date(get(time));

	let nearestRun = closestModelRun(timeStep, domain.model_interval);
	if (nearestRun.getTime() > latestMs) nearestRun = latestReference;

	// Other than seasonal models, data is not available for longer than 7 days
	if (domain.model_interval !== 'monthly') {
		const weekAgo = Date.now() - MILLISECONDS_PER_WEEK;
		if (timeStep.getTime() < weekAgo) {
			toast.warning('Date selected too old, using 7 days ago time');
			timeStep = domainStep(new Date(weekAgo), domain.time_interval, 'floor');
			time.set(timeStep);
			updateUrl('time', formatISOWithoutTimezone(timeStep));
		}
	}

	// The reference time of the loaded run; NaN without one, which makes every
	// comparison below false and leaves the run alone
	const meta = get(metaJson);
	const metaMs = meta ? new Date(meta.reference_time).getTime() : NaN;

	// A time after the last step of the latest run has no data in any run
	if (meta && metaMs >= latestMs) {
		const lastStep = new Date(meta.valid_times[meta.valid_times.length - 1]);
		if (timeStep.getTime() > lastStep.getTime()) {
			toast.warning('Date selected too new, using latest available time');
			timeStep = lastStep;
			time.set(new Date(lastStep));
			updateUrl('time', formatISOWithoutTimezone(lastStep));
		}
	}

	const current = get(modelRun);
	const currentMs = current?.getTime() ?? NaN;
	let target = current;
	if (nearestRun.getTime() > metaMs && nearestRun.getTime() <= latestMs) {
		target = nearestRun;
	} else if (timeStep.getTime() < currentMs) {
		target = nearestRun;
	} else if (currentMs === latestMs) {
		updateUrl('model_run', undefined); // no model_run in the url while on the latest
	} else if (timeStep.getTime() > metaMs && metaMs > currentMs) {
		target = new Date(metaMs);
	} else if (timeStep.getTime() < metaMs && currentMs < nearestRun.getTime()) {
		target = nearestRun;
	}

	if (get(modelRunLocked) || !current || !target || sameTime(target, current)) {
		updateUrl();
		return true;
	}

	const load = ++loadCount;
	modelRun.set(new Date(target));
	const loaded = await tryGetMetaData();
	if (load !== loadCount || get(selectedDomain).value !== domain.value) return false;
	if (loaded) {
		metaJson.set(loaded);
		snapTimeToRun(loaded.valid_times);
	} else {
		// Failed load already toasted; fall back to the latest run
		time.set(new Date(latestReference));
		modelRun.set(new Date(latestReference));
		metaJson.set(get(latest));
	}
	setModelRunUrl(get(modelRun)!);
	return true;
};

/**
 * Select a time: the map, the URL and, unless it is locked, the model run
 * follow. False when a locked run does not reach that far; nothing changes
 * then.
 */
export const selectTime = async (date: Date): Promise<boolean> => {
	const steps = get(timeSteps);
	if (get(modelRunLocked) && steps.length) {
		if (date.getTime() < steps[0].getTime()) {
			toast.warning("Model run locked, can't go before first time");
			return false;
		}
		if (date.getTime() > steps[steps.length - 1].getTime()) {
			toast.warning("Model run locked, can't go after last time");
			return false;
		}
	}

	// A copy: the date handed in can be one of the timeline's own ticks
	time.set(new Date(date));
	updateUrl('time', formatISOWithoutTimezone(date));
	if (await followTimeWithModelRun()) changeOMfileURL();
	return true;
};

/** Select a model run and lock it; the time moves onto the run's steps. */
export const selectModelRun = async (run: Date): Promise<void> => {
	const previousRun = get(modelRun);
	const previousLocked = get(modelRunLocked);
	const domain = get(selectedDomain).value;
	const load = ++loadCount;
	loading.set(true);
	modelRunLocked.set(true);
	modelRun.set(run);
	const meta = await tryGetMetaData();
	if (load !== loadCount || get(selectedDomain).value !== domain) return;
	if (!meta) {
		// Failed load already toasted; put the selection back where it was
		modelRun.set(previousRun);
		modelRunLocked.set(previousLocked);
		loading.set(false);
		return;
	}
	metaJson.set(meta);

	// The run's step at or before the selected time, its first one for a
	// time before the run: the run is locked, so the time has to be within it
	const selected = get(time).getTime();
	let closest = meta.valid_times.length ? new Date(meta.valid_times[0]) : run;
	for (const validTime of meta.valid_times) {
		const step = new Date(validTime);
		if (step.getTime() <= selected) closest = step;
	}
	void selectTime(closest);
	setModelRunUrl(run);
};

/** One time step back or forth; past the ends of an unlocked run, into the run next to it. */
export const stepTime = (direction: -1 | 1): void => {
	const steps = get(timeSteps);
	const selected = get(time);
	const index = steps.findLastIndex((step) => step.getTime() <= selected.getTime());
	const next = index + direction;
	if (steps.length && next >= 0 && next < steps.length) {
		void selectTime(steps[next]);
	} else if (direction === -1) {
		void selectTime(new Date(selected.getTime() - resolution(steps, 0)));
	} else if (steps.length) {
		const run = get(modelRun);
		const latestReference = get(latestRun);
		if (run && latestReference && run.getTime() < latestReference.getTime()) {
			void selectTime(new Date(selected.getTime() + resolution(steps, steps.length - 2)));
		} else {
			toast.warning('Already on latest timestep');
		}
	}
};

/** A day back or forth, onto the nearest step of the run. */
export const stepDay = (direction: -1 | 1): void => {
	const steps = get(timeSteps);
	const selected = get(time);
	const date = new Date(selected.getTime() + direction * 24 * MILLISECONDS_PER_HOUR);
	const step = findTimeStep(date, steps);
	if (direction === -1) {
		void selectTime(step ? new Date(step) : date);
	} else if (step && step.getTime() !== selected.getTime()) {
		void selectTime(new Date(step));
	} else {
		const run = get(modelRun);
		const latestReference = get(latestRun);
		if (run && latestReference && run.getTime() < latestReference.getTime()) {
			void selectTime(date);
		} else {
			toast.warning('Already on latest timestep');
		}
	}
};

/** The run before (-1) or after (1) the selected one. */
export const stepModelRun = (direction: -1 | 1): void => {
	const runs = get(modelRuns);
	const run = get(modelRun);
	const inProgressReference = get(inProgressRun);
	const latestReference = get(latestRun);
	const index = runs.findIndex((candidate) => sameTime(candidate, run));
	const onInProgress = sameTime(run, inProgressReference);

	if (direction === -1) {
		if (index !== -1) {
			if (index + 1 < runs.length) void selectModelRun(runs[index + 1]);
			else toast.warning('Already on oldest model run');
		} else if (onInProgress && latestReference) {
			void selectModelRun(latestReference);
		}
	} else if (index > 0) {
		void selectModelRun(runs[index - 1]);
	} else if (index === 0) {
		if (
			run &&
			inProgressReference &&
			latestReference &&
			inProgressReference.getTime() > latestReference.getTime()
		) {
			void selectModelRun(inProgressReference);
		} else {
			toast.warning('Already on latest model');
		}
	} else if (onInProgress) {
		toast.warning('Already on in-progress model');
	}
};

/** The step at or after now, the last one of the run once now is past it. */
export const jumpToNow = (): void => {
	const steps = get(timeSteps);
	const current = get(now);
	const next = steps.find((step) => step.getTime() >= current.getTime());
	const step = next ?? findTimeStep(current, steps);
	void selectTime(step ? new Date(step) : new Date(current));
};

export const toggleModelRunLock = (): void => {
	modelRunLocked.update((locked) => !locked);
	toast.info(get(modelRunLocked) ? 'Model run locked' : 'Model run unlocked');
};

export const selectLatestModelRun = (): void => {
	const latestReference = get(latestRun);
	if (!latestReference) return;
	if (sameTime(get(modelRun), latestReference)) toast.warning('Already on latest model run');
	else void selectModelRun(latestReference);
};

// ── Scrubbing ───────────────────────────────────────────────────────────────
// A drag on the timeline moves the map along with it from the caches: between
// two cached steps the map shows their blend, which follows the pointer, and
// elsewhere it snaps to the nearest cached step. The step the drag is
// released on is then selected the regular way, loading it where needed.

/** First step of the pair the map is held between, while a scrub holds one. */
let heldFrom: number | undefined;

const releaseHold = (): void => {
	if (heldFrom === undefined) return;
	heldFrom = undefined;
	releaseRasterHold();
};

/** Mid-drag selection: map and URL only, the model run stays out of it. */
const commitScrubTime = (step: Date): void => {
	if (step.getTime() === get(time).getTime()) return;
	time.set(new Date(step));
	updateUrl('time', formatISOWithoutTimezone(step));
	changeOMfileURL();
};

/** Snappier blends while the timeline is dragged. */
export const beginScrub = (): void => setRasterFadeMs(SCRUB_FADE_MS);

/** The default blend returns, and the map settles on the selected time. */
export const endScrub = (): void => {
	setRasterFadeMs();
	releaseHold();
};

/**
 * Scrub to `timeMs`: hold the map between the two cached steps around it, or
 * else snap to the cached step nearest to `target`, the tick the pointer is
 * at. Returns the step the selected time went to.
 */
export const scrubTo = (
	timeMs: number | undefined,
	target: Date,
	residency: Residency
): Date | undefined => {
	const steps = get(timeSteps);
	const pair = cachedPairAt(timeMs, steps, residency);
	if (pair && holdRastersBetween(pair.from, pair.to, pair.factor)) {
		heldFrom = pair.from.getTime();
		const nearer = pair.factor < 0.5 ? pair.from : pair.to;
		commitScrubTime(nearer);
		return nearer;
	}
	releaseHold();
	const chosen = nearestCachedStep(target, steps, residency) ?? findTimeStep(target, steps);
	if (chosen) commitScrubTime(chosen);
	return chosen;
};

/** Every pointer move in between two scrubs: the blend follows it within the held pair. */
export const moveScrubHold = (timeMs: number | undefined, residency: Residency): void => {
	const pair = cachedPairAt(timeMs, get(timeSteps), residency);
	if (pair && pair.from.getTime() === heldFrom) {
		holdRastersBetween(pair.from, pair.to, pair.factor);
	}
};
