import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Bounds } from '@openmeteo/weather-map-layer';

vi.mock('$app/env', () => ({ browser: false }));

const file = (domain: string, hour: string) =>
	`https://data.example/data_spatial/${domain}/2026/12/28/0600Z/2026-12-28T${hour}00.om`;

const EUROPE: Bounds = [0, 40, 22.5, 55.8];
const load = async () => {
	vi.resetModules();
	return import('#lib/cache-registry.js');
};

describe('coverageOf', () => {
	it('tells a view within what was read from one that sticks out and one elsewhere', async () => {
		const { coverageOf } = await load();
		expect(coverageOf(EUROPE, [5, 45, 10, 50])).toBe('full');
		expect(coverageOf(EUROPE, EUROPE)).toBe('full');
		expect(coverageOf(EUROPE, [11.25, 40, 33.75, 55.8])).toBe('partial');
		expect(coverageOf(EUROPE, [-22.5, 31.9, 45, 66.5])).toBe('partial');
		expect(coverageOf(EUROPE, [90, 0, 112.5, 21.9])).toBe('none');
		expect(coverageOf(undefined, EUROPE)).toBe('none');
	});

	it('only asks for the part of the view the domain reaches', async () => {
		const { coverageOf } = await load();
		const domain: Bounds = [3, 43, 18, 58];
		// Zoomed out around a regional domain that was read whole
		expect(coverageOf([0, 40, 22.5, 60], [-45, 21.9, 45, 66.5], domain)).toBe('full');
		// The read stopped short of the domain's north
		expect(coverageOf(EUROPE, [-45, 21.9, 45, 66.5], domain)).toBe('partial');
		// A view the domain does not reach has nothing left to load
		expect(coverageOf(EUROPE, [90, 0, 112.5, 21.9], domain)).toBe('full');
	});

	it('takes a grid that goes round the globe for every longitude', async () => {
		const { coverageOf } = await load();
		const world: Bounds = [-180, -85, 180, 85];
		expect(coverageOf(world, [-90, 0, 0, 66.5], [0, -90, 359.75, 90])).toBe('full');
	});
});

describe('the registry', () => {
	let registry: Awaited<ReturnType<typeof load>>;
	beforeEach(async () => {
		registry = await load();
	});

	it('answers per file and variable for the view it was read for', () => {
		const { rememberRead, cachedCoverage } = registry;
		rememberRead(file('ncep_gfs025', '12'), 'temperature_2m', EUROPE);

		expect(cachedCoverage(file('ncep_gfs025', '12'), 'temperature_2m', EUROPE)).toBe('full');
		expect(cachedCoverage(file('ncep_gfs025', '12'), 'temperature_2m', [0, 40, 45, 66.5])).toBe(
			'partial'
		);
		expect(cachedCoverage(file('ncep_gfs025', '13'), 'temperature_2m', EUROPE)).toBe('none');
		expect(cachedCoverage(file('ncep_gfs025', '12'), 'wind_speed_10m', EUROPE)).toBe('none');
	});

	it('keeps a wider view on record over a narrower one, and replaces it by any other', () => {
		const { rememberRead, cachedCoverage } = registry;
		const url = file('ncep_gfs025', '12');
		rememberRead(url, 'temperature_2m', EUROPE);
		rememberRead(url, 'temperature_2m', [5, 45, 10, 50]);
		expect(cachedCoverage(url, 'temperature_2m', EUROPE)).toBe('full');

		rememberRead(url, 'temperature_2m', [90, 0, 112.5, 21.9]);
		expect(cachedCoverage(url, 'temperature_2m', EUROPE)).toBe('none');
	});

	it('tells the data decoded in memory from what a prefetch left in the block cache', () => {
		const { rememberRead, cachedCoverage } = registry;
		const url = file('ncep_gfs025', '12');
		rememberRead(url, 'temperature_2m', EUROPE);
		expect(cachedCoverage(url, 'temperature_2m', EUROPE, true)).toBe('none');

		// Shown on the map for a view inside the prefetched one
		rememberRead(url, 'temperature_2m', [5, 45, 10, 50], true);
		expect(cachedCoverage(url, 'temperature_2m', [5, 45, 10, 50], true)).toBe('full');
		expect(cachedCoverage(url, 'temperature_2m', EUROPE, true)).toBe('partial');
		expect(cachedCoverage(url, 'temperature_2m', EUROPE)).toBe('full');
	});

	it('takes a read without bounds for the whole grid, and leaves other files alone', () => {
		const { rememberRead, cachedCoverage } = registry;
		rememberRead(file('ncep_gfs025', '12'), 'temperature_2m', undefined);
		expect(cachedCoverage(file('ncep_gfs025', '12'), 'temperature_2m', EUROPE)).toBe('full');

		rememberRead('https://data.example/upload/local.om', 'temperature_2m', EUROPE);
		expect(cachedCoverage('https://data.example/upload/local.om', 'temperature_2m', EUROPE)).toBe(
			'none'
		);
	});
});
