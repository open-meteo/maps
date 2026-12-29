/**
 * The arithmetic of the time selector, without stores or DOM: where a pointer
 * position falls among the ticks, which steps a scrub can show from the
 * caches, and which model runs a domain offers.
 */
import type { Domain } from '@openmeteo/weather-map-layer';

/**
 * Valid times (ms) whose data is cached for the view on the map: decoded in
 * RAM or in the block cache, also as a texture in VRAM, or for a view that
 * covers only part of this one. A scrub uses the partial ones as well: what
 * they have shows at once, the rest loads.
 */
export type Residency = ReadonlyMap<number, 'partial' | 'ram' | 'vram'>;

/**
 * The tick drawn `x` px from the start of a timeline `width` px wide. Ticks
 * sit on the left edge of their slot, so the nearest one; past either end,
 * the outermost.
 */
export const tickAt = (ticks: Date[], x: number, width: number): Date | undefined => {
	if (!ticks.length || !width) return undefined;
	const index = Math.round((ticks.length * x) / width);
	return ticks[Math.min(Math.max(index, 0), ticks.length - 1)];
};

/** The time `x` px from the start of the timeline, between the ticks as well. */
export const timeAt = (ticks: Date[], x: number, width: number): number | undefined => {
	const count = ticks.length;
	if (!count || !width) return undefined;
	const position = Math.min(Math.max((count * x) / width, 0), count - 1);
	const index = Math.floor(position);
	const start = ticks[index].getTime();
	const end = ticks[Math.min(index + 1, count - 1)].getTime();
	return start + (end - start) * (position - index);
};

/** How much a tick stands out: 0 for the smallest, 3 for the start of a day. */
export type TickLevel = 0 | 1 | 2 | 3;

/**
 * Longer ticks on the hours a scale is read by. By the clock, not by counting
 * ticks: a day has 23 or 25 hours when the clocks change. The very first tick
 * of the timeline stays short, as nothing is to its left to set it apart from.
 */
export const tickLevel = (tick: Date, quarterHourly: boolean, first: boolean): TickLevel => {
	const hour = tick.getHours();
	if (quarterHourly) {
		if (tick.getMinutes() !== 0) return 0;
		if (first) return 1;
		if (hour === 0) return 3;
		return hour % 4 === 0 ? 2 : 1;
	}
	if (!first && hour === 0) return 3;
	if (!first && hour % 12 === 0) return 2;
	return hour % 3 === 0 ? 1 : 0;
};

/** Nearest cached (VRAM/RAM) step, or undefined when none is cached. */
export const nearestCachedStep = (
	target: Date,
	steps: Date[],
	residency: Residency
): Date | undefined => {
	let chosen: Date | undefined;
	let bestDistance = Infinity;
	for (const step of steps) {
		if (!residency.has(step.getTime())) continue;
		const distance = Math.abs(step.getTime() - target.getTime());
		if (distance < bestDistance) {
			bestDistance = distance;
			chosen = step;
		}
	}
	return chosen;
};

/** The steps around `timeMs` and how far it lies between them, when both are cached. */
export const cachedPairAt = (
	timeMs: number | undefined,
	steps: Date[],
	residency: Residency
): { from: Date; to: Date; factor: number } | undefined => {
	if (timeMs === undefined) return undefined;
	const next = steps.findIndex((step) => step.getTime() > timeMs);
	if (next <= 0) return undefined;
	const from = steps[next - 1];
	const to = steps[next];
	if (!residency.has(from.getTime()) || !residency.has(to.getTime())) return undefined;
	return { from, to, factor: (timeMs - from.getTime()) / (to.getTime() - from.getTime()) };
};

/** Hours between two runs of a domain. */
export const modelIntervalHours = (interval: Domain['model_interval']): number => {
	switch (interval) {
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
};

/** The data server keeps a run for about a week. */
const RUN_RETENTION_HOURS = 6.9 * 24;

/**
 * The runs to choose from, newest first: every run of the last week on the
 * domain's interval, counted back from the latest one. A domain running less
 * often than weekly still offers its latest run.
 */
export const modelRunSteps = (latest: Date | undefined, intervalHours: number): Date[] => {
	if (!latest || Number.isNaN(latest.getTime())) return [];
	const count = Math.max(1, Math.floor(RUN_RETENTION_HOURS / intervalHours));
	return Array.from({ length: count }, (_, i) => {
		const run = new Date(latest);
		run.setUTCMinutes(0, 0, 0);
		run.setUTCHours(run.getUTCHours() - i * intervalHours);
		return run;
	});
};
