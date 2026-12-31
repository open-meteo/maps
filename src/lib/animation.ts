/**
 * How the animation paces itself: how long a step stays on screen, how much
 * of that its blend takes, and which stretches of time it offers to loop over.
 */
import { MILLISECONDS_PER_DAY, MILLISECONDS_PER_HOUR } from '#lib/constants.js';

/** Screen time per hour of model time, for steps of up to an hour. */
const BEAT_MS_PER_MODEL_HOUR = 350;
/**
 * Screen time per hour of model time for longer steps. They get more of it
 * than hourly ones: two fields hours apart differ by more than a blend can
 * carry across at the pace of hourly steps without the weather rushing by.
 */
const LONG_STEP_BEAT_MS_PER_MODEL_HOUR = 450;
/** Below this the steps of a 15-minute model follow each other faster than they load. */
const MIN_BEAT_MS = 250;
/** The longest a step blends for; steps beyond it play faster in model time instead. */
const MAX_BEAT_MS = 1500;
/** A step that dissolves and then holds: any longer and the frame reads as stuck. */
const HELD_BEAT_MS = 1000;
/**
 * Up to this far apart two steps blend as one movement, which is also as far
 * as the wind carries a field through a blend. Beyond it a morph would show
 * movement that is not in the data (one weekly mean does not travel to the
 * next), so those steps dissolve briefly and then hold.
 */
const MOTION_LIMIT_MS = 6 * MILLISECONDS_PER_HOUR;
const DISSOLVE_MS = 500;

export interface AnimationPace {
	/** Time until the next step. */
	beatMs: number;
	/** Duration of the blend into this step, at most the beat. */
	blendMs: number;
}

/** Pace of a step `stepMs` of model time away from the one before it. */
export const animationPace = (stepMs: number): AnimationPace => {
	if (stepMs > MOTION_LIMIT_MS) return { beatMs: HELD_BEAT_MS, blendMs: DISSOLVE_MS };
	const hours = stepMs / MILLISECONDS_PER_HOUR;
	const msPerHour = hours > 1 ? LONG_STEP_BEAT_MS_PER_MODEL_HOUR : BEAT_MS_PER_MODEL_HOUR;
	const beatMs = Math.min(MAX_BEAT_MS, Math.max(MIN_BEAT_MS, msPerHour * hours));
	return { beatMs, blendMs: beatMs };
};

export interface AnimationRange {
	value: string;
	label: string;
	/** Length of the stretch; without one it runs to the last step of the run. */
	ms?: number;
}

const DAY_RANGES: AnimationRange[] = [1, 2, 5].map((days) => ({
	value: `${days}d`,
	label: days === 1 ? '1 day' : `${days} days`,
	ms: days * MILLISECONDS_PER_DAY
}));

/** Steps up to this long fill a day with enough frames for the day ranges. */
const DAY_RANGES_UP_TO_MS = 3 * MILLISECONDS_PER_HOUR;
/** Frames in the ranges of longer steps, about what the day ranges hold on an hourly model. */
const STEP_RANGES = [8, 16, 40];

const spanLabel = (ms: number): string => {
	const days = Math.round(ms / MILLISECONDS_PER_DAY);
	return days >= 14 && days % 7 === 0 ? `${days / 7} weeks` : `${days} days`;
};

/**
 * The stretches the animation can loop over for a run with these valid times.
 * Days suit short steps. With longer ones a day holds a handful of frames or
 * none at all, so the ranges count steps instead, and the rest of the run is
 * always on offer: for weekly and monthly runs it is the only stretch with
 * enough steps.
 */
export const animationRanges = (validTimes: Date[]): AnimationRange[] => {
	let stepMs = Infinity;
	for (let i = 1; i < validTimes.length; i++) {
		stepMs = Math.min(stepMs, validTimes[i].getTime() - validTimes[i - 1].getTime());
	}
	if (!isFinite(stepMs) || stepMs <= DAY_RANGES_UP_TO_MS) return DAY_RANGES;
	const runMs = validTimes[validTimes.length - 1].getTime() - validTimes[0].getTime();
	return [
		...STEP_RANGES.map((steps) => ({
			value: `${steps}steps`,
			label: spanLabel(steps * stepMs),
			ms: steps * stepMs
		})).filter((range) => range.ms < runMs),
		{ value: 'run', label: 'Rest of run' }
	];
};
