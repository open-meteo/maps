import { get } from 'svelte/store';

import { describe, expect, it, vi } from 'vitest';

vi.mock('$app/env', () => ({ browser: false }));
vi.mock('$app/navigation', () => ({ goto: vi.fn() }));
// Leaflet and its MapLibre plugin read `window` when they load. The url module
// only needs their imports to resolve, and the classes built on `L.Control`
// and the like to be definable: every member of the stub is the stub itself.
vi.mock('leaflet', () => {
	const stub: unknown = new Proxy(function () {}, {
		get: (target, key) => (key in target ? Reflect.get(target, key) : stub)
	});
	return { default: stub };
});
vi.mock('@maplibre/maplibre-gl-leaflet', () => ({}));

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

	it('draws contours on the default chart when an older link has no variable', async () => {
		const { sources, params } = await open('?contours=true');
		expect(sources).toEqual([{ variable: 'temperature_2m', raster: true, contours: true }]);
		expect(params.toString()).toBe('sources=temperature_2m%3Arc');
	});

	it('applies the contour spacing of an older link, then carries it in sources', async () => {
		const { vectorOptions, sources, params } = await open(
			'?variable=pressure_msl&contours=true&contour_interval=5&interval_on_breakpoints=false'
		);
		expect(vectorOptions).toMatchObject({ breakpoints: false, contourInterval: 5 });
		expect(sources[0].contourInterval).toBe(5);
		expect(params.toString()).toBe('sources=pressure_msl%3Arc5');
	});

	it('still reads the interval under its first name', async () => {
		const { vectorOptions, params } = await open('?interval=5');
		expect(vectorOptions.contourInterval).toBe(5);
		expect(params.toString()).toBe('');
	});

	it('reads contours from sources without changing the settings', async () => {
		const { vectorOptions, sources, params } = await open('?sources=temperature_2m:rc5');
		expect(sources).toEqual([
			{ variable: 'temperature_2m', raster: true, contours: true, contourInterval: 5 }
		]);
		expect(vectorOptions).toMatchObject({ contours: false, contourInterval: 2 });
		expect(params.get('sources')).toBe('temperature_2m:rc5');
	});

	it('leaves the defaults alone', async () => {
		await open('?contours=true&interval=5');
		const { defaultVectorOptions } = await import('#lib/stores/vector.js');
		expect(defaultVectorOptions).toMatchObject({ contours: false, contourInterval: 2 });
	});
});

describe('updateUrl', () => {
	it('drops a param that is back on a false default', async () => {
		const { params } = await open('?grid=true');
		const { updateUrl } = await import('#lib/url.js');
		await updateUrl('grid', 'false');
		expect(params.has('grid')).toBe(false);
	});
});
