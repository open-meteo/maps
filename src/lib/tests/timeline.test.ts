import { describe, expect, it } from 'vitest';

import {
	cachedPairAt,
	modelIntervalHours,
	modelRunSteps,
	nearestCachedStep,
	tickAt,
	tickLevel,
	timeAt
} from '#lib/timeline.js';

const HOUR = 3_600_000;
const START = Date.parse('2026-12-08T00:00Z');
const hourly = (count: number): Date[] =>
	Array.from({ length: count }, (_, i) => new Date(START + i * HOUR));
const at = (hours: number): Date => new Date(START + hours * HOUR);

describe('tickAt', () => {
	const ticks = hourly(24);

	it('takes the tick nearest to the position', () => {
		// 240 px for 24 ticks: one every 10 px, each on the left edge of its slot
		expect(tickAt(ticks, 0, 240)).toEqual(at(0));
		expect(tickAt(ticks, 34, 240)).toEqual(at(3));
		expect(tickAt(ticks, 36, 240)).toEqual(at(4));
	});

	it('stays on the outermost tick past either end', () => {
		expect(tickAt(ticks, -50, 240)).toEqual(at(0));
		expect(tickAt(ticks, 500, 240)).toEqual(at(23));
	});

	it('has no tick before the timeline is drawn', () => {
		expect(tickAt(ticks, 10, 0)).toBeUndefined();
		expect(tickAt([], 10, 240)).toBeUndefined();
	});
});

describe('timeAt', () => {
	it('reads the time between two ticks', () => {
		expect(timeAt(hourly(24), 35, 240)).toBe(START + 3.5 * HOUR);
	});

	it('stops at the first and the last tick', () => {
		expect(timeAt(hourly(24), -10, 240)).toBe(START);
		expect(timeAt(hourly(24), 400, 240)).toBe(START + 23 * HOUR);
	});
});

describe('tickLevel', () => {
	const local = (hour: number, minute = 0) => new Date(2026, 11, 8, hour, minute);

	it('raises the ticks a scale is read by', () => {
		expect(tickLevel(local(0), false, false)).toBe(3);
		expect(tickLevel(local(12), false, false)).toBe(2);
		expect(tickLevel(local(9), false, false)).toBe(1);
		expect(tickLevel(local(10), false, false)).toBe(0);
	});

	it('keeps the first tick of the timeline short', () => {
		expect(tickLevel(local(0), false, true)).toBe(1);
		expect(tickLevel(local(0), true, true)).toBe(1);
	});

	it('marks the full hours of a quarter-hourly run', () => {
		expect(tickLevel(local(5, 15), true, false)).toBe(0);
		expect(tickLevel(local(5), true, false)).toBe(1);
		expect(tickLevel(local(8), true, false)).toBe(2);
		expect(tickLevel(local(0), true, false)).toBe(3);
	});
});

describe('scrubbing from the caches', () => {
	const steps = hourly(6);
	const residency = new Map<number, 'ram' | 'vram'>([
		[START + 1 * HOUR, 'vram'],
		[START + 2 * HOUR, 'ram'],
		[START + 5 * HOUR, 'ram']
	]);

	it('finds the cached step nearest to a time', () => {
		expect(nearestCachedStep(at(0), steps, residency)).toEqual(at(1));
		expect(nearestCachedStep(at(4), steps, residency)).toEqual(at(5));
		expect(nearestCachedStep(at(4), steps, new Map())).toBeUndefined();
	});

	it('holds between two steps only when both are cached', () => {
		expect(cachedPairAt(START + 1.25 * HOUR, steps, residency)).toEqual({
			from: at(1),
			to: at(2),
			factor: 0.25
		});
		expect(cachedPairAt(START + 2.5 * HOUR, steps, residency)).toBeUndefined();
	});

	it('holds nothing before the first or after the last step', () => {
		expect(cachedPairAt(START - HOUR, steps, residency)).toBeUndefined();
		expect(cachedPairAt(START + 9 * HOUR, steps, residency)).toBeUndefined();
		expect(cachedPairAt(undefined, steps, residency)).toBeUndefined();
	});
});

describe('modelRunSteps', () => {
	const latest = new Date('2026-12-08T12:00:00Z');

	it('lists a week of runs on the interval, newest first', () => {
		const runs = modelRunSteps(latest, modelIntervalHours('6_hourly'));
		expect(runs).toHaveLength(27);
		expect(runs[0]).toEqual(latest);
		expect(runs[1]).toEqual(new Date('2026-12-08T06:00:00Z'));
		expect(runs[26]).toEqual(new Date('2026-12-02T00:00:00Z'));
	});

	it('still offers the latest run of a model that runs once a month', () => {
		expect(modelRunSteps(latest, modelIntervalHours('monthly'))).toEqual([latest]);
	});

	it('has no runs before the latest one is known', () => {
		expect(modelRunSteps(undefined, 6)).toEqual([]);
		expect(modelRunSteps(new Date(NaN), 6)).toEqual([]);
	});
});
