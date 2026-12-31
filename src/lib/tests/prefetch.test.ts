import { describe, expect, it, vi } from 'vitest';

import { warmingOrder } from '#lib/prefetch.js';

vi.mock('$app/env', () => ({ browser: false }));

const HOUR = 3_600_000;
const START = Date.parse('2026-12-31T00:00:00Z');
const steps = Array.from({ length: 6 }, (_, i) => new Date(START + i * HOUR));

describe('warmingOrder', () => {
	it('goes forward from the time on the map, then back from it', () => {
		expect(warmingOrder(steps, new Date(START + 2 * HOUR))).toEqual([2, 3, 4, 5, 1, 0]);
	});

	it('starts at the next step for a time between two of them', () => {
		expect(warmingOrder(steps, new Date(START + 3.5 * HOUR))).toEqual([4, 5, 3, 2, 1, 0]);
	});

	it('goes back from the last step for a time after the stretch', () => {
		expect(warmingOrder(steps, new Date(START + 9 * HOUR))).toEqual([5, 4, 3, 2, 1, 0]);
	});

	it('keeps the order of time without a time on the map, or with one before the stretch', () => {
		expect(warmingOrder(steps)).toEqual([0, 1, 2, 3, 4, 5]);
		expect(warmingOrder(steps, new Date(START - HOUR))).toEqual([0, 1, 2, 3, 4, 5]);
	});
});
