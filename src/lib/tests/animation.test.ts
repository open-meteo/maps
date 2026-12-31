import { describe, expect, it } from 'vitest';

import { animationPace, animationRanges } from '#lib/animation.js';
import { MILLISECONDS_PER_DAY, MILLISECONDS_PER_HOUR } from '#lib/constants.js';

const HOUR = MILLISECONDS_PER_HOUR;
const DAY = MILLISECONDS_PER_DAY;

const run = (stepMs: number, steps: number): Date[] =>
	Array.from({ length: steps }, (_, i) => new Date(Date.UTC(2026, 0, 1) + i * stepMs));

describe('animationPace', () => {
	it('gives steps of several hours more time per model hour than hourly ones', () => {
		expect(animationPace(HOUR)).toEqual({ beatMs: 350, blendMs: 350 });
		expect(animationPace(2 * HOUR)).toEqual({ beatMs: 900, blendMs: 900 });
		expect(animationPace(3 * HOUR)).toEqual({ beatMs: 1350, blendMs: 1350 });
	});

	it('keeps 15-minute steps from outrunning their loading', () => {
		expect(animationPace(HOUR / 4)).toEqual({ beatMs: 250, blendMs: 250 });
	});

	it('blends 6-hourly steps as movement over the longest beat', () => {
		expect(animationPace(6 * HOUR)).toEqual({ beatMs: 1500, blendMs: 1500 });
	});

	it('dissolves and holds steps further apart', () => {
		for (const stepMs of [12 * HOUR, DAY, 7 * DAY, 30 * DAY]) {
			expect(animationPace(stepMs)).toEqual({ beatMs: 1000, blendMs: 500 });
		}
	});
});

describe('animationRanges', () => {
	const labels = (validTimes: Date[]): string[] =>
		animationRanges(validTimes).map((range) => range.label);

	it('offers days on steps up to 3 hours', () => {
		expect(labels(run(HOUR, 120))).toEqual(['1 day', '2 days', '5 days']);
		expect(labels(run(3 * HOUR, 80))).toEqual(['1 day', '2 days', '5 days']);
		expect(labels([])).toEqual(['1 day', '2 days', '5 days']);
	});

	it('goes by the shortest step of a run that changes its step', () => {
		const mixed = [...run(HOUR, 78), ...run(3 * HOUR, 20).map((t) => new Date(+t + 80 * HOUR))];
		expect(labels(mixed)).toEqual(['1 day', '2 days', '5 days']);
	});

	it('counts steps on 6-hourly runs', () => {
		const ranges = animationRanges(run(6 * HOUR, 61));
		expect(ranges.map((range) => range.label)).toEqual([
			'2 days',
			'4 days',
			'10 days',
			'Rest of run'
		]);
		expect(ranges[0].ms).toBe(2 * DAY);
		expect(ranges[3].ms).toBeUndefined();
	});

	it('leaves out stretches longer than the run', () => {
		expect(labels(run(6 * HOUR, 41))).toEqual(['2 days', '4 days', 'Rest of run']);
		expect(labels(run(DAY, 46))).toEqual(['8 days', '16 days', '40 days', 'Rest of run']);
		expect(labels(run(7 * DAY, 20))).toEqual(['8 weeks', '16 weeks', 'Rest of run']);
		expect(labels(run(7 * DAY, 6))).toEqual(['Rest of run']);
	});
});
