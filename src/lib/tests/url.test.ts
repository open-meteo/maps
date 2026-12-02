import { get } from 'svelte/store';

import { describe, expect, it, vi } from 'vitest';

vi.mock('$app/env', () => ({ browser: false }));
vi.mock('$app/navigation', () => ({ goto: vi.fn() }));

/** Opens a link in a fresh profile: stores start from their defaults. */
const open = async (search: string) => {
	vi.resetModules();
	const { url } = await import('#lib/stores/preferences.js');
	const { vectorOptions } = await import('#lib/stores/vector.js');
	const { activeChart } = await import('#lib/stores/chart.js');
	const { urlParamsToPreferences } = await import('#lib/url.js');
	url.set(new URL('https://maps.example/' + search));
	urlParamsToPreferences();
	return {
		vectorOptions: get(vectorOptions),
		sources: get(activeChart).sources,
		params: get(url).searchParams
	};
};

describe('urlParamsToPreferences', () => {
	it('turns grid points on from the link', async () => {
		const { vectorOptions } = await open('?grid=true');
		expect(vectorOptions.grid).toBe(true);
	});

	it('draws contours on the default chart when the link has no variable', async () => {
		const { sources, params } = await open('?contours=true');
		expect(sources).toEqual([{ variable: 'temperature_2m', raster: true, contours: true }]);
		expect(params.has('sources')).toBe(false);
	});

	it('restores the contour spacing the settings wrote to the link', async () => {
		const { vectorOptions, sources } = await open(
			'?contours=true&contour_interval=5&interval_on_breakpoints=false'
		);
		expect(vectorOptions).toMatchObject({ breakpoints: false, contourInterval: 5 });
		expect(sources[0].contourInterval).toBe(5);
	});

	it('still reads the interval under its former name and renames it', async () => {
		const { vectorOptions, params } = await open('?interval=5');
		expect(vectorOptions.contourInterval).toBe(5);
		expect(params.get('contour_interval')).toBe('5');
		expect(params.has('interval')).toBe(false);
	});

	it('leaves the defaults alone', async () => {
		await open('?contours=true&interval=5');
		const { defaultVectorOptions } = await import('#lib/stores/vector.js');
		expect(defaultVectorOptions).toMatchObject({ contours: false, contourInterval: 2 });
	});
});
